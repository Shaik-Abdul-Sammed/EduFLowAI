#!/usr/bin/env python3
"""
Classroom Computer-Vision Attendance Matcher (OpenCV YuNet + SFace + Hungarian 1-to-1).

Reads JSON payload from stdin:
{
  "classroomImage": "data:image/...;base64,...",
  "roster": [{ "id", "roll", "name", "section", "photoUrl", "dpdpConsent" }],
  "institutionGallery": [{ "id", "roll", "name", "section", "photoUrl", "dpdpConsent" }],
  "targetSection": "CSE-6A",
  "cosineThreshold": 0.363,
  "marginThreshold": 0.03
}

Outputs JSON to stdout with matched roster entries, absent students,
non-class person alerts (wrong-section student or unregistered visitor),
bounding boxes, similarity scores, sharpness metrics, and consent exclusions.
"""

import base64
import json
import os
import sys
import time
import urllib.request
import numpy as np
import cv2
from scipy.optimize import linear_sum_assignment


MODEL_DIR = os.path.abspath(
    os.path.join(os.path.dirname(__file__), "..", "..", "models", "cv")
)
YUNET_PATH = os.path.join(MODEL_DIR, "face_detection_yunet_2023mar.onnx")
SFACE_PATH = os.path.join(MODEL_DIR, "face_recognition_sface_2021dec.onnx")

MAX_IMAGE_BYTES = 8 * 1024 * 1024
MAX_DIM = 2400


def decode_image(source: str):
    """Decode base64 data URL or HTTP(S)/local image safely into BGR numpy array."""
    if not source or not isinstance(source, str):
        return None, "Empty image payload"
    src = source.strip()
    lower = src.lower()
    if "<svg" in lower or lower.startswith("javascript:") or lower.startswith("data:text"):
        return None, "Unsupported or unsafe image URI"

    raw_bytes = None
    if lower.startswith("data:image/"):
        if ";base64," not in src:
            return None, "Data URL must be base64-encoded"
        _, b64 = src.split(";base64,", 1)
        try:
            raw_bytes = base64.b64decode(b64, validate=True)
        except Exception:
            return None, "Corrupt base64 image payload"
    elif lower.startswith("http://") or lower.startswith("https://"):
        try:
            req = urllib.request.Request(src, headers={"User-Agent": "EduFlow-CV/1.0"})
            with urllib.request.urlopen(req, timeout=5) as resp:
                raw_bytes = resp.read(MAX_IMAGE_BYTES + 1)
        except Exception as exc:
            return None, f"Failed to fetch reference image URL: {exc}"
    elif os.path.isfile(src):
        with open(src, "rb") as fh:
            raw_bytes = fh.read(MAX_IMAGE_BYTES + 1)
    elif src.startswith("/uploads/") or src.startswith("/assets/"):
        backend_root = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
        repo_root = os.path.abspath(os.path.join(backend_root, ".."))
        rel = src.lstrip("/")
        candidates = [
            (backend_root, os.path.join(backend_root, rel)),
            (os.path.join(repo_root, "eduflow-core", "web", "public"), os.path.join(repo_root, "eduflow-core", "web", "public", rel)),
        ]
        for root_dir, cand in candidates:
            real_root = os.path.realpath(root_dir)
            real_cand = os.path.realpath(cand)
            if (real_cand.startswith(real_root + os.sep)) and os.path.isfile(real_cand):
                with open(real_cand, "rb") as fh:
                    raw_bytes = fh.read(MAX_IMAGE_BYTES + 1)
                break
        if raw_bytes is None:
            return None, "Local image asset not found"
    else:
        return None, "Unsupported image source"

    if not raw_bytes or len(raw_bytes) > MAX_IMAGE_BYTES:
        return None, "Image exceeds 6 MB size limit or is empty"

    arr = np.frombuffer(raw_bytes, dtype=np.uint8)
    img = cv2.imdecode(arr, cv2.IMREAD_COLOR)
    if img is None or img.size == 0:
        return None, "Unable to decode valid PNG/JPEG/WEBP image"
    return img, None


def resize_for_inference(img: np.ndarray, max_dim: int = MAX_DIM):
    h, w = img.shape[:2]
    scale = 1.0
    if max(h, w) > max_dim:
        scale = max_dim / float(max(h, w))
        resized = cv2.resize(
            img,
            (max(1, int(round(w * scale))), max(1, int(round(h * scale)))),
            interpolation=cv2.INTER_AREA,
        )
        return resized, scale
    return img, scale


