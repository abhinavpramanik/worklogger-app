# Worklogger AI – Employee Work Log & Daily Sync-Up Management System

**Live Deployment:** [https://worklogger-app.vercel.app/](https://worklogger-app.vercel.app/)

**Worklogger AI** is a full-stack enterprise productivity and team reporting web application built with **React 19**, **TypeScript**, **Tailwind CSS v4**, **Express**, **Firebase (Auth & Cloud Firestore)**, and **Google Gemini** (`@google/genai`). It enables authenticated employees to record structured daily work logs and voice-transcribed daily sync-ups, while giving Admins an organized **Employee → Day-Wise** drilldown and real-time streamed AI-powered **Day-Wise & Week-Wise Overall Sync-Up Reports**.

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
- **Low-Bitrate Mono Audio Compression**: Browser recording (`useVoiceRecorder`) captures mono voice audio (`24 kbps` Opus/WebM with echo cancellation and noise suppression) to minimize upload payloads while keeping speech clear.
- **Multi-Entry AI Parsing**: Audio is sent to `/api/worklogs/parse-voice`, powered by **`gemini-3.1-flash-lite`** (with `gemini-4-hydrogen` automatic transient fallback), returning a clean verbatim transcript and splitting multiple time ranges into structured chronological entries.
- **Review & Edit Modal**: A confirmation dialog (`VoiceConfirmModal`) lets users inspect, modify tasks, outcomes, statuses, time spans, and break minutes before saving to Firestore.
- **Manual Form & Quick Entry Tools**: Supports full manual entry, automatic draft saving (`Draft` vs. `Submitted`), break/elapsed minute calculation, and duplicating past entries via **Copy Previous**.

### 2. Separate Task & Outcome Presets
- Users can maintain independent **Task Presets** (with optional default category and planned minutes) and **Outcome Presets** in **My Presets** (`UserPresetsManager`).
- Presets appear cleanly inside the Work Log form and voice context so recurring tasks and outcomes can be selected separately without mixing them.

### 3. Daily Sync-Up Recorder (Authenticated Subordinate-Only Capture)
- **Authenticated Daily Capture**: Signed-in employees record and save one plain-text daily sync-up per date (`dailySyncUps/{employeeUid}_{date}`) and can edit or update their own entries at any time.
- **Prominent Voice Record & Transcribe**: Employees can type directly or tap **Record & Transcribe** (`useVoiceRecorder` + `/api/syncups/transcribe`) to dictate their daily progress, review/edit the clean plain-text AI transcription, and click **Save Daily Sync-Up**.
- **Day-Wise Personal History**: Displays the employee's saved daily sync-ups chronologically with the **date shown first**, followed by the sync-up text for that day.

### 4. Dashboards, History & Audit Trail
- **Employee Dashboard**: Daily/weekly logged hours, submission status, quick actions, and upcoming holidays.
- **Work Log History**: Searchable/filterable log history with edit history inspection (`auditLogs`) whenever a submitted log is revised.
- **Holiday Calendar**: Organization-wide holiday schedule (*Public*, *Company*, *Special*, *Weekly*).
- **Export Reports**: Styled Excel (`.xlsx` via `xlsx-js-style`) and CSV exports (`WorkloggerAI_*`) for individual employees or the entire organization.

### 5. Admin-Centric Drilldown & Streamed Overall AI Reports
- **Role Switching**: Admins and Super Admins have an `Employee | Admin` workspace switcher in the sidebar.
- **Employee → Day-Wise Work Logs (`AdminWorkLogs`)**: Admins browse the **List of Employees**, click any employee, and view their **Day-Wise Work Logs** grouped with the **date mentioned first**, followed by the tasks logged on that date and an **Inspect** audit history modal.
- **Employee → Day-Wise Daily Sync-Ups (`AdminSyncUps`)**: Admins browse the **List of Employees** (with today's submission indicator and count), click any employee, and inspect their **Day-Wise Sync-Ups** with the **date mentioned first**, followed by that day's sync-up text.
- **Overall AI Reports (Day-Wise & Week-Wise)** with **SSE Streaming & Analysis Modes**:
  - Admins select **Day-Wise** or **Week-Wise (Mon–Sun)** and choose between **Fast Summary** (`gemini-3.1-flash-lite`, default low-latency) and **Deep Analysis** (`gemini-4-hydrogen` with `ThinkingLevel.LOW`).
  - Live progress streams over Server-Sent Events (`/api/syncups/analyze-overall?stream=1`) and persists the structured report to `syncUpReports` without redundant pre-reads:
    - **Executive Summary** & **Organization Focus Themes**
    - **Per-Employee Digest** (summary, key highlights, days submitted, and status tone: *On Track*, *Needs Attention*, or *Blocked*)
    - **Blockers & Risks** and **Recommended Follow-Ups**
    - **Multi-Format Export**: Styled **Excel (`.xlsx`)**, **CSV**, and **Markdown** clipboard export.
- **Admin Dashboard, Categories, Holidays & Settings**: Organization KPIs and `recharts` analytics, employee activation/deactivation, work category & holiday CRUD, and Super Admin settings.

---

## Architecture & Tech Stack

| Layer | Technology |
| :--- | :--- |
| **Frontend UI** | React 19, TypeScript, Tailwind CSS v4 (`@tailwindcss/vite`), Lucide Icons, Motion, Recharts |
| **Build & Tooling** | Vite 8, `tsx` (dev), Node.js 22 `--experimental-strip-types` (prod), ESLint |
| **Backend Server** | Express (`server.ts`) serving Vite middleware in development, static `dist/` in production, and `/api/*` Gemini proxy + SSE streaming routes |
| **AI Services** | `@google/genai` (`gemini-3.1-flash-lite` primary low-latency voice/report engine; `gemini-4-hydrogen` with `ThinkingLevel.LOW` for Deep Analysis & fallback) |
| **Database & Auth** | Firebase Authentication (Google Sign-In & Email/Password) + Cloud Firestore |
| **Exports** | `xlsx` & `xlsx-js-style` (`.xlsx` workbooks), RFC-4180 CSV, Markdown clipboard export |
| **Date & Timezone** | `date-fns`, `date-fns-tz` |

---

## Project Structure

```text
.
├── api/
│   ├── _lib/aiHandlers.ts          # Shared Gemini & health handlers (Vercel + Express)
│   ├── health.ts                   # Vercel Serverless Function: GET /api/health
│   ├── worklogs/parse-voice.ts     # Vercel Serverless Function: POST /api/worklogs/parse-voice
│   └── syncups/
│       ├── transcribe.ts           # Vercel Serverless Function: POST /api/syncups/transcribe
│       └── analyze-overall.ts      # Vercel Serverless Function: POST /api/syncups/analyze-overall
├── vercel.json                     # Vercel function timeout config (60s for AI routes)
├── server.ts                       # Local/Node Express server + Vite/static serving
├── firebase-applet-config.json     # Firebase client configuration & database ID
├── firebase-blueprint.json         # Firestore schema & collection blueprint (IR)
├── firestore.rules                 # Hardened Firestore security rules
├── eslint.config.mjs               # ESLint config incl. @firebase/eslint-plugin-security-rules
├── .env.example                    # Environment variable template (GEMINI_API_KEY, APP_URL)
├── metadata.json                   # Worklogger AI metadata & microphone capability declaration
└── src/
    ├── App.tsx                     # Root router (auth gates & employee/admin workspace)
    ├── types/index.ts              # Shared TypeScript interfaces, validation limits, admin helpers
    ├── contexts/AuthContext.tsx    # Auth state, user profile, presets, categories, holidays, notifications
    ├── hooks/useVoiceRecorder.ts   # Compressed 24 kbps mono MediaRecorder + Web Speech live preview hook
    ├── lib/
    │   ├── firebase.ts             # Firebase SDK init, connection test, structured error reporter
    │   ├── firestoreService.ts     # CRUD, batch writes, Daily Sync-Up & AI Report persistence
    │   ├── exportUtils.ts          # Styled Excel (.xlsx), CSV, and Markdown formatters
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
        ├── DailySyncUpRecorder.tsx # Subordinate-only Daily Sync-Up voice/text recorder & history
        ├── HolidayCalendar.tsx     # Employee & Admin holiday calendar
        ├── ExportReports.tsx       # Individual & organization Excel/CSV report generator
        ├── AdminDashboard.tsx      # Organization analytics & user management
        ├── AdminWorkLogs.tsx       # Admin Employee -> Day-Wise work log browser
        ├── AdminSyncUps.tsx        # Admin Employee -> Day-Wise sync-ups & streamed Day/Week AI Reports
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
- `/dailySyncUps/{syncUpId}` — Authenticated employee daily sync-up updates keyed deterministically by `${employeeUid}_${date}`; employees read/write only their own records, while Admins can inspect all employees' records.
- `/syncUpReports/{reportId}` — Admin-only Day-Wise (`day_${YYYY-MM-DD}`) and Week-Wise (`week_${YYYY-MM-DD}`) overall AI analysis reports.

---

## Server & Vercel Serverless API Endpoints

All AI calls run strictly server-side (via Vercel Serverless Functions under `api/` in Vercel deployments, and via the shared handlers in `server.ts` for local/Node runs) so `GEMINI_API_KEY` is never exposed to the browser:

- `GET /api/health` — Server health check.
- `POST /api/worklogs/parse-voice` — Accepts compressed base64 audio (plus optional caption hint), target date, selected category, and user presets; uses `gemini-3.1-flash-lite` (with `gemini-4-hydrogen` fallback) to return `{ transcript, entries[] }`.
- `POST /api/syncups/transcribe` — Transcribes a subordinate's voice recording via `gemini-3.1-flash-lite` as clean plain text `{ transcript }`.
- `POST /api/syncups/analyze-overall` — Analyzes compacted employee daily sync-ups for a day or week (`analysisMode: 'fast' | 'deep'`). Supports both JSON and real-time Server-Sent Events (`?stream=1` / `Accept: text/event-stream`) returning `{ report }` (`executiveSummary`, `overallThemes`, `perEmployeeSummaries`, `blockers`, `followUps`, `employeeCount`, `entryCount`, `generatedAt`).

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
- **Super Admin Email/Password Accounts (`abhinav@admin.com`, `varun@admin.com`)**:
  1. In **Firebase Console → Authentication → Sign-in method**, enable **Email/Password**.
  2. In **Firebase Console → Authentication → Users**, add the super admin account (`abhinav@admin.com` or `varun@admin.com`) with your chosen password.
  3. Public self-registration blocks these bootstrapped admin emails so only accounts created in Firebase Console can sign in with them.
- **Adding & Removing Admins**:
  1. Have the user sign in once (Google Sign-In or Create Account) and complete their employee profile.
  2. As a **Super Admin**, switch to the **Admin** workspace and open **Settings → Role & Administrator Management**.
  3. Change the user's **Role** dropdown to **Admin** (or **Super Admin**) to grant access, or change it back to **Employee** (or set **Account Status** to **Inactive**) to remove access.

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
| **Onboarding & Access** | **High** | Employees sign in once via Google or Email/Password; authenticated employee profiles automatically attach name & Employee ID to every daily work log and sync-up. |
| **Daily Input Effort** | **High** | Compressed voice dictation parses multi-task narratives ("from 9 to 11...") in ~1–2 seconds; Daily Sync-Up **Record & Transcribe** captures daily updates effortlessly. |
| **Admin Oversight & Drilldown** | **High** | Structured **Employees List → Day-Wise (Date First)** navigation for both Work Logs and Daily Sync-Ups eliminates flat-table clutter and preserves context per person and date. |
| **Mobile & Desktop Ergonomics** | **High** | Responsive sidebar + mobile drawer; prominent `44px` touch targets on **Record & Transcribe** and **Save Daily Sync-Up** buttons; live SSE report progress feedback. |
| **Reporting & Handoff** | **High** | One-click `.xlsx`, `.csv`, and Markdown exports plus fast/deep AI Day-Wise & Week-Wise executive digests turn raw employee updates into leadership-ready summaries. |

**Usability Caveats:**
- **Browser Microphone Permissions**: Voice recording requires HTTPS (or `localhost`) and user microphone permission; text entry remains available as a full-featured fallback at all times.

---

## Feasibility Analysis

### 1. Technical Feasibility — **Proven & Production-Ready**
- Uses a single unified Node.js 22 + Express runtime (`server.ts`) that serves both the Vite/React SPA and server-side Gemini endpoints on port `3000`, simplifying container deployment (e.g., Cloud Run).
- Audio capture relies on standard browser `MediaRecorder` (`24 kbps` mono Opus/WebM/MP4) and multimodal Gemini processing—requiring no external transcription infrastructure or media servers.

### 2. Operational & Cost Feasibility — **Highly Favorable**
- **Serverless Persistence**: Cloud Firestore eliminates database server administration and scales automatically with real-time `onSnapshot` listeners and minimal redundant document reads.
- **Fast & Cost-Efficient AI Usage**: Defaulting transcription, voice work-log extraction, and Fast Summary reports to `gemini-3.1-flash-lite` (zero thinking latency) keeps response times around ~1–2 seconds and token costs low, while Deep Analysis (`gemini-4-hydrogen`) remains available on demand.
- **Scaling Consideration**: Firestore daily read/write quotas and Gemini RPM limits should be monitored for larger organizations (>100 daily active employees); upgrading to Firebase Blaze and paid Gemini quotas scales seamlessly.

### 3. Security & Privacy Feasibility — **Strong**
- **Secret Isolation**: `GEMINI_API_KEY` stays strictly on the Express backend; no credentials are embedded in client bundles.
- **Strict Authenticated Access**: Unauthenticated link sharing is completely disabled; every `dailySyncUps` record is tied to `request.auth.uid` and deterministic `${employeeUid}_${date}` keys, while `syncUpReports` and cross-employee reads are strictly restricted to verified Admins (`isAdmin()`).

### 4. Organizational Adoption Feasibility — **High**
- Employees use one unified account for both daily Work Logs and Daily Sync-Ups, while Admins gain near-instant Day-Wise and Week-Wise AI intelligence across the entire workforce.
