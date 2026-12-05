"""Configuration for TrustLens AI local detection models (Smaug & UnivFD)."""

import os
from dataclasses import dataclass


@dataclass(frozen=True)
class DetectionConfig:
    smaug_model_path: str
    univfd_model_path: str
    device: str
    confidence_threshold: float
    uncertainty_lower_bound: float


def load_config() -> DetectionConfig:
    return DetectionConfig(
        smaug_model_path=os.environ.get("SMAUG_MODEL_PATH", "").strip(),
        univfd_model_path=os.environ.get("UNIVFD_MODEL_PATH", "").strip(),
        device=os.environ.get("AI_DEVICE", "cpu").strip() or "cpu",
        confidence_threshold=float(os.environ.get("AI_CONFIDENCE_THRESHOLD", "0.65")),
        uncertainty_lower_bound=0.40,
    )
