import { describe, expect, it, vi } from "vitest";
import pino from "pino";
import { Readable } from "node:stream";
import type { SessionOutboundMessage } from "../../messages.js";
import { SpeechReadAloudSession } from "./speech-read-aloud-session.js";
import type { TextToSpeechProvider } from "../../speech/speech-provider.js";

function pcmStream(): Readable {
  return Readable.from([Buffer.from([0, 0, 0, 0])]);
}

function createFakeTts(): TextToSpeechProvider {
  return {
    id: "test-tts",
    async synthesizeSpeech(text: string) {
      return { stream: pcmStream(), format: "audio/pcm;rate=24000;bits=16" };
    },
  };
}

describe("SpeechReadAloudSession", () => {
  it("rejects empty text", async () => {
    const emitted: SessionOutboundMessage[] = [];
    const session = new SpeechReadAloudSession({
      sessionId: "session-1",
      logger: pino({ level: "silent" }),
      tts: createFakeTts(),
      emit: (message) => emitted.push(message),
    });

    await session.dispatch({
      type: "speech.read_aloud.request",
      requestId: "req-1",
      text: "   ",
    });

    expect(emitted).toEqual([
      {
        type: "speech.read_aloud.response",
        payload: { requestId: "req-1", error: "Cannot read empty text." },
      },
    ]);
  });

  it("synthesizes text and emits audio_output before success", async () => {
    const emitted: SessionOutboundMessage[] = [];
    const session = new SpeechReadAloudSession({
      sessionId: "session-2",
      logger: pino({ level: "silent" }),
      tts: createFakeTts(),
      emit: (message) => emitted.push(message),
    });

    const request = session.dispatch({
      type: "speech.read_aloud.request",
      requestId: "req-2",
      text: "Hello there.",
    });

    await vi.waitFor(() => {
      expect(emitted.some((message) => message.type === "audio_output")).toBe(true);
    });

    const audio = emitted.find((message) => message.type === "audio_output");
    expect(audio?.type).toBe("audio_output");
    if (audio?.type === "audio_output") {
      expect(audio.payload.requestId).toBe("req-2");
      session.confirmAudioPlayed(audio.payload.id);
    }

    await request;
    expect(emitted.at(-1)).toEqual({
      type: "speech.read_aloud.response",
      payload: { requestId: "req-2", error: null },
    });
  });
});
