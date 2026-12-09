import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

import {
  resolveChatterboxSpeechConfig,
  resolveChatterboxWorkerScript,
  workerScriptForExternalProcess,
} from "./config.js";

const moduleUrl = import.meta.url;

describe("resolveChatterboxWorkerScript", () => {
  it("resolves the chatterbox worker next to server scripts", () => {
    const workerScript = resolveChatterboxWorkerScript();
    expect(workerScript).toMatch(/chatterbox-tts-worker\.py$/);
    expect(path.basename(path.dirname(workerScript))).toBe("scripts");
  });

  it("sends Python to the unpacked script when the module is inside app.asar", () => {
    const packed = path.join(
      "C:",
      "Paseo",
      "resources",
      "app.asar",
      "node_modules",
      "@getpaseo",
      "server",
      "dist",
      "scripts",
      "chatterbox-tts-worker.py",
    );
    expect(workerScriptForExternalProcess(packed)).toBe(
      path.join(
        "C:",
        "Paseo",
        "resources",
        "app.asar.unpacked",
        "node_modules",
        "@getpaseo",
        "server",
        "dist",
        "scripts",
        "chatterbox-tts-worker.py",
      ),
    );
  });
});

describe("resolveChatterboxSpeechConfig", () => {
  it("returns null when PASEO_CHATTERBOX_ROOT is unset", () => {
    const workerScript = resolveChatterboxWorkerScript();
    expect(resolveChatterboxSpeechConfig({}, workerScript)).toBeNull();
  });

  it("resolves defaults from the chatterbox install layout", () => {
    const workerScript = resolveChatterboxWorkerScript();
    const root = path.resolve(path.dirname(fileURLToPath(moduleUrl)), "../../../../../../..");
    const config = resolveChatterboxSpeechConfig(
      {
        PASEO_CHATTERBOX_ROOT: root,
        PASEO_CHATTERBOX_LANGUAGE: "pt",
      },
      workerScript,
    );
    expect(config).not.toBeNull();
    expect(config?.root).toBe(root);
    expect(config?.language).toBe("pt");
    expect(config?.hfHome).toBe(path.join(root, "model-cache"));
    expect(config?.t3Model).toBe("v3");
  });
});
