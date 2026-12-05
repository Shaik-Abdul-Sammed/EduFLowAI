#!/usr/bin/env python3
"""Download open-source OpenCV Zoo YuNet + SFace ONNX weights for classroom CV attendance."""

import os
import urllib.request

MODELS = {
    "face_detection_yunet_2023mar.onnx": (
        "https://github.com/opencv/opencv_zoo/raw/main/models/"
        "face_detection_yunet/face_detection_yunet_2023mar.onnx"
    ),
    "face_recognition_sface_2021dec.onnx": (
        "https://github.com/opencv/opencv_zoo/raw/main/models/"
        "face_recognition_sface/face_recognition_sface_2021dec.onnx"
    ),
}


def main():
    base_dir = os.path.abspath(
        os.path.join(os.path.dirname(__file__), "..", "models", "cv")
    )
    os.makedirs(base_dir, exist_ok=True)
    for filename, url in MODELS.items():
        dst = os.path.join(base_dir, filename)
        if os.path.exists(dst) and os.path.getsize(dst) > 10000:
            print(f"[ok] {filename} already present ({os.path.getsize(dst)} bytes)")
            continue
        print(f"[downloading] {filename} -> {dst}")
        urllib.request.urlretrieve(url, dst)
        print(f"[ok] downloaded {filename} ({os.path.getsize(dst)} bytes)")


if __name__ == "__main__":
    main()
