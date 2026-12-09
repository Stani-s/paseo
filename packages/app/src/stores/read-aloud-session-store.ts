import { Buffer } from "buffer";
import type { SessionOutboundMessage } from "@getpaseo/protocol/messages";
import { create } from "zustand";
import { concatPcm16, pcm16ToWavBlob, parsePcmSampleRateFromFormat } from "@/utils/pcm-to-wav";

type ReadAloudProgressPhase =
  | "started"
  | "loading_worker"
  | "worker_ready"
  | "synthesizing"
  | "playing"
  | "complete"
  | "cancelled";

export type ReadAloudSessionPhase = ReadAloudProgressPhase | "idle";

interface ReadAloudProgressPayload {
  requestId: string;
  phase: ReadAloudProgressPhase;
  message?: string | null;
  elapsedMs?: number;
  segmentIndex?: number | null;
  segmentTotal?: number | null;
  gpuAllocatedMb?: number | null;
}

type AudioOutputPayload = Extract<SessionOutboundMessage, { type: "audio_output" }>["payload"];

interface BufferedAudioChunk {
  chunkIndex: number;
  audio: string;
  format: string;
  id: string;
}

export interface SegmentPlayback {
  groupId: string;
  wavUrl: string;
  sampleRate: number;
  durationSec: number;
  chunkIds: string[];
}

interface ReadAloudSessionState {
  serverId: string | null;
  requestId: string | null;
  phase: ReadAloudSessionPhase;
  message: string | null;
  elapsedMs: number;
  segmentIndex: number | null;
  segmentTotal: number | null;
  gpuAllocatedMb: number | null;
  managesPlayback: boolean;
  segmentQueue: SegmentPlayback[];
  activeSegmentIndex: number;
  currentTimeSec: number;
  durationSec: number;
  isPlaying: boolean;
  visible: boolean;
  beginSession: (serverId: string, requestId: string) => void;
  endSession: () => void;
  applyProgress: (payload: ReadAloudProgressPayload) => void;
  ingestAudioOutput: (payload: AudioOutputPayload) => Promise<void>;
  advanceAfterSegmentEnded: () => SegmentPlayback | null;
  setPlaybackState: (
    patch: Partial<
      Pick<
        ReadAloudSessionState,
        "currentTimeSec" | "durationSec" | "isPlaying" | "activeSegmentIndex"
      >
    >,
  ) => void;
  dismiss: () => void;
}

function decodeChunk(base64: string): Uint8Array {
  return Buffer.from(base64, "base64");
}

function buildSegmentFromChunks(
  chunks: BufferedAudioChunk[],
): Omit<SegmentPlayback, "groupId" | "wavUrl"> & { pcm: Uint8Array } {
  chunks.sort((left, right) => left.chunkIndex - right.chunkIndex);
  const format = chunks[0]?.format ?? "pcm";
  const sampleRate = parsePcmSampleRateFromFormat(format);
  const pcm = concatPcm16(chunks.map((chunk) => decodeChunk(chunk.audio)));
  const durationSec = pcm.length / 2 / sampleRate;
  return {
    pcm,
    sampleRate,
    durationSec,
    chunkIds: chunks.map((chunk) => chunk.id),
  };
}

function releaseSegment(segment: SegmentPlayback | undefined): void {
  if (segment?.wavUrl) {
    URL.revokeObjectURL(segment.wavUrl);
  }
}

function releaseQueue(segments: SegmentPlayback[]): void {
  for (const segment of segments) {
    releaseSegment(segment);
  }
}

function totalDuration(segments: SegmentPlayback[]): number {
  return segments.reduce((sum, segment) => sum + segment.durationSec, 0);
}

const audioBuffers = new Map<string, BufferedAudioChunk[]>();

