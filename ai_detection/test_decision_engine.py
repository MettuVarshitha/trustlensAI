"""Unit tests for TrustLens AI combined decision rule."""

import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

from decision_engine import evaluate_combined_assessment
from smaug_detector import ModelOutput


def make_output(name: str, available: bool, prediction: str | None, confidence: float | None) -> ModelOutput:
    return ModelOutput(
        model_name=name,
        available=available,
        status="ready" if available else "not_configured",
        prediction=prediction,
        confidence=confidence,
        explanation="test" if available else None,
        message="ok" if available else "AI Model Not Configured",
    )


class DecisionEngineTests(unittest.TestCase):
    def test_both_unavailable(self) -> None:
        s = make_output("Smaug", False, None, None)
        u = make_output("UnivFD", False, None, None)
        res = evaluate_combined_assessment(s, u)
        self.assertEqual(res.combined_assessment, "Detection Unavailable")
        self.assertIsNone(res.combined_confidence)

    def test_disagreement_marks_uncertain(self) -> None:
        s = make_output("Smaug", True, "AI-Generated", 0.91)
        u = make_output("UnivFD", True, "Genuine", 0.84)
        res = evaluate_combined_assessment(s, u)
        self.assertEqual(res.combined_assessment, "Uncertain – Manual Review Required")

    def test_consensus_ai_generated(self) -> None:
        s = make_output("Smaug", True, "AI-Generated", 0.88)
        u = make_output("UnivFD", True, "AI-Generated", 0.76)
        res = evaluate_combined_assessment(s, u, confidence_threshold=0.65)
        self.assertEqual(res.combined_assessment, "Likely AI-Generated")
        self.assertAlmostEqual(res.combined_confidence or 0.0, 0.82, places=3)

    def test_consensus_genuine(self) -> None:
        s = make_output("Smaug", True, "Genuine", 0.92)
        u = make_output("UnivFD", True, "Genuine", 0.88)
        res = evaluate_combined_assessment(s, u, confidence_threshold=0.65)
        self.assertEqual(res.combined_assessment, "Likely Genuine")

    def test_low_confidence_marks_uncertain(self) -> None:
        s = make_output("Smaug", True, "AI-Generated", 0.54)
        u = make_output("UnivFD", True, "AI-Generated", 0.78)
        res = evaluate_combined_assessment(s, u, confidence_threshold=0.65)
        self.assertEqual(res.combined_assessment, "Uncertain – Manual Review Required")

    def test_single_model_available_marks_uncertain(self) -> None:
        s = make_output("Smaug", True, "AI-Generated", 0.90)
        u = make_output("UnivFD", False, None, None)
        res = evaluate_combined_assessment(s, u)
        self.assertEqual(res.combined_assessment, "Uncertain – Manual Review Required")


if __name__ == "__main__":
    unittest.main()
