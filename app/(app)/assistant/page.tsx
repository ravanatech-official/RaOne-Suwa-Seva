"use client";

import { useMemo, useState } from "react";
import {
  Activity,
  AlertTriangle,
  ArrowRightLeft,
  BookOpenCheck,
  Bot,
  CalendarClock,
  Check,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  Copy,
  GraduationCap,
  HeartHandshake,
  Loader2,
  RefreshCw,
  Search,
  ShieldCheck,
  Sparkles,
  Stethoscope,
  TrendingUp,
  Volume2,
  XCircle,
} from "lucide-react";
import { usePharmacy } from "@/components/firebase-provider";
import { ManagerGuard } from "@/components/auth-gate";
import { StepUpAuthModal } from "@/components/security-overlays";
import {
  buildDeterministicBriefingText,
  buildDeterministicCounseling,
  computeProposalAcceptanceRatePct,
  getAgentFeedbackStats,
  runClosingBellEodChecklist,
  runLocalJarvisCommand,
  STAFF_COMPETENCY_QUIZ,
} from "@/lib/agent-engine";
import { sanitizeCatalogForAi } from "@/lib/ai-sanitizer";
import { runNightlySyntheticHealthProbe } from "@/lib/blaze-ops";
import { COMMON_ALLERGY_TAGS, evaluateClinicalSafety } from "@/lib/clinical-safety";
import { auth } from "@/lib/firebase";
import {
  buildComplexRegimenSchedule,
  evaluateMultiSymptomTriage,
  getDeviceCoachingScript,
} from "@/lib/jarvis-clinical-skills";
import {
  formatElderlyLargePrintGuide,
  generateShiftHandoverNarrative,
} from "@/lib/jarvis-nlp-ext";
import { formatMoney } from "@/lib/money";
import type { AiLanguage, AiProposalRecord } from "@/lib/pharmacy-types";
import {
  SKILL_PILLARS,
  SKILLS_200_REGISTRY,
  type SkillPillar,
} from "@/lib/skills-registry";
import {
  computeCrossBranchGravityRebalance,
  computeExpiryClearanceMarkdowns,
  computeStockoutRunwayDays,
  detectChronicDropoffs,
  detectSupplierPriceCreep,
} from "@/lib/supply-chain-intelligence";
import {
  Button,
  Card,
  EmptyState,
  PageHeader,
  Select,
  StatusText,
  Table,
  Td,
  Th,
} from "@/components/ui";

