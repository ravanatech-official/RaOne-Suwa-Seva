"use client";

import { useMemo, useState } from "react";
import {
  AlertTriangle,
  Bot,
  CheckCircle2,
  ClipboardCheck,
  Copy,
  Check,
  HeartHandshake,
  Loader2,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Volume2,
  XCircle,
} from "lucide-react";
import { usePharmacy } from "@/components/firebase-provider";
import { ManagerGuard } from "@/components/auth-gate";
import { StepUpAuthModal } from "@/components/security-overlays";
import {
  buildDeterministicBriefingText,
  buildDeterministicCounseling,
} from "@/lib/agent-engine";
import { sanitizeCatalogForAi } from "@/lib/ai-sanitizer";
import { COMMON_ALLERGY_TAGS, evaluateClinicalSafety } from "@/lib/clinical-safety";
import { auth } from "@/lib/firebase";
import { formatMoney } from "@/lib/money";
import type { AiLanguage, AiProposalRecord } from "@/lib/pharmacy-types";
import { Button, Card, EmptyState, PageHeader, StatusText } from "@/components/ui";

type HubTab = "agent" | "briefing" | "counseling";

const TYPE_LABEL: Record<AiProposalRecord["type"], string> = {
  PO_DRAFT: "Smart PO Draft",
  EXPIRY_RESCUE: "FEFO Expiry Rescue",
  BRANCH_TRANSFER: "Branch Rebalance",
  ANOMALY_ALERT: "Security / Variance Alert",
  MORNING_BRIEFING: "Morning Briefing",
};

