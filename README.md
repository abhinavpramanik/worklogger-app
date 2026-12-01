# WorkLog – Employee Work Log & Sync-Up Management System

WorkLog is a full-stack enterprise productivity and team reporting web application built with **React 19**, **TypeScript**, **Tailwind CSS v4**, **Express**, **Firebase (Auth & Cloud Firestore)**, and **Google Gemini** (`@google/genai`). It streamlines daily employee time & task logging through voice-first AI parsing, manages organization-wide reporting and holidays, and provides a zero-login **Sync-Up Record** portal for collecting and summarizing team updates.

---

## Table of Contents

1. [Key Features](#key-features)
2. [Architecture & Tech Stack](#architecture--tech-stack)
3. [Project Structure](#project-structure)
4. [Firestore Data Model & Security](#firestore-data-model--security)
5. [Server API Endpoints](#server-api-endpoints)
6. [Getting Started & Configuration](#getting-started--configuration)
7. [Usability Assessment](#usability-assessment)
8. [Feasibility Analysis](#feasibility-analysis)

---

## Key Features

### 1. Voice-First Daily Work Logger
- **Natural Voice Capture**: Employees select a date (defaults to today) and explicitly choose a work category (or custom category), then record spoken updates such as *"From 9:30 to 11:30 I finished the API validation, then from 12 to 2 I reviewed PRs."*
- **Multi-Entry AI Parsing**: Audio (with browser speech-recognition fallback) is sent to `/api/worklogs/parse-voice`, which uses Gemini (`gemini-4-hydrogen` with `gemini-3.1-flash-lite` fallback) to return a clean transcript and split multiple time ranges into structured chronological entries.
- **Review & Edit Modal**: A confirmation dialog (`VoiceConfirmModal`) lets users inspect, modify tasks, outcomes, statuses, time spans, and break minutes before saving to Firestore.
- **Manual Form & Quick Entry Tools**: Supports full manual entry, automatic draft saving (`Draft` vs. `Submitted`), break/elapsed minute calculation, and duplicating past entries via **Copy Previous**.

### 2. Separate Task & Outcome Presets
- Users can maintain independent **Task Presets** (with optional default category and planned minutes) and **Outcome Presets** in **My Presets** (`UserPresetsManager`).
- Presets appear cleanly inside the Work Log form and voice context so recurring tasks and outcomes can be selected separately without mixing them.

### 3. Sync-Up Record Module (Zero-Login Team Updates + AI Reports)
- **Session Creation & Unique Links**: Any signed-in user (employee, admin, or super admin) can create a dated Sync-Up session and generate an unguessable 24-character shareable link (`/?syncup=<id>` or `/syncup/<id>`).
- **No-Login Subordinate Window**: Opening the shared link loads `PublicSyncUpPortal` without requiring Firebase authentication.
- **Cookie-Persisted Identity & Editability**: Subordinates enter their name once—remembered across visits via browser cookies (`worklog_syncup_name` and `worklog_syncup_device`)—so they can record, revisit, and edit their own plain-text daily update without seeing teammates' private responses.
- **Prominent Voice Record & Transcribe**: Subordinates can either type directly or tap **Record & Transcribe** to dictate their daily progress via `/api/syncups/transcribe` and review/edit the text before clicking **Record Update**.
- **Live Creator View & AI Executive Report**: Sync-Up creators receive real-time subordinate updates via Firestore `onSnapshot`, can open/close or delete sessions, and can generate a structured AI summary (`/api/syncups/summarize`) containing:
  - **Executive Summary**
  - **Per-Person Digest** (summary, key highlights, and status tone: *On Track*, *Needs Attention*, or *Blocked*)
  - **Blockers & Risks**
  - **Recommended Follow-Ups**
- **Multi-Format Sync-Up Export**: Export reports and team responses to styled **Excel (`.xlsx`)** (two-sheet workbook: *Summary & Report* and *Team Responses*), **CSV**, or **Markdown**.

### 4. Dashboards, History & Audit Trail
- **Employee Dashboard**: Daily/weekly logged hours, submission status, quick actions, and upcoming holidays.
- **Work Log History**: Searchable/filterable log history with edit history inspection (`auditLogs`) whenever a submitted log is revised.
- **Holiday Calendar**: Organization-wide holiday schedule (*Public*, *Company*, *Special*, *Weekly*).
- **Export Reports**: Styled Excel (`.xlsx` via `xlsx-js-style`) and CSV exports for individual employees or the entire organization.

### 5. Administration & Access Control
- **Role Switching**: Admins and Super Admins have a clean `Employee | Admin` workspace switcher in the sidebar.
- **Admin Views**:
  - **Admin Dashboard**: Organization-wide analytics and KPIs powered by `recharts`, plus employee activation/deactivation and Super Admin role management.
  - **All Work Logs**: Organization-wide work log inspection and filtering.
  - **Work Categories & Holiday Management**: CRUD management for active categories and company holidays.
  - **Organization Settings**: Configure organization name, default timezone (`Asia/Kolkata`), standard daily minutes, and email verification rules.

---

## Architecture & Tech Stack

| Layer | Technology |
| :--- | :--- |
| **Frontend UI** | React 19, TypeScript, Tailwind CSS v4 (`@tailwindcss/vite`), Lucide Icons, Motion, Recharts |
| **Build & Tooling** | Vite 8, `tsx` (dev), Node.js 22 `--experimental-strip-types` (prod), ESLint |
| **Backend Server** | Express (`server.ts`) serving Vite middleware in development, static `dist/` in production, and `/api/*` Gemini proxy routes |
| **AI Services** | `@google/genai` (`gemini-4-hydrogen` with `ThinkingLevel.LOW`, `gemini-3.1-flash-lite` transient fallback) |
| **Database & Auth** | Firebase Authentication (Google Sign-In & Email/Password) + Cloud Firestore |
| **Exports** | `xlsx` & `xlsx-js-style` (`.xlsx` workbooks), RFC-4180 CSV, Markdown clipboard export |
| **Date & Timezone** | `date-fns`, `date-fns-tz` |

---

## Project Structure

```text
.
├── server.ts                       # Express server + Gemini API routes + Vite/static serving
├── firebase-applet-config.json     # Firebase client configuration & database ID
├── firebase-blueprint.json         # Firestore schema & collection blueprint (IR)
├── firestore.rules                 # Hardened Firestore security rules
├── eslint.config.mjs               # ESLint config incl. @firebase/eslint-plugin-security-rules
├── .env.example                    # Environment variable template (GEMINI_API_KEY, APP_URL)
├── metadata.json                   # App metadata & microphone capability declaration
└── src/
    ├── App.tsx                     # Root router (public sync-up route vs. auth gates & workspace)
    ├── types/index.ts              # Shared TypeScript interfaces, validation limits, admin helpers
    ├── contexts/AuthContext.tsx    # Auth state, user profile, presets, categories, holidays, notifications
    ├── hooks/useVoiceRecorder.ts   # MediaRecorder + Web Speech API live caption hook
    ├── lib/
    │   ├── firebase.ts             # Firebase SDK init, connection test, structured error reporter
    │   ├── firestoreService.ts     # CRUD, batch writes, Sync-Up queries & sanitization
    │   ├── exportUtils.ts          # Styled Excel (.xlsx), CSV, and Markdown formatters
    │   ├── cookies.ts              # Cookie persistence for Sync-Up participant name & device key
    │   ├── dateUtils.ts            # Timezone-aware date & duration utilities
    │   └── seedService.ts          # Initial categories & settings bootstrapper
    └── components/
        ├── AuthPages.tsx           # Sign In, Registration, Password Reset, Profile & Email Gates
        ├── Layout.tsx              # Sidebar navigation, mobile drawer, notifications, workspace switch
        ├── EmployeeDashboard.tsx   # Employee overview & metrics
        ├── WorkLogForm.tsx         # Combined Voice + Manual work log entry experience
        ├── VoiceWorkLogStudio.tsx  # Audio recording UI with explicit pre-record category selector
        ├── VoiceConfirmModal.tsx   # Review/edit modal for AI-parsed multi-task entries
        ├── WorkLogHistory.tsx      # Personal log table, audit trail viewer, duplicate/delete
        ├── UserPresetsManager.tsx  # Separate Task & Outcome preset management
        ├── SyncUpManager.tsx       # Sync-Up creator console, live team responses & AI report view
        ├── PublicSyncUpPortal.tsx  # Zero-login subordinate portal with cookie memory & voice dictation
        ├── HolidayCalendar.tsx     # Employee & Admin holiday calendar
        ├── ExportReports.tsx       # Individual & organization Excel/CSV report generator
        ├── AdminDashboard.tsx      # Organization analytics & user management
        ├── AdminWorkLogs.tsx       # Admin organization-wide work log browser
        ├── AdminCategoriesOutcomes.tsx # Category CRUD management
        ├── ProfileSettings.tsx     # Profile & organization settings
        ├── CopyPreviousModal.tsx   # Duplicate previous work log picker
        └── ErrorBoundary.tsx       # Global React error boundary
```

---

## Firestore Data Model & Security

Defined in `firebase-blueprint.json` and enforced by `firestore.rules`:

- `/users/{userId}` — Employee/Admin profiles, role (`employee`, `admin`, `super_admin`), and account status (`active`, `inactive`).
- `/employeeIdIndex/{empId}` — Enforces unique Employee IDs across the organization.
- `/workLogs/{logId}` — Daily work log entries (`Draft` / `Submitted`), time spans, break minutes, tasks, and outcomes.
- `/userPresets/{presetId}` — User-owned Task and Outcome presets (`presetType: 'task' | 'outcome'`).
- `/categories/{categoryId}` — Organization work categories managed by admins.
- `/holidays/{holidayId}` — Organization holiday calendar managed by admins.
- `/auditLogs/{auditId}` — Immutable edit audit trail for submitted work logs.
- `/notifications/{notificationId}` — User notifications.
- `/settings/{settingId}` — Organization settings managed by Super Admins.
- `/syncUps/{syncUpId}` — Sync-Up session metadata and persisted `aiReport`. Public `get` is permitted only by unguessable ID (`>= 16` chars); `list` and writes are scoped strictly to the creator (or admin for listing).
- `/syncUps/{syncUpId}/entries/{entryId}` — Subordinate responses keyed by device cookie ID (`deviceKey`). Subordinates can `get`, `create`, and `update` only their own device-keyed entry while the Sync-Up status is `open`; creators query entries scoped with `where('creatorUid', '==', uid)`.

---

## Server API Endpoints

All AI calls run strictly server-side inside `server.ts` so `GEMINI_API_KEY` is never exposed to the browser:

- `GET /api/health` — Server health check.
- `POST /api/worklogs/parse-voice` — Accepts base64 audio (and/or live transcript), target date, selected category, and user presets; returns `{ transcript, entries[] }`.
- `POST /api/syncups/transcribe` — Transcribes a subordinate's voice recording into clean plain English `{ transcript }`.
- `POST /api/syncups/summarize` — Analyzes all team responses for a Sync-Up session and returns `{ report }` (`executiveSummary`, `perPersonDigests`, `blockers`, `followUps`, `generatedAt`, `entryCount`).

---

## Getting Started & Configuration

### Prerequisites
- Node.js 22+
- A Firebase project with Cloud Firestore and Firebase Authentication enabled (configured in `firebase-applet-config.json`)
- A Google Gemini API key (`GEMINI_API_KEY`)

### Environment Variables
Copy `.env.example` and configure runtime secrets:
```env
GEMINI_API_KEY="YOUR_GEMINI_API_KEY"
APP_URL="http://localhost:3000"
```

### Firebase Authentication Setup
- **Google Sign-In**: Enabled by default via `signInWithPopup`.
- **Admin Email/Password Account (`abhinav@admin.com`)**:
  1. In **Firebase Console → Authentication → Sign-in method**, enable **Email/Password**.
  2. In **Firebase Console → Authentication → Users**, add the admin user (`abhinav@admin.com`) with your chosen password.
  3. Public self-registration blocks `abhinav@admin.com` so only the account created in Firebase Console can sign in with it.

### Commands
```bash
# Install dependencies
npm install

# Run full-stack development server (Express + Vite on port 3000)
npm run dev

# Type-check TypeScript
npm run lint

# Lint Firestore security rules
npx eslint firestore.rules

# Build frontend for production
npm run build

# Start production server
npm start
```

---

## Usability Assessment

| Dimension | Assessment | Details |
| :--- | :--- | :--- |
| **Onboarding & Access** | **High** | Employees can sign in via Google or Email/Password; Sync-Up subordinates require **zero login** and only enter their name once via cookies. |
| **Daily Input Effort** | **High** | Voice dictation parses multi-task narratives ("from 9 to 11...") into structured logs in one pass; separate Task/Outcome presets and Copy Previous further reduce repetitive typing. |
| **Error Prevention & Control** | **High** | Explicit pre-record category selection prevents mis-categorization; the editable confirmation modal ensures AI-parsed entries are always reviewed before submission; Sync-Up updates remain editable while open. |
| **Mobile & Desktop Ergonomics** | **High** | Responsive sidebar + mobile drawer; prominent `48px` touch targets on the shared Sync-Up **Record & Transcribe** and **Record Update** buttons; tabular numerals prevent layout jitter. |
| **Reporting & Handoff** | **High** | One-click `.xlsx`, `.csv`, and Markdown exports plus AI executive digests turn raw daily text updates into manager-ready summaries in seconds. |

**Usability Caveats:**
- **Cookie-Bound Subordinate Identity**: Because subordinate Sync-Up sessions are login-free, switching browsers, using private/incognito mode, or clearing cookies generates a new device key and starts a new entry instead of editing the prior browser's entry.
- **Browser Microphone Permissions**: Voice recording requires HTTPS (or `localhost`) and user microphone permission; text entry remains available as a full-featured fallback at all times.

---

## Feasibility Analysis

### 1. Technical Feasibility — **Proven & Production-Ready**
- Uses a single unified Node.js 22 + Express runtime (`server.ts`) that serves both the Vite/React SPA and server-side Gemini endpoints on port `3000`, simplifying container deployment (e.g., Cloud Run).
- Audio capture relies on standard browser `MediaRecorder` (`audio/webm` / `audio/mp4`) with `SpeechRecognition` live-caption fallback and multimodal Gemini processing—requiring no external transcription infrastructure, FFmpeg pipelines, or dedicated WebSocket media servers.

### 2. Operational & Cost Feasibility — **Highly Favorable**
- **Serverless Persistence**: Cloud Firestore eliminates database server administration and scales automatically with real-time `onSnapshot` listeners.
- **Predictable AI Usage**: Voice parsing and Sync-Up summarization run on-demand per user action using `gemini-4-hydrogen` (`ThinkingLevel.LOW`) with automatic transient fallback to `gemini-3.1-flash-lite`, keeping latency and token consumption low.
- **Scaling Consideration**: Firestore free-tier daily read/write quotas and Gemini RPM limits should be monitored if deployed to large teams (>100 concurrent daily users); upgrading to Firebase Blaze and paid Gemini quotas scales seamlessly without architectural changes.

### 3. Security & Privacy Feasibility — **Strong with Clear Boundaries**
- **Secret Isolation**: `GEMINI_API_KEY` stays strictly on the Express backend; no credentials are embedded in client bundles or source code.
- **Data Isolation**: Strict Firestore rules (`firestore.rules`, validated with `@firebase/eslint-plugin-security-rules`) enforce field-level schema limits, role boundaries (`employee`, `admin`, `super_admin`), immutable audit trails, and creator-scoped Sync-Up queries.
- **Shared-Link Threat Model**: Sync-Up links rely on 24-character random IDs (`>= 16` chars enforced in rules) and device-keyed document paths (`/syncUps/{id}/entries/{deviceKey}`), preventing unauthenticated visitors from listing teammates' submissions. For highly sensitive organizations, creators can close links immediately after standups or restrict sharing to authenticated links in a future iteration.

### 4. Organizational Adoption Feasibility — **High**
- Because subordinates do not need accounts or training to submit Sync-Up updates, teams can adopt the **Sync-Up Record** workflow immediately via Slack, Teams, or email links, while gradually onboarding core staff into full WorkLog tracking and Excel reporting.
