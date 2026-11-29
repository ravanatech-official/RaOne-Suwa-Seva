"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";
import {
  Activity,
  BarChart3,
  Bot,
  Boxes,
  Building2,
  ClipboardList,
  CreditCard,
  History,
  LayoutDashboard,
  Lock,
  LogOut,
  Menu,
  Pill,
  Scale,
  Settings,
  ShieldPlus,
  ShoppingBag,
  Truck,
  Users,
  X,
} from "lucide-react";
import { clsx } from "@/lib/clsx";
import { usePharmacy } from "./firebase-provider";
import { OfflineIndicator, PWAInstallButton } from "./pwa-controls";

type NavItem = {
  href: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  managerOnly?: boolean;
};

const NAV_GROUPS: { title: string; items: NavItem[] }[] = [
  {
    title: "Operations",
    items: [
      { href: "/dashboard", label: "Overview", icon: LayoutDashboard },
      { href: "/pos", label: "Point of Sale", icon: ShoppingBag },
      { href: "/assistant", label: "J.A.R.V.I.S & Agent", icon: Bot },
      { href: "/debtors", label: "Debtors", icon: CreditCard },
      { href: "/compliance", label: "Returns & Narcotics", icon: Scale },
      { href: "/operations", label: "Shifts & Branches", icon: Building2 },
    ],
  },
  {
    title: "Inventory",
    items: [
      { href: "/drugs", label: "Drugs Catalog", icon: Pill },
      { href: "/stock", label: "Stock & FEFO", icon: Boxes },
      { href: "/orders", label: "Purchase Orders", icon: ClipboardList, managerOnly: true },
      { href: "/suppliers", label: "Suppliers", icon: Truck, managerOnly: true },
    ],
  },
  {
    title: "Governance",
    items: [
      { href: "/reports", label: "Reports", icon: BarChart3 },
      { href: "/audit", label: "Audit Trail", icon: History, managerOnly: true },
      { href: "/staff", label: "Staff & Access", icon: Users, managerOnly: true },
      { href: "/settings", label: "Settings", icon: Settings, managerOnly: true },
    ],
  },
];

