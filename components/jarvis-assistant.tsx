"use client";

import { useEffect, useRef, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import {
  ArrowRight,
  Bot,
  Loader2,
  Mic,
  Send,
  ShoppingCart,
  Sparkles,
  Square,
  Volume2,
  X,
} from "lucide-react";
import {
  buildDeterministicBriefingText,
  runLocalJarvisCommand,
} from "@/lib/agent-engine";
import {
  detectPromptInjectionAttempt,
  sanitizeCatalogForAi,
} from "@/lib/ai-sanitizer";
import { auth } from "@/lib/firebase";
import {
  getCachedJarvisReply,
  getScreenAwareJarvisPrompts,
  setCachedJarvisReply,
} from "@/lib/jarvis-nlp-ext";
import type { AiLanguage } from "@/lib/pharmacy-types";
import { usePharmacy, type JarvisCartQueueItem } from "./firebase-provider";
import { Button, Card } from "./ui";

interface JarvisTurn {
  id: string;
  role: "user" | "assistant";
  text: string;
  navigatePath?: string;
  addToCartItems?: JarvisCartQueueItem[];
}

const QUICK_STARTERS: { label: string; query: string }[] = [
  { label: "Morning Watch", query: "Give me today's morning pharmacy briefing" },
  { label: "Add 10 Paracetamol", query: "Add 10 Paracetamol 500mg to POS" },
  { label: "What needs reorder?", query: "Which medicines are low stock or need reorder?" },
  { label: "Expiring soon", query: "Check FEFO expiring batches" },
];

export function JarvisAssistant() {
  const router = useRouter();
  const pathname = usePathname() || "/dashboard";
  const screenPrompts = getScreenAwareJarvisPrompts(pathname);
  const {
    isAuthorized,
    isDemo,
    isOnline,
    settings,
    drugsWithStock,
    stocks,
    sales,
    returns,
    shifts,
    sessions,
    auditEvents,
    controlledRegister,
    coldChainLogs,
    purchaseOrders,
    pettyExpenses,
    aiProposals,
    agentDigest,
    jarvisOpen,
    setJarvisOpen,
    queueJarvisCartItems,
  } = usePharmacy();

  const [language, setLanguage] = useState<AiLanguage>("en");
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  const [recording, setRecording] = useState(false);
  const [speakingId, setSpeakingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [turns, setTurns] = useState<JarvisTurn[]>([]);
  const [lastReferencedDrugId, setLastReferencedDrugId] = useState<string | undefined>(undefined);

  const inputRef = useRef<HTMLInputElement>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);

  // Global Ctrl+K / Cmd+K shortcut
  useEffect(() => {
    if (!isAuthorized) return;
    function handleKeyDown(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setJarvisOpen(!jarvisOpen);
      } else if (e.key === "Escape" && jarvisOpen) {
        setJarvisOpen(false);
      }
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isAuthorized, jarvisOpen, setJarvisOpen]);

  // Focus input when opened
  useEffect(() => {
    if (!jarvisOpen) return;
    const t = setTimeout(() => {
      inputRef.current?.focus();
    }, 40);
    return () => clearTimeout(t);
  }, [jarvisOpen]);

  const turnSeqRef = useRef(0);

  function nextTurnId(prefix: "u" | "a"): string {
    turnSeqRef.current += 1;
    return `${prefix}_${turnSeqRef.current}`;
  }

  async function submitQuery(rawQuery: string, forceLocal = false) {
    const clean = rawQuery.trim();
    if (!clean || loading) return;

    setError(null);
    setInput("");

    // Skill 074: Client-side pre-flight Prompt Injection Guard ($0 latency)
    const injection = detectPromptInjectionAttempt(clean);
    if (injection.blocked) {
      setTurns((prev) => [
        ...prev,
        { id: nextTurnId("u"), role: "user", text: clean },
        {
          id: nextTurnId("a"),
          role: "assistant",
          text: injection.reason || "Blocked by Zero-Trust AI Shield.",
          modelUsed: "Zero-Trust AI Shield",
        },
      ]);
      return;
    }

    const userTurnId = nextTurnId("u");
    setTurns((prev) => [...prev, { id: userTurnId, role: "user", text: clean }]);

    const lastDrugName = lastReferencedDrugId
      ? drugsWithStock.find((d) => d.id === lastReferencedDrugId)?.name
      : undefined;

    // Deterministic-First Router for Zero-Cost 0ms Clinical, Ops, Security, P&L, or Offline/Demo Sandbox
    const pendingProposalsCount = aiProposals.filter((p) => p.status === "PENDING").length;
    const localResult = runLocalJarvisCommand({
      query: clean,
      drugs: drugsWithStock,
      digest: agentDigest,
      language,
      lastReferencedDrugId,
      sales,
      stocks,
      purchaseOrders,
      pettyExpenses,
      shifts,
      auditEvents,
      sessions,
      returns,
      controlledRegister,
      coldChainLogs,
      settings,
      pendingProposalsCount,
    });
    if (localResult.referencedDrugId) {
      setLastReferencedDrugId(localResult.referencedDrugId);
    }

    const isDeterministicPriority =
      localResult.intent === "BLOCKED_SECURITY" ||
      localResult.intent === "ADD_TO_CART" ||
      localResult.intent === "NAVIGATE" ||
      localResult.intent === "SIG_CALC" ||
      localResult.intent === "FINANCIAL_QA" ||
      localResult.intent === "TRIAGE" ||
      localResult.intent === "REGIMEN" ||
      localResult.intent === "REORDER_ADVICE" ||
      localResult.intent === "EXPIRY_CHECK" ||
      localResult.intent === "EOD_READINESS" ||
      localResult.intent === "HEALTH_PROBE" ||
      localResult.intent === "SECURITY_AUDIT" ||
      localResult.intent === "COLD_CHAIN" ||
      localResult.intent === "STOCK_INTELLIGENCE" ||
      localResult.intent === "STAFF_QUIZ" ||
      localResult.intent === "BONUS_MATH";

    if (isDemo || !isOnline || forceLocal || isDeterministicPriority) {
      const replyTurnId = nextTurnId("a");
      setTurns((prev) => [
        ...prev,
        {
          id: replyTurnId,
          role: "assistant",
          text: localResult.replyText,
          navigatePath: localResult.navigatePath,
          addToCartItems: localResult.addToCartItems,
        },
      ]);
      return;
    }

    const cacheKey = `${language}:${lastDrugName ?? ""}:${clean}`;
    const cachedReply = getCachedJarvisReply(cacheKey);
    if (cachedReply) {
      setTurns((prev) => [
        ...prev,
        {
          id: nextTurnId("a"),
          role: "assistant",
          text: cachedReply,
          navigatePath: localResult.navigatePath,
          addToCartItems: localResult.addToCartItems,
        },
      ]);
      return;
    }

    setLoading(true);
    try {
      const idToken = await auth.currentUser?.getIdToken();
      if (!idToken) throw new Error("Sign in again to use Live J.A.R.V.I.S.");

      const res = await fetch("/api/ai/jarvis", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({
          query: clean,
          mode: "command",
          language,
          lastReferencedDrugName: lastDrugName,
          catalog: sanitizeCatalogForAi(drugsWithStock),
          summaryContext: buildDeterministicBriefingText(agentDigest, language),
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        error?: string;
        replyText?: string;
        navigatePath?: string;
        addToCartItems?: JarvisCartQueueItem[];
        model?: string;
      };
      if (!res.ok) {
        throw new Error(data.error || "J.A.R.V.I.S request failed.");
      }

      const replyText = data.replyText || "Done.";
      setCachedJarvisReply(cacheKey, replyText);
      const replyTurnId = nextTurnId("a");
      setTurns((prev) => [
        ...prev,
        {
          id: replyTurnId,
          role: "assistant",
          text: replyText,
          navigatePath: data.navigatePath,
          addToCartItems: data.addToCartItems,
          modelUsed: data.model,
        },
      ]);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to reach J.A.R.V.I.S.");
    } finally {
      setLoading(false);
    }
  }

  if (!isAuthorized || !jarvisOpen) return null;

  async function toggleVoiceRecording() {
    setError(null);

    if (recording && recorderRef.current) {
      recorderRef.current.stop();
      setRecording(false);
      return;
    }

    if (isDemo) {
      type SpeechRecognitionCtor = new () => {
        lang: string;
        interimResults: boolean;
        onresult: (ev: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void;
        onerror: () => void;
        onend: () => void;
        start: () => void;
      };
      const w = window as unknown as {
        SpeechRecognition?: SpeechRecognitionCtor;
        webkitSpeechRecognition?: SpeechRecognitionCtor;
      };
      const Recognition = w.SpeechRecognition || w.webkitSpeechRecognition;
      if (Recognition) {
        const rec = new Recognition();
        rec.lang = language === "si" ? "si-LK" : language === "ta" ? "ta-LK" : "en-US";
        rec.interimResults = false;
        setRecording(true);
        rec.onresult = (ev) => {
          const transcript = ev.results?.[0]?.[0]?.transcript ?? "";
          setRecording(false);
          if (transcript.trim()) void submitQuery(transcript);
        };
        rec.onerror = () => {
          setRecording(false);
          setError("Voice capture unavailable in this browser. Type or tap a quick command.");
        };
        rec.onend = () => setRecording(false);
        rec.start();
        return;
      }
      setError("Demo Sandbox uses text/quick-actions if browser Web Speech API is unavailable.");
      return;
    }

    if (!navigator.mediaDevices?.getUserMedia) {
      setError("Microphone API is not available in this browser.");
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mimeType = MediaRecorder.isTypeSupported("audio/webm")
        ? "audio/webm"
        : "audio/mp4";
      const recorder = new MediaRecorder(stream, { mimeType });
      audioChunksRef.current = [];

      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) audioChunksRef.current.push(ev.data);
      };
      recorder.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        const blob = new Blob(audioChunksRef.current, { type: mimeType });
        if (blob.size < 100) return;
        const reader = new FileReader();
        reader.onloadend = async () => {
          const dataUrl = String(reader.result || "");
          const base64 = dataUrl.includes(",") ? dataUrl.split(",")[1] : dataUrl;
          setLoading(true);
          try {
            const idToken = await auth.currentUser?.getIdToken();
            if (!idToken) throw new Error("Sign in required for voice transcription.");
            const res = await fetch("/api/ai/voice", {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                Authorization: `Bearer ${idToken}`,
              },
              body: JSON.stringify({
                action: "transcribe",
                audioBase64: base64,
                mimeType,
                language,
              }),
            });
            const data = (await res.json().catch(() => ({}))) as {
              transcript?: string;
              error?: string;
            };
            if (!res.ok) throw new Error(data.error || "Voice transcription failed.");
            setLoading(false);
            if (data.transcript?.trim()) {
              await submitQuery(data.transcript.trim());
            }
          } catch (err) {
            setLoading(false);
            setError(err instanceof Error ? err.message : "Voice transcription failed.");
          }
        };
        reader.readAsDataURL(blob);
      };

      recorderRef.current = recorder;
      recorder.start();
      setRecording(true);
    } catch {
      setError("Microphone permission denied or unavailable.");
      setRecording(false);
    }
  }

  async function speakTurn(turn: JarvisTurn) {
    if (speakingId === turn.id) return;
    setError(null);
    setSpeakingId(turn.id);

    if (isDemo || !isOnline) {
      if (typeof window !== "undefined" && "speechSynthesis" in window) {
        window.speechSynthesis.cancel();
        const utter = new SpeechSynthesisUtterance(turn.text);
        utter.lang = language === "si" ? "si-LK" : language === "ta" ? "ta-LK" : "en-US";
        utter.onend = () => setSpeakingId(null);
        utter.onerror = () => setSpeakingId(null);
        window.speechSynthesis.speak(utter);
      } else {
        setSpeakingId(null);
      }
      return;
    }

    try {
      const idToken = await auth.currentUser?.getIdToken();
      if (!idToken) throw new Error("Authentication required for voice playback.");
      const res = await fetch("/api/ai/voice", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({ action: "speak", text: turn.text.slice(0, 950), language }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        audioBase64?: string;
        mimeType?: string;
        error?: string;
      };
      if (!res.ok || !data.audioBase64) {
        throw new Error(data.error || "Audio generation unavailable.");
      }
      const audio = new Audio(`data:${data.mimeType || "audio/wav"};base64,${data.audioBase64}`);
      audio.onended = () => setSpeakingId(null);
      audio.onerror = () => setSpeakingId(null);
      await audio.play();
    } catch (e) {
      setSpeakingId(null);
      setError(e instanceof Error ? e.message : "Voice playback failed.");
    }
  }

  function applyItemsAndOpenPos(items: JarvisCartQueueItem[]) {
    queueJarvisCartItems(items);
    setJarvisOpen(false);
    router.push("/pos");
  }

  return (
    <div
      className="fixed inset-0 z-[65] flex items-center justify-center bg-[#020b1a]/82 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-label="J.A.R.V.I.S Pharmacy Copilot"
    >
      <Card className="flex max-h-[85vh] w-full max-w-2xl flex-col overflow-hidden border-brand-400/45 bg-[#051836] shadow-[0_24px_80px_-16px_rgba(40,168,234,0.45)]">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#14396b] px-5 py-3.5">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg border border-brand-400/40 bg-brand-600/25 text-brand-300">
              <Bot className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-sky-50">
                J.A.R.V.I.S Pharmacy Assistant
              </h2>
              <p className="text-[11px] text-sky-300/70">
                Press Ctrl+K anytime
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <div className="flex rounded-lg border border-[#1a4885] bg-[#04142b] p-0.5 text-[11px] font-medium">
              {(
                [
                  { code: "en", label: "EN" },
                  { code: "si", label: "සිංහල" },
                  { code: "ta", label: "தமிழ்" },
                ] as const
              ).map((lang) => (
                <button
                  key={lang.code}
                  type="button"
                  onClick={() => setLanguage(lang.code)}
                  className={`rounded-md px-2 py-1 transition ${
                    language === lang.code
                      ? "bg-brand-600 text-white"
                      : "text-sky-200/75 hover:text-white"
                  }`}
                >
                  {lang.label}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={() => setJarvisOpen(false)}
              aria-label="Close J.A.R.V.I.S"
              className="rounded-lg p-1.5 text-sky-300/75 hover:bg-[#0b254b] hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Conversation Area */}
        <div className="flex-1 space-y-3 overflow-y-auto px-5 py-4">
          {turns.length === 0 ? (
            <div className="space-y-4">
              <div className="rounded-xl border border-[#14396b] bg-[#04142b]/85 p-4 text-xs leading-relaxed text-sky-200/85">
                <p className="font-semibold text-sky-50">
                  Ask in English, Sinhala (සිංහල), or Tamil (தமிழ்)
                </p>
                <p className="mt-1">
                  Supports Singlish/Tanglish queries (e.g. &ldquo;sugar pethi&rdquo;, &ldquo;una
                  pethi&rdquo;), hands-free voice stock audit (&ldquo;Stock audit Paracetamol count
                  45&rdquo;), and screen-aware commands.
                </p>
              </div>
              <div>
                <p className="mb-2 text-[11px] font-medium uppercase tracking-wide text-sky-300/65">
                  Suggested Actions
                </p>
                <div className="grid gap-2 sm:grid-cols-2">
                  {screenPrompts.map((promptText) => (
                    <button
                      key={promptText}
                      type="button"
                      onClick={() => void submitQuery(promptText)}
                      className="flex items-center justify-between gap-2 rounded-lg border border-brand-400/35 bg-[#061c3d] px-3 py-2.5 text-left text-xs font-medium text-sky-100 transition hover:border-brand-400/70 hover:bg-[#0b254b]"
                    >
                      <span className="truncate">{promptText}</span>
                      <Sparkles className="h-3.5 w-3.5 shrink-0 text-brand-300" />
                    </button>
                  ))}
                  {QUICK_STARTERS.slice(0, 2).map((st) => (
                    <button
                      key={st.label}
                      type="button"
                      onClick={() => void submitQuery(st.query)}
                      className="flex items-center justify-between rounded-lg border border-[#1a4885] bg-[#061c3d] px-3 py-2.5 text-left text-xs font-medium text-sky-100 transition hover:border-brand-400/60 hover:bg-[#0b254b]"
                    >
                      <span>{st.label}</span>
                      <Sparkles className="h-3.5 w-3.5 shrink-0 text-brand-300" />
                    </button>
                  ))}
                </div>
              </div>
            </div>
          ) : (
            turns.map((turn) => (
              <div
                key={turn.id}
                className={`rounded-xl border p-3.5 text-xs ${
                  turn.role === "user"
                    ? "ml-10 border-brand-400/35 bg-brand-600/20 text-sky-50"
                    : "mr-6 border-[#14396b] bg-[#04142b] text-sky-100"
                }`}
              >
                <div className="mb-1.5 flex items-center justify-between gap-2">
                  <span className="font-semibold text-sky-200">
                    {turn.role === "user" ? "You" : "J.A.R.V.I.S"}
                  </span>
                  <div className="flex items-center gap-2">
                    {turn.role === "assistant" && (
                      <button
                        type="button"
                        onClick={() => void speakTurn(turn)}
                        className="inline-flex items-center gap-1 rounded border border-[#1a4885] bg-[#061c3d] px-2 py-0.5 text-[11px] text-sky-200 hover:text-white"
                      >
                        <Volume2 className="h-3 w-3 text-brand-300" />
                        {speakingId === turn.id ? "Speaking..." : "Listen"}
                      </button>
                    )}
                  </div>
                </div>
                <p className="whitespace-pre-line leading-relaxed">{turn.text}</p>

                {turn.addToCartItems && turn.addToCartItems.length > 0 && (
                  <div className="mt-3 flex flex-wrap gap-2">
                    <Button
                      type="button"
                      onClick={() => applyItemsAndOpenPos(turn.addToCartItems!)}
                      className="px-3 py-1.5 text-xs"
                    >
                      <ShoppingCart className="h-3.5 w-3.5" />
                      Add to POS &amp; Open
                    </Button>
                  </div>
                )}

                {turn.navigatePath &&
                  (!turn.addToCartItems || turn.addToCartItems.length === 0) && (
                    <div className="mt-3">
                      <Button
                        type="button"
                        variant="secondary"
                        onClick={() => {
                          setJarvisOpen(false);
                          router.push(turn.navigatePath!);
                        }}
                        className="px-3 py-1.5 text-xs"
                      >
                        Open {turn.navigatePath}
                        <ArrowRight className="h-3.5 w-3.5" />
                      </Button>
                    </div>
                  )}
              </div>
            ))
          )}

          {loading && (
            <div className="flex items-center gap-2 text-xs text-sky-300/80">
              <Loader2 className="h-3.5 w-3.5 animate-spin text-brand-400" />
              J.A.R.V.I.S is thinking...
            </div>
          )}

          {error && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-rose-400/35 bg-rose-500/15 px-3 py-2 text-xs text-rose-200">
              <span>{error}</span>
              {!isDemo && turns.some((t) => t.role === "user") && (
                <Button
                  type="button"
                  variant="secondary"
                  className="px-2.5 py-1 text-[11px]"
                  onClick={() => {
                    const lastUser = [...turns].reverse().find((t) => t.role === "user");
                    if (lastUser) void submitQuery(lastUser.text, true);
                  }}
                >
                  Run Offline Copilot
                </Button>
              )}
            </div>
          )}
        </div>

        {/* Input Footer */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void submitQuery(input);
          }}
          className="flex items-center gap-2 border-t border-[#14396b] bg-[#04142b] px-4 py-3"
        >
          <Button
            type="button"
            variant={recording ? "danger" : "secondary"}
            onClick={() => void toggleVoiceRecording()}
            aria-label={recording ? "Stop recording" : "Start voice command"}
            className="shrink-0 px-2.5 py-2"
          >
            {recording ? (
              <Square className="h-4 w-4" />
            ) : (
              <Mic className="h-4 w-4 text-brand-300" />
            )}
          </Button>
          <input
            ref={inputRef}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="Ask J.A.R.V.I.S: Add 10 Paracetamol, Check expiring batches..."
            className="flex-1 rounded-lg border border-[#1a4885] bg-[#051836] px-3 py-2 text-sm text-sky-50 placeholder:text-sky-400/50 outline-none focus:border-brand-400"
          />
          <Button type="submit" disabled={loading || !input.trim()} className="shrink-0">
            <Send className="h-4 w-4" />
            Ask
          </Button>
        </form>
      </Card>
    </div>
  );
}
