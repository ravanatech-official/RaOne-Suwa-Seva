"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { motion } from "motion/react";
import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  Database,
  FlaskConical,
  Lock,
  Mail,
  ShieldPlus,
} from "lucide-react";
import { usePharmacy } from "@/components/firebase-provider";
import { Button, Card, Input } from "@/components/ui";

export default function LoginPage() {
  const router = useRouter();
  const {
    user,
    authReady,
    isDemo,
    connectionStatus,
    enterDemoMode,
    signInGoogle,
    signInEmail,
    registerWithEmail,
  } = usePharmacy();

  const [mode, setMode] = useState<"signin" | "register">("signin");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  useEffect(() => {
    if (isDemo || (authReady && user)) {
      router.replace("/dashboard");
    }
  }, [authReady, isDemo, user, router]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    if (params.get("demo") === "1" && !user && !isDemo) {
      enterDemoMode();
      router.replace("/dashboard");
    }
  }, [user, isDemo, enterDemoMode, router]);

  function handleLaunchDemo() {
    setError(null);
    setNotice(null);
    enterDemoMode();
    router.replace("/dashboard");
  }

  async function handleGoogle() {
    setError(null);
    setNotice(null);
    setPending(true);
    try {
      await signInGoogle();
      router.replace("/dashboard");
    } catch (e) {
      const msg = e instanceof Error ? e.message : "Google sign-in failed.";
      if (msg.includes("auth/unauthorized-domain")) {
        setError(
          "This preview hostname is not listed in Firebase Auth Authorized Domains yet. Use 'Launch Demo Sandbox (Full Access)' above, or sign in via Work Email & Password / raone-suwa-seva.web.app.",
        );
      } else {
        setError(msg);
      }
    } finally {
      setPending(false);
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setNotice(null);
    setPending(true);
    try {
      if (mode === "signin") {
        await signInEmail(email, password);
        router.replace("/dashboard");
      } else {
        if (!firstName.trim() || !lastName.trim()) {
          setError("First and last name are required.");
          setPending(false);
          return;
        }
        await registerWithEmail(email, password, firstName, lastName);
        setNotice(
          "Account created. A verification link was sent to your email — verify it before signing in.",
        );
        setMode("signin");
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Authentication failed.");
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center px-4 py-10">
      <motion.div
        initial={{ opacity: 1, y: 0 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.18 }}
        className="w-full max-w-md"
      >
        <div className="mb-6 text-center">
          <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-xl bg-gradient-to-br from-brand-400 to-brand-700 text-white shadow-[0_0_28px_rgba(40,168,234,0.65)]">
            <ShieldPlus className="h-6 w-6" />
          </div>
          <h1 className="text-2xl font-semibold tracking-tight text-sky-50">
            RaOne Suwa Seva
          </h1>
          <p className="mt-1 text-sm text-sky-200/75">
            Pharmacy Operations &amp; FEFO Inventory · Ravana Tech
          </p>
        </div>

        {connectionStatus === "database-missing" && (
          <div className="mb-4 flex items-start gap-2.5 rounded-xl border border-amber-400/35 bg-amber-500/15 p-3.5 text-xs leading-relaxed text-amber-200">
            <Database className="mt-0.5 h-4 w-4 shrink-0 text-amber-300" />
            <div>
              <span className="font-semibold">suwaseva-db not provisioned yet:</span>{" "}
              You can sign in now, and run the Step 02 Cloud Shell script to create
              Firestore database <span className="font-mono">suwaseva-db</span> in{" "}
              <span className="font-mono">ravanatek</span>.
            </div>
          </div>
        )}

        {/* Unrestricted Isolated Demo Sandbox Card */}
        <Card className="mb-4 border-brand-400/45 bg-gradient-to-br from-brand-600/20 to-[#061c3d]/90 p-5">
          <div className="mb-2.5 flex items-start gap-3">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-brand-400/40 bg-brand-600/30 text-brand-200">
              <FlaskConical className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-white">
                Unrestricted Demo Sandbox
              </h2>
              <p className="mt-0.5 text-xs leading-relaxed text-sky-200/80">
                Try every Manager &amp; POS feature freely with pre-loaded FEFO stock — completely isolated from real pharmacy data.
              </p>
            </div>
          </div>
          <Button
            type="button"
            onClick={handleLaunchDemo}
            disabled={pending}
            className="w-full"
          >
            <FlaskConical className="h-4 w-4" />
            Launch Demo Sandbox (Full Access)
            <ArrowRight className="h-4 w-4" />
          </Button>
        </Card>

        <Card className="p-6">
          <Button
            type="button"
            variant="secondary"
            onClick={() => void handleGoogle()}
            disabled={pending}
            className="w-full py-2.5"
          >
            <Mail className="h-4 w-4 text-brand-300" />
            Continue with Google SSO
          </Button>

          <div className="my-5 flex items-center gap-3">
            <div className="h-px flex-1 bg-[#14396b]" />
            <span className="text-xs font-medium text-sky-300/60">
              or staff email
            </span>
            <div className="h-px flex-1 bg-[#14396b]" />
          </div>

          <div className="mb-4 grid grid-cols-2 gap-1 rounded-lg border border-[#14396b] bg-[#04142b] p-1">
            <button
              type="button"
              onClick={() => {
                setMode("signin");
                setError(null);
              }}
              className={`rounded-md py-1.5 text-xs font-medium transition ${
                mode === "signin"
                  ? "bg-brand-600 text-white shadow-xs"
                  : "text-sky-200/70 hover:text-white"
              }`}
            >
              Sign in
            </button>
            <button
              type="button"
              onClick={() => {
                setMode("register");
                setError(null);
              }}
              className={`rounded-md py-1.5 text-xs font-medium transition ${
                mode === "register"
                  ? "bg-brand-600 text-white shadow-xs"
                  : "text-sky-200/70 hover:text-white"
              }`}
            >
              Request Staff Access
            </button>
          </div>

          <form onSubmit={handleSubmit} className="space-y-3.5">
            {mode === "register" && (
              <div className="grid grid-cols-2 gap-3">
                <Input
                  label="First name"
                  value={firstName}
                  onChange={(e) => setFirstName(e.target.value)}
                  maxLength={64}
                  required
                />
                <Input
                  label="Last name"
                  value={lastName}
                  onChange={(e) => setLastName(e.target.value)}
                  maxLength={64}
                  required
                />
              </div>
            )}
            <Input
              label="Work email"
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="name@ravanatech.com"
              autoComplete="email"
              maxLength={160}
              required
            />
            <Input
              label="Password"
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoComplete={mode === "signin" ? "current-password" : "new-password"}
              minLength={8}
              required
            />

            {error && (
              <div className="flex items-start gap-2 rounded-lg border border-rose-400/35 bg-rose-500/15 px-3 py-2 text-xs text-rose-200">
                <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                <span>{error}</span>
              </div>
            )}

            {notice && (
              <div className="flex items-start gap-2 rounded-lg border border-brand-400/35 bg-brand-600/20 px-3 py-2 text-xs text-brand-100">
                <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                <span>{notice}</span>
              </div>
            )}

            <Button type="submit" className="w-full" disabled={pending}>
              <Lock className="h-4 w-4" />
              {pending
                ? "Authenticating..."
                : mode === "signin"
                  ? "Sign in"
                  : "Create Staff Account"}
              <ArrowRight className="h-4 w-4" />
            </Button>
          </form>
        </Card>

        <p className="mt-5 text-center text-xs text-sky-300/60">
          RaOne Suwa Seva · Powered by Ravana Tech · Project ravanatek
        </p>
      </motion.div>
    </div>
  );
}
