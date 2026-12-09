import { type ChildProcessByStdio, execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import type { Writable } from "node:stream";
import { fileURLToPath } from "node:url";
import { ChipSynth, SAMPLE_RATE } from "./synth.ts";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.resolve(__dirname, "..", "..");
const NATIVE_BIN = path.join(PROJECT_ROOT, "native", "chip1-audio");
const NATIVE_SRC = path.join(PROJECT_ROOT, "native", "chip1-audio.c");

export type AudioBackendKind = "coreaudio" | "ffplay" | "aplay" | "silent";

export interface AudioBackendCandidate {
  kind: Exclude<AudioBackendKind, "silent">;
  label: string;
  command: string;
  args: readonly string[];
}

type PlayerProcess = ChildProcessByStdio<Writable, null, null>;

export interface AudioEngineOptions {
  /** Use silent/no-subprocess mode (for headless tests or --mute-audio) */
  headless?: boolean;
  onTick?: () => void;
  backends?: readonly AudioBackendCandidate[];
}

/**
 * Streams real-time 44.1kHz stereo Int16 PCM from ChipSynth to a low-latency
 * native audio subprocess (macOS CoreAudio AudioQueue, or ffplay/aplay fallback).
 */
export class AudioEngine {
  public readonly synth: ChipSynth;
  public backend: AudioBackendKind = "silent";
  public statusMessage = "Audio idle";

  private child: PlayerProcess | null = null;
  private running = false;
  private pumpTimer: ReturnType<typeof setTimeout> | null = null;
  private waitingForDrain = false;
  private onTick?: () => void;
  private readonly blockFrames = 512; // ~11.6ms per audio block
  private readonly targetLeadFrames = 1536; // ~34.8ms low-latency lookahead
  private readonly pcm = new Int16Array(this.blockFrames * 2);
  private headless: boolean;
  private clockStartMs = 0;
  private framesWritten = 0;
  private audition: { pcm: Int16Array; offset: number; started: boolean; finish: (started: boolean) => void } | null = null;
  private backends?: readonly AudioBackendCandidate[];

  constructor(synth: ChipSynth, options: AudioEngineOptions = {}) {
    this.synth = synth;
    this.headless = options.headless ?? false;
    this.onTick = options.onTick;
    this.backends = options.backends;
  }

  public startStream(): void {
    if (this.running) return;
    this.running = true;

    if (this.headless) {
      this.backend = "silent";
      this.statusMessage = "Headless audio";
      return;
    }

    this.spawnBackend(this.backends ?? this.defaultBackends(), 0);
  }

  private ensureNativeBinary(): boolean {
    if (process.platform !== "darwin") return false;
    if (fs.existsSync(NATIVE_BIN)) return true;
    if (!fs.existsSync(NATIVE_SRC)) return false;
    try {
      execFileSync(
        "clang",
        ["-O2", "-Wall", "-framework", "AudioToolbox", "-o", NATIVE_BIN, NATIVE_SRC],
        { stdio: "ignore" },
      );
      return fs.existsSync(NATIVE_BIN);
    } catch {
      return false;
    }
  }

  private defaultBackends(): AudioBackendCandidate[] {
    const list: AudioBackendCandidate[] = [];
    // 1. Preferred on macOS: our zero-dependency low-latency CoreAudio AudioQueue binary
    if (this.ensureNativeBinary()) {
      list.push({ kind: "coreaudio", label: "CoreAudio 44.1kHz", command: NATIVE_BIN, args: [] });
    }
    // 2. Fallback: ffplay (cross-platform)
    list.push({
      kind: "ffplay",
      label: "ffplay 44.1kHz",
      command: "ffplay",
      args: [
        "-f", "s16le",
        "-ar", String(SAMPLE_RATE),
        "-ch_layout", "stereo",
        "-nodisp",
        "-loglevel", "quiet",
        "-fflags", "nobuffer",
        "-flags", "low_delay",
        "-",
      ],
    });
    // 3. Fallback on Linux: aplay
    if (process.platform === "linux") {
      list.push({
        kind: "aplay",
        label: "ALSA 44.1kHz",
        command: "aplay",
        args: ["-f", "S16_LE", "-r", String(SAMPLE_RATE), "-c", "2", "-t", "raw", "-q", "-"],
      });
    }
    return list;
  }

  private spawnBackend(candidates: readonly AudioBackendCandidate[], index: number): void {
    if (!this.running) return;
    const candidate = candidates[index];
    if (!candidate) {
      // Fallback software clock if no system audio player is available
      this.fallbackToVisualClock("Visual-only (no audio device)");
      return;
    }

    let proc: PlayerProcess;
    try {
      proc = spawn(candidate.command, [...candidate.args], { stdio: ["pipe", "ignore", "ignore"] });
    } catch {
      this.spawnBackend(candidates, index + 1);
      return;
    }

    let spawned = false;
    this.child = proc;
    this.backend = candidate.kind;
    this.statusMessage = candidate.label;

    proc.once("spawn", () => {
      spawned = true;
    });

    proc.stdin.on("error", () => {
      // Ignore EPIPE when shutting down
    });

    proc.on("error", () => {
      if (this.child !== proc) return;
      this.child = null;
      if (!spawned) {
        this.spawnBackend(candidates, index + 1);
      } else {
        this.fallbackToVisualClock("Audio backend unavailable");
      }
    });

    proc.on("exit", () => {
      if (this.child !== proc) return;
      this.child = null;
      this.fallbackToVisualClock("Audio stopped (visual-only)");
    });

    this.restartPump();
  }

  private restartPump(): void {
    if (this.pumpTimer) {
      clearTimeout(this.pumpTimer);
      this.pumpTimer = null;
    }
    this.waitingForDrain = false;
    this.clockStartMs = performance.now();
    this.framesWritten = 0;
    this.pump();
  }

  private fallbackToVisualClock(message: string): void {
    this.backend = "silent";
    this.statusMessage = message;
    this.stopAudition();
    if (!this.running) return;
    if (this.pumpTimer) {
      clearTimeout(this.pumpTimer);
      this.pumpTimer = null;
    }
    this.waitingForDrain = false;
    this.startVisualClock();
  }

  private pump(): void {
    if (!this.running || !this.child || this.child.killed || this.child.stdin.destroyed) {
      return;
    }
    if (this.waitingForDrain) return;

    const now = performance.now();
    const elapsedFrames = Math.floor(((now - this.clockStartMs) / 1000) * SAMPLE_RATE);
    // Resync gracefully if process was suspended or slept
    if (elapsedFrames - this.framesWritten > SAMPLE_RATE * 0.25) {
      this.clockStartMs = now;
      this.framesWritten = 0;
    }

    const desiredFrames =
      Math.floor(((now - this.clockStartMs) / 1000) * SAMPLE_RATE) + this.targetLeadFrames;
    let blocksSent = 0;

    while (this.framesWritten + this.blockFrames <= desiredFrames && blocksSent < 4) {
      if (this.audition && this.synth.getPlaybackState().playing) this.stopAudition();
      const queued = this.audition;
      const clip = queued && queued.offset < queued.pcm.length ? queued : null;
      const first = clip?.offset === 0;
      if (clip) {
        const part = clip.pcm.subarray(clip.offset, clip.offset + this.pcm.length);
        this.pcm.set(part);
        this.pcm.fill(0, part.length);
        clip.offset += part.length;
      } else {
        this.synth.renderBlock(this.pcm, this.blockFrames);
      }
      this.framesWritten += this.blockFrames;
      blocksSent++;

      const copy = Buffer.allocUnsafe(this.pcm.byteLength);
      Buffer.from(this.pcm.buffer, this.pcm.byteOffset, this.pcm.byteLength).copy(copy);

      let ok = true;
      try {
        const proc = this.child;
        ok = first && clip ? proc.stdin.write(copy, (err) => {
          if (clip !== this.audition) return;
          if (err || proc !== this.child || !this.canAudition()) { this.stopAudition(); return; }
          clip.started = true;
          clip.finish(true);
          if (clip.offset >= clip.pcm.length) this.stopAudition();
        }) : proc.stdin.write(copy);
      } catch {
        this.stopAudition();
        return;
      }
      if (clip?.started && clip.offset >= clip.pcm.length) this.stopAudition();

      if (!ok) {
        const proc = this.child;
        this.waitingForDrain = true;
        proc.stdin.once("drain", () => {
          if (this.child !== proc) return;
          this.waitingForDrain = false;
          if (this.running) {
            this.pump();
          }
        });
        this.onTick?.();
        return;
      }
    }

    if (blocksSent > 0) {
      this.onTick?.();
    }

    this.pumpTimer = setTimeout(() => {
      this.pumpTimer = null;
      this.pump();
    }, 5);
  }

  private startVisualClock(): void {
    if (this.pumpTimer) return;
    const stepMs = Math.round((this.blockFrames / SAMPLE_RATE) * 1000);
    const tick = () => {
      if (!this.running) return;
      if (this.synth.isActiveSound()) {
        this.synth.renderBlock(this.pcm, this.blockFrames);
        this.onTick?.();
      }
      this.pumpTimer = setTimeout(tick, stepMs);
    };
    this.pumpTimer = setTimeout(tick, stepMs);
  }

  /** For deterministic test advancement in headless mode */
  public advanceMs(ms: number): void {
    const frames = Math.max(1, Math.round((ms / 1000) * SAMPLE_RATE));
    const tmp = new Int16Array(frames * 2);
    this.synth.renderBlock(tmp, frames);
  }

  public canAudition(): boolean {
    return this.running && this.child !== null && !this.child.killed && !this.child.stdin.destroyed &&
      !this.synth.getPlaybackState().playing;
  }

  public async queueAudition(pcm: Int16Array, signal: AbortSignal): Promise<boolean> {
    if (!this.canAudition() || signal.aborted || pcm.length === 0) return false;
    this.stopAudition();
    const startup = AbortSignal.any([signal, AbortSignal.timeout(5_000)]);
    return new Promise(resolve => {
      const cancel = () => this.stopAudition();
      const finish = (started: boolean) => {
        startup.removeEventListener("abort", cancel);
        resolve(started);
      };
      this.audition = { pcm, offset: 0, started: false, finish };
      startup.addEventListener("abort", cancel, { once: true });
    });
  }

  public stopAudition(): void {
    const clip = this.audition;
    this.audition = null;
    if (clip && !clip.started) clip.finish(false);
  }

  public dispose(): void {
    this.stopAudition();
    this.running = false;
    if (this.pumpTimer) {
      clearTimeout(this.pumpTimer);
      this.pumpTimer = null;
    }
    if (this.child) {
      const proc = this.child;
      this.child = null;
      try {
        proc.stdin.end();
      } catch {
        // ignore
      }
      try {
        proc.kill("SIGTERM");
      } catch {
        // ignore
      }
    }
  }
}
