#!/usr/bin/env python3
"""Chatterbox TTS worker for Paseo — one JSON object per line on stdin/stdout."""

from __future__ import annotations

import base64
import json
import os
import sys
import traceback


def float32_to_pcm16le(samples) -> bytes:
    import numpy as np

    clipped = np.clip(samples, -1.0, 1.0)
    pcm = (clipped * 32767.0).astype("<i2")
    return pcm.tobytes()


def log_gpu_allocated_mb() -> None:
    try:
        import torch

        if not torch.cuda.is_available():
            return
        allocated_mb = int(torch.cuda.memory_allocated() / (1024 * 1024))
        sys.stderr.write(f"[chatterbox-worker] gpu_allocated_mb={allocated_mb}\n")
        sys.stderr.flush()
    except Exception:  # noqa: BLE001
        return


def load_model():
    device = os.environ.get("PASEO_CHATTERBOX_DEVICE", "cuda").strip() or "cuda"

    sys.stderr.write("[chatterbox-worker] phase=loading_model\n")
    sys.stderr.flush()

    from chatterbox.tts import ChatterboxTTS

    model = ChatterboxTTS.from_pretrained(device)
    if device == "cuda":
        import torch

        model.t3.to(dtype=torch.bfloat16)
        if model.conds is not None:
            model.conds.t3 = model.conds.t3.to(dtype=torch.bfloat16)
        sys.stderr.write("[chatterbox-worker] t3_dtype=bfloat16 backend=cudagraphs-manual\n")
        sys.stderr.flush()
    sample_rate = int(model.sr)
    sys.stderr.write(f"[chatterbox-worker] ready sample_rate={sample_rate}\n")
    sys.stderr.flush()
    log_gpu_allocated_mb()
    return model, sample_rate


def _env_float(name: str, default: float) -> float:
    raw = os.environ.get(name)
    if raw is None or not str(raw).strip():
        return default
    try:
        return float(raw)
    except ValueError:
        return default


# Slower / more deliberate defaults than stock Chatterbox (0.5 / 0.5 / 0.8).
DEFAULT_EXAGGERATION = _env_float("PASEO_CHATTERBOX_EXAGGERATION", 0.35)
DEFAULT_CFG_WEIGHT = _env_float("PASEO_CHATTERBOX_CFG_WEIGHT", 0.7)
DEFAULT_TEMPERATURE = _env_float("PASEO_CHATTERBOX_TEMPERATURE", 0.55)


def synthesize(model, text: str, *, exaggeration: float, cfg_weight: float, temperature: float):
    import torch

    audio = model.generate(
        text,
        exaggeration=exaggeration,
        cfg_weight=cfg_weight,
        temperature=temperature,
    )
    if isinstance(audio, torch.Tensor):
        samples = audio.detach().cpu().numpy().astype("float32").reshape(-1)
    else:
        raise RuntimeError("Unexpected Chatterbox generate() output")
    return float32_to_pcm16le(samples)


def emit(message: dict) -> None:
    sys.stdout.write(json.dumps(message, separators=(",", ":")) + "\n")
    sys.stdout.flush()


def main() -> int:
    try:
        model, sample_rate = load_model()
    except Exception as error:  # noqa: BLE001
        emit(
            {
                "type": "fatal",
                "message": str(error),
                "traceback": traceback.format_exc(),
            }
        )
        return 1

    for raw_line in sys.stdin:
        line = raw_line.strip()
        if not line:
            continue

        try:
            message = json.loads(line)
        except json.JSONDecodeError as error:
            emit({"type": "error", "message": f"Invalid JSON: {error}"})
            continue

        message_type = message.get("type")
        request_id = message.get("id")

        if message_type == "shutdown":
            break

        if message_type == "ping":
            emit({"type": "pong", "id": request_id})
            continue

        if message_type != "synthesize":
            emit({"type": "error", "id": request_id, "message": f"Unknown type: {message_type}"})
            continue

        text = (message.get("text") or "").strip()
        if not text:
            emit({"type": "error", "id": request_id, "message": "Cannot synthesize empty text"})
            continue

        try:
            def _message_float(key: str, default: float) -> float:
                value = message.get(key, default)
                try:
                    return float(value)
                except (TypeError, ValueError):
                    return default

            exaggeration = _message_float("exaggeration", DEFAULT_EXAGGERATION)
            cfg_weight = _message_float("cfg_weight", DEFAULT_CFG_WEIGHT)
            temperature = _message_float("temperature", DEFAULT_TEMPERATURE)
            sys.stderr.write(
                "[chatterbox-worker] "
                f"generate exaggeration={exaggeration} cfg_weight={cfg_weight} "
                f"temperature={temperature}\n"
            )
            sys.stderr.flush()
            pcm16 = synthesize(
                model,
                text,
                exaggeration=exaggeration,
                cfg_weight=cfg_weight,
                temperature=temperature,
            )
            emit(
                {
                    "type": "synthesize.result",
                    "id": request_id,
                    "sampleRate": sample_rate,
                    "pcm16_b64": base64.b64encode(pcm16).decode("ascii"),
                }
            )
        except Exception as error:  # noqa: BLE001
            emit(
                {
                    "type": "error",
                    "id": request_id,
                    "message": str(error),
                    "traceback": traceback.format_exc(),
                }
            )

    return 0


if __name__ == "__main__":
    raise SystemExit(main())