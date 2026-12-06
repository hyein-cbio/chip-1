/*
 * chip1-audio.c — Minimal, low-latency CoreAudio PCM stdin streamer for CHIP-1
 * Input format: 44100 Hz, Stereo (2 channels), 16-bit signed little-endian PCM (s16le)
 * Build: clang -O2 -Wall -framework AudioToolbox -o native/chip1-audio native/chip1-audio.c
 */

#include <AudioToolbox/AudioToolbox.h>
#include <pthread.h>
#include <signal.h>
#include <stdbool.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>

#define SAMPLE_RATE 44100.0
#define CHANNELS 2
#define BYTES_PER_FRAME (CHANNELS * (int)sizeof(int16_t))
#define BUFFER_FRAMES 512
#define BUFFER_BYTES (BUFFER_FRAMES * BYTES_PER_FRAME)
#define NUM_BUFFERS 3

/* Ring buffer sized in bytes (must be multiple of BYTES_PER_FRAME). */
#define RING_CAPACITY (8192 * BYTES_PER_FRAME)
/* Low-latency backpressure ceiling (~46ms at 44.1kHz). */
#define MAX_QUEUED_BYTES (2048 * BYTES_PER_FRAME)

typedef struct {
    uint8_t ring[RING_CAPACITY];
    size_t read_pos;
    size_t write_pos;
    size_t used;
    bool eof;
    bool stopping;
    pthread_mutex_t mu;
    pthread_cond_t can_write;
} AudioState;

static volatile sig_atomic_t g_interrupted = 0;

static void handle_signal(int sig) {
    (void)sig;
    g_interrupted = 1;
}

static void audio_callback(void *user_data, AudioQueueRef queue, AudioQueueBufferRef buf) {
    AudioState *st = (AudioState *)user_data;
    uint8_t *out = (uint8_t *)buf->mAudioData;
    size_t needed = BUFFER_BYTES;
    size_t copied = 0;

    pthread_mutex_lock(&st->mu);
    if (st->used > 0) {
        size_t to_copy = st->used < needed ? st->used : needed;
        /* Keep frame alignment */
        to_copy -= (to_copy % BYTES_PER_FRAME);
        size_t first = RING_CAPACITY - st->read_pos;
        if (first > to_copy) first = to_copy;
        memcpy(out, st->ring + st->read_pos, first);
        if (to_copy > first) {
            memcpy(out + first, st->ring, to_copy - first);
        }
        st->read_pos = (st->read_pos + to_copy) % RING_CAPACITY;
        st->used -= to_copy;
        copied = to_copy;
        if (st->used < MAX_QUEUED_BYTES) {
            pthread_cond_signal(&st->can_write);
        }
    }
    bool stopping = st->stopping;
    pthread_mutex_unlock(&st->mu);

    if (copied < needed) {
        memset(out + copied, 0, needed - copied);
    }

    buf->mAudioDataByteSize = (UInt32)needed;
    if (!stopping) {
        AudioQueueEnqueueBuffer(queue, buf, 0, NULL);
    }
}

int main(void) {
    signal(SIGINT, handle_signal);
    signal(SIGTERM, handle_signal);
    signal(SIGPIPE, SIG_IGN);

    AudioState st;
    memset(&st, 0, sizeof(st));
    pthread_mutex_init(&st.mu, NULL);
    pthread_cond_init(&st.can_write, NULL);

    AudioStreamBasicDescription fmt;
    memset(&fmt, 0, sizeof(fmt));
    fmt.mSampleRate = SAMPLE_RATE;
    fmt.mFormatID = kAudioFormatLinearPCM;
    fmt.mFormatFlags = kLinearPCMFormatFlagIsSignedInteger | kLinearPCMFormatFlagIsPacked;
    fmt.mFramesPerPacket = 1;
    fmt.mChannelsPerFrame = CHANNELS;
    fmt.mBitsPerChannel = 16;
    fmt.mBytesPerFrame = BYTES_PER_FRAME;
    fmt.mBytesPerPacket = BYTES_PER_FRAME;

    AudioQueueRef queue = NULL;
    OSStatus err = AudioQueueNewOutput(&fmt, audio_callback, &st, NULL, NULL, 0, &queue);
    if (err != noErr || queue == NULL) {
        fprintf(stderr, "chip1-audio: AudioQueueNewOutput failed (%d)\n", (int)err);
        return 1;
    }

    AudioQueueBufferRef buffers[NUM_BUFFERS];
    for (int i = 0; i < NUM_BUFFERS; i++) {
        err = AudioQueueAllocateBuffer(queue, BUFFER_BYTES, &buffers[i]);
        if (err != noErr) {
            fprintf(stderr, "chip1-audio: AudioQueueAllocateBuffer failed (%d)\n", (int)err);
            AudioQueueDispose(queue, true);
            return 1;
        }
        memset(buffers[i]->mAudioData, 0, BUFFER_BYTES);
        buffers[i]->mAudioDataByteSize = BUFFER_BYTES;
        AudioQueueEnqueueBuffer(queue, buffers[i], 0, NULL);
    }

    err = AudioQueueStart(queue, NULL);
    if (err != noErr) {
        fprintf(stderr, "chip1-audio: AudioQueueStart failed (%d)\n", (int)err);
        AudioQueueDispose(queue, true);
        return 1;
    }

    uint8_t chunk[BUFFER_BYTES];
    size_t carry = 0;

    while (!g_interrupted) {
        ssize_t n = read(STDIN_FILENO, chunk + carry, sizeof(chunk) - carry);
        if (n <= 0) {
            break;
        }
        size_t total = carry + (size_t)n;
        size_t aligned = total - (total % BYTES_PER_FRAME);
        size_t offset = 0;

        while (offset < aligned && !g_interrupted) {
            pthread_mutex_lock(&st.mu);
            while (st.used >= MAX_QUEUED_BYTES && !g_interrupted) {
                struct timespec ts;
                clock_gettime(CLOCK_REALTIME, &ts);
                ts.tv_nsec += 20 * 1000 * 1000; /* 20ms wakeup for signal check */
                if (ts.tv_nsec >= 1000000000L) {
                    ts.tv_sec += 1;
                    ts.tv_nsec -= 1000000000L;
                }
                pthread_cond_timedwait(&st.can_write, &st.mu, &ts);
            }
            if (g_interrupted) {
                pthread_mutex_unlock(&st.mu);
                break;
            }
            size_t space = RING_CAPACITY - st.used;
            size_t avail = aligned - offset;
            size_t to_write = avail < space ? avail : space;
            size_t first = RING_CAPACITY - st.write_pos;
            if (first > to_write) first = to_write;
            memcpy(st.ring + st.write_pos, chunk + offset, first);
            if (to_write > first) {
                memcpy(st.ring, chunk + offset + first, to_write - first);
            }
            st.write_pos = (st.write_pos + to_write) % RING_CAPACITY;
            st.used += to_write;
            offset += to_write;
            pthread_mutex_unlock(&st.mu);
        }

        carry = total - aligned;
        if (carry > 0) {
            memmove(chunk, chunk + aligned, carry);
        }
    }

    pthread_mutex_lock(&st.mu);
    st.eof = true;
    st.stopping = true;
    pthread_mutex_unlock(&st.mu);

    AudioQueueStop(queue, true);
    AudioQueueDispose(queue, true);

    pthread_cond_destroy(&st.can_write);
    pthread_mutex_destroy(&st.mu);
    return 0;
}
