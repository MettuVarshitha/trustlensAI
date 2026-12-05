"""CLI runner for TrustLens AI local image authenticity detection."""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

# Ensure sibling imports work regardless of current working directory
sys.path.insert(0, str(Path(__file__).resolve().parent))

from config import load_config
from decision_engine import evaluate_combined_assessment
from smaug_detector import SmaugDetector
from univfd_detector import UnivFDDetector


def health_check() -> dict:
    cfg = load_config()
    smaug = SmaugDetector(cfg)
    univfd = UnivFDDetector(cfg)
    smaug_ok, smaug_msg = smaug.check_availability()
    univfd_ok, univfd_msg = univfd.check_availability()
    return {
        "python_version": sys.version.split()[0],
        "device": cfg.device,
        "confidence_threshold": cfg.confidence_threshold,
        "smaug": {
            "available": smaug_ok,
            "status": "ready" if smaug_ok else "not_configured",
            "model_path_configured": bool(cfg.smaug_model_path),
            "message": smaug_msg,
        },
        "univfd": {
            "available": univfd_ok,
            "status": "ready" if univfd_ok else "not_configured",
            "model_path_configured": bool(cfg.univfd_model_path),
            "message": univfd_msg,
        },
    }


def analyze_image(image_path: str) -> dict:
    cfg = load_config()
    smaug_detector = SmaugDetector(cfg)
    univfd_detector = UnivFDDetector(cfg)

    smaug_res = smaug_detector.predict(image_path)
    univfd_res = univfd_detector.predict(image_path)
    combined = evaluate_combined_assessment(
        smaug_res,
        univfd_res,
        confidence_threshold=cfg.confidence_threshold,
    )

    return {
        "image_path": image_path,
        "smaug": smaug_res.to_dict(),
        "univfd": univfd_res.to_dict(),
        "combined": combined.to_dict(),
    }


def main() -> None:
    parser = argparse.ArgumentParser(description="TrustLens AI Smaug + UnivFD Detector")
    parser.add_argument("--health", action="store_true", help="Report model availability")
    parser.add_argument("--image", type=str, help="Path to image file to inspect")
    args = parser.parse_args()

    if args.health:
        print(json.dumps(health_check()))
        return

    if args.image:
        print(json.dumps(analyze_image(args.image)))
        return

    parser.print_help()
    sys.exit(1)


if __name__ == "__main__":
    main()
