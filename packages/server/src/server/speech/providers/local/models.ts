import { z } from "zod";

import {
  CHATTERBOX_TTS_MODEL_ID,
  isChatterboxTtsModelId,
  type ChatterboxTtsModelId,
  type ExtendedLocalTtsModelId,
} from "../chatterbox/model-catalog.js";
import { ensureSherpaOnnxModels, getSherpaOnnxModelDir } from "./sherpa/model-downloader.js";
import {
  DEFAULT_LOCAL_STT_MODEL,
  DEFAULT_LOCAL_TTS_MODEL,
  LocalSpeechModelIdSchema,
  LocalSttModelIdSchema,
  LocalTtsModelIdSchema,
  listSherpaOnnxModels,
  type LocalSpeechModelId,
  type LocalSttModelId,
  type LocalTtsModelId,
} from "./sherpa/model-catalog.js";

export {
  DEFAULT_LOCAL_STT_MODEL,
  DEFAULT_LOCAL_TTS_MODEL,
  LocalSpeechModelIdSchema,
  LocalSttModelIdSchema,
  LocalTtsModelIdSchema,
  type LocalSpeechModelId,
  type LocalSttModelId,
  type LocalTtsModelId,
};

export {
  CHATTERBOX_TTS_MODEL_ID,
  isChatterboxTtsModelId,
  type ChatterboxTtsModelId,
  type ExtendedLocalTtsModelId,
};

export const ExtendedLocalSpeechModelIdSchema = z.union([
  LocalSpeechModelIdSchema,
  z.literal(CHATTERBOX_TTS_MODEL_ID),
]);

export const ExtendedLocalTtsModelIdSchema = z.union([
  LocalTtsModelIdSchema,
  z.literal(CHATTERBOX_TTS_MODEL_ID),
]);

export function parseVoiceLocalTtsModel(raw: string): ExtendedLocalTtsModelId {
  if (isChatterboxTtsModelId(raw)) {
    return raw;
  }
  return LocalTtsModelIdSchema.parse(raw);
}

export type LocalSpeechModelSpec = ReturnType<typeof listSherpaOnnxModels>[number];

export type ExtendedLocalSpeechModelId = LocalSpeechModelId | ChatterboxTtsModelId;

export type CatalogSpeechModelSpec =
  | LocalSpeechModelSpec
  | import("../chatterbox/model-catalog.js").ChatterboxTtsModelSpec;

export function listLocalSpeechModels(): LocalSpeechModelSpec[] {
  return listSherpaOnnxModels();
}

export function getLocalSpeechModelDir(modelsDir: string, modelId: LocalSpeechModelId): string {
  return getSherpaOnnxModelDir(modelsDir, modelId);
}

export async function ensureLocalSpeechModels(options: {
  modelsDir: string;
  modelIds: LocalSpeechModelId[];
  logger: import("pino").Logger;
  signal?: AbortSignal;
}): Promise<Record<LocalSpeechModelId, string>> {
  return ensureSherpaOnnxModels({
    modelsDir: options.modelsDir,
    modelIds: options.modelIds,
    logger: options.logger,
    signal: options.signal,
  });
}
