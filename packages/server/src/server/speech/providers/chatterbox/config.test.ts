import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

import { resolveChatterboxSpeechConfig, resolveChatterboxWorkerScript } from "./config.js";

const moduleUrl = import.meta.url;

describe("resolveChatterboxWorkerScript", () => {
  it("resolves the chatterbox worker next to server scripts", () => {
    const workerScript = resolveChatterboxWorkerScript(moduleUrl);
    expect(workerScript).toMatch(/chatterbox-tts-worker\.py$/);
    expect(path.basename(path.dirname(workerScript))).toBe("scripts");
  });
});

describe("resolveChatterboxSpeechConfig", () => {
  it("returns null when PASEO_CHATTERBOX_ROOT is unset", () => {
    const workerScript = resolveChatterboxWorkerScript(moduleUrl);
    expect(resolveChatterboxSpeechConfig({}, workerScript)).toBeNull();
  });

  it("resolves defaults from the chatterbox install layout", () => {
    const workerScript = resolveChatterboxWorkerScript(moduleUrl);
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
