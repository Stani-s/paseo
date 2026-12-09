import path from "node:path";
import { fileURLToPath } from "node:url";

export interface ChatterboxSpeechConfig {
  root: string;
  pythonExecutable: string;
  workerScript: string;
  hfHome: string;
  device: string;
  language: string;
  t3Model: string;
}

const DEFAULT_DEVICE = "cuda";
const DEFAULT_LANGUAGE = "en";
const DEFAULT_T3_MODEL = "v3";

function firstNonEmpty(values: Array<string | undefined>): string | undefined {
  for (const value of values) {
    const trimmed = value?.trim();
    if (trimmed) {
      return trimmed;
    }
  }
  return undefined;
}

function resolvePythonExecutable(root: string, env: NodeJS.ProcessEnv): string {
  const fromEnv = firstNonEmpty([env.PASEO_CHATTERBOX_PYTHON]);
  if (fromEnv) {
    return fromEnv;
  }

  if (process.platform === "win32") {
    return path.join(root, ".venv", "Scripts", "python.exe");
  }

  return path.join(root, ".venv", "bin", "python");
}

/**
 * Path a non-Node process can open. Electron serves the daemon from app.asar, which Python
 * cannot read. electron-builder mirrors unpacked files at app.asar.unpacked.
 */
export function workerScriptForExternalProcess(scriptPath: string): string {
  return scriptPath.replace(/\.asar(?=[/\\]|$)/, ".asar.unpacked");
}

export function resolveChatterboxWorkerScript(): string {
  // This module is src/.../chatterbox/config.ts in dev and dist/server/.../chatterbox/config.js
  // when built. Five levels up is packages/server or dist, where the worker script lives.
  const dirnamePath = path.dirname(fileURLToPath(import.meta.url));
  const scriptPath = path.resolve(dirnamePath, "../../../../../scripts/chatterbox-tts-worker.py");
  return workerScriptForExternalProcess(scriptPath);
}

export function resolveChatterboxSpeechConfig(
  env: NodeJS.ProcessEnv,
  workerScript: string,
): ChatterboxSpeechConfig | null {
  const root = firstNonEmpty([env.PASEO_CHATTERBOX_ROOT]);
  if (!root) {
    return null;
  }

  const pythonExecutable = resolvePythonExecutable(root, env);
  const hfHome = firstNonEmpty([env.PASEO_CHATTERBOX_HF_HOME]) ?? path.join(root, "model-cache");

  return {
    root,
    pythonExecutable,
    workerScript,
    hfHome,
    device: firstNonEmpty([env.PASEO_CHATTERBOX_DEVICE]) ?? DEFAULT_DEVICE,
    language: firstNonEmpty([env.PASEO_CHATTERBOX_LANGUAGE]) ?? DEFAULT_LANGUAGE,
    t3Model: firstNonEmpty([env.PASEO_CHATTERBOX_T3_MODEL]) ?? DEFAULT_T3_MODEL,
  };
}
