import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import readline from "node:readline";
import type pino from "pino";

import { emitReadAloudProgress } from "../../../session/speech/read-aloud-progress.js";
import type { ChatterboxSpeechConfig } from "./config.js";

interface ChatterboxWorkerResponse {
  type: string;
  id?: string;
  sampleRate?: number;
  pcm16_b64?: string;
  message?: string;
}

interface PendingRequest {
  resolve: (value: { sampleRate: number; pcm16: Buffer }) => void;
  reject: (error: Error) => void;
  timeout: ReturnType<typeof setTimeout>;
}

const READY_PATTERN = /^\[chatterbox-worker\] ready sample_rate=(\d+)/;
const PHASE_PATTERN = /^\[chatterbox-worker\] phase=(\w+)/;
const GPU_PATTERN = /^\[chatterbox-worker\] gpu_allocated_mb=(\d+)/;
const DEFAULT_REQUEST_TIMEOUT_MS = 120_000;
const MAX_REQUEST_TIMEOUT_MS = 15 * 60_000;
const WORKER_START_TIMEOUT_MS = 300_000;

export class ChatterboxWorkerClient {
  private readonly config: ChatterboxSpeechConfig;
  private readonly logger: pino.Logger;
  private child: ChildProcessWithoutNullStreams | null = null;
  private readonly pending = new Map<string, PendingRequest>();
  private readyPromise: Promise<number> | null = null;
  private synthesisQueue: Promise<void> = Promise.resolve();
  private closed = false;

  constructor(config: ChatterboxSpeechConfig, logger: pino.Logger) {
    this.config = config;
    this.logger = logger.child({ module: "speech", provider: "chatterbox", component: "worker" });
  }

  async synthesize(text: string): Promise<{ sampleRate: number; pcm16: Buffer }> {
    const task = this.synthesisQueue.then(() => this.synthesizeNow(text));
    this.synthesisQueue = task.then(
      () => undefined,
      () => undefined,
    );
    return task;
  }

  getDevice(): string {
    return this.config.device;
  }

  setDevice(device: string): void {
    const normalized = device.trim().toLowerCase() === "cpu" ? "cpu" : "cuda";
    if (this.config.device === normalized) {
      return;
    }
    this.config.device = normalized;
    this.resetWorker();
  }

  shutdown(): void {
    if (this.closed) {
      return;
    }
    this.closed = true;
    for (const pending of this.pending.values()) {
      clearTimeout(pending.timeout);
      pending.reject(new Error("Chatterbox worker shut down"));
    }
    this.pending.clear();
    if (this.child && !this.child.killed) {
      try {
        this.child.stdin.write(`${JSON.stringify({ type: "shutdown" })}\n`);
      } catch {
        // ignore
      }
      this.child.kill();
    }
    this.child = null;
  }

  private resetWorker(): void {
    for (const pending of this.pending.values()) {
      clearTimeout(pending.timeout);
      pending.reject(new Error("Chatterbox worker restarted for device change"));
    }
    this.pending.clear();
    if (this.child && !this.child.killed) {
      try {
        this.child.stdin.write(`${JSON.stringify({ type: "shutdown" })}\n`);
      } catch {
        // ignore
      }
      this.child.kill();
    }
    this.child = null;
    this.readyPromise = null;
  }

  private async synthesizeNow(text: string): Promise<{ sampleRate: number; pcm16: Buffer }> {
    if (this.closed) {
      throw new Error("Chatterbox worker is closed");
    }
    if (!this.child) {
      emitReadAloudProgress("loading_worker", {
        message: "Starting Chatterbox worker and loading model (first run can take several minutes)…",
      });
    }
    await this.ensureReady();
    const requestId = randomUUID();
    const child = this.child;
    if (!child) {
      throw new Error("Chatterbox worker is not running");
    }

    const timeoutMs = Math.min(
      MAX_REQUEST_TIMEOUT_MS,
      Math.max(DEFAULT_REQUEST_TIMEOUT_MS, text.length * 250),
    );
    return new Promise<{ sampleRate: number; pcm16: Buffer }>((resolve, reject) => {
      const timeout = setTimeout(() => {
        this.pending.delete(requestId);
        reject(new Error(`Chatterbox synthesize timed out after ${timeoutMs}ms`));
      }, timeoutMs);

      this.pending.set(requestId, {
        resolve,
        reject,
        timeout,
      });

      const payload = JSON.stringify({
        type: "synthesize",
        id: requestId,
        text,
        language: this.config.language,
      });
      child.stdin.write(`${payload}\n`, (error) => {
        if (error) {
          clearTimeout(timeout);
          this.pending.delete(requestId);
          reject(error);
        }
      });
    });
  }

  private async ensureReady(): Promise<number> {
    if (this.readyPromise) {
      return this.readyPromise;
    }
    this.readyPromise = this.spawnWorker();
    return this.readyPromise;
  }

