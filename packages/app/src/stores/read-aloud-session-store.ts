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

interface SegmentPlayback {
  groupId: string;
  pcm: Uint8Array;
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
  timelineWavUrl: string | null;
  currentTimeSec: number;
  durationSec: number;
  isPlaying: boolean;
  visible: boolean;
  beginSession: (serverId: string, requestId: string) => void;
  endSession: () => void;
  applyProgress: (payload: ReadAloudProgressPayload) => void;
  ingestAudioOutput: (payload: AudioOutputPayload) => Promise<void>;
  setPlaybackState: (
    patch: Partial<Pick<ReadAloudSessionState, "currentTimeSec" | "durationSec" | "isPlaying">>,
  ) => void;
  dismiss: () => void;
}

function decodeChunk(base64: string): Uint8Array {
  return Buffer.from(base64, "base64");
}

function buildSegmentFromChunks(chunks: BufferedAudioChunk[]): Omit<SegmentPlayback, "groupId"> {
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

function releaseTimeline(url: string | null): void {
  if (url) {
    URL.revokeObjectURL(url);
  }
}

function buildTimeline(segments: SegmentPlayback[]): { timelineWavUrl: string; durationSec: number } {
  const sampleRate = segments[0]?.sampleRate ?? 24_000;
  const pcm = concatPcm16(segments.map((segment) => segment.pcm));
  return {
    timelineWavUrl: URL.createObjectURL(pcm16ToWavBlob(pcm, sampleRate)),
    durationSec: pcm.length / 2 / sampleRate,
  };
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
  timelineWavUrl: null,
  currentTimeSec: 0,
  durationSec: 0,
  isPlaying: false,
  visible: false,

  beginSession(serverId, requestId) {
    releaseTimeline(get().timelineWavUrl);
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
      timelineWavUrl: null,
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
    const segment = {
      groupId: playbackGroupId,
      ...buildSegmentFromChunks(bufferedChunks),
    };

    const before = get();
    const nextQueue = [...before.segmentQueue, segment];
    releaseTimeline(before.timelineWavUrl);
    const timeline = buildTimeline(nextQueue);
    set({
      segmentQueue: nextQueue,
      timelineWavUrl: timeline.timelineWavUrl,
      durationSec: timeline.durationSec,
      phase: "playing",
      isPlaying: before.segmentQueue.length === 0 ? true : before.isPlaying,
    });
  },

  setPlaybackState(patch) {
    set(patch);
  },

  dismiss() {
    releaseTimeline(get().timelineWavUrl);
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
      timelineWavUrl: null,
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
