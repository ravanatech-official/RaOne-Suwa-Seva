# RaOne Suwa Seva — Autonomous Pharmacy Agent & Multimodal J.A.R.V.I.S Engine Feasibility Analysis

**Prepared for:** Ravana Tech Leadership  
**Project:** RaOne Suwa Seva (`ravanatek` / `suwaseva-db` / `raone-suwa-seva.web.app`)  
**Status:** Step 02 Architecture & Feasibility Proposal (**Zero AI runtime code deployed in Step 01**)

---

## 1. Executive Verdict

**Verdict: 100% Architecturally Feasible & High-ROI on Existing Infrastructure.**

Because **RaOne Suwa Seva** already runs on a Next.js 16 App Router backend (`server.ts` / Cloud Run + Server API Routes) with strictly typed Firestore schemas across 17 collections, cryptographic SHA-256 audit logging, FEFO batch allocation, and an existing clinical safety rule engine, both the **Autonomous Pharmacy Agent** and the **Multimodal J.A.R.V.I.S Engine** can be integrated cleanly via `@google/genai` without re-architecting the database or breaking zero-trust RBAC.

### Key Infrastructure Prerequisite
| Component | Current Status (Free Tier) | Required Upgrade for Step 02 AI |
|---|---|---|
| **Firestore (`suwaseva-db`) & Firebase Auth** | Free Spark Tier compatible | Remains compatible on Spark for client auth/reads; **Cloud Scheduler / Cloud Run background cron** or **Firebase Functions v2** requires **Blaze (Pay-as-you-go)** (stays within free monthly quotas at pharmacy scale). |
| **Next.js API Routes (`/api/ai/*`)** | Active in Cloud Run / App Server | Requires **`process.env.GEMINI_API_KEY`** stored strictly on the server (never `NEXT_PUBLIC_`). |
| **Paid Tier Gemini Models** | Not enabled yet | Free-tier key supports `gemini-4-hydrogen` and basic Live prototypes; high-accuracy clinical reasoning (`gemini-4-neon`, `gemini-4-carbon`) requires a **billing-enabled Gemini API key** via Google AI Studio. |

---

## 2. Pillar A: Autonomous Pharmacy Agent Architecture

Unlike a passive chatbot, the **Autonomous Agent** acts as a background digital operations analyst that continuously monitors Firestore telemetry and writes **Pending Approval Action Cards** (never unreviewed auto-mutations).

### Core Autonomous Capabilities
1. **Predictive Demand Forecasting & Smart PO Drafting**
   - Reads rolling 30/60/90-day velocity from `sales` + lead times from `purchaseOrders` + current batch balances from `stocks`.
   - Identifies medicines approaching stock-out before the next supplier cycle and generates ready-to-dispatch `DRAFT` Purchase Orders split by preferred `supplierId`.
2. **FEFO Near-Expiry Rescue & Quarantine Agent**
   - Monitors `stocks` for batches expiring inside 45/30/14 days (`!quarantined && remaining > 0`).
   - Recommends branch rebalancing transfers (`STN` between higher-velocity branches like `MAIN-01` and `KDY-02`) or clearance discount campaigns within `settings.maxDiscountPct`.
3. **Anomaly & Shrinkage Sentinel**
   - Scans `auditEvents` (verifying `entryHash` integrity), `returns`, `shifts` cash drawer variances, and repeat manual discount overrides.
   - Pushes real-time structured alerts through the already-built SSRF-protected `/api/alerts/webhook` pipeline to Slack / Discord / Teams.
4. **Daily 07:00 Morning Manager Briefing**
   - Executed by **Cloud Scheduler -> `/api/agent/briefing`** (authenticated via OIDC/IAM service account or HMAC header) using Firebase Admin SDK + `gemini-4-hydrogen` (`ThinkingLevel.MEDIUM` structured JSON output).

### Recommended Execution Topology
- **Primary Engine (Best Fit):** **Next.js Cloud Run Backend + Google Cloud Scheduler** calling server-side TypeScript tool handlers (`@/lib/agent-tools/*`).
  - *Why over external agent frameworks:* Avoids duplicate infrastructure, shares exact TypeScript types (`DrugRecord`, `StockBatchRecord`, `ShiftRecord`) and `firestore.rules` semantics, and keeps cold starts low.

---

## 3. Pillar B: Multimodal J.A.R.V.I.S Engine (`@google/genai`)

J.A.R.V.I.S serves as an interactive voice, vision, and command copilot inside the pharmacy workstation (**Manager** & **Pharmacist** views).

### Model Mapping (`@google/genai` SDK)

| J.A.R.V.I.S Capability | Recommended Model | Modality & Latency Profile |
|---|---|---|
| **Multimodal Command Bar & Prescription / Handwritten Note Vision OCR** | `gemini-4-hydrogen` (Flash-tier) / `gemini-4-neon` (complex handwritten Rx) | Camera / upload image -> structured JSON extraction of `{ drugQueries[], dosageStrengths[], quantityPerItem[] }` mapped strictly against local `drugs` SKU catalog. |
| **Real-Time Duplex Voice Copilot (Hands-Free Dispensary Assistant)** | `gemini-3.8-live` / `gemini-3.8-live-extended-thinking` | Bidirectional PCM audio via Live API WebSocket bridge (`16 kHz` mic in -> `24 kHz` voice out) with server-side function calling for FEFO stock lookup and clinical DDI checks. |
| **Trilingual Sinhala / Tamil / English Audio Support** | `gemini-3.5-transcribe` / `gemini-3.5-live-translate-preview` | Transcribes pharmacist voice commands or translates patient counseling instructions (e.g., dosage directions in Sinhala/Tamil). |
| **Clinical & Audit Deep Root-Cause Investigation** | `gemini-4-carbon` (`ThinkingLevel.HIGH`) | Explains complex multi-drug interactions, variance root causes across shifts, and quarterly inventory turnover. |
| **Deterministic Safety Policy Gatekeeper** | `gemini-decision-1` (Decisions API) | Calibrated binary/rubric verification for high-risk workflow routing (requires human pharmacist override token). |

