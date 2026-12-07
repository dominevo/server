#!/usr/bin/env python3
"""SigLIP2 B/16-224 vision: does the ONNX build embed like the OpenVINO build?

A catalog format is added only after this check passes (planning#996): the
hosted fp32 ONNX (`clip/siglip2/onnx/dominevo-siglip2-b16-224-vision.onnx`) and
the shipped fp16 OpenVINO IR (`clip/siglip2/openvino/...vision.xml`) must give
the same embedding for the same pixels, cosine >= 0.99 on EVERY image of a
fixed set. Both graphs bake `2x - 1` in, so the input is RGB in [0, 1], NCHW
(ONNX) — the pool feeds OpenVINO u8 NHWC through a /255 preprocessor, mirrored
here exactly (`build-siglip2-model.py::_verify`).

Needs: onnxruntime, openvino, pillow, numpy (no torch).

    python3 scripts/eval/siglip2-onnx-parity.py --cache DIR (--images DIR | --clip VIDEO)

The set must be REAL images (--images DIR, or --clip VIDEO for one frame every
N seconds, e.g. the public dominevo-bench-v1 clip). Synthetic smooth gradients
are deliberately not used: fp16 OpenVINO drifts to cos ~0.978 on them while real
frames sit at >= 0.993. Exit 0 = parity, 1 = below the floor.
"""

from __future__ import annotations

import argparse
import subprocess
import sys
import urllib.request
from pathlib import Path

import numpy as np
from PIL import Image

HF = "https://huggingface.co/Dominevo/dominevo-models/resolve/main/clip/siglip2"
FILES = {
    "onnx": "onnx/dominevo-siglip2-b16-224-vision.onnx",
    "xml": "openvino/dominevo-siglip2-b16-224-vision.xml",
    "bin": "openvino/dominevo-siglip2-b16-224-vision.bin",
}
IMGSZ = 224
MIN_COS = 0.99


def fetch(rel: str, cache: Path) -> Path:
    out = cache / rel
    if out.exists() and out.stat().st_size > 0:
        return out
    out.parent.mkdir(parents=True, exist_ok=True)
    tmp = out.with_suffix(out.suffix + ".part")
    urllib.request.urlretrieve(f"{HF}/{rel}", tmp)
    tmp.rename(out)
    return out


def clip_frames(clip: Path, every_s: int, work: Path) -> Path:
    """One frame every `every_s` seconds of a video, scaled to 640x360 like the bench frames."""
    work.mkdir(parents=True, exist_ok=True)
    subprocess.run(
        ["ffmpeg", "-v", "error", "-y", "-i", str(clip), "-vf", f"fps=1/{every_s},scale=640:360",
         str(work / "f%03d.jpg")],
        check=True,
    )
    return work


def real_set(directory: Path) -> list[Image.Image]:
    paths = sorted(p for p in directory.iterdir() if p.suffix.lower() in {".jpg", ".jpeg", ".png"})
    out: list[Image.Image] = []
    for p in paths:
        try:
            out.append(Image.open(p).convert("RGB"))
        except OSError:
            print(f"skipping unreadable image {p.name}", file=sys.stderr)
    return out


def l2(v: np.ndarray) -> np.ndarray:
    v = v.reshape(-1).astype(np.float64)
    return v / np.linalg.norm(v)


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--cache", type=Path, required=True)
    src = ap.add_mutually_exclusive_group(required=True)
    src.add_argument("--images", type=Path, help="a directory of real photos / camera frames")
    src.add_argument("--clip", type=Path, help="a video; one frame every --every seconds is used")
    ap.add_argument("--every", type=int, default=5)
    args = ap.parse_args()

    import onnxruntime as ort
    import openvino as ov
    from openvino import Layout, Type
    from openvino.preprocess import PrePostProcessor

    paths = {k: fetch(rel, args.cache) for k, rel in FILES.items()}
    sess = ort.InferenceSession(str(paths["onnx"]), providers=["CPUExecutionProvider"])
    core = ov.Core()
    model = core.read_model(str(paths["xml"]))
    ppp = PrePostProcessor(model)
    ppp.input().tensor().set_element_type(Type.u8).set_layout(Layout("NHWC"))
    ppp.input().model().set_layout(Layout("NCHW"))
    ppp.input().preprocess().convert_element_type(Type.f32).scale([255.0, 255.0, 255.0])
    ov_vis = core.compile_model(ppp.build(), "CPU")

    folder = args.images if args.images else clip_frames(args.clip, args.every, args.cache / "frames")
    images = real_set(folder)
    if not images:
        print("no images", file=sys.stderr)
        return 1
    coses: list[float] = []
    for im in images:
        u8 = np.asarray(im.convert("RGB").resize((IMGSZ, IMGSZ), Image.BILINEAR), np.uint8)
        x = (u8.astype(np.float32) / 255.0).transpose(2, 0, 1)[None]
        a = l2(sess.run(None, {"image": x})[0])
        b = l2(ov_vis(u8[None])[0])
        coses.append(float(a @ b))
    for i, c in enumerate(coses):
        print(f"  image {i:02d} cos={c:.6f}")
    worst = min(coses)
    print(f"images={len(coses)} min_cos={worst:.6f} mean_cos={sum(coses) / len(coses):.6f}")
    print("PARITY OK" if worst >= MIN_COS else f"PARITY FAILED (< {MIN_COS})")
    return 0 if worst >= MIN_COS else 1


if __name__ == "__main__":
    sys.exit(main())
