"""UnivFD (Universal Fake Image Detection, Ojha et al.) detector interface.

Uses CLIP ViT-L/14 visual feature space + trained linear classification head.
Never fabricates or randomizes scores when runtime dependencies or weights are absent.
"""

from __future__ import annotations

import os
from typing import Optional

from config import DetectionConfig
from smaug_detector import ModelOutput


class UnivFDDetector:
    """Wrapper for local UnivFD pretrained fake-image detection model."""

    def __init__(self, config: DetectionConfig) -> None:
        self.config = config
        self._clip_model = None
        self._preprocess = None
        self._head = None
        self._torch = None

    def check_availability(self) -> tuple[bool, str]:
        try:
            import torch  # type: ignore  # noqa: F401
        except ImportError:
            return (
                False,
                "AI Model Not Configured: PyTorch runtime is not installed. "
                "Install ai_detection/requirements.txt and configure UNIVFD_MODEL_PATH.",
            )

        try:
            import open_clip  # type: ignore  # noqa: F401
        except ImportError:
            try:
                import clip  # type: ignore  # noqa: F401
            except ImportError:
                return (
                    False,
                    "AI Model Not Configured: CLIP / open_clip_torch package is not installed. "
                    "Install ai_detection/requirements.txt.",
                )

        if not self.config.univfd_model_path:
            return (
                False,
                "AI Model Not Configured: UNIVFD_MODEL_PATH environment variable is empty. "
                "Download UnivFD pretrained linear weights (fc_weights.pth) and set UNIVFD_MODEL_PATH.",
            )

        if not os.path.exists(self.config.univfd_model_path):
            return (
                False,
                f"AI Model Not Configured: UnivFD weights file not found at '{self.config.univfd_model_path}'.",
            )

        return True, "UnivFD pretrained weights and CLIP/PyTorch runtime verified."

    def _load_model(self) -> None:
        import torch  # type: ignore
        import open_clip  # type: ignore

        self._torch = torch
        model, _, preprocess = open_clip.create_model_and_transforms(
            "ViT-L-14", pretrained="openai", device=self.config.device
        )
        model.eval()
        self._clip_model = model
        self._preprocess = preprocess

        state = torch.load(self.config.univfd_model_path, map_location=self.config.device)
        if isinstance(state, dict) and "model" in state:
            state = state["model"]

        linear = torch.nn.Linear(768, 1)
        linear.load_state_dict(state)
        linear.to(self.config.device)
        linear.eval()
        self._head = linear

    def predict(self, image_path: str) -> ModelOutput:
        available, status_msg = self.check_availability()
        if not available:
            return ModelOutput(
                model_name="UnivFD",
                available=False,
                status="not_configured",
                prediction=None,
                confidence=None,
                explanation=None,
                message=status_msg,
            )

        if not os.path.isfile(image_path):
            return ModelOutput(
                model_name="UnivFD",
                available=False,
                status="inference_error",
                prediction=None,
                confidence=None,
                explanation=None,
                message=f"Image file not found for UnivFD inference: {image_path}",
            )

        try:
            if self._clip_model is None or self._head is None:
                self._load_model()

            from PIL import Image  # type: ignore

            img = Image.open(image_path).convert("RGB")
            tensor = self._preprocess(img).unsqueeze(0).to(self.config.device)

            with self._torch.no_grad():
                features = self._clip_model.encode_image(tensor)
                features = features / features.norm(dim=-1, keepdim=True)
                logit = self._head(features).squeeze()
                fake_prob = float(self._torch.sigmoid(logit).item())

            is_fake = fake_prob >= 0.5
            prediction = "AI-Generated" if is_fake else "Genuine"
            confidence = round(fake_prob if is_fake else (1.0 - fake_prob), 4)
            explanation = (
                f"UnivFD evaluated CLIP ViT-L/14 embedding distance against synthetic artifact boundary "
                f"(synthetic logit probability {fake_prob:.4f})."
            )

            return ModelOutput(
                model_name="UnivFD",
                available=True,
                status="ready",
                prediction=prediction,
                confidence=confidence,
                explanation=explanation,
                message="UnivFD inference completed.",
            )
        except Exception as exc:
            return ModelOutput(
                model_name="UnivFD",
                available=False,
                status="inference_error",
                prediction=None,
                confidence=None,
                explanation=None,
                message=f"UnivFD inference failed: {exc}",
            )
