import { describe, expect, it } from "vitest";

import {
  CHATTERBOX_TTS_MODEL_ID,
  CHATTERBOX_TTS_MODEL_SPEC,
  isChatterboxTtsModelId,
} from "./model-catalog.js";

describe("chatterbox model catalog", () => {
  it("exposes a stable TTS model id", () => {
    expect(CHATTERBOX_TTS_MODEL_ID).toBe("chatterbox-multilingual-v3");
    expect(isChatterboxTtsModelId(CHATTERBOX_TTS_MODEL_ID)).toBe(true);
    expect(isChatterboxTtsModelId("kokoro-en-v0_19")).toBe(false);
  });

  it("describes an external install", () => {
    expect(CHATTERBOX_TTS_MODEL_SPEC.kind).toBe("tts");
    expect(CHATTERBOX_TTS_MODEL_SPEC.downloadSizeBytes).toBe(0);
  });
});