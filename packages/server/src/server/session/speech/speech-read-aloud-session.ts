import type pino from "pino";
import { TTSManager } from "../../agent/tts-manager.js";
import type { SessionInboundMessage, SessionOutboundMessage } from "../../messages.js";
import type { TextToSpeechProvider } from "../../speech/speech-provider.js";
import type { Resolvable } from "../../speech/provider-resolver.js";
import {
  setChatterboxInferenceDevice,
  type ChatterboxInferenceDevice,
} from "../../speech/providers/chatterbox/runtime.js";
import {
  setActiveReadAloudProgressReporter,
  type ReadAloudProgressDetail,
  type ReadAloudProgressPhase,
} from "./read-aloud-progress.js";

const MAX_READ_ALOUD_CHARS = 12_000;

export interface SpeechReadAloudSessionOptions {
  sessionId: string;
  logger: pino.Logger;
  tts: Resolvable<TextToSpeechProvider | null>;
  emit: (message: SessionOutboundMessage) => void;
}

export class SpeechReadAloudSession {
  private readonly ttsManager: TTSManager;
  private readonly emit: (message: SessionOutboundMessage) => void;
  private readonly logger: pino.Logger;
  private activeAbort: AbortController | null = null;

  constructor(options: SpeechReadAloudSessionOptions) {
    this.emit = options.emit;
    this.logger = options.logger.child({ module: "session", component: "speech-read-aloud" });
    this.ttsManager = new TTSManager(options.sessionId, this.logger, options.tts);
  }

  dispatch(msg: SessionInboundMessage): Promise<void> | undefined {
    switch (msg.type) {
      case "speech.read_aloud.request":
        return this.handleReadAloud(msg);
      case "speech.read_aloud.cancel.request":
        return Promise.resolve(this.handleCancel(msg));
      default:
        return undefined;
    }
  }

  confirmAudioPlayed(chunkId: string): boolean {
    return this.ttsManager.confirmAudioPlayed(chunkId);
  }

  private handleCancel(
    msg: Extract<SessionInboundMessage, { type: "speech.read_aloud.cancel.request" }>,
  ): void {
    if (this.activeAbort) {
      this.activeAbort.abort();
      this.ttsManager.cancelPendingPlaybacks("read_aloud_cancel");
    }
    this.emitProgress(msg.requestId, "cancelled", { message: "Read aloud cancelled." });
    this.emit({
      type: "speech.read_aloud.cancel.response",
      payload: { requestId: msg.requestId, error: null },
    });
  }

  private emitProgress(
    requestId: string,
    phase: ReadAloudProgressPhase,
    detail?: ReadAloudProgressDetail,
  ): void {
    this.emit({
      type: "speech.read_aloud.progress",
      payload: { requestId, phase, ...detail },
    });
  }

  private async handleReadAloud(
    msg: Extract<SessionInboundMessage, { type: "speech.read_aloud.request" }>,
  ): Promise<void> {
    const text = msg.text.trim();
    if (!text) {
      this.emit({
        type: "speech.read_aloud.response",
        payload: { requestId: msg.requestId, error: "Cannot read empty text." },
      });
      return;
    }
    if (text.length > MAX_READ_ALOUD_CHARS) {
      this.emit({
        type: "speech.read_aloud.response",
        payload: {
          requestId: msg.requestId,
          error: `Text is too long to read aloud (${text.length} > ${MAX_READ_ALOUD_CHARS}).`,
        },
      });
      return;
    }

    const device = readChatterboxDevice(msg);
    if (device) {
      setChatterboxInferenceDevice(device);
    }

    this.activeAbort?.abort();
    this.ttsManager.cancelPendingPlaybacks("read_aloud_replaced");
    const abort = new AbortController();
    this.activeAbort = abort;

    const requestId = msg.requestId;
    const startedAt = Date.now();
    const reportProgress = (phase: ReadAloudProgressPhase, detail?: ReadAloudProgressDetail) => {
      this.emitProgress(requestId, phase, {
        elapsedMs: Date.now() - startedAt,
        ...detail,
      });
    };

    setActiveReadAloudProgressReporter((phase, detail) => {
      reportProgress(phase, detail);
    });

    try {
      reportProgress("started", {
        message: `Preparing to read ${text.length} characters…`,
      });

      await this.ttsManager.generateAndWaitForPlayback(
        text,
        (message) => {
          if (message.type === "audio_output") {
            this.emit({
              type: "audio_output",
              payload: { ...message.payload, requestId },
            });
            return;
          }
          this.emit(message);
        },
        abort.signal,
        false,
        {
          onProgress: (detail) => reportProgress(detail.phase, detail),
        },
      );
      if (abort.signal.aborted) {
        reportProgress("cancelled", { message: "Read aloud was cancelled." });
        this.emit({
          type: "speech.read_aloud.response",
          payload: { requestId: msg.requestId, error: "Read aloud was cancelled." },
        });
        return;
      }
      reportProgress("complete", { message: "Finished reading aloud." });
      this.emit({
        type: "speech.read_aloud.response",
        payload: { requestId: msg.requestId, error: null },
      });
    } catch (error) {
      this.logger.warn({ err: error }, "Read aloud failed");
      reportProgress("cancelled", {
        message: error instanceof Error ? error.message : String(error),
      });
      this.emit({
        type: "speech.read_aloud.response",
        payload: {
          requestId: msg.requestId,
          error: error instanceof Error ? error.message : String(error),
        },
      });
    } finally {
      setActiveReadAloudProgressReporter(null);
      if (this.activeAbort === abort) {
        this.activeAbort = null;
      }
    }
  }
}

function readChatterboxDevice(
  msg: Extract<SessionInboundMessage, { type: "speech.read_aloud.request" }>,
): ChatterboxInferenceDevice | null {
  if (!("device" in msg)) {
    return null;
  }
  const device = (msg as { device?: unknown }).device;
  return device === "cpu" || device === "cuda" ? device : null;
}