export const useReadAloudSessionStore = create<ReadAloudSessionState>()((set, get) => ({
  serverId: null,
  requestId: null,
  phase: "idle",
  message: null,
  elapsedMs: 0,
  segmentIndex: null,
  segmentTotal: null,
  gpuAllocatedMb: null,
  managesPlayback: false,
  segmentQueue: [],
  activeSegmentIndex: -1,
  currentTimeSec: 0,
  durationSec: 0,
  isPlaying: false,
  visible: false,

  beginSession(serverId, requestId) {
    releaseQueue(get().segmentQueue);
    audioBuffers.clear();
    set({
      serverId,
      requestId,
      phase: "started",
      message: "Sending read-aloud request…",
      elapsedMs: 0,
      segmentIndex: null,
      segmentTotal: null,
      gpuAllocatedMb: null,
      managesPlayback: true,
      segmentQueue: [],
      activeSegmentIndex: -1,
      currentTimeSec: 0,
      durationSec: 0,
      isPlaying: false,
      visible: true,
    });
  },

  endSession() {
    set((state) => ({
      phase: state.phase === "cancelled" ? "cancelled" : "complete",
      managesPlayback: false,
    }));
  },

  applyProgress(payload) {
    if (get().requestId && payload.requestId !== get().requestId) {
      return;
    }
    set({
      phase: payload.phase,
      message: payload.message ?? null,
      elapsedMs: payload.elapsedMs ?? get().elapsedMs,
      segmentIndex: payload.segmentIndex ?? get().segmentIndex,
      segmentTotal: payload.segmentTotal ?? get().segmentTotal,
      gpuAllocatedMb: payload.gpuAllocatedMb ?? get().gpuAllocatedMb,
      visible: true,
    });
  },

  async ingestAudioOutput(payload) {
    if (!get().managesPlayback || payload.isVoiceMode) {
      return;
    }
    const sessionRequestId = get().requestId;
    if (sessionRequestId && payload.requestId && payload.requestId !== sessionRequestId) {
      return;
    }

    const playbackGroupId = payload.groupId ?? payload.id;
    const chunkIndex = payload.chunkIndex ?? 0;
    const isFinalChunk = payload.isLastChunk ?? true;

    if (!audioBuffers.has(playbackGroupId)) {
      audioBuffers.set(playbackGroupId, []);
    }
    const bufferedChunks = audioBuffers.get(playbackGroupId)!;
    bufferedChunks.push({
      chunkIndex,
      audio: payload.audio,
      format: payload.format,
      id: payload.id,
    });

    if (!isFinalChunk) {
      return;
    }

    audioBuffers.delete(playbackGroupId);
    const built = buildSegmentFromChunks(bufferedChunks);
    const segment: SegmentPlayback = {
      groupId: playbackGroupId,
      wavUrl: URL.createObjectURL(pcm16ToWavBlob(built.pcm, built.sampleRate)),
      sampleRate: built.sampleRate,
      durationSec: built.durationSec,
      chunkIds: built.chunkIds,
    };

    const before = get();
    const nextQueue = [...before.segmentQueue, segment];
    const waitingForNext = before.activeSegmentIndex >= before.segmentQueue.length;
    const startNow = before.activeSegmentIndex < 0 || waitingForNext;
    let nextActiveIndex = before.activeSegmentIndex;
    if (startNow) {
      nextActiveIndex = waitingForNext ? nextQueue.length - 1 : 0;
    }
    set({
      segmentQueue: nextQueue,
      durationSec: totalDuration(nextQueue),
      activeSegmentIndex: nextActiveIndex,
      phase: "playing",
      isPlaying: startNow ? true : before.isPlaying,
    });
  },

  advanceAfterSegmentEnded() {
    const state = get();
    const nextIndex = state.activeSegmentIndex + 1;
    if (nextIndex < state.segmentQueue.length) {
      set({
        activeSegmentIndex: nextIndex,
        isPlaying: true,
        phase: "playing",
      });
      return state.segmentQueue[nextIndex] ?? null;
    }

    const waitingForMore =
      state.managesPlayback ||
      state.phase === "started" ||
      state.phase === "loading_worker" ||
      state.phase === "worker_ready" ||
      state.phase === "synthesizing" ||
      (state.segmentTotal != null && state.segmentQueue.length < state.segmentTotal);

    if (waitingForMore) {
      set({
        activeSegmentIndex: state.segmentQueue.length,
        isPlaying: true,
        phase: "playing",
      });
      return null;
    }

    set({
      isPlaying: false,
      currentTimeSec: state.durationSec,
      phase: state.phase === "cancelled" ? "cancelled" : "complete",
    });
    return null;
  },

  setPlaybackState(patch) {
    set(patch);
  },

  dismiss() {
    releaseQueue(get().segmentQueue);
    audioBuffers.clear();
    set({
      serverId: null,
      requestId: null,
      phase: "idle",
      message: null,
      elapsedMs: 0,
      segmentIndex: null,
      segmentTotal: null,
      gpuAllocatedMb: null,
      managesPlayback: false,
      segmentQueue: [],
      activeSegmentIndex: -1,
      currentTimeSec: 0,
      durationSec: 0,
      isPlaying: false,
      visible: false,
    });
  },
}));

export function readAloudPlaybackShouldManage(serverId: string): boolean {
  const state = useReadAloudSessionStore.getState();
  return state.managesPlayback && state.serverId === serverId;
}

export function readAloudElapsedBeforeActiveSegment(): number {
  const state = useReadAloudSessionStore.getState();
  if (state.activeSegmentIndex <= 0) {
    return 0;
  }
  return state.segmentQueue
    .slice(0, state.activeSegmentIndex)
    .reduce((sum, segment) => sum + segment.durationSec, 0);
}