export default function AssistantHubPage() {
  const {
    isDemo,
    isManager,
    isOnline,
    settings,
    drugsWithStock,
    aiProposals,
    agentDigest,
    runAutonomousScan,
    approveAiProposal,
    dismissAiProposal,
    setJarvisOpen,
  } = usePharmacy();

  const [tab, setTab] = useState<HubTab>("agent");
  const [language, setLanguage] = useState<AiLanguage>("en");

  // Autonomous Agent state
  const [scanning, setScanning] = useState(false);
  const [scanNotice, setScanNotice] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [busyProposalId, setBusyProposalId] = useState<string | null>(null);
  const [stepUpTarget, setStepUpTarget] = useState<AiProposalRecord | null>(null);

  // Morning Briefing state
  const [briefingLoading, setBriefingLoading] = useState(false);
  const [briefingHeadline, setBriefingHeadline] = useState<string | null>(null);
  const [briefingBody, setBriefingBody] = useState<string | null>(null);
  const [briefingPriorities, setBriefingPriorities] = useState<string[]>([]);
  const [speakingBriefing, setSpeakingBriefing] = useState(false);

  // Trilingual Counseling state
  const [selectedDrugIds, setSelectedDrugIds] = useState<string[]>([]);
  const [selectedAllergies, setSelectedAllergies] = useState<string[]>([]);
  const [counselingLoading, setCounselingLoading] = useState(false);
  const [counselingText, setCounselingText] = useState<string | null>(null);
  const [copiedCounseling, setCopiedCounseling] = useState(false);

  const pendingProposals = useMemo(
    () => aiProposals.filter((p) => p.status === "PENDING"),
    [aiProposals],
  );
  const reviewedProposals = useMemo(
    () => aiProposals.filter((p) => p.status !== "PENDING").slice(0, 10),
    [aiProposals],
  );

  const selectedDrugs = useMemo(
    () => drugsWithStock.filter((d) => selectedDrugIds.includes(d.id)),
    [drugsWithStock, selectedDrugIds],
  );

  const liveSafetyAlerts = useMemo(
    () => evaluateClinicalSafety(selectedDrugs, selectedAllergies),
    [selectedDrugs, selectedAllergies],
  );

  async function handleRunScan() {
    setScanning(true);
    setActionError(null);
    setScanNotice(null);
    try {
      const created = await runAutonomousScan();
      setScanNotice(
        created > 0
          ? `Autonomous Agent scanned inventory, FEFO batches, shifts & SHA-256 chain: generated ${created} new approval card(s).`
          : "Autonomous Scan complete — all detected operational items already have active approval cards or healthy thresholds.",
      );
    } catch (e) {
      setActionError(e instanceof Error ? e.message : "Scan failed.");
    } finally {
      setScanning(false);
    }
  }

  async function executeApprove(proposal: AiProposalRecord) {
    setBusyProposalId(proposal.id);
    setActionError(null);
    setScanNotice(null);
    try {
      await approveAiProposal(proposal);
      setScanNotice(`Approved and logged to SHA-256 Audit Trail: ${proposal.title}`);
    } catch (e) {
      setActionError(e instanceof Error ? e.message : "Approval execution failed.");
    } finally {
      setBusyProposalId(null);
    }
  }

  async function handleDismiss(proposal: AiProposalRecord) {
    setBusyProposalId(proposal.id);
    setActionError(null);
    try {
      await dismissAiProposal(proposal);
    } catch (e) {
      setActionError(e instanceof Error ? e.message : "Could not dismiss proposal.");
    } finally {
      setBusyProposalId(null);
    }
  }

  async function handleGenerateBriefing() {
    setBriefingLoading(true);
    setActionError(null);

    if (isDemo || !isOnline) {
      const text = buildDeterministicBriefingText(agentDigest, language);
      setBriefingHeadline(`Morning Watch · ${settings.branchName}`);
      setBriefingBody(text);
      setBriefingPriorities(
        agentDigest.topProposals.slice(0, 4).map((p) => `${p.title} — ${p.recommendedAction}`),
      );
      setBriefingLoading(false);
      return;
    }

    try {
      const idToken = await auth.currentUser?.getIdToken();
      if (!idToken) throw new Error("Sign in again to generate Morning Briefing.");

      const res = await fetch("/api/ai/agent", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({ language, digest: agentDigest }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        error?: string;
        headline?: string;
        briefingText?: string;
        topPriorities?: string[];
      };
      if (!res.ok) throw new Error(data.error || "Failed to generate briefing.");
      setBriefingHeadline(data.headline || `Morning Watch · ${settings.branchName}`);
      setBriefingBody(data.briefingText || buildDeterministicBriefingText(agentDigest, language));
      setBriefingPriorities(data.topPriorities ?? []);
    } catch (e) {
      setActionError(e instanceof Error ? e.message : "Briefing request failed.");
    } finally {
      setBriefingLoading(false);
    }
  }

  async function handleSpeakBriefing() {
    const text = briefingBody || buildDeterministicBriefingText(agentDigest, language);
    setSpeakingBriefing(true);
    setActionError(null);

    if (isDemo || !isOnline) {
      if (typeof window !== "undefined" && "speechSynthesis" in window) {
        window.speechSynthesis.cancel();
        const utter = new SpeechSynthesisUtterance(text);
        utter.lang = language === "si" ? "si-LK" : language === "ta" ? "ta-LK" : "en-US";
        utter.onend = () => setSpeakingBriefing(false);
        utter.onerror = () => setSpeakingBriefing(false);
        window.speechSynthesis.speak(utter);
      } else {
        setSpeakingBriefing(false);
      }
      return;
    }

    try {
      const idToken = await auth.currentUser?.getIdToken();
      if (!idToken) throw new Error("Authentication required for speech playback.");
      const res = await fetch("/api/ai/voice", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({ action: "speak", text: text.slice(0, 950), language }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        audioBase64?: string;
        mimeType?: string;
        error?: string;
      };
      if (!res.ok || !data.audioBase64) throw new Error(data.error || "Audio generation failed.");
      const audio = new Audio(`data:${data.mimeType || "audio/wav"};base64,${data.audioBase64}`);
      audio.onended = () => setSpeakingBriefing(false);
      audio.onerror = () => setSpeakingBriefing(false);
      await audio.play();
    } catch (e) {
      setSpeakingBriefing(false);
      setActionError(e instanceof Error ? e.message : "Audio playback failed.");
    }
  }

  async function handleGenerateCounseling() {
    setCounselingLoading(true);
    setActionError(null);
    setCopiedCounseling(false);

    if (isDemo || !isOnline || selectedDrugs.length === 0) {
      setCounselingText(
        buildDeterministicCounseling(selectedDrugs, selectedAllergies, language),
      );
      setCounselingLoading(false);
      return;
    }

    try {
      const idToken = await auth.currentUser?.getIdToken();
      if (!idToken) throw new Error("Sign in again to generate counseling.");
      const res = await fetch("/api/ai/jarvis", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({
          mode: "counseling",
          language,
          allergies: selectedAllergies,
          cartNames: selectedDrugs.map((d) => d.name),
          catalog: sanitizeCatalogForAi(selectedDrugs),
          query: `Provide clear patient counseling directions and drug-safety cautions for: ${selectedDrugs
            .map((d) => d.name)
            .join(", ")}`,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        replyText?: string;
        error?: string;
      };
      if (!res.ok) throw new Error(data.error || "Counseling generation failed.");
      setCounselingText(
        data.replyText ||
          buildDeterministicCounseling(selectedDrugs, selectedAllergies, language),
      );
    } catch (e) {
      setActionError(e instanceof Error ? e.message : "Failed to generate counseling.");
    } finally {
      setCounselingLoading(false);
    }
  }

  function toggleDrugSelection(id: string) {
    setSelectedDrugIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
    );
  }

  function toggleAllergy(tag: string) {
    setSelectedAllergies((prev) =>
      prev.includes(tag) ? prev.filter((x) => x !== tag) : [...prev, tag],
    );
  }

  return (
    <>
      <PageHeader
        title="Autonomous Agent & J.A.R.V.I.S Hub"
        subtitle="Human-approved AI supply forecasting, FEFO expiry rescue, security watch & trilingual copilot"
        action={
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="secondary"
              onClick={() => setJarvisOpen(true)}
            >
              <Bot className="h-4 w-4 text-brand-300" />
              Open J.A.R.V.I.S (Ctrl+K)
            </Button>
            {isManager && (
              <Button
                type="button"
                onClick={() => void handleRunScan()}
                disabled={scanning}
              >
                <RefreshCw className={`h-4 w-4 ${scanning ? "animate-spin" : ""}`} />
                {scanning ? "Scanning..." : "Run Autonomous Scan"}
              </Button>
            )}
          </div>
        }
      />

      {/* Tabs + Language Switch */}
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-1.5 rounded-lg border border-[#14396b] bg-[#04142b] p-1">
          {(
            [
              { id: "agent", label: `Approval Cards (${pendingProposals.length})` },
              { id: "briefing", label: "Morning Briefing" },
              { id: "counseling", label: "Trilingual Counseling" },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={`rounded-md px-3 py-1.5 text-xs font-medium transition whitespace-nowrap ${
                tab === t.id
                  ? "bg-brand-600 text-white"
                  : "text-sky-200/80 hover:text-white"
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-1 rounded-lg border border-[#14396b] bg-[#04142b] p-1 text-xs font-medium">
          {(
            [
              { code: "en", label: "English" },
              { code: "si", label: "සිංහල" },
              { code: "ta", label: "தமிழ்" },
            ] as const
          ).map((l) => (
            <button
              key={l.code}
              type="button"
              onClick={() => setLanguage(l.code)}
              className={`rounded-md px-2.5 py-1 transition ${
                language === l.code
                  ? "bg-brand-600 text-white"
                  : "text-sky-200/75 hover:text-white"
              }`}
            >
              {l.label}
            </button>
          ))}
        </div>
      </div>

      {scanNotice && (
        <Card className="mb-4 border-emerald-400/35 bg-emerald-500/10 px-4 py-3 text-xs text-emerald-100">
          {scanNotice}
        </Card>
      )}
      {actionError && (
        <Card className="mb-4 border-rose-400/35 bg-rose-500/15 px-4 py-3 text-xs text-rose-100">
          {actionError}
        </Card>
      )}

      {/* TAB 1: Autonomous Agent Approval Cards */}
      {tab === "agent" && (
        <ManagerGuard>
          <div className="space-y-6">
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <Card className="p-4">
                <p className="text-xs text-sky-300/75">Pending Approvals</p>
                <p className="mt-1 font-mono text-xl font-semibold text-sky-50 tabular-nums">
                  {pendingProposals.length}
                </p>
              </Card>
              <Card className="p-4">
                <p className="text-xs text-sky-300/75">Low / Out of Stock SKUs</p>
                <p className="mt-1 font-mono text-xl font-semibold text-amber-300 tabular-nums">
                  {agentDigest.outOfStockCount + agentDigest.lowStockCount}
                </p>
              </Card>
              <Card className="p-4">
                <p className="text-xs text-sky-300/75">FEFO Expiring Batches</p>
                <p className="mt-1 font-mono text-xl font-semibold text-sky-50 tabular-nums">
                  {agentDigest.expiringBatchCount}
                </p>
              </Card>
              <Card className="p-4">
                <p className="text-xs text-sky-300/75">SHA-256 Chain Status</p>
                <div className="mt-1.5">
                  <StatusText tone={agentDigest.auditChainIntact ? "success" : "danger"}>
                    {agentDigest.auditChainIntact ? "Verified Intact" : "Break Detected"}
                  </StatusText>
                </div>
              </Card>
            </div>

            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-semibold text-sky-50">
                  Pending Human-Approval Proposals
                </h2>
                <span className="text-xs text-sky-300/70">
                  Zero autonomous writes — Manager approval required
                </span>
              </div>

              {pendingProposals.length === 0 ? (
                <EmptyState
                  icon={ClipboardCheck}
                  title="No pending Autonomous Agent proposals"
                  description="Run an Autonomous Scan anytime to analyze 30-day demand, FEFO expiring batches, branch imbalances, and audit integrity."
                  action={
                    <Button onClick={() => void handleRunScan()} disabled={scanning}>
                      <RefreshCw className="h-4 w-4" />
                      Run Autonomous Scan
                    </Button>
                  }
                />
              ) : (
                <div className="grid gap-4 md:grid-cols-2">
                  {pendingProposals.map((proposal) => (
                    <Card key={proposal.id} className="flex flex-col justify-between p-5">
                      <div className="space-y-2.5">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-mono text-[11px] font-semibold uppercase tracking-wide text-brand-300">
                            {TYPE_LABEL[proposal.type]}
                          </span>
                          <StatusText
                            tone={
                              proposal.severity === "CRITICAL"
                                ? "danger"
                                : proposal.severity === "WARNING"
                                  ? "warning"
                                  : "info"
                            }
                          >
                            {proposal.severity}
                          </StatusText>
                        </div>

                        <h3 className="text-sm font-semibold text-sky-50">
                          {proposal.title}
                        </h3>
                        <p className="text-xs leading-relaxed text-sky-200/85">
                          {proposal.summary}
                        </p>
                        <p className="text-xs font-medium text-brand-200">
                          Action: {proposal.recommendedAction}
                        </p>
                      </div>

                      <div className="mt-4 flex items-center justify-end gap-2 border-t border-[#11305c] pt-3">
                        <Button
                          type="button"
                          variant="ghost"
                          disabled={busyProposalId === proposal.id}
                          onClick={() => void handleDismiss(proposal)}
                          className="text-xs"
                        >
                          <XCircle className="h-3.5 w-3.5" />
                          Dismiss
                        </Button>
                        <Button
                          type="button"
                          disabled={busyProposalId === proposal.id}
                          onClick={() => {
                            if (settings.requireStepUpForSensitive) {
                              setStepUpTarget(proposal);
                            } else {
                              void executeApprove(proposal);
                            }
                          }}
                          className="text-xs"
                        >
                          <CheckCircle2 className="h-3.5 w-3.5" />
                          {busyProposalId === proposal.id
                            ? "Executing..."
                            : "Approve & Execute"}
                        </Button>
                      </div>
                    </Card>
                  ))}
                </div>
              )}
            </div>

            {reviewedProposals.length > 0 && (
              <Card className="p-5">
                <h2 className="mb-3 text-sm font-semibold text-sky-50">
                  Recent Reviewed Agent History
                </h2>
                <div className="divide-y divide-[#11305c]">
                  {reviewedProposals.map((item) => (
                    <div
                      key={item.id}
                      className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-xs"
                    >
                      <div className="min-w-0">
                        <p className="font-medium text-sky-100">{item.title}</p>
                        <p className="text-sky-300/70">
                          {TYPE_LABEL[item.type]} · Reviewed by {item.reviewedByName || "Manager"}
                        </p>
                      </div>
                      <StatusText tone={item.status === "APPROVED" ? "success" : "muted"}>
                        {item.status}
                      </StatusText>
                    </div>
                  ))}
                </div>
              </Card>
            )}
          </div>
        </ManagerGuard>
      )}

      {/* TAB 2: Morning Watch Briefing */}
      {tab === "briefing" && (
        <div className="grid gap-6 lg:grid-cols-3">
          <Card className="space-y-4 p-5 lg:col-span-2">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#11305c] pb-3">
              <div>
                <h2 className="text-base font-semibold text-sky-50">
                  {briefingHeadline || `Morning Watch Briefing · ${settings.branchName}`}
                </h2>
                <p className="text-xs text-sky-300/70">
                  Synthesized from Zero-PII pre-aggregated telemetry ({language.toUpperCase()})
                </p>
              </div>
              <div className="flex gap-2">
                <Button
                  type="button"
                  variant="secondary"
                  onClick={() => void handleSpeakBriefing()}
                  disabled={speakingBriefing}
                >
                  <Volume2 className="h-4 w-4 text-brand-300" />
                  {speakingBriefing ? "Speaking..." : "Listen"}
                </Button>
                <Button
                  type="button"
                  onClick={() => void handleGenerateBriefing()}
                  disabled={briefingLoading}
                >
                  {briefingLoading ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Sparkles className="h-4 w-4" />
                  )}
                  Generate Briefing
                </Button>
              </div>
            </div>

            <div className="rounded-xl border border-[#14396b] bg-[#04142b] p-4 text-sm leading-relaxed text-sky-100 whitespace-pre-line">
              {briefingBody || buildDeterministicBriefingText(agentDigest, language)}
            </div>

            {briefingPriorities.length > 0 && (
              <div className="space-y-2">
                <p className="text-xs font-semibold uppercase tracking-wide text-sky-300/75">
                  Priority Checklist
                </p>
                <ul className="space-y-1.5 text-xs text-sky-100">
                  {briefingPriorities.map((p, idx) => (
                    <li
                      key={idx}
                      className="rounded-lg border border-[#14396b] bg-[#04142b]/80 px-3 py-2"
                    >
                      {p}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </Card>

          <Card className="space-y-3 p-5">
            <div className="flex items-center gap-2 text-brand-300">
              <ShieldCheck className="h-4 w-4" />
              <h3 className="text-sm font-semibold text-sky-50">
                Blaze Zero-Cost &amp; Privacy Architecture
              </h3>
            </div>
            <div className="space-y-2.5 text-xs leading-relaxed text-sky-200/80">
              <p>
                <strong className="text-sky-50">Multi-Tab Offline Persistence:</strong> Firestore
                reads use IndexedDB local caching so repeat views cost $0 extra reads.
              </p>
              <p>
                <strong className="text-sky-50">Client Pre-Aggregation:</strong> 30-day sales and
                FEFO metrics are condensed into a ~350-byte telemetry summary before calling Gemini.
              </p>
              <p>
                <strong className="text-sky-50">Zero-PII Guard:</strong> Customer names, phone
                numbers, NIC IDs, and SLMC numbers are stripped before AI inference.
              </p>
              <div className="border-t border-[#11305c] pt-2 font-mono text-[11px] text-sky-300/75 tabular-nums">
                Today Revenue: {formatMoney(agentDigest.todayRevenueCents, settings.currency)}
              </div>
            </div>
          </Card>
        </div>
      )}

      {/* TAB 3: Trilingual Patient Counseling Studio */}
      {tab === "counseling" && (
        <div className="grid gap-6 lg:grid-cols-2">
          <Card className="space-y-4 p-5">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <HeartHandshake className="h-4 w-4 text-brand-300" />
                <h2 className="text-sm font-semibold text-sky-50">
                  Select Dispensed Medicines
                </h2>
              </div>
              <span className="text-xs text-sky-300/70 tabular-nums">
                {selectedDrugIds.length} selected
              </span>
            </div>

            <div className="max-h-56 divide-y divide-[#11305c] overflow-y-auto rounded-lg border border-[#14396b] bg-[#04142b]">
              {drugsWithStock.map((d) => {
                const checked = selectedDrugIds.includes(d.id);
                return (
                  <label
                    key={d.id}
                    className="flex cursor-pointer items-center justify-between gap-3 px-3 py-2 text-xs hover:bg-[#0b254b]"
                  >
                    <span className="flex items-center gap-2.5">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleDrugSelection(d.id)}
                      />
                      <span className="font-medium text-sky-50">{d.name}</span>
                    </span>
                    <span className="font-mono text-[11px] text-sky-300/70">
                      {d.category || d.form}
                    </span>
                  </label>
                );
              })}
            </div>

            <div>
              <p className="mb-2 text-xs font-medium text-sky-200">
                Patient Allergies (for Clinical Guard)
              </p>
              <div className="flex flex-wrap gap-1.5">
                {COMMON_ALLERGY_TAGS.map((tag) => {
                  const active = selectedAllergies.includes(tag);
                  return (
                    <button
                      key={tag}
                      type="button"
                      onClick={() => toggleAllergy(tag)}
                      className={`rounded-md border px-2.5 py-1 text-xs transition ${
                        active
                          ? "border-rose-400/60 bg-rose-500/20 text-rose-100"
                          : "border-[#1a4885] bg-[#04142b] text-sky-200/80 hover:border-brand-400/50"
                      }`}
                    >
                      {tag}
                    </button>
                  );
                })}
              </div>
            </div>

            {liveSafetyAlerts.length > 0 && (
              <div className="space-y-2 rounded-lg border border-amber-400/40 bg-amber-500/10 p-3 text-xs text-amber-100">
                <div className="flex items-center gap-1.5 font-semibold">
                  <AlertTriangle className="h-4 w-4 shrink-0" />
                  {liveSafetyAlerts[0].title}
                </div>
                <p>{liveSafetyAlerts[0].detail}</p>
              </div>
            )}

            <Button
              type="button"
              onClick={() => void handleGenerateCounseling()}
              disabled={counselingLoading || selectedDrugs.length === 0}
              className="w-full"
            >
              {counselingLoading ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Sparkles className="h-4 w-4" />
              )}
              Generate {language === "si" ? "Sinhala" : language === "ta" ? "Tamil" : "English"}{" "}
              Counseling Guide
            </Button>
          </Card>

          <Card className="flex flex-col justify-between space-y-4 p-5">
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-semibold text-sky-50">
                  Patient Take-Home Instructions
                </h2>
                {counselingText && (
                  <Button
                    type="button"
                    variant="secondary"
                    className="px-2.5 py-1 text-xs"
                    onClick={async () => {
                      if (navigator.clipboard && counselingText) {
                        await navigator.clipboard.writeText(counselingText);
                        setCopiedCounseling(true);
                        setTimeout(() => setCopiedCounseling(false), 2000);
                      }
                    }}
                  >
                    {copiedCounseling ? (
                      <>
                        <Check className="h-3.5 w-3.5 text-emerald-300" />
                        Copied
                      </>
                    ) : (
                      <>
                        <Copy className="h-3.5 w-3.5" />
                        Copy
                      </>
                    )}
                  </Button>
                )}
              </div>

              <div className="min-h-[220px] rounded-xl border border-[#14396b] bg-[#04142b] p-4 text-xs leading-relaxed text-sky-100 whitespace-pre-line">
                {counselingText ||
                  buildDeterministicCounseling(selectedDrugs, selectedAllergies, language)}
              </div>
            </div>
          </Card>
        </div>
      )}

      <StepUpAuthModal
        open={Boolean(stepUpTarget)}
        title="Approve Autonomous Agent Action"
        actionLabel={stepUpTarget?.title || "Authorize Agent Proposal"}
        onCancel={() => setStepUpTarget(null)}
        onVerified={() => {
          const target = stepUpTarget;
          setStepUpTarget(null);
          if (target) void executeApprove(target);
        }}
      />
    </>
  );
}
