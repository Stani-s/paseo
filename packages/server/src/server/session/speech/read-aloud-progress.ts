import type { SessionOutboundMessage } from "../../messages.js";

export type ReadAloudProgressPhase = Extract<
  SessionOutboundMessage,
  { type: "speech.read_aloud.progress" }
>["payload"]["phase"];

export interface ReadAloudProgressDetail {
  message?: string;
  elapsedMs?: number;
  segmentIndex?: number;
  segmentTotal?: number;
  audioDurationSec?: number;
  gpuAllocatedMb?: number;
}

let activeReporter: ((phase: ReadAloudProgressPhase, detail?: ReadAloudProgressDetail) => void) | null = null;

export function setActiveReadAloudProgressReporter(
  reporter: ((phase: ReadAloudProgressPhase, detail?: ReadAloudProgressDetail) => void) | null,
): void {
  activeReporter = reporter;
}

export function emitReadAloudProgress(phase: ReadAloudProgressPhase, detail?: ReadAloudProgressDetail): void {
  activeReporter?.(phase, detail);
}