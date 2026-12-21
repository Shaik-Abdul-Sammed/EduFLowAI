#!/usr/bin/env python3
"""Download and verify open-source OpenCV Zoo YuNet + SFace ONNX weights for classroom CV attendance."""

import hashlib
import os
import urllib.request

MODELS = {
    "face_detection_yunet_2023mar.onnx": {
        "url": (
            "https://github.com/opencv/opencv_zoo/raw/main/models/"
            "face_detection_yunet/face_detection_yunet_2023mar.onnx"
        ),
        "sha256": "8f2383e4dd3cfbb4553ea8718107fc0423210dc964f9f4280604804ed2552fa4",
    },
    "face_recognition_sface_2021dec.onnx": {
        "url": (
            "https://github.com/opencv/opencv_zoo/raw/main/models/"
            "face_recognition_sface/face_recognition_sface_2021dec.onnx"
        ),
        "sha256": "0ba9fbfa01b5270c96627c4ef784da859931e02f04419c829e83484087c34e79",
    },
}


def file_sha256(path: str) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(65536), b""):
            h.update(chunk)
    return h.hexdigest()


def main():
    base_dir = os.path.abspath(
        os.path.join(os.path.dirname(__file__), "..", "models", "cv")
    )
    os.makedirs(base_dir, exist_ok=True)
    for filename, meta in MODELS.items():
        dst = os.path.join(base_dir, filename)
        expected = meta["sha256"]
        if os.path.exists(dst) and os.path.getsize(dst) > 10000:
            actual = file_sha256(dst)
            if actual == expected:
                print(f"[ok] {filename} verified (sha256={actual[:12]}...)")
                continue
            print(f"[warn] {filename} checksum mismatch ({actual[:12]} != {expected[:12]}), re-downloading...")
        print(f"[downloading] {filename} -> {dst}")
        urllib.request.urlretrieve(meta["url"], dst)
        actual = file_sha256(dst)
        if actual != expected:
            os.remove(dst)
            raise RuntimeError(f"Checksum verification failed for {filename}: expected {expected}, got {actual}")
        print(f"[ok] downloaded and verified {filename} (sha256={actual[:12]}...)")


if __name__ == "__main__":
    main()