  private async spawnWorker(): Promise<number> {
    const child = spawn(this.config.pythonExecutable, [this.config.workerScript], {
      cwd: this.config.root,
      env: {
        ...process.env,
        HF_HOME: this.config.hfHome,
        PASEO_CHATTERBOX_DEVICE: this.config.device,
        PASEO_CHATTERBOX_LANGUAGE: this.config.language,
        PASEO_CHATTERBOX_T3_MODEL: this.config.t3Model,
      },
      stdio: ["pipe", "pipe", "pipe"],
    });

    this.child = child;

    const stdoutReader = readline.createInterface({ input: child.stdout });
    stdoutReader.on("line", (line) => {
      this.handleWorkerLine(line);
    });

    child.stderr.on("data", (chunk: Buffer) => {
      const text = chunk.toString("utf8").trim();
      if (!text) {
        return;
      }
      for (const part of text.split(/\r?\n/)) {
        const trimmed = part.trim();
        if (!trimmed) {
          continue;
        }
        const readyMatch = READY_PATTERN.exec(trimmed);
        if (readyMatch) {
          continue;
        }
        const phaseMatch = PHASE_PATTERN.exec(trimmed);
        if (phaseMatch) {
          const phaseName = phaseMatch[1];
          if (phaseName === "loading_model") {
            emitReadAloudProgress("loading_worker", {
              message: "Loading Chatterbox model onto GPU…",
            });
          }
          continue;
        }
        const gpuMatch = GPU_PATTERN.exec(trimmed);
        if (gpuMatch) {
          emitReadAloudProgress("worker_ready", {
            message: `Chatterbox model loaded (${gpuMatch[1]} MB GPU allocated).`,
            gpuAllocatedMb: Number.parseInt(gpuMatch[1] ?? "", 10),
          });
          continue;
        }
        this.logger.warn({ stderr: trimmed }, "Chatterbox worker stderr");
      }
    });

    child.on("close", (code) => {
      if (!this.closed) {
        this.failPending(new Error(`Chatterbox worker exited (${code ?? "unknown"})`));
      }
      this.child = null;
      this.readyPromise = null;
    });

    const sampleRate = await Promise.race<number | null>([
      new Promise<number | null>((resolve) => {
        const onData = (chunk: Buffer) => {
          for (const part of chunk.toString("utf8").split(/\r?\n/)) {
            const match = READY_PATTERN.exec(part.trim());
            if (match) {
              child.stderr.off("data", onData);
              resolve(Number.parseInt(match[1] ?? "", 10));
              return;
            }
          }
        };
        child.stderr.on("data", onData);
      }),
      (async () => {
        const [code] = await once(child, "close");
        throw new Error(`Chatterbox worker exited before ready (${code ?? "unknown"})`);
      })(),
      new Promise<null>((_, reject) => {
        setTimeout(() => {
          reject(
            new Error(`Chatterbox worker did not become ready within ${WORKER_START_TIMEOUT_MS}ms`),
          );
        }, WORKER_START_TIMEOUT_MS);
      }),
    ]);

    if (!sampleRate || !Number.isFinite(sampleRate) || sampleRate <= 0) {
      throw new Error("Chatterbox worker reported an invalid sample rate");
    }

    this.logger.info(
      {
        root: this.config.root,
        python: this.config.pythonExecutable,
        sampleRate,
        device: this.config.device,
      },
      "Chatterbox TTS worker ready",
    );

    emitReadAloudProgress("worker_ready", {
      message: `Chatterbox worker ready (sample rate ${sampleRate} Hz).`,
    });

    return sampleRate;
  }

  private handleWorkerLine(line: string): void {
    let message: ChatterboxWorkerResponse;
    try {
      message = JSON.parse(line) as ChatterboxWorkerResponse;
    } catch {
      this.logger.warn({ line }, "Ignoring non-JSON chatterbox worker output");
      return;
    }

    const requestId = message.id;
    if (!requestId) {
      return;
    }

    const pending = this.pending.get(requestId);
    if (!pending) {
      return;
    }

    if (message.type === "synthesize.result") {
      const sampleRate = message.sampleRate;
      const encoded = message.pcm16_b64;
      if (!sampleRate || !encoded) {
        clearTimeout(pending.timeout);
        this.pending.delete(requestId);
        pending.reject(new Error("Chatterbox worker returned an incomplete synthesis result"));
        return;
      }
      clearTimeout(pending.timeout);
      this.pending.delete(requestId);
      pending.resolve({
        sampleRate,
        pcm16: Buffer.from(encoded, "base64"),
      });
      return;
    }

    if (message.type === "error") {
      clearTimeout(pending.timeout);
      this.pending.delete(requestId);
      pending.reject(new Error(message.message ?? "Chatterbox synthesis failed"));
    }
  }

  private failPending(error: Error): void {
    for (const pending of this.pending.values()) {
      clearTimeout(pending.timeout);
      pending.reject(error);
    }
    this.pending.clear();
  }
}