### UX Surfaces Inside RaOne Suwa Seva
1. **`Cmd+K` / Voice Orb Overlay** in the top shell (`components/sidebar.tsx` header): Speak *"Add 20 Paracetamol 500mg and 10 Amoxicillin to POS"* or *"Show batches expiring within 30 days in Kandy branch"*.
2. **Camera Prescription-to-Cart Scanner** inside `/pos`: Uses device camera (already supported via our `getUserMedia` pattern in `barcode-scanner-modal.tsx`) to capture a printed/handwritten prescription, runs structured vision extraction, cross-checks `evaluateClinicalSafety(...)`, and highlights unclear strengths in amber for **mandatory human verification**.

---

## 4. Strict Medical, NMRA Compliance & Cybersecurity Guardrails

To keep J.A.R.V.I.S strictly compliant with **NMRA (Sri Lanka)**, **HIPAA**, and Ravana Tech zero-trust standards:

1. **Zero-PII Prompt Redaction Layer (Mandatory Sanitizer)**
   - Before any data leaves `/api/ai/*` to Gemini APIs, server middleware strips `patientName`, `patientIdNo` (NIC/Passport), `phone`, `loyaltyPhone`, `email`, and exact `doctorRegNo`.
   - J.A.R.V.I.S reasons solely over anonymized drug names, generic ingredients, allergies, quantities, and tokenized batch IDs.
2. **Non-Overridable Deterministic Clinical Gate**
   - Deterministic `evaluateClinicalSafety()` (in `lib/clinical-safety.ts`) remains the **source of truth** for DDI/allergy alerts. AI can add counseling context, **never suppress or auto-check** `"Pharmacist Clinical Override Confirmed"`.
3. **Strict Human-in-the-Loop (HITL) Draft Pattern**
   - Autonomous Agent & Voice J.A.R.V.I.S **cannot directly execute** `completePosSale`, `saveStaffMember`, `revokeSession`, `receivePurchaseOrderGrn`, or `savePharmacySettings`.
   - Every mutating tool writes a **Draft / Action Proposal** rendered with a 1-click **"Approve & Execute"** button (protected by `StepUpAuthModal` + Firebase Auth Bearer JWT verification).
4. **Role-Based AI Tool Access (RBAC Parity)**
   - Every `/api/ai/*` route verifies `Authorization: Bearer <Firebase ID Token>` and checks `users/{uid}.role` via Firebase Admin SDK (`MANAGER` vs `PHARMACIST`) before exposing manager-only tools like audit analysis, staff metrics, or PO approvals.
5. **Immutable AI Provenance in SHA-256 Audit Chain**
   - All approved AI proposals record `AI_AGENT_APPROVE` / `JARVIS_ACTION` events inside `auditEvents` chained with SHA-256 hashes, making every AI-assisted action forensically traceable.

---

## 5. Estimated Operating Cost & Latency (Monthly Flagship Pharmacy Estimate)

Assuming ~150 POS transactions/day, 40 voice/vision J.A.R.V.I.S queries/day, and 1 daily Autonomous Morning Agent run (~3,000 total requests/month):

| Workload | Model Tier | Estimated Monthly Token / Audio Volume | Estimated Monthly Cost (USD) | Typical P95 Latency |
|---|---|---|---|---|
| **Morning Autonomous Agent + Anomaly Watch** | `gemini-4-hydrogen` | ~2.5M input / 0.4M output tokens | **$0.50 – $1.50** | ~1.5s – 3.0s (async cron) |
| **Prescription Vision OCR + Command Bar** | `gemini-4-hydrogen` / `gemini-4-neon` | ~1,200 scans/mo | **$1.00 – $4.50** | ~0.9s – 2.2s |
| **Real-Time Live Voice J.A.R.V.I.S** | `gemini-3.8-live` | ~300 audio mins/mo | **$3.00 – $8.00** | **< 450 ms** voice-to-voice |
| **Total Estimated AI API Cost** | — | — | **~$4.50 – $14.00 / month** | — |

---

## 6. 3-Phase Recommended Rollout Roadmap

- **Phase 1 — Safe Read-Only Intelligence & Morning Briefing (Week 1)**
  - Add server-side `/api/ai/briefing` & `/api/ai/clinical-explain` using `gemini-4-hydrogen` (works even in read-only safe mode; zero DB mutations).
  - Surface AI Insights panel on `/dashboard` + Sinhala/English patient counseling notes on POS receipts.
- **Phase 2 — Tool-Calling Autonomous Agent & Draft Proposals (Week 2–3)**
  - Add `/api/ai/agent` + `aiProposals` Firestore collection + Cloud Scheduler trigger.
  - Auto-draft low-stock `purchaseOrders`, inter-branch `stockTransfers`, and anomaly alerts with `StepUpAuthModal` 1-click Manager approval.
- **Phase 3 — Live Voice & Camera Prescription J.A.R.V.I.S (Week 4)**
  - Add server-side WebSocket bridge for `gemini-3.8-live` + Camera Prescription OCR modal inside `/pos`, strictly guarded by PII redaction and deterministic clinical verification.

---

> **Ready for Step 02 Approval:** Once you confirm `GEMINI_API_KEY` availability in your deployment secrets and approve Phase 1–3 scope, we can build Step 02 cleanly with zero disruption to Step 01 production workflows.
