"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  ArrowUpRight,
  Bot,
  Boxes,
  Clock,
  CreditCard,
  DollarSign,
  History,
  PackageX,
  Pill,
  Receipt,
  Sparkles,
  TrendingUp,
} from "lucide-react";
import { usePharmacy } from "@/components/firebase-provider";
import { buildDeterministicBriefingText } from "@/lib/agent-engine";
import { formatChangesInline, parseChanges } from "@/lib/audit-diff";
import { formatMoney } from "@/lib/money";
import { Button, Card, PageHeader, StatusText } from "@/components/ui";

function KpiCard({
  label,
  value,
  sub,
  icon: Icon,
  href,
  tone = "default",
}: {
  label: string;
  value: string;
  sub?: string;
  icon: React.ComponentType<{ className?: string }>;
  href?: string;
  tone?: "default" | "warning" | "danger";
}) {
  const iconStyle =
    tone === "danger"
      ? "bg-rose-500/15 text-rose-300 border border-rose-400/25"
      : tone === "warning"
        ? "bg-amber-500/15 text-amber-300 border border-amber-400/25"
        : "bg-brand-600/20 text-brand-300 border border-brand-400/30";
  const valueStyle =
    tone === "danger"
      ? "text-rose-300"
      : tone === "warning"
        ? "text-amber-300"
        : "text-sky-50";

  const content = (
    <Card className="p-4 transition hover:border-brand-400/50 hover:bg-[#0a2245]">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-xs font-medium text-sky-300/75">{label}</p>
          <p className={`mt-1.5 truncate text-xl font-semibold tabular-nums ${valueStyle}`}>
            {value}
          </p>
          {sub && <p className="mt-1 truncate text-xs text-sky-300/55">{sub}</p>}
        </div>
        <div className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ${iconStyle}`}>
          <Icon className="h-4 w-4" />
        </div>
      </div>
    </Card>
  );

  return href ? <Link href={href}>{content}</Link> : content;
}

export default function DashboardPage() {
  const {
    user,
    profile,
    isDemo,
    isAuthorized,
    isManager,
    settings,
    drugsWithStock,
    stocks,
    sales,
    debtors,
    auditEvents,
    unreadAuditCount,
    aiProposals,
    agentDigest,
    seedStarterPharmacyCatalog,
  } = usePharmacy();
  const pendingProposalsCount = aiProposals.filter((p) => p.status === "PENDING").length;
  const [nowMs] = useState(() => Date.now());
  const [seeding, setSeeding] = useState(false);
  const [seedError, setSeedError] = useState<string | null>(null);
  // Morning Watch (zero-cost cron replacement): in-app digest card shown to
  // managers on first dashboard visit each day, computed locally from the
  // agent digest. Deferred: no unattended 06:00 push — that would need a
  // GitHub Actions schedule (data-free reminder or a read-only service
  // account + secrets, a trust expansion for the owner to approve).
  const [morningWatchDismissed, setMorningWatchDismissed] = useState(() => {
    if (typeof window === "undefined") return true;
    try {
      const today = new Date().toISOString().slice(0, 10);
      return window.localStorage.getItem("suwa-seva:morning-watch-seen") === today;
    } catch {
      return false;
    }
  });
  function dismissMorningWatch() {
    setMorningWatchDismissed(true);
    try {
      window.localStorage.setItem(
        "suwa-seva:morning-watch-seen",
        new Date().toISOString().slice(0, 10),
      );
    } catch {
      // dismissal is best-effort only
    }
  }

  const metrics = useMemo(() => {
    const startOfToday = new Date(nowMs);
    startOfToday.setHours(0, 0, 0, 0);
    const soonMs = nowMs + settings.expiryAlertDays * 86_400_000;

    let todayRevenue = 0;
    let todayCount = 0;
    let allTimeRevenue = 0;
    for (const s of sales) {
      allTimeRevenue += s.total;
      if (s.createdAt >= startOfToday) {
        todayRevenue += s.total;
        todayCount += 1;
      }
    }

    const activeDebtors = debtors.filter((d) => !d.settled);
    const outstandingDebt = activeDebtors.reduce(
      (sum, d) => sum + Math.max(0, d.amountOwed - d.deposit),
      0,
    );

    const outOfStock = drugsWithStock.filter((d) => d.available <= 0).length;
    const lowStock = drugsWithStock.filter(
      (d) =>
        d.available > 0 &&
        d.available <= (d.reorderLevel || settings.lowStockThreshold),
    ).length;
    const expiredDrugs = drugsWithStock.filter((d) => d.expiredQty > 0).length;
    const expiringSoonBatches = stocks.filter(
      (b) =>
        !b.quarantined &&
        b.remaining > 0 &&
        b.expiryDate.getTime() > nowMs &&
        b.expiryDate.getTime() <= soonMs,
    ).length;

    // 7-day revenue series
    const days: { label: string; total: number }[] = [];
    for (let i = 6; i >= 0; i--) {
      const dayStart = new Date();
      dayStart.setHours(0, 0, 0, 0);
      dayStart.setDate(dayStart.getDate() - i);
      const dayEnd = new Date(dayStart);
      dayEnd.setHours(23, 59, 59, 999);
      const daySum = sales
        .filter((s) => s.createdAt >= dayStart && s.createdAt <= dayEnd)
        .reduce((acc, s) => acc + s.total, 0);
      days.push({
        label: dayStart.toLocaleDateString(undefined, { weekday: "short" }),
        total: daySum,
      });
    }
    const maxDay = Math.max(1, ...days.map((d) => d.total));

    return {
      todayRevenue,
      todayCount,
      allTimeRevenue,
      outstandingDebt,
      activeDebtorsCount: activeDebtors.length,
      outOfStock,
      lowStock,
      expiredDrugs,
      expiringSoonBatches,
      days,
      maxDay,
    };
  }, [sales, debtors, drugsWithStock, stocks, settings, nowMs]);

  async function handleSeed() {
    if (!isAuthorized) return;
    setSeeding(true);
    setSeedError(null);
    try {
      await seedStarterPharmacyCatalog();
    } catch (e) {
      setSeedError(e instanceof Error ? e.message : "Failed to initialize catalog.");
    } finally {
      setSeeding(false);
    }
  }

  return (
    <>
      <PageHeader
        title={`Welcome, ${profile?.firstName || user?.displayName?.split(" ")[0] || "Team"}`}
        subtitle={`${settings.appName} · ${settings.branchName} · Currency ${settings.currency}`}
        action={
          <>
            {isManager && drugsWithStock.length === 0 && (
              <Button onClick={() => void handleSeed()} disabled={seeding}>
                <Sparkles className="h-4 w-4" />
                {seeding ? "Loading Catalog..." : "Load Starter Catalog"}
              </Button>
            )}
            <Link
              href="/pos"
              className="inline-flex items-center gap-2 rounded-lg border border-brand-400/30 bg-brand-600 px-4 py-2 text-sm font-medium text-white shadow-[0_6px_20px_-6px_rgba(40,168,234,0.55)] transition hover:bg-brand-500"
            >
              Open POS Terminal
              <ArrowUpRight className="h-4 w-4" />
            </Link>
          </>
        }
      />

      {seedError && (
        <Card className="mb-4 border-rose-400/35 bg-rose-500/15 p-3.5 text-sm text-rose-200">
          {seedError}
        </Card>
      )}

      {isManager && !morningWatchDismissed && (
        <Card className="mb-5 border-brand-400/35 bg-[#061c3d]/90 px-4 py-3">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="flex min-w-0 items-start gap-3">
              <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-brand-400/35 bg-brand-600/25 text-brand-300">
                <Sparkles className="h-4 w-4" />
              </div>
              <div className="min-w-0">
                <p className="text-xs font-semibold text-sky-50">
                  Morning Watch · {settings.branchName}
                </p>
                <p className="mt-1 whitespace-pre-line text-xs leading-relaxed text-sky-300/85">
                  {buildDeterministicBriefingText(agentDigest, "en")}
                </p>
              </div>
            </div>
            <div className="flex shrink-0 gap-2">
              <Link
                href="/assistant"
                className="inline-flex items-center gap-1.5 rounded-lg border border-brand-400/35 bg-brand-600/25 px-3 py-1.5 text-xs font-medium text-sky-50 transition hover:bg-brand-600/40 whitespace-nowrap"
              >
                Open Assistant
                <ArrowUpRight className="h-3.5 w-3.5" />
              </Link>
              <Button type="button" variant="secondary" onClick={dismissMorningWatch}>
                Dismiss for today
              </Button>
            </div>
          </div>
        </Card>
      )}

      {pendingProposalsCount > 0 && (
        <Card className="mb-5 border-brand-400/35 bg-[#061c3d]/90 px-4 py-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex min-w-0 items-center gap-3">
              <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-brand-400/35 bg-brand-600/25 text-brand-300">
                <Bot className="h-4 w-4" />
              </div>
              <div className="min-w-0">
                <p className="text-xs font-semibold text-sky-50">
                  {pendingProposalsCount} Pending Proposal(s) Ready for Review
                </p>
                <p className="truncate text-xs text-sky-300/80">
                  Smart reorder drafts, FEFO alerts, and operational recommendations await manager approval.
                </p>
              </div>
            </div>
            <Link
              href="/assistant"
              className="inline-flex items-center gap-1.5 rounded-lg border border-brand-400/35 bg-brand-600/25 px-3 py-1.5 text-xs font-medium text-sky-50 transition hover:bg-brand-600/40 whitespace-nowrap"
            >
              Review Proposals ({pendingProposalsCount})
              <ArrowUpRight className="h-3.5 w-3.5" />
            </Link>
          </div>
        </Card>
      )}

      {/* KPI Strip */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <KpiCard
          label="Today's Revenue"
          icon={DollarSign}
          value={formatMoney(metrics.todayRevenue, settings.currency)}
          sub={`${metrics.todayCount} completed sale(s)`}
        />
        <KpiCard
          label="Transactions Today"
          icon={Receipt}
          value={String(metrics.todayCount)}
          sub="Live counter volume"
          href="/reports"
        />
        <KpiCard
          label="All-Time Revenue"
          icon={TrendingUp}
          value={formatMoney(metrics.allTimeRevenue, settings.currency)}
          sub={`${sales.length} total receipts`}
          href="/reports"
        />
        <KpiCard
          label="Outstanding Credit"
          icon={CreditCard}
          value={formatMoney(metrics.outstandingDebt, settings.currency)}
          sub={`${metrics.activeDebtorsCount} open account(s)`}
          href="/debtors"
          tone={metrics.outstandingDebt > 0 ? "warning" : "default"}
        />
        <KpiCard
          label="Catalog SKUs"
          icon={Pill}
          value={String(drugsWithStock.length)}
          sub="Active formulary items"
          href="/drugs"
        />
        <KpiCard
          label="Out of Stock"
          icon={PackageX}
          value={String(metrics.outOfStock)}
          sub="Zero sellable units"
          href="/drugs"
          tone={metrics.outOfStock > 0 ? "danger" : "default"}
        />
        <KpiCard
          label="Low Stock Alerts"
          icon={AlertTriangle}
          value={String(metrics.lowStock)}
          sub="At or below reorder level"
          href="/drugs"
          tone={metrics.lowStock > 0 ? "warning" : "default"}
        />
        <KpiCard
          label={`Expiring <= ${settings.expiryAlertDays}d`}
          icon={Clock}
          value={String(metrics.expiringSoonBatches)}
          sub="FEFO priority batches"
          href="/stock"
          tone={metrics.expiringSoonBatches > 0 ? "warning" : "default"}
        />
      </div>

      {/* Analytics + Operational Attention */}
      <div className="mt-6 grid gap-6 lg:grid-cols-3">
        <Card className="p-5 lg:col-span-2">
          <div className="mb-4 flex items-center justify-between">
            <div>
              <h2 className="text-base font-semibold text-sky-50">
                7-Day Revenue Trajectory
              </h2>
              <p className="text-xs text-sky-300/70">
                Daily point-of-sale gross receipts ({settings.currency})
              </p>
            </div>
            <Link
              href="/reports"
              className="text-xs font-medium text-brand-300 hover:underline"
            >
              Full reports
            </Link>
          </div>
          <div className="flex h-44 items-end gap-3 pt-4">
            {metrics.days.map((day) => {
              const heightPct = Math.max(
                4,
                Math.round((day.total / metrics.maxDay) * 100),
              );
              return (
                <div
                  key={day.label}
                  className="flex flex-1 flex-col items-center gap-2"
                >
                  <span className="text-[11px] font-mono text-sky-300/75 tabular-nums">
                    {day.total > 0 ? formatMoney(day.total, settings.currency) : "—"}
                  </span>
                  <div className="flex h-28 w-full items-end">
                    <div
                      style={{ height: `${heightPct}%` }}
                      className={`w-full rounded-t-md transition-all ${
                        day.total > 0
                          ? "bg-gradient-to-t from-brand-700 via-brand-500 to-brand-300 shadow-[0_0_14px_rgba(40,168,234,0.45)]"
                          : "bg-[#0d274d]"
                      }`}
                    />
                  </div>
                  <span className="text-xs font-medium text-sky-200/80">
                    {day.label}
                  </span>
                </div>
              );
            })}
          </div>
        </Card>

        <Card className="p-5">
          <div className="mb-4 flex items-center justify-between">
            <h2 className="text-base font-semibold text-sky-50">
              Clinical &amp; Stock Watch
            </h2>
            <Boxes className="h-4 w-4 text-brand-400" />
          </div>
          <div className="space-y-3 text-sm">
            <div className="flex items-center justify-between border-b border-[#11305c] pb-2.5">
              <span className="text-sky-200/80">Out of stock items</span>
              <StatusText tone={metrics.outOfStock > 0 ? "danger" : "success"}>
                {metrics.outOfStock > 0 ? `${metrics.outOfStock} critical` : "Healthy"}
              </StatusText>
            </div>
            <div className="flex items-center justify-between border-b border-[#11305c] pb-2.5">
              <span className="text-sky-200/80">Low stock threshold</span>
              <StatusText tone={metrics.lowStock > 0 ? "warning" : "success"}>
                {metrics.lowStock > 0 ? `${metrics.lowStock} reorder` : "Healthy"}
              </StatusText>
            </div>
            <div className="flex items-center justify-between border-b border-[#11305c] pb-2.5">
              <span className="text-sky-200/80">Expiring batches</span>
              <StatusText tone={metrics.expiringSoonBatches > 0 ? "warning" : "success"}>
                {metrics.expiringSoonBatches > 0
                  ? `${metrics.expiringSoonBatches} batches`
                  : "None soon"}
              </StatusText>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-sky-200/80">Expired shelf stock</span>
              <StatusText tone={metrics.expiredDrugs > 0 ? "danger" : "success"}>
                {metrics.expiredDrugs > 0
                  ? `${metrics.expiredDrugs} blocked`
                  : "Clean"}
              </StatusText>
            </div>
          </div>
        </Card>
      </div>

      {/* Recent Sales */}
      <Card className="mt-6">
        <div className="flex items-center justify-between border-b border-[#11305c] px-5 py-3.5">
          <h2 className="text-base font-semibold text-sky-50">Recent Sales</h2>
          <Link
            href="/reports"
            className="text-xs font-medium text-brand-300 hover:underline"
          >
            View all transactions
          </Link>
        </div>
        {sales.length === 0 ? (
          <div className="px-5 py-10 text-center text-sm text-sky-300/60">
            No sales recorded in {isDemo ? "Demo Sandbox" : "suwaseva-db"} yet. Open the Point of Sale terminal to
            process the first transaction.
          </div>
        ) : (
          <div className="divide-y divide-[#11305c]">
            {sales.slice(0, 6).map((s) => (
              <div
                key={s.id}
                className="flex flex-wrap items-center justify-between gap-3 px-5 py-3 text-sm"
              >
                <div className="min-w-0">
                  <span className="font-mono text-xs font-semibold text-sky-50">
                    {s.serial}
                  </span>
                  <span className="ml-2 text-xs text-sky-300/70">
                    {s.itemCount} item(s) · {s.paymentMethod} · {s.soldByName}
                  </span>
                </div>
                <div className="flex items-center gap-4">
                  <span className="text-xs text-sky-300/60 tabular-nums">
                    {s.createdAt.toLocaleString()}
                  </span>
                  <span className="font-mono text-sm font-semibold text-brand-300 tabular-nums">
                    {formatMoney(s.total, settings.currency)}
                  </span>
                </div>
              </div>
            ))}
          </div>
        )}
      </Card>

      {/* Owner Live User Activity & Change Monitor */}
      {isManager && (
        <Card className="mt-6">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#11305c] px-5 py-3.5">
            <div className="flex items-center gap-2.5">
              <History className="h-4 w-4 text-brand-400" />
              <h2 className="text-base font-semibold text-sky-50">
                Live User Activity &amp; Change Monitor
              </h2>
              {unreadAuditCount > 0 && (
                <span className="rounded-full border border-amber-400/40 bg-amber-500/20 px-2 py-0.5 font-mono text-[11px] font-semibold text-amber-200">
                  {unreadAuditCount} new
                </span>
              )}
            </div>
            <Link
              href="/audit"
              className="text-xs font-medium text-brand-300 hover:underline"
            >
              Inspect character-level diffs
            </Link>
          </div>
          {auditEvents.length === 0 ? (
            <div className="px-5 py-8 text-center text-sm text-sky-300/60">
              No staff activity events recorded yet. Every edit, import, export, and sale appears here in real time.
            </div>
          ) : (
            <div className="divide-y divide-[#11305c]">
              {auditEvents.slice(0, 6).map((ev) => {
                const diffs = parseChanges(ev.changes);
                const inline = formatChangesInline(diffs, 3);
                return (
                  <div
                    key={ev.id}
                    className="flex flex-wrap items-start justify-between gap-3 px-5 py-3 text-xs"
                  >
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-semibold text-sky-50">
                          {ev.userName}
                        </span>
                        <span className="rounded border border-[#1a4885] bg-[#04142b] px-1.5 py-0.5 font-mono text-[11px] text-brand-300">
                          {ev.action}
                        </span>
                        {ev.target && (
                          <span className="text-sky-300/75">{ev.target}</span>
                        )}
                      </div>
                      <p className="text-sky-200/85">{ev.description}</p>
                      {inline && (
                        <p className="truncate font-mono text-[11px] text-amber-200/90">
                          {inline}
                        </p>
                      )}
                    </div>
                    <span className="shrink-0 font-mono text-[11px] text-sky-300/60 tabular-nums">
                      {ev.createdAt.toLocaleString()}
                    </span>
                  </div>
                );
              })}
            </div>
          )}
        </Card>
      )}
    </>
  );
}