def box_iou(a, b):
    x1 = max(a[0], b[0])
    y1 = max(a[1], b[1])
    x2 = min(a[0] + a[2], b[0] + b[2])
    y2 = min(a[1] + a[3], b[1] + b[3])
    inter = max(0.0, x2 - x1) * max(0.0, y2 - y1)
    union = max(1e-6, a[2] * a[3] + b[2] * b[3] - inter)
    return inter / union


def box_iomin(a, b):
    """Intersection divided by smaller box area to catch clipped cross-tile duplicate boxes."""
    x1 = max(a[0], b[0])
    y1 = max(a[1], b[1])
    x2 = min(a[0] + a[2], b[0] + b[2])
    y2 = min(a[1] + a[3], b[1] + b[3])
    inter = max(0.0, x2 - x1) * max(0.0, y2 - y1)
    min_area = max(1e-6, min(a[2] * a[3], b[2] * b[3]))
    return inter / min_area


def center_inside_duplicate(cand, prev):
    """True when cand's center falls inside prev and overlap ratio >= 0.58 (cross-tile crop duplication)."""
    cx = cand[0] + cand[2] * 0.5
    cy = cand[1] + cand[3] * 0.5
    inside = (prev[0] <= cx <= prev[0] + prev[2]) and (prev[1] <= cy <= prev[1] + prev[3])
    return inside and box_iomin(cand, prev) >= 0.58


def detect_faces_multiscale(detector, bgr_img: np.ndarray):
    """Run YuNet on full image plus tiled 2x2 scan for wide classroom photos, then NMS-merge."""
    h, w = bgr_img.shape[:2]
    all_faces = []

    detector.setInputSize((w, h))
    _, faces = detector.detect(bgr_img)
    if faces is not None:
        for row in faces:
            all_faces.append(row.copy())

    # Tiled high-density scan helps detect small rear-bench faces on wide classroom & 640x480 webcam frames
    if w >= 640 and h >= 480:
        cols = 3 if w >= 1400 else 2
        rows = 2
        pad_x, pad_y = int(w * 0.08), int(h * 0.08)
        tile_w, tile_h = w // cols, h // rows
        tiles = []
        for r in range(rows):
            for c in range(cols):
                tx1 = max(0, c * tile_w - pad_x)
                ty1 = max(0, r * tile_h - pad_y)
                tx2 = min(w, (c + 1) * tile_w + pad_x)
                ty2 = min(h, (r + 1) * tile_h + pad_y)
                tiles.append((tx1, ty1, tx2, ty2))
        for tx1, ty1, tx2, ty2 in tiles:
            crop = bgr_img[ty1:ty2, tx1:tx2]
            ch, cw = crop.shape[:2]
            if ch < 80 or cw < 80:
                continue
            detector.setInputSize((cw, ch))
            _, sub_faces = detector.detect(crop)
            if sub_faces is None:
                continue
            for row in sub_faces:
                mapped = row.copy()
                mapped[0] += tx1
                mapped[1] += ty1
                for idx in range(4, 14, 2):
                    mapped[idx] += tx1
                    mapped[idx + 1] += ty1
                all_faces.append(mapped)

    if not all_faces:
        return []

    # Sort descending by confidence and suppress overlapping detections (IoU or cross-tile clipped IoMin)
    all_faces.sort(key=lambda r: float(r[-1]), reverse=True)
    kept = []
    for cand in all_faces:
        if all(
            box_iou(cand[:4], prev[:4]) < 0.40
            and box_iomin(cand[:4], prev[:4]) < 0.70
            and not center_inside_duplicate(cand[:4], prev[:4])
            for prev in kept
        ):
            kept.append(cand)
    return kept


def encode_face_crop(img: np.ndarray, face_row) -> tuple[str, float]:
    h, w = img.shape[:2]
    x, y, bw, bh = [int(round(v)) for v in face_row[:4]]
    pad_x = int(bw * 0.15)
    pad_y = int(bh * 0.15)
    x1 = max(0, x - pad_x)
    y1 = max(0, y - pad_y)
    x2 = min(w, x + bw + pad_x)
    y2 = min(h, y + bh + pad_y)
    crop = img[y1:y2, x1:x2]
    if crop.size == 0:
        return "", 0.0
    gray = cv2.cvtColor(crop, cv2.COLOR_BGR2GRAY)
    # Normalize crop scale to 112x112 so smooth high-res closeup portraits are not penalized as blurry
    norm_gray = cv2.resize(gray, (112, 112), interpolation=cv2.INTER_AREA)
    blur_score = float(cv2.Laplacian(norm_gray, cv2.CV_64F).var())
    thumb = cv2.resize(crop, (96, 96), interpolation=cv2.INTER_AREA)
    ok, buf = cv2.imencode(".jpg", thumb, [int(cv2.IMWRITE_JPEG_QUALITY), 82])
    b64 = base64.b64encode(buf.tobytes()).decode("ascii") if ok else ""
    return (f"data:image/jpeg;base64,{b64}" if b64 else ""), blur_score


