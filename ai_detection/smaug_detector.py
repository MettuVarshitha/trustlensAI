"""Smaug pretrained AI-generated image detector interface.

Provides a clean, isolated inference wrapper for the Smaug detector.
Never fabricates or randomizes predictions if PyTorch or weights are missing.
"""

from __future__ import annotations

import os
from dataclasses import dataclass, asdict
from typing import Optional

from config import DetectionConfig


@dataclass
class ModelOutput:
    model_name: str
    available: bool
    status: str  # "ready" | "not_configured" | "inference_error"
    prediction: Optional[str]  # "AI-Generated" | "Genuine" | None
    confidence: Optional[float]  # 0.0 - 1.0 or None
    explanation: Optional[str]
    message: str

    def to_dict(self) -> dict:
        return asdict(self)


class SmaugDetector:
    """Wrapper for local Smaug pretrained AI-image detection model."""

    def __init__(self, config: DetectionConfig) -> None:
        self.config = config
        self._model = None
        self._processor = None
        self._torch = None

    def check_availability(self) -> tuple[bool, str]:
        try:
            import torch  # type: ignore  # noqa: F401
        except ImportError:
            return (
                False,
                "AI Model Not Configured: PyTorch runtime is not installed. "
                "Install ai_detection/requirements.txt and configure SMAUG_MODEL_PATH.",
            )

        try:
            from PIL import Image  # type: ignore  # noqa: F401
        except ImportError:
            return (
                False,
                "AI Model Not Configured: Pillow (PIL) is not installed. "
                "Install ai_detection/requirements.txt.",
            )

        if not self.config.smaug_model_path:
            return (
                False,
                "AI Model Not Configured: SMAUG_MODEL_PATH environment variable is empty. "
                "Download Smaug pretrained weights and set SMAUG_MODEL_PATH.",
            )

        if not os.path.exists(self.config.smaug_model_path):
            return (
                False,
                f"AI Model Not Configured: Smaug weights path not found at '{self.config.smaug_model_path}'.",
            )

        return True, "Smaug pretrained model weights and PyTorch runtime verified."

    def _load_model(self) -> None:
        import torch  # type: ignore
        from transformers import AutoImageProcessor, AutoModelForImageClassification  # type: ignore

        self._torch = torch
        self._processor = AutoImageProcessor.from_pretrained(self.config.smaug_model_path)
        self._model = AutoModelForImageClassification.from_pretrained(self.config.smaug_model_path)
        self._model.to(self.config.device)
        self._model.eval()

    def predict(self, image_path: str) -> ModelOutput:
        available, status_msg = self.check_availability()
        if not available:
            return ModelOutput(
                model_name="Smaug",
                available=False,
                status="not_configured",
                prediction=None,
                confidence=None,
                explanation=None,
                message=status_msg,
            )

        if not os.path.isfile(image_path):
            return ModelOutput(
                model_name="Smaug",
                available=False,
                status="inference_error",
                prediction=None,
                confidence=None,
                explanation=None,
                message=f"Image file not found for Smaug inference: {image_path}",
            )

        try:
            if self._model is None:
                self._load_model()

            from PIL import Image  # type: ignore

            img = Image.open(image_path).convert("RGB")
            inputs = self._processor(images=img, return_tensors="pt").to(self.config.device)
            with self._torch.no_grad():
                outputs = self._model(**inputs)
                probs = self._torch.softmax(outputs.logits, dim=-1).squeeze(0)

            # Label index convention: 1 = AI-Generated, 0 = Genuine (configurable via id2label)
            id2label = getattr(self._model.config, "id2label", {0: "Genuine", 1: "AI-Generated"})
            pred_idx = int(self._torch.argmax(probs).item())
            raw_label = str(id2label.get(pred_idx, "AI-Generated" if pred_idx == 1 else "Genuine"))
            normalized_label = (
                "AI-Generated"
                if any(tok in raw_label.lower() for tok in ("ai", "fake", "synth", "generated"))
                else "Genuine"
            )
            confidence = round(float(probs[pred_idx].item()), 4)
            explanation = (
                f"Smaug classifier evaluated patch-level synthesis artifacts on RGB input "
                f"(predicted class '{raw_label}' with score {confidence:.4f})."
            )

            return ModelOutput(
                model_name="Smaug",
                available=True,
                status="ready",
                prediction=normalized_label,
                confidence=confidence,
                explanation=explanation,
                message="Smaug inference completed.",
            )
        except Exception as exc:
            return ModelOutput(
                model_name="Smaug",
                available=False,
                status="inference_error",
                prediction=None,
                confidence=None,
                explanation=None,
                message=f"Smaug inference failed: {exc}",
            )
