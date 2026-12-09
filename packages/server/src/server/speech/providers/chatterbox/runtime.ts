import type { Logger } from "pino";

import type { TextToSpeechProvider } from "../../speech-provider.js";
import { ChatterboxWorkerClient } from "./chatterbox-client.js";
import { ChatterboxTTS } from "./chatterbox-tts.js";
import { resolveChatterboxSpeechConfig, resolveChatterboxWorkerScript } from "./config.js";

let activeChatterboxClient: ChatterboxWorkerClient | null = null;

export type ChatterboxInferenceDevice = "cuda" | "cpu";

export function setChatterboxInferenceDevice(device: ChatterboxInferenceDevice): void {
  activeChatterboxClient?.setDevice(device);
}

export function getChatterboxInferenceDevice(): ChatterboxInferenceDevice | null {
  const device = activeChatterboxClient?.getDevice();
  if (device === "cpu") {
    return "cpu";
  }
  if (device === "cuda") {
    return "cuda";
  }
  return null;
}

export interface InitializedChatterboxSpeech {
  ttsService: TextToSpeechProvider | null;
  cleanup: () => void;
}

export function initializeChatterboxSpeech(params: {
  env: NodeJS.ProcessEnv;
  logger: Logger;
  moduleUrl: string;
}): InitializedChatterboxSpeech {
  const workerScript = resolveChatterboxWorkerScript(params.moduleUrl);
  let config: ReturnType<typeof resolveChatterboxSpeechConfig>;
  try {
    config = resolveChatterboxSpeechConfig(params.env, workerScript);
  } catch (error) {
    params.logger.warn({ err: error }, "Chatterbox TTS configuration is invalid");
    return {
      ttsService: null,
      cleanup: () => {},
    };
  }

  if (!config) {
    return {
      ttsService: null,
      cleanup: () => {},
    };
  }

  const client = new ChatterboxWorkerClient(config, params.logger);
  activeChatterboxClient = client;
  const ttsService = new ChatterboxTTS(client, params.logger);

  params.logger.info(
    {
      root: config.root,
      python: config.pythonExecutable,
      device: config.device,
      language: config.language,
      t3Model: config.t3Model,
    },
    "Chatterbox TTS configured",
  );

  return {
    ttsService,
    cleanup: () => {
      if (activeChatterboxClient === client) {
        activeChatterboxClient = null;
      }
      client.shutdown();
    },
  };
}