def extract_reference_embedding(detector, recognizer, photo_source: str):
    img, err = decode_image(photo_source)
    if img is None:
        return None, err
    resized, _ = resize_for_inference(img, max_dim=800)
    rh, rw = resized.shape[:2]
    detector.setInputSize((rw, rh))
    _, faces = detector.detect(resized)
    if faces is None or len(faces) == 0:
        return None, "No face detected in student profile photo"
    best = max(faces, key=lambda f: float(f[2] * f[3] * f[-1]))
    aligned = recognizer.alignCrop(resized, best)
    feat = recognizer.feature(aligned)
    return feat, None


def run_matching(payload: dict) -> dict:
    started = time.perf_counter()

    if not os.path.exists(YUNET_PATH) or not os.path.exists(SFACE_PATH):
        return {
            "success": False,
            "error": "CV model weights missing in eduflow-backend/models/cv. Run setup-cv-models.py.",
        }

    classroom_img_raw = payload.get("classroomImage", "")
    roster = payload.get("roster") or []
    institution_gallery = payload.get("institutionGallery") or []
    target_section = str(payload.get("targetSection") or "CSE-6A")
    cosine_threshold = float(payload.get("cosineThreshold") or 0.363)
    margin_threshold = float(payload.get("marginThreshold") or 0.03)

    classroom_img, img_err = decode_image(classroom_img_raw)
    if classroom_img is None:
        return {"success": False, "error": img_err or "Invalid classroom image"}

    detector = cv2.FaceDetectorYN.create(YUNET_PATH, "", (320, 320), 0.50, 0.35, 300)
    recognizer = cv2.FaceRecognizerSF.create(SFACE_PATH, "")

    orig_h, orig_w = classroom_img.shape[:2]

    work_img, scale = resize_for_inference(classroom_img, MAX_DIM)
    detected_rows = detect_faces_multiscale(detector, work_img)

    # Extract 128-D aligned SFace embeddings for every classroom face
    detected_faces = []
    blurry_count = 0
    for idx, row in enumerate(detected_rows):
        aligned = recognizer.alignCrop(work_img, row)
        feat = recognizer.feature(aligned)
        crop_url, blur_score = encode_face_crop(work_img, row)
        is_blurry = blur_score < 18.0
        if is_blurry:
            blurry_count += 1
        inv = 1.0 / scale
        detected_faces.append(
            {
                "faceIndex": idx,
                "feature": feat,
                "confidence": round(float(row[-1]), 4),
                "blurScore": round(blur_score, 2),
                "isBlurry": is_blurry,
                "cropDataUrl": crop_url,
                "box": {
                    "x": int(round(row[0] * inv)),
                    "y": int(round(row[1] * inv)),
                    "w": int(round(row[2] * inv)),
                    "h": int(round(row[3] * inv)),
                },
            }
        )

    # Separate roster by DPDP consent & photo availability
    eligible_roster = []
    consent_excluded = []
    no_photo_roster = []
    roster_rolls = set()

    for st in roster:
        roll = str(st.get("roll") or st.get("rollNumber") or "").strip()
        if roll:
            roster_rolls.add(roll.lower())
        if st.get("dpdpConsent") is False:
            consent_excluded.append(st)
            continue
        photo_src = st.get("photoUrl") or ""
        if not photo_src:
            no_photo_roster.append({**st, "reason": "No reference ID photo enrolled"})
            continue
        ref_feat, ref_err = extract_reference_embedding(detector, recognizer, photo_src)
        if ref_feat is None:
            no_photo_roster.append({**st, "reason": ref_err or "No face found in reference photo"})
            continue
        eligible_roster.append({**st, "roll": roll, "feature": ref_feat})

    matched_face_indices = set()
    matched_students = []
    absent_students = []

    # Hungarian optimal 1-to-1 assignment (classroom faces <-> eligible roster)
    if detected_faces and eligible_roster:
        n_faces = len(detected_faces)
        n_roster = len(eligible_roster)
        sim_matrix = np.zeros((n_faces, n_roster), dtype=np.float64)
        for fi, face in enumerate(detected_faces):
            for ri, st in enumerate(eligible_roster):
                sim_matrix[fi, ri] = recognizer.match(
                    face["feature"], st["feature"], cv2.FaceRecognizerSF_FR_COSINE
                )

        row_ind, col_ind = linear_sum_assignment(-sim_matrix)
        matched_roster_indices = set()

        for fi, ri in zip(row_ind, col_ind):
            score = float(sim_matrix[fi, ri])
            # Check margin over second-best candidate student for ambiguity safety
            if n_roster > 1:
                sorted_scores = np.sort(sim_matrix[fi, :])[::-1]
                margin = float(sorted_scores[0] - sorted_scores[1])
            else:
                margin = 1.0

            if score >= cosine_threshold and (margin >= margin_threshold or score >= cosine_threshold + 0.12):
                matched_face_indices.add(int(fi))
                matched_roster_indices.add(int(ri))
                st = eligible_roster[ri]
                face = detected_faces[fi]
                matched_students.append(
                    {
                        "studentId": st.get("id") or st["roll"],
                        "rollNumber": st["roll"],
                        "name": st.get("name") or "Student",
                        "section": st.get("section") or target_section,
                        "status": "PRESENT",
                        "source": "CV_CLASSROOM_SCAN",
                        "matchConfidence": round(score, 4),
                        "detectorConfidence": face["confidence"],
                        "needsReview": bool(face["isBlurry"] or margin < 0.05),
                        "faceBox": face["box"],
                    }
                )

        for ri, st in enumerate(eligible_roster):
            if ri not in matched_roster_indices:
                absent_students.append(
                    {
                        "studentId": st.get("id") or st["roll"],
                        "rollNumber": st["roll"],
                        "name": st.get("name") or "Student",
                        "section": st.get("section") or target_section,
                        "status": "ABSENT",
                        "source": "CV_CLASSROOM_SCAN",
                        "matchConfidence": 0.0,
                        "needsReview": False,
                        "faceBox": None,
                    }
                )
    else:
        for st in eligible_roster:
            absent_students.append(
                {
                    "studentId": st.get("id") or st["roll"],
                    "rollNumber": st["roll"],
                    "name": st.get("name") or "Student",
                    "section": st.get("section") or target_section,
                    "status": "ABSENT",
                    "source": "CV_CLASSROOM_SCAN",
                    "matchConfidence": 0.0,
                    "needsReview": False,
                    "faceBox": None,
                }
            )

    # Students opted out of DPDP CV scanning or without photo stay manual-only ABSENT
    for st in consent_excluded:
        roll = str(st.get("roll") or st.get("rollNumber") or "").strip()
        absent_students.append(
            {
                "studentId": st.get("id") or roll,
                "rollNumber": roll,
                "name": st.get("name") or "Student",
                "section": st.get("section") or target_section,
                "status": "ABSENT",
                "source": "DPDP_CONSENT_EXCLUDED",
                "consentExcluded": True,
                "matchConfidence": 0.0,
                "needsReview": False,
                "faceBox": None,
            }
        )

    for st in no_photo_roster:
        roll = str(st.get("roll") or st.get("rollNumber") or "").strip()
        absent_students.append(
            {
                "studentId": st.get("id") or roll,
                "rollNumber": roll,
                "name": st.get("name") or "Student",
                "section": st.get("section") or target_section,
                "status": "ABSENT",
                "source": "NO_ENROLLED_PHOTO",
                "note": st.get("reason"),
                "matchConfidence": 0.0,
                "needsReview": False,
                "faceBox": None,
            }
        )

    # Pre-encode other-section gallery embeddings to distinguish wrong-class student vs unknown outsider
    other_gallery = []
    for gst in institution_gallery:
        g_roll = str(gst.get("roll") or gst.get("rollNumber") or "").strip()
        if not g_roll or g_roll.lower() in roster_rolls or gst.get("dpdpConsent") is False:
            continue
        g_photo = gst.get("photoUrl") or ""
        if not g_photo:
            continue
        g_feat, _ = extract_reference_embedding(detector, recognizer, g_photo)
        if g_feat is not None:
            other_gallery.append({**gst, "roll": g_roll, "feature": g_feat})

    # Inspect every unmatched face in classroom -> Non-Class Faculty Alert
    non_class_alerts = []
    for face in detected_faces:
        if face["faceIndex"] in matched_face_indices:
            continue

        best_other = None
        best_other_sim = -1.0
        for gst in other_gallery:
            sim = float(
                recognizer.match(face["feature"], gst["feature"], cv2.FaceRecognizerSF_FR_COSINE)
            )
            if sim > best_other_sim:
                best_other_sim = sim
                best_other = gst

        if best_other is not None and best_other_sim >= max(cosine_threshold, 0.38):
            alert = {
                "classification": "WRONG_CLASS_STUDENT",
                "alertLevel": "WARNING",
                "belongsToClass": False,
                "message": (
                    f"Student {best_other.get('name')} ({best_other['roll']}) belongs to "
                    f"{best_other.get('section', 'another section')}, not {target_section}."
                ),
                "matchedRoll": best_other["roll"],
                "matchedName": best_other.get("name"),
                "matchedSection": best_other.get("section"),
                "similarity": round(best_other_sim, 4),
                "faceBox": face["box"],
                "cropDataUrl": face["cropDataUrl"],
                "isBlurry": face["isBlurry"],
            }
        else:
            max_roster_sim = 0.0
            for st in eligible_roster:
                sim = float(
                    recognizer.match(face["feature"], st["feature"], cv2.FaceRecognizerSF_FR_COSINE)
                )
                max_roster_sim = max(max_roster_sim, sim)
            alert = {
                "classification": "UNREGISTERED_PERSON",
                "alertLevel": "HIGH",
                "belongsToClass": False,
                "message": (
                    f"Unrecognized person detected in {target_section} classroom photo "
                    "(not matched to any enrolled student profile)."
                ),
                "matchedRoll": None,
                "matchedName": None,
                "matchedSection": None,
                "similarity": round(max(0.0, max_roster_sim, best_other_sim), 4),
                "faceBox": face["box"],
                "cropDataUrl": face["cropDataUrl"],
                "isBlurry": face["isBlurry"],
            }
        non_class_alerts.append(alert)

    diagnostic_reasons = []
    if len(detected_faces) == 0:
        diagnostic_reasons.append(
            f"No human face detected by YuNet in uploaded frame ({orig_w}x{orig_h}px). Ensure faces are unobstructed, well-lit, and framed after camera stream loads."
        )
    if len(eligible_roster) == 0:
        if len(consent_excluded) > 0 and len(no_photo_roster) == 0:
            diagnostic_reasons.append(
                f"All {len(consent_excluded)} student(s) in {target_section} have opted out of DPDP biometric scanning."
            )
        elif len(no_photo_roster) > 0:
            diagnostic_reasons.append(
                f"No reference ID portraits enrolled for {target_section} ({len(no_photo_roster)} roster student(s) missing usable face photo)."
            )
        else:
            diagnostic_reasons.append(
                f"Section {target_section} has 0 enrolled students with reference portraits. Save student ID photos in Student Roster or Student Profile first."
            )
    elif len(detected_faces) > 0 and len(matched_students) == 0:
        wrong_sec = [a for a in non_class_alerts if a.get("classification") == "WRONG_CLASS_STUDENT"]
        if wrong_sec:
            names = ", ".join(f"{a.get('matchedName')} ({a.get('matchedRoll')}, {a.get('matchedSection')})" for a in wrong_sec[:3])
            diagnostic_reasons.append(
                f"Face detected, but matched student(s) enrolled in a different section: {names}. Switch section or approve enrollment for {target_section}."
            )
        else:
            top_sim = max([a.get("similarity", 0.0) for a in non_class_alerts] or [0.0])
            diagnostic_reasons.append(
                f"{len(detected_faces)} face(s) detected, but best SFace cosine similarity ({top_sim:.3f}) stayed below match threshold ({cosine_threshold:.3f}). Ensure the person's ID portrait matches their current section and lighting."
            )

    elapsed_ms = round((time.perf_counter() - started) * 1000, 1)
    return {
        "success": True,
        "engine": "OpenCV-YuNet-SFace-Hungarian",
        "imageWidth": int(orig_w),
        "imageHeight": int(orig_h),
        "detectedFacesCount": len(detected_faces),
        "matchedCount": len(matched_students),
        "absentCount": len(absent_students),
        "unknownPersonCount": len(non_class_alerts),
        "consentExcludedCount": len(consent_excluded),
        "noPhotoCount": len(no_photo_roster),
        "blurryFacesCount": blurry_count,
        "processingMs": elapsed_ms,
        "matchedStudents": matched_students,
        "absentStudents": absent_students,
        "nonClassAlerts": non_class_alerts,
        "diagnosticReasons": diagnostic_reasons,
    }


def main():
    try:
        raw = sys.stdin.read()
        payload = json.loads(raw) if raw.strip() else {}
        result = run_matching(payload)
        sys.stdout.write(json.dumps(result))
    except Exception as exc:
        sys.stdout.write(json.dumps({"success": False, "error": str(exc)}))
        sys.exit(1)


if __name__ == "__main__":
    main()
