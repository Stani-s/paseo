import type pino from "pino";
import { Readable } from "node:stream";

import type { SpeechStreamResult, TextToSpeechProvider } from "../../speech-provider.js";
import { chunkBuffer } from "../../audio.js";
import type { ChatterboxWorkerClient } from "./chatterbox-client.js";

/**
 * One Chatterbox `generate()` decodes up to 1000 speech tokens (~30–40s of audio).
 * Packing to this many characters keeps a paragraph in one call without sitting
 * on that output cap.
 */
const CHATTERBOX_MAX_SEGMENT_CHARS = 1_200;

export class ChatterboxTTS implements TextToSpeechProvider {
  readonly maxSegmentChars = CHATTERBOX_MAX_SEGMENT_CHARS;
  private readonly client: ChatterboxWorkerClient;
  private readonly logger: pino.Logger;

  constructor(client: ChatterboxWorkerClient, logger: pino.Logger) {
    this.client = client;
    this.logger = logger.child({ module: "speech", provider: "chatterbox", component: "tts" });
  }

  async synthesizeSpeech(text: string): Promise<SpeechStreamResult> {
    const trimmed = text.trim();
    if (!trimmed) {
      throw new Error("Cannot synthesize empty text");
    }

    const synthStart = Date.now();
    const { sampleRate, pcm16 } = await this.client.synthesize(trimmed);
    const chunkBytes = Math.max(2, Math.round(sampleRate * 0.05) * 2);
    const chunks = chunkBuffer(pcm16, chunkBytes);

    this.logger.info(
      { chars: trimmed.length, sampleRate, synthMs: Date.now() - synthStart },
      "Chatterbox speech synthesized",
    );

    return {
      stream: Readable.from(chunks),
      format: `pcm;rate=${sampleRate}`,
    };
  }
}
