# TrustLens AI — Local Detection Module (Smaug & UnivFD)

This module isolates pretrained AI-generated image detection from the web application layer.
Neither model fabricates predictions when dependencies or pretrained weights are absent.

## Setup Instructions

1. Install Python dependencies in a virtual environment:
   ```bash
   python3 -m venv .venv
   source .venv/bin/activate
   pip install -r ai_detection/requirements.txt
   ```

2. Obtain and configure pretrained model weights:
   - **Smaug**: Download the Smaug image classification checkpoint directory and set:
     `SMAUG_MODEL_PATH="/path/to/smaug-checkpoint"`
   - **UnivFD**: Download `fc_weights.pth` (Ojha et al. CVPR 2023 CLIP ViT-L/14 linear head) and set:
     `UNIVFD_MODEL_PATH="/path/to/fc_weights.pth"`

3. Verify model readiness:
   ```bash
   python3 ai_detection/detect.py --health
   ```

4. Run decision engine unit tests:
   ```bash
   python3 -m unittest ai_detection/test_decision_engine.py
   ```