export function Sidebar() {
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const {
    profile,
    user,
    isDemo,
    isManager,
    settings,
    branches,
    activeBranchId,
    setActiveBranchId,
    aiProposals,
    setJarvisOpen,
    unreadAuditCount,
    lockTerminal,
    logout,
  } = usePharmacy();

  const pendingProposalsCount = aiProposals.filter(
    (p) => p.status === "PENDING",
  ).length;

  const fullName = profile
    ? `${profile.firstName} ${profile.lastName}`
    : user?.displayName || user?.email || "Staff";
  const initials = fullName
    .split(/\s+/)
    .map((p) => p[0])
    .slice(0, 2)
    .join("")
    .toUpperCase();

  return (
    <>
      {/* Mobile top bar */}
      <div className="no-print flex items-center justify-between border-b border-[#14396b] bg-[#04142c]/95 px-4 py-3 backdrop-blur-sm md:hidden">
        <div className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-brand-600 text-white shadow-[0_0_16px_rgba(40,168,234,0.55)]">
            <ShieldPlus className="h-4 w-4" />
          </div>
          <span className="text-sm font-semibold text-sky-50">
            {settings.appName}
          </span>
        </div>
        <button
          onClick={() => setOpen((o) => !o)}
          className="rounded-lg p-2 text-sky-200 hover:bg-[#0b254b]"
          aria-label="Toggle navigation"
        >
          {open ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
        </button>
      </div>

      <aside
        className={clsx(
          "no-print flex w-64 shrink-0 flex-col border-r border-[#14396b] bg-[#04142c]/95 backdrop-blur-md md:sticky md:top-0 md:h-screen",
          open ? "block" : "hidden md:flex",
        )}
      >
        {/* Brand Header */}
        <div className="border-b border-[#11305c] px-4 py-3">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-gradient-to-br from-brand-400 to-brand-700 text-white shadow-[0_0_20px_rgba(40,168,234,0.55)]">
              <ShieldPlus className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <p className="truncate text-sm font-semibold tracking-tight text-sky-50">
                {settings.appName}
              </p>
              <p className="truncate text-xs text-sky-300/75">
                {settings.companyName}
              </p>
            </div>
          </div>
          <div className="mt-2 flex items-center gap-1.5 text-[11px] text-sky-300/70">
            <Activity className="h-3 w-3 shrink-0 text-brand-400" />
            <span className="truncate">
              {isDemo ? "Demo Sandbox · Isolated" : settings.branchName}
            </span>
          </div>
          {branches.length > 0 && (
            <div className="mt-2">
              <select
                aria-label="Active pharmacy branch"
                value={activeBranchId}
                onChange={(e) => setActiveBranchId(e.target.value)}
                className="w-full rounded-md border border-[#1a4885] bg-[#051836] px-2 py-1 text-[11px] font-medium text-sky-100 outline-none focus:border-brand-400"
              >
                <option value="ALL">All Branches ({branches.length})</option>
                {branches.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.code} · {b.name}
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>

        {/* Navigation */}
        <nav className="flex-1 space-y-3 overflow-y-auto px-3 py-2.5">
          {NAV_GROUPS.map((group) => {
            const visible = group.items.filter(
              (item) => !item.managerOnly || isManager,
            );
            if (visible.length === 0) return null;
            return (
              <div key={group.title}>
                <p className="px-3 pb-1 text-[11px] font-medium text-sky-400/60">
                  {group.title}
                </p>
                <div className="space-y-0.5">
                  {visible.map((item) => {
                    const Icon = item.icon;
                    const active =
                      pathname === item.href ||
                      pathname.startsWith(item.href + "/");
                    const showUnread =
                      item.href === "/audit" && isManager && unreadAuditCount > 0;
                    const showAgentPending =
                      item.href === "/assistant" && isManager && pendingProposalsCount > 0;
                    return (
                      <Link
                        key={item.href}
                        href={item.href}
                        onClick={() => setOpen(false)}
                        className={clsx(
                          "flex items-center justify-between gap-2 rounded-lg px-3 py-1.5 text-sm font-medium transition whitespace-nowrap",
                          active
                            ? "border border-brand-400/35 bg-brand-600/25 text-white shadow-[0_0_18px_-6px_rgba(40,168,234,0.6)]"
                            : "border border-transparent text-sky-200/80 hover:bg-[#0b254b] hover:text-white",
                        )}
                      >
                        <span className="flex items-center gap-3">
                          <Icon
                            className={clsx(
                              "h-4 w-4 shrink-0",
                              active ? "text-brand-300" : "text-sky-400/65",
                            )}
                          />
                          {item.label}
                        </span>
                        {showUnread && (
                          <span className="inline-flex items-center gap-1 rounded-full border border-amber-400/40 bg-amber-500/20 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-amber-200 shadow-[0_0_10px_rgba(245,158,11,0.4)]">
                            {unreadAuditCount > 99 ? "99+" : unreadAuditCount}
                          </span>
                        )}
                        {showAgentPending && (
                          <span className="font-mono text-[11px] font-semibold text-brand-300 tabular-nums">
                            {pendingProposalsCount}
                          </span>
                        )}
                      </Link>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </nav>

        {/* Sync, PWA Install, J.A.R.V.I.S, User Profile, Lock & Sign Out */}
        <div className="space-y-2 border-t border-[#11305c] px-3 py-2.5">
          <button
            type="button"
            onClick={() => {
              setOpen(false);
              setJarvisOpen(true);
            }}
            className="flex w-full items-center justify-between gap-2 rounded-lg border border-brand-400/40 bg-brand-600/20 px-3 py-1.5 text-xs font-medium text-sky-50 transition hover:bg-brand-600/35 whitespace-nowrap"
          >
            <span className="flex items-center gap-2">
              <Bot className="h-3.5 w-3.5 shrink-0 text-brand-300" />
              Ask J.A.R.V.I.S
            </span>
            <span className="font-mono text-[10px] text-sky-300/75">Ctrl+K</span>
          </button>
          <OfflineIndicator />
          <PWAInstallButton compact />

          <div className="flex items-center gap-3 rounded-lg px-2 py-1">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-brand-400/40 bg-brand-700 text-xs font-semibold text-white">
              {initials || "RS"}
            </div>
            <div className="min-w-0">
              <p className="truncate text-sm font-medium text-sky-50">
                {fullName}
              </p>
              <p className="truncate text-xs text-sky-300/75">
                {isDemo
                  ? "Demo Manager · Sandbox"
                  : `${isManager ? "Manager" : "Pharmacist"} · ${profile?.pfno || "SSO"}`}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={lockTerminal}
              className="flex flex-1 items-center justify-center gap-1.5 rounded-lg border border-[#1a4885] bg-[#061c3d] px-2.5 py-1.5 text-xs font-medium text-sky-200 transition hover:bg-[#0b254b] hover:text-white"
            >
              <Lock className="h-3.5 w-3.5 shrink-0 text-brand-300" />
              Lock
            </button>
            <button
              type="button"
              onClick={() => void logout()}
              className="flex flex-1 items-center justify-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium text-rose-300 transition hover:bg-rose-500/15 hover:text-rose-200"
            >
              <LogOut className="h-3.5 w-3.5 shrink-0" />
              {isDemo ? "Exit Demo" : "Sign out"}
            </button>
          </div>
        </div>
      </aside>
    </>
  );
}
