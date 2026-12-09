import type { LocalTtsModelId } from "../local/models.js";

export const CHATTERBOX_TTS_MODEL_ID = "chatterbox-multilingual-v3";

export type ChatterboxTtsModelId = typeof CHATTERBOX_TTS_MODEL_ID;

/** TTS model managed outside Paseo's sherpa download catalog. */
export type ExternalLocalTtsModelId = ChatterboxTtsModelId;

export function isChatterboxTtsModelId(modelId: string): modelId is ChatterboxTtsModelId {
  return modelId === CHATTERBOX_TTS_MODEL_ID;
}

export function isExternalLocalTtsModelId(modelId: string): modelId is ExternalLocalTtsModelId {
  return isChatterboxTtsModelId(modelId);
}

export interface ChatterboxTtsModelSpec {
  id: ChatterboxTtsModelId;
  kind: "tts";
  label: string;
  description: string;
  languages: readonly string[];
  downloadSizeBytes: number;
  requiredFiles: readonly string[];
}

export const CHATTERBOX_TTS_MODEL_SPEC: ChatterboxTtsModelSpec = {
  id: CHATTERBOX_TTS_MODEL_ID,
  kind: "tts",
  label: "Chatterbox English",
  description: "English Chatterbox from your install (PASEO_CHATTERBOX_ROOT). No Paseo download.",
  languages: ["en"],
  downloadSizeBytes: 0,
  requiredFiles: [],
};

export type ExtendedLocalTtsModelId = LocalTtsModelId | ChatterboxTtsModelId;
