"""Combined decision rule for Smaug + UnivFD image authenticity analysis.

Documented decision rules:
1. If both models are unavailable or failed -> 'Detection Unavailable'
2. If only one model succeeded and the other is unavailable -> 'Uncertain – Manual Review Required'
   (dual-model corroboration cannot be verified with a single detector).
3. If both models succeed:
   - If Smaug and UnivFD disagree -> 'Uncertain – Manual Review Required'
   - If either model confidence falls below threshold (default 0.65) -> 'Uncertain – Manual Review Required'
   - If both predict 'AI-Generated' >= threshold -> 'Likely AI-Generated'
   - If both predict 'Genuine' >= threshold -> 'Likely Genuine'

Note: Model confidence is treated strictly as supporting evidence for human review,
never as guaranteed probability of authenticity or automated rejection.
"""

from __future__ import annotations

from dataclasses import dataclass, asdict
from typing import Optional

from smaug_detector import ModelOutput


@dataclass
class CombinedAssessment:
    combined_assessment: str
    combined_confidence: Optional[float]
    decision_rule_notes: str
    model_status_message: str

    def to_dict(self) -> dict:
        return asdict(self)


def evaluate_combined_assessment(
    smaug: ModelOutput,
    univfd: ModelOutput,
    confidence_threshold: float = 0.65,
) -> CombinedAssessment:
    smaug_ok = smaug.available and smaug.prediction is not None and smaug.confidence is not None
    univfd_ok = univfd.available and univfd.prediction is not None and univfd.confidence is not None

    if not smaug_ok and not univfd_ok:
        return CombinedAssessment(
            combined_assessment="Detection Unavailable",
            combined_confidence=None,
            decision_rule_notes=(
                "Neither Smaug nor UnivFD could run inference. "
                "Claim flagged for manual human inspection without automated score."
            ),
            model_status_message="AI Model Not Configured: Smaug and UnivFD models are unavailable.",
        )

    if smaug_ok != univfd_ok:
        active = smaug if smaug_ok else univfd
        missing = univfd if smaug_ok else smaug
        return CombinedAssessment(
            combined_assessment="Uncertain – Manual Review Required",
            combined_confidence=round(float(active.confidence or 0.0), 4),
            decision_rule_notes=(
                f"Single-model output only ({active.model_name}: {active.prediction} at "
                f"{(active.confidence or 0.0) * 100:.1f}%). {missing.model_name} was unavailable, "
                f"so dual-model corroboration could not be completed."
            ),
            model_status_message=f"Partial availability: {missing.message}",
        )

    assert smaug.confidence is not None and univfd.confidence is not None
    avg_conf = round((smaug.confidence + univfd.confidence) / 2.0, 4)

    if smaug.prediction != univfd.prediction:
        return CombinedAssessment(
            combined_assessment="Uncertain – Manual Review Required",
            combined_confidence=avg_conf,
            decision_rule_notes=(
                f"Model disagreement detected: Smaug predicted '{smaug.prediction}' "
                f"({smaug.confidence * 100:.1f}%) while UnivFD predicted '{univfd.prediction}' "
                f"({univfd.confidence * 100:.1f}%). Escalated for manual admin review."
            ),
            model_status_message="Both Smaug and UnivFD completed inference (disagreement).",
        )

    if smaug.confidence < confidence_threshold or univfd.confidence < confidence_threshold:
        return CombinedAssessment(
            combined_assessment="Uncertain – Manual Review Required",
            combined_confidence=avg_conf,
            decision_rule_notes=(
                f"Both models agreed on '{smaug.prediction}', but at least one confidence score "
                f"fell below the {confidence_threshold:.2f} threshold "
                f"(Smaug: {smaug.confidence:.2f}, UnivFD: {univfd.confidence:.2f})."
            ),
            model_status_message="Both Smaug and UnivFD completed inference (below threshold).",
        )

    if smaug.prediction == "AI-Generated":
        return CombinedAssessment(
            combined_assessment="Likely AI-Generated",
            combined_confidence=avg_conf,
            decision_rule_notes=(
                f"Consensus reached: both Smaug ({smaug.confidence * 100:.1f}%) and "
                f"UnivFD ({univfd.confidence * 100:.1f}%) detected synthetic image patterns. "
                "Requires authorized admin decision before action."
            ),
            model_status_message="Both Smaug and UnivFD completed inference.",
        )

    return CombinedAssessment(
        combined_assessment="Likely Genuine",
        combined_confidence=avg_conf,
        decision_rule_notes=(
            f"Consensus reached: both Smaug ({smaug.confidence * 100:.1f}%) and "
            f"UnivFD ({univfd.confidence * 100:.1f}%) found no synthetic generation signature."
        ),
        model_status_message="Both Smaug and UnivFD completed inference.",
    )
