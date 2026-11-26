"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { motion } from "motion/react";
import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  Database,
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
    connectionStatus,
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
    if (authReady && user) {
      router.replace("/dashboard");
    }
  }, [authReady, user, router]);

  async function handleGoogle() {
    setError(null);
    setNotice(null);
    setPending(true);
    try {
      await signInGoogle();
      router.replace("/dashboard");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Google sign-in failed.");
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
    <div className="flex min-h-screen items-center justify-center bg-slate-50 px-4 py-10">
      <motion.div
        initial={{ opacity: 0, y: 10 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.18 }}
        className="w-full max-w-md"
      >
        <div className="mb-6 text-center">
          <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-xl bg-brand-600 text-white">
            <ShieldPlus className="h-6 w-6" />
          </div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
            RaOne Suwa Seva
          </h1>
          <p className="mt-1 text-sm text-slate-500">
            Pharmacy Operations &amp; FEFO Inventory · Ravana Tech
          </p>
        </div>

        {connectionStatus === "database-missing" && (
          <div className="mb-4 flex items-start gap-2.5 rounded-xl border border-amber-200 bg-amber-50 p-3.5 text-xs leading-relaxed text-amber-900">
            <Database className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
            <div>
              <span className="font-semibold">suwaseva-db not provisioned yet:</span>{" "}
              You can sign in now, and run the Step 02 Cloud Shell script to create
              Firestore database <span className="font-mono">suwaseva-db</span> in{" "}
              <span className="font-mono">ravanatek</span>.
            </div>
          </div>
        )}

        <Card className="p-6">
          <Button
            type="button"
            variant="secondary"
            onClick={() => void handleGoogle()}
            disabled={pending}
            className="w-full py-2.5"
          >
            <Mail className="h-4 w-4 text-brand-600" />
            Continue with Google SSO
          </Button>

          <div className="my-5 flex items-center gap-3">
            <div className="h-px flex-1 bg-slate-200" />
            <span className="text-xs font-medium text-slate-400">
              or staff email
            </span>
            <div className="h-px flex-1 bg-slate-200" />
          </div>

          <div className="mb-4 grid grid-cols-2 gap-1 rounded-lg bg-slate-100 p-1">
            <button
              type="button"
              onClick={() => {
                setMode("signin");
                setError(null);
              }}
              className={`rounded-md py-1.5 text-xs font-medium transition ${
                mode === "signin"
                  ? "bg-white text-slate-900 shadow-xs"
                  : "text-slate-600 hover:text-slate-900"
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
                  ? "bg-white text-slate-900 shadow-xs"
                  : "text-slate-600 hover:text-slate-900"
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
              <div className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
                <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                <span>{error}</span>
              </div>
            )}

            {notice && (
              <div className="flex items-start gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800">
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

        <p className="mt-5 text-center text-xs text-slate-400">
          RaOne Suwa Seva · Powered by Ravana Tech · Project ravanatek
        </p>
      </motion.div>
    </div>
  );
}
