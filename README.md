# TrustLens AI — Image Authenticity & E-Commerce Return Verification Platform

TrustLens AI is a full-stack return verification platform backed by SQLite, with a modular AI verification interface ready for Smaug and UnivFD integration in a future phase.

## Current Status

- **Frontend**: Complete React + Tailwind CSS + Chart.js SaaS dashboard (dark navy, charcoal, electric violet, and cyan theme).
- **Backend & Database**: Express REST API (`server.ts`, `server/routes/*`) + SQLite (`database/trustlens.db`) storing `users`, `claims`, `uploaded_images`, `ai_detection_results`, `admin_reviews`, `refunds`, `notifications`, and `app_settings`.
- **AI Detection (Postponed)**: Smaug and UnivFD detection hooks are cleanly decoupled (`server/services/aiDetectionService.ts` and `ai_detection/`) and display **"AI Detection Coming Soon"** without generating fake predictions or requiring model paths/API keys.

## How to Run Step by Step

1. **Install dependencies**:
   ```bash
   npm install
   ```
2. **Start the application**:
   ```bash
   npm run dev
   ```
3. **Open in your browser**:
   Visit `http://localhost:3000`.
4. **Sign in**:
   - **Customers**: Click **Register** to create a customer account, submit return claims with product photos, track status, view refunds, and check notifications.
   - **Administrator**: Switch to the **Admin Portal** tab and use the development admin account:
     - Email: `admin@trustlens.ai`
     - Password: `Admin@TrustLens2026`
     - *(You can change this password anytime in **Admin Console → Settings**.)*