type HubTab = "agent" | "predictive" | "briefing" | "counseling" | "skills" | "eod";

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
    drugs,
    drugsWithStock,
    stocks,
    sales,
    shifts,
    purchaseOrders,
    pettyExpenses,
    branches,
    auditEvents,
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

  // Synthetic Health Probe state
  const [probeVisible, setProbeVisible] = useState(false);

  // Morning Briefing state
  const [briefingLoading, setBriefingLoading] = useState(false);
  const [briefingHeadline, setBriefingHeadline] = useState<string | null>(null);
  const [briefingBody, setBriefingBody] = useState<string | null>(null);
  const [briefingPriorities, setBriefingPriorities] = useState<string[]>([]);
  const [speakingBriefing, setSpeakingBriefing] = useState(false);

  // Trilingual Counseling, Regimen & Device Coaching state
  const [selectedDrugIds, setSelectedDrugIds] = useState<string[]>([]);
  const [selectedAllergies, setSelectedAllergies] = useState<string[]>([]);
  const [counselingLoading, setCounselingLoading] = useState(false);
  const [counselingText, setCounselingText] = useState<string | null>(null);
  const [copiedCounseling, setCopiedCounseling] = useState(false);
  const [elderlyLargePrint, setElderlyLargePrint] = useState(false);
  const [deviceScriptTopic, setDeviceScriptTopic] = useState<
    "NONE" | "MDI_INHALER" | "INSULIN_PEN" | "POST_VACCINE"
  >("NONE");

  // Skills 200 Explorer & Live Triage Sandbox state
  const [skillSearch, setSkillSearch] = useState("");
  const [skillPillar, setSkillPillar] = useState<"ALL" | SkillPillar>("ALL");
  const [triageInput, setTriageInput] = useState("");
  const [sandboxOutput, setSandboxOutput] = useState<string | null>(null);

  // Staff Competency Micro-Quiz state (Skill 197)
  const [quizAnswers, setQuizAnswers] = useState<Record<string, number>>({});
  const [feedbackRefreshKey, setFeedbackRefreshKey] = useState(0);

  const pendingProposals = useMemo(
    () => aiProposals.filter((p) => p.status === "PENDING"),
    [aiProposals],
  );
  const reviewedProposals = useMemo(
    () => aiProposals.filter((p) => p.status !== "PENDING").slice(0, 10),
    [aiProposals],
  );

  // Logics 41, 42, 43, 44, 48, 99
  const runwayItems = useMemo(
    () => computeStockoutRunwayDays(drugsWithStock, sales),
    [drugsWithStock, sales],
  );
  const clearanceMarkdowns = useMemo(
    () => computeExpiryClearanceMarkdowns(stocks, settings.maxDiscountPct ?? 25),
    [stocks, settings.maxDiscountPct],
  );
  const branchRebalances = useMemo(
    () => computeCrossBranchGravityRebalance(drugs, stocks, branches),
    [drugs, stocks, branches],
  );
  const priceCreepAlerts = useMemo(
    () => detectSupplierPriceCreep(stocks, 8),
    [stocks],
  );
  const chronicDropoffs = useMemo(
    () => detectChronicDropoffs(sales, drugs, 35),
    [sales, drugs],
  );
  const healthProbe = useMemo(
    () =>
      runNightlySyntheticHealthProbe({
        auditEvents,
        stocks,
        drugsWithStock,
        settings,
      }),
    [auditEvents, stocks, drugsWithStock, settings],
  );

  const selectedDrugs = useMemo(
    () => drugsWithStock.filter((d) => selectedDrugIds.includes(d.id)),
    [drugsWithStock, selectedDrugIds],
  );

  const liveSafetyAlerts = useMemo(
    () => evaluateClinicalSafety(selectedDrugs, selectedAllergies),
    [selectedDrugs, selectedAllergies],
  );

  const regimenSlots = useMemo(
    () => buildComplexRegimenSchedule(selectedDrugs, language),
    [selectedDrugs, language],
  );

  const triageResult = useMemo(
    () => (triageInput.trim() ? evaluateMultiSymptomTriage(triageInput, drugsWithStock, language) : null),
    [triageInput, drugsWithStock, language],
  );

  const filteredSkills = useMemo(() => {
    const q = skillSearch.trim().toLowerCase();
    return SKILLS_200_REGISTRY.filter((sk) => {
      if (skillPillar !== "ALL" && sk.pillar !== skillPillar) return false;
      if (!q) return true;
      return (
        sk.id.includes(q) ||
        sk.title.toLowerCase().includes(q) ||
        sk.pillar.toLowerCase().includes(q) ||
        sk.moduleRef.toLowerCase().includes(q)
      );
    });
  }, [skillSearch, skillPillar]);

  const eodChecklist = useMemo(
    () =>
      runClosingBellEodChecklist({
        shifts,
        stocks,
        auditEvents,
        pendingProposalsCount: pendingProposals.length,
      }),
    [shifts, stocks, auditEvents, pendingProposals.length],
  );

  const shiftHandoverSummary = useMemo(() => {
    const latestShift = shifts[0];
    return generateShiftHandoverNarrative({
      branchName: settings.branchName,
      outgoingCashier: latestShift?.cashierName ?? "Active Pharmacist",
      salesCount: agentDigest.todaySalesCount,
      expectedCashFormatted: formatMoney(latestShift?.expectedCashCents ?? agentDigest.todayRevenueCents, settings.currency),
      varianceFormatted: formatMoney(latestShift?.varianceCents ?? 0, settings.currency),
      lowStockCount: agentDigest.lowStockCount + agentDigest.outOfStockCount,
      pendingProposalsCount: pendingProposals.length,
    });
  }, [shifts, settings.branchName, settings.currency, agentDigest, pendingProposals.length]);

  const feedbackStats = useMemo(() => {
    void feedbackRefreshKey;
    return getAgentFeedbackStats();
  }, [feedbackRefreshKey]);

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
      setFeedbackRefreshKey((k) => k + 1);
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
      setFeedbackRefreshKey((k) => k + 1);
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
        subtitle="Human-approved AI supply forecasting, predictive demand sentinel, FEFO expiry clearance & trilingual copilot"
        action={
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="secondary"
              onClick={() => setProbeVisible((v) => !v)}
            >
              <Activity className="h-4 w-4 text-emerald-300" />
              Health Probe ({healthProbe.healthScore}%)
            </Button>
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

      {probeVisible && (
        <Card className="mb-5 space-y-3 border-emerald-400/35 bg-emerald-500/10 p-4">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-white">
              Synthetic System Health Probe · Score {healthProbe.healthScore}/100
            </h2>
            <StatusText tone={healthProbe.healthScore === 100 ? "success" : "warning"}>
              {healthProbe.healthScore === 100 ? "ALL CHECKS PASS" : "WARNINGS PRESENT"}
            </StatusText>
          </div>
          <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
            {healthProbe.checks.map((ck) => (
              <div
                key={ck.name}
                className="rounded-lg border border-[#14396b] bg-[#04142b] p-3 text-xs"
              >
                <p className="font-semibold text-sky-50">{ck.name}</p>
                <p className="mt-1 text-sky-200/80">{ck.detail}</p>
                <p className="mt-1 font-mono text-[10px]">
                  <StatusText
                    tone={
                      ck.status === "PASS"
                        ? "success"
                        : ck.status === "WARN"
                          ? "warning"
                          : "danger"
                    }
                  >
                    {ck.status}
                  </StatusText>
                </p>
              </div>
            ))}
          </div>
        </Card>
      )}

      {/* Tabs + Language Switch */}
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-1.5 rounded-lg border border-[#14396b] bg-[#04142b] p-1">
          {(
            [
              { id: "agent", label: `Approval Cards (${pendingProposals.length})` },
              { id: "predictive", label: "Predictive Sentinels" },
              { id: "briefing", label: "Morning Briefing" },
              { id: "counseling", label: "Counseling & Regimen" },
              { id: "skills", label: `Skills 200 (${SKILLS_200_REGISTRY.length})` },
              { id: "eod", label: "EOD & Staff Quiz" },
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
                  message="No pending Autonomous Agent proposals. Run an Autonomous Scan anytime to analyze 30-day demand, FEFO expiring batches, branch imbalances, and audit integrity."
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
                                  : "neutral"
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
                      <StatusText tone={item.status === "APPROVED" ? "success" : "neutral"}>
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

      {/* TAB 2: Predictive Sentinels (Logics 41-44, 48) */}
      {tab === "predictive" && (
        <div className="space-y-6">
          <div className="grid gap-6 lg:grid-cols-2">
            {/* Stockout Runway Countdown Timers (Logic 41) */}
            <Card>
              <div className="flex items-center gap-2 border-b border-[#11305c] px-5 py-3.5">
                <Clock className="h-4 w-4 text-brand-300" />
                <h2 className="text-sm font-semibold text-sky-50">
                  Stockout Runway Countdown Timers
                </h2>
              </div>
              {runwayItems.length === 0 ? (
                <EmptyState message="No catalog SKUs to forecast." />
              ) : (
                <Table>
                  <thead>
                    <tr>
                      <Th>Medicine</Th>
                      <Th>On Hand</Th>
                      <Th>Velocity / Day</Th>
                      <Th className="text-right">Runway</Th>
                    </tr>
                  </thead>
                  <tbody>
                    {runwayItems.slice(0, 8).map((r) => (
                      <tr key={r.drugId}>
                        <Td className="text-xs font-medium text-sky-50">{r.drugName}</Td>
                        <Td className="font-mono text-xs tabular-nums">{r.available}</Td>
                        <Td className="font-mono text-xs tabular-nums">{r.dailyVelocity}</Td>
                        <Td className="text-right font-mono text-xs">
                          <StatusText
                            tone={
                              r.runwayDays <= 5
                                ? "danger"
                                : r.runwayDays <= 14
                                  ? "warning"
                                  : "success"
                            }
                          >
                            {r.runwayDays}d
                          </StatusText>
                        </Td>
                      </tr>
                    ))}
                  </tbody>
                </Table>
              )}
            </Card>

            {/* Expiry Clearance Markdown Optimizer (Logic 42) */}
            <Card>
              <div className="flex items-center gap-2 border-b border-[#11305c] px-5 py-3.5">
                <TrendingUp className="h-4 w-4 text-amber-300" />
                <h2 className="text-sm font-semibold text-sky-50">
                  Expiry Clearance Markdown Optimizer (&lt;=30d)
                </h2>
              </div>
              {clearanceMarkdowns.length === 0 ? (
                <EmptyState message="No active batches within 30 days of expiry." />
              ) : (
                <Table>
                  <thead>
                    <tr>
                      <Th>Medicine &amp; Batch</Th>
                      <Th>Days Left</Th>
                      <Th>Markdown</Th>
                      <Th className="text-right">Clearance Price</Th>
                    </tr>
                  </thead>
                  <tbody>
                    {clearanceMarkdowns.map((m) => (
                      <tr key={m.stockId}>
                        <Td className="text-xs font-medium text-sky-50">
                          {m.drugName}{" "}
                          <span className="font-mono text-sky-300/75">({m.batchNo})</span>
                        </Td>
                        <Td className="font-mono text-xs text-rose-300">{m.daysLeft}d</Td>
                        <Td className="font-mono text-xs text-amber-300">
                          -{m.suggestedDiscountPct}%
                        </Td>
                        <Td className="text-right font-mono text-xs font-semibold text-emerald-300 tabular-nums">
                          {formatMoney(m.discountedPriceCents, settings.currency)}
                        </Td>
                      </tr>
                    ))}
                  </tbody>
                </Table>
              )}
            </Card>
          </div>

          <div className="grid gap-6 lg:grid-cols-3">
            {/* Cross-Branch Gravity Balancer (Logic 43) */}
            <Card className="p-4 space-y-3">
              <div className="flex items-center gap-2 border-b border-[#11305c] pb-2">
                <ArrowRightLeft className="h-4 w-4 text-brand-300" />
                <h3 className="text-xs font-semibold uppercase tracking-wide text-sky-100">
                  Cross-Branch Gravity Balancer
                </h3>
              </div>
              {branchRebalances.length === 0 ? (
                <p className="text-xs text-sky-300/70">
                  Branch stock distribution is balanced.
                </p>
              ) : (
                <div className="space-y-2 text-xs">
                  {branchRebalances.map((rb) => (
                    <div
                      key={`${rb.drugId}-${rb.toBranchId}`}
                      className="rounded border border-[#14396b] bg-[#04142b] p-2.5"
                    >
                      <p className="font-semibold text-sky-50">
                        {rb.drugName} × {rb.suggestedQty}
                      </p>
                      <p className="text-sky-300/80">
                        {rb.fromBranchName} -&gt; {rb.toBranchName}
                      </p>
                    </div>
                  ))}
                </div>
              )}
            </Card>

            {/* Supplier Price-Creep Alerts (Logic 44) */}
            <Card className="p-4 space-y-3">
              <div className="flex items-center gap-2 border-b border-[#11305c] pb-2">
                <AlertTriangle className="h-4 w-4 text-rose-300" />
                <h3 className="text-xs font-semibold uppercase tracking-wide text-sky-100">
                  Supplier Price-Creep Sentinel (&gt;=8%)
                </h3>
              </div>
              {priceCreepAlerts.length === 0 ? (
                <p className="text-xs text-sky-300/70">
                  No abnormal wholesale cost spikes detected.
                </p>
              ) : (
                <div className="space-y-2 text-xs">
                  {priceCreepAlerts.map((pc) => (
                    <div
                      key={pc.drugId}
                      className="rounded border border-rose-400/35 bg-rose-500/10 p-2.5"
                    >
                      <p className="font-semibold text-rose-100">
                        {pc.drugName} (+{pc.jumpPct}%)
                      </p>
                      <p className="text-rose-200/80">
                        {pc.supplierName}:{" "}
                        {formatMoney(pc.previousCostCents, settings.currency)} -&gt;{" "}
                        {formatMoney(pc.latestCostCents, settings.currency)}
                      </p>
                    </div>
                  ))}
                </div>
              )}
            </Card>

            {/* Chronic Patient Drop-Off Sentinel (Logic 48) */}
            <Card className="p-4 space-y-3">
              <div className="flex items-center gap-2 border-b border-[#11305c] pb-2">
                <HeartHandshake className="h-4 w-4 text-amber-300" />
                <h3 className="text-xs font-semibold uppercase tracking-wide text-sky-100">
                  Chronic Refill Drop-Off Sentinel
                </h3>
              </div>
              {chronicDropoffs.length === 0 ? (
                <p className="text-xs text-sky-300/70">
                  No overdue chronic refill patients (&gt;=35 days) detected.
                </p>
              ) : (
                <div className="space-y-2 text-xs">
                  {chronicDropoffs.slice(0, 5).map((cd, i) => (
                    <div
                      key={`${cd.patientKey}-${i}`}
                      className="rounded border border-amber-400/35 bg-amber-500/10 p-2.5"
                    >
                      <p className="font-semibold text-amber-100">{cd.patientKey}</p>
                      <p className="text-amber-200/85">
                        {cd.drugName} · {cd.daysSinceLastFill}d since last fill
                      </p>
                    </div>
                  ))}
                </div>
              )}
            </Card>
          </div>
        </div>
      )}

      {/* TAB 3: Morning Watch Briefing */}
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

      {/* TAB 4: Trilingual Patient Counseling Studio */}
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

              <div
                className={`min-h-[200px] rounded-xl border border-[#14396b] bg-[#04142b] p-4 leading-relaxed text-sky-100 whitespace-pre-line ${
                  elderlyLargePrint ? "text-base font-medium" : "text-xs"
                }`}
              >
                {elderlyLargePrint
                  ? formatElderlyLargePrintGuide(
                      selectedDrugs.map((d) => {
                        const slot = regimenSlots.find((s) =>
                          s.medicines.some((m) => m.drugName === d.name),
                        );
                        return {
                          drugName: d.name,
                          timingLine: slot
                            ? `${slot.timeLabel} · ${slot.mealRelation}`
                            : "Take as directed",
                        };
                      }),
                      language,
                    )
                  : counselingText ||
                    buildDeterministicCounseling(selectedDrugs, selectedAllergies, language)}
                {deviceScriptTopic !== "NONE" &&
                  `\n\n${getDeviceCoachingScript(deviceScriptTopic, language)}`}
              </div>

              {regimenSlots.length > 0 && (
                <div className="space-y-2 rounded-xl border border-[#14396b] bg-[#04142b] p-3.5">
                  <div className="flex items-center gap-2 text-xs font-semibold text-brand-200">
                    <CalendarClock className="h-4 w-4" />
                    Smart Daily Regimen Timetable (2h Conflict Spacing)
                  </div>
                  <div className="space-y-1.5 text-xs">
                    {regimenSlots.map((slot) => (
                      <div
                        key={slot.timeLabel}
                        className="rounded border border-[#11305c] bg-[#061c3d] px-3 py-2"
                      >
                        <p className="font-semibold text-sky-50">
                          {slot.timeLabel} · {slot.mealRelation}
                        </p>
                        <p className="text-sky-200/85">
                          {slot.medicines
                            .map((m) => `${m.drugName} (${m.instruction})`)
                            .join(" | ")}
                        </p>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <div className="flex flex-wrap items-center gap-2 border-t border-[#11305c] pt-3">
                <label className="flex items-center gap-2 text-xs text-sky-200">
                  <input
                    type="checkbox"
                    checked={elderlyLargePrint}
                    onChange={(e) => setElderlyLargePrint(e.target.checked)}
                  />
                  Elderly Large-Print Format
                </label>
                <div className="ml-auto w-52">
                  <Select
                    aria-label="Device coaching script"
                    value={deviceScriptTopic}
                    onChange={(e) =>
                      setDeviceScriptTopic(
                        e.target.value as "NONE" | "MDI_INHALER" | "INSULIN_PEN" | "POST_VACCINE",
                      )
                    }
                  >
                    <option value="NONE">No Device Script</option>
                    <option value="MDI_INHALER">MDI Inhaler Coaching</option>
                    <option value="INSULIN_PEN">Insulin Pen Coaching</option>
                    <option value="POST_VACCINE">Post-Vaccine Care</option>
                  </Select>
                </div>
              </div>
            </div>
          </Card>
        </div>
      )}

      {/* TAB 5: Ultra-Capable Skills 200 Matrix & Triage Sandbox */}
      {tab === "skills" && (
        <div className="space-y-6">
          <div className="grid gap-6 lg:grid-cols-2">
            {/* Interactive Skill 001 Multi-Symptom Triage Copilot */}
            <Card className="space-y-3 p-5">
              <div className="flex items-center gap-2 border-b border-[#11305c] pb-2">
                <Stethoscope className="h-4 w-4 text-brand-300" />
                <h2 className="text-sm font-semibold text-sky-50">
                  Multi-Symptom Triage Copilot (Skill 001)
                </h2>
              </div>
              <input
                value={triageInput}
                onChange={(e) => setTriageInput(e.target.value)}
                placeholder='Type symptoms e.g. "fever and headache", "gastritis", or red-flag "chest pain"'
                className="w-full rounded-lg border border-[#1a4885] bg-[#04142b] px-3 py-2 text-xs text-sky-50 placeholder:text-sky-400/50 outline-none focus:border-brand-400"
              />
              {triageResult && (
                <div
                  className={`rounded-lg border p-3 text-xs ${
                    triageResult.isRedFlag
                      ? "border-rose-400/50 bg-rose-500/15 text-rose-100"
                      : "border-emerald-400/35 bg-emerald-500/10 text-emerald-100"
                  }`}
                >
                  <p className="font-semibold">{triageResult.headline}</p>
                  <p className="mt-1">{triageResult.guidance}</p>
                  {triageResult.suggestedOtcDrugs.length > 0 && (
                    <p className="mt-1.5 font-mono text-[11px]">
                      In-Stock OTC Candidates:{" "}
                      {triageResult.suggestedOtcDrugs
                        .map((d) => `${d.name} (${d.available} ${d.unit})`)
                        .join(", ")}
                    </p>
                  )}
                </div>
              )}
            </Card>

            {/* Instant 200-Skill Sandbox Output */}
            <Card className="space-y-3 p-5">
              <div className="flex items-center justify-between border-b border-[#11305c] pb-2">
                <div className="flex items-center gap-2">
                  <Sparkles className="h-4 w-4 text-brand-300" />
                  <h2 className="text-sm font-semibold text-sky-50">
                    Live Deterministic Skill Sandbox ($0 Cost)
                  </h2>
                </div>
                <Button
                  type="button"
                  variant="secondary"
                  className="px-2.5 py-1 text-xs"
                  onClick={() => setJarvisOpen(true)}
                >
                  Open J.A.R.V.I.S
                </Button>
              </div>
              <div className="min-h-[84px] rounded-lg border border-[#14396b] bg-[#04142b] p-3 text-xs leading-relaxed text-sky-100 whitespace-pre-line">
                {sandboxOutput ||
                  'Click "Test Skill" on any interactive skill below (e.g., 001 Triage, 002 Regimen, 021 Singlish, 074 Jailbreak Shield, 092 Rx Calculator, 112 True Net Profit) to execute instantly.'}
              </div>
            </Card>
          </div>

          {/* Search & Pillar Filter + 200 Skills Table */}
          <Card className="space-y-4 p-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-semibold text-sky-50">
                  All {SKILLS_200_REGISTRY.length} Capabilities Registered Across 10 Pillars
                </h2>
                <p className="text-xs text-sky-300/75">
                  Showing {filteredSkills.length} of {SKILLS_200_REGISTRY.length} live system skills
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <div className="relative w-64">
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-sky-400/60" />
                  <input
                    value={skillSearch}
                    onChange={(e) => setSkillSearch(e.target.value)}
                    placeholder="Search skill #, name, or module..."
                    className="w-full rounded-lg border border-[#1a4885] bg-[#04142b] py-1.5 pl-8 pr-3 text-xs text-sky-50 placeholder:text-sky-400/50 outline-none focus:border-brand-400"
                  />
                </div>
                <div className="w-64">
                  <Select
                    aria-label="Filter skills by pillar"
                    value={skillPillar}
                    onChange={(e) => setSkillPillar(e.target.value as "ALL" | SkillPillar)}
                  >
                    <option value="ALL">All 10 Pillars (200 Skills)</option>
                    {SKILL_PILLARS.map((p) => (
                      <option key={p} value={p}>
                        {p}
                      </option>
                    ))}
                  </Select>
                </div>
              </div>
            </div>

            <div className="max-h-[420px] overflow-y-auto rounded-lg border border-[#14396b]">
              <Table>
                <thead>
                  <tr>
                    <Th>#</Th>
                    <Th>Pillar</Th>
                    <Th>Skill Capability</Th>
                    <Th>Execution Tier</Th>
                    <Th>Module Hook</Th>
                    <Th className="text-right">Action</Th>
                  </tr>
                </thead>
                <tbody>
                  {filteredSkills.map((sk) => (
                    <tr key={sk.id} className="hover:bg-[#0b254b]/60">
                      <Td className="font-mono text-xs text-brand-300">{sk.id}</Td>
                      <Td className="text-xs text-sky-300/80">{sk.pillar}</Td>
                      <Td className="text-xs font-medium text-sky-50">{sk.title}</Td>
                      <Td>
                        <StatusText
                          tone={
                            sk.mode === "DETERMINISTIC_FREE"
                              ? "success"
                              : sk.mode === "AUTONOMOUS_AGENT"
                                ? "warning"
                                : "neutral"
                          }
                        >
                          {sk.mode === "DETERMINISTIC_FREE"
                            ? "$0 Local"
                            : sk.mode === "AUTONOMOUS_AGENT"
                              ? "Autonomous"
                              : "Gemini Hybrid"}
                        </StatusText>
                      </Td>
                      <Td className="font-mono text-[11px] text-sky-300/75">{sk.moduleRef}</Td>
                      <Td className="text-right">
                        {sk.sampleCommand ? (
                          <Button
                            type="button"
                            variant="secondary"
                            className="px-2.5 py-1 text-[11px]"
                            onClick={() => {
                              const out = runLocalJarvisCommand({
                                query: sk.sampleCommand!,
                                drugs: drugsWithStock,
                                digest: agentDigest,
                                language,
                                sales,
                                stocks,
                                purchaseOrders,
                                pettyExpenses,
                              });
                              setSandboxOutput(
                                `[Skill #${sk.id}: ${sk.sampleCommand}]\n\n${out.replyText}`,
                              );
                            }}
                          >
                            Test Skill
                          </Button>
                        ) : (
                          <span className="text-[11px] text-sky-400/60">Active</span>
                        )}
                      </Td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            </div>
          </Card>
        </div>
      )}

      {/* TAB 6: Closing-Bell EOD Reconciliation, Closed-Loop Agent Learning & Staff Competency Quiz */}
      {tab === "eod" && (
        <div className="space-y-6">
          <div className="grid gap-6 lg:grid-cols-2">
            {/* Closing-Bell EOD Reconciliation Agent (Skill 146) */}
            <Card className="space-y-4 p-5">
              <div className="flex items-center justify-between border-b border-[#11305c] pb-3">
                <div className="flex items-center gap-2">
                  <ClipboardCheck className="h-4 w-4 text-brand-300" />
                  <h2 className="text-sm font-semibold text-sky-50">
                    Closing-Bell EOD Reconciliation Agent (Skill 146)
                  </h2>
                </div>
                <StatusText tone={eodChecklist.readyToClose ? "success" : "warning"}>
                  Score {eodChecklist.scorePct}%
                </StatusText>
              </div>
              <div className="space-y-2">
                {eodChecklist.items.map((item) => (
                  <div
                    key={item.id}
                    className="flex items-start justify-between gap-3 rounded-lg border border-[#14396b] bg-[#04142b] p-3 text-xs"
                  >
                    <div>
                      <p className="font-semibold text-sky-50">{item.label}</p>
                      <p className="mt-0.5 text-sky-300/80">{item.detail}</p>
                    </div>
                    <StatusText tone={item.passed ? "success" : "warning"}>
                      {item.passed ? "PASS" : "CHECK"}
                    </StatusText>
                  </div>
                ))}
              </div>
              <div className="rounded-lg border border-[#14396b] bg-[#04142b] p-3 text-xs leading-relaxed text-sky-200 whitespace-pre-line">
                {shiftHandoverSummary}
              </div>
            </Card>

            {/* Closed-Loop Self-Improving Agent Feedback Brain (Skill 200) */}
            <Card className="space-y-4 p-5">
              <div className="flex items-center gap-2 border-b border-[#11305c] pb-3">
                <BookOpenCheck className="h-4 w-4 text-emerald-300" />
                <h2 className="text-sm font-semibold text-sky-50">
                  Closed-Loop Agent Learning Scoreboard (Skill 200)
                </h2>
              </div>
              <p className="text-xs text-sky-300/80">
                Tracks Manager Approval vs Dismissal signals across every proposal category with zero extra Firestore writes to continuously calibrate autonomous suggestions.
              </p>
              <div className="space-y-2">
                {(Object.keys(TYPE_LABEL) as AiProposalRecord["type"][]).map((type) => {
                  const bucket = feedbackStats[type];
                  const rate = computeProposalAcceptanceRatePct(feedbackStats, type);
                  return (
                    <div
                      key={type}
                      className="flex items-center justify-between rounded-lg border border-[#14396b] bg-[#04142b] px-3.5 py-2.5 text-xs"
                    >
                      <span className="font-medium text-sky-50">{TYPE_LABEL[type]}</span>
                      <span className="font-mono text-sky-200 tabular-nums">
                        +{bucket.approved} / -{bucket.dismissed}{" "}
                        <span className="ml-2 text-brand-300">
                          {rate === null ? "Calibrating" : `${rate}% Accept`}
                        </span>
                      </span>
                    </div>
                  );
                })}
              </div>
            </Card>
          </div>

          {/* Interactive Staff Competency Micro-Quiz Engine (Skill 197) */}
          <Card className="space-y-4 p-5">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#11305c] pb-3">
              <div className="flex items-center gap-2">
                <GraduationCap className="h-4 w-4 text-brand-300" />
                <h2 className="text-sm font-semibold text-sky-50">
                  Pharmacist Clinical Competency Micro-Quiz (Skill 197)
                </h2>
              </div>
              <StatusText tone="neutral">
                Answered {Object.keys(quizAnswers).length}/{STAFF_COMPETENCY_QUIZ.length} · Correct{" "}
                {
                  STAFF_COMPETENCY_QUIZ.filter((q) => quizAnswers[q.id] === q.correctIndex)
                    .length
                }
              </StatusText>
            </div>
            <div className="grid gap-4 md:grid-cols-2">
              {STAFF_COMPETENCY_QUIZ.map((q) => {
                const chosen = quizAnswers[q.id];
                const answered = typeof chosen === "number";
                const isCorrect = answered && chosen === q.correctIndex;
                return (
                  <div
                    key={q.id}
                    className="space-y-2 rounded-lg border border-[#14396b] bg-[#04142b] p-4 text-xs"
                  >
                    <p className="font-mono text-[11px] text-brand-300">{q.topic}</p>
                    <p className="font-semibold text-sky-50">{q.question}</p>
                    <div className="space-y-1.5">
                      {q.options.map((opt, idx) => (
                        <button
                          key={opt}
                          type="button"
                          onClick={() =>
                            setQuizAnswers((prev) => ({ ...prev, [q.id]: idx }))
                          }
                          className={`w-full rounded border px-3 py-1.5 text-left transition ${
                            chosen === idx
                              ? idx === q.correctIndex
                                ? "border-emerald-400/60 bg-emerald-500/20 text-emerald-100"
                                : "border-rose-400/60 bg-rose-500/20 text-rose-100"
                              : "border-[#1a4885] bg-[#061c3d] text-sky-200 hover:border-brand-400/60"
                          }`}
                        >
                          {opt}
                        </button>
                      ))}
                    </div>
                    {answered && (
                      <p
                        className={`mt-1 text-[11px] ${
                          isCorrect ? "text-emerald-300" : "text-amber-300"
                        }`}
                      >
                        {isCorrect ? "Correct: " : "Review: "}
                        {q.explanation}
                      </p>
                    )}
                  </div>
                );
              })}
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
