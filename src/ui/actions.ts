import { clamp } from "../model/theory.ts";
import { chipEngineInfo, type ChannelId } from "../model/types.ts";
import { focusChannelRegister, getActivePattern, setStatus, type AppState } from "./state.ts";

export function changeTempo(state: AppState, direction: -1 | 1): void {
  state.song.bpm = clamp(state.song.bpm + 4 * direction, 60, 240);
  state.synth.setSong(state.song);
  setStatus(state, state.messages.status.tempoChanged(state.song.bpm));
}

export function toggleChannelMix(state: AppState, id: ChannelId, control: "muted" | "solo"): void {
  const channel = state.song.channels[id];
  channel[control] = !channel[control];
  const status = state.messages.status;
  setStatus(state, control === "muted"
    ? status.channelMute(channel.name, channel.muted)
    : status.channelSolo(channel.name, channel.solo));
}

export function selectChannel(state: AppState, id: ChannelId): void {
  state.activeChannel = id;
  state.scoreSelection = null;
  state.tripletSelection = null;
  state.tripletPrefix = false;
  state.noteDrag = null;
  state.lastWrittenStep = null;
  state.penRelation = "auto";
  state.rhythmRestAnchor = null;
  if (id === 3 && state.inputMode === "rhythm") state.inputMode = "pen";
  focusChannelRegister(state);
  setStatus(state, `CH${id + 1} ${state.song.channels[id].name} (${state.synth.describeChannelPatch(id)})`);
}

export function selectPattern(state: AppState, index: number, step = 0): void {
  state.activePattern = index;
  state.scoreSelection = null;
  state.tripletSelection = null;
  state.tripletPrefix = false;
  state.patternPageAnchor = null;
  state.rhythmRestAnchor = null;
  state.synth.setActivePattern(index);
  state.cursorStep = step;
  state.lastWrittenStep = null;
  state.penRelation = "auto";
}

export function togglePlayback(state: AppState): void {
  const status = state.messages.status;
  if (state.synth.getPlaybackState().playing) {
    state.synth.stop(false);
    setStatus(state, status.playbackPaused);
    return;
  }
  state.synth.start(false);
  const pattern = state.playMode === "song" ? null : getActivePattern(state).id;
  setStatus(state, status.playbackStarted(pattern, state.song.bpm, chipEngineInfo(state.song.chip).shortName), "ok");
}

export function togglePlayMode(state: AppState): void {
  state.playMode = state.playMode === "song" ? "pattern" : "song";
  state.synth.setPlayMode(state.playMode);
  setStatus(state, state.messages.status.playModeChanged(state.playMode === "song"));
}

export function toggleGhostNotes(state: AppState): void {
  state.showGhostNotes = !state.showGhostNotes;
  setStatus(state, state.messages.status.ghostNotesChanged(state.showGhostNotes));
}

export function toggleScaleLock(state: AppState): void {
  state.scaleLock = !state.scaleLock;
  focusChannelRegister(state);
  setStatus(state, state.messages.status.scaleLockChanged(state.scaleLock));
}
