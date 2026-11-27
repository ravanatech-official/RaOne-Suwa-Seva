"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";
import {
  Activity,
  BarChart3,
  Boxes,
  CreditCard,
  History,
  LayoutDashboard,
  LogOut,
  Menu,
  Pill,
  Settings,
  ShieldPlus,
  ShoppingBag,
  Truck,
  Users,
  X,
} from "lucide-react";
import { clsx } from "@/lib/clsx";
import { usePharmacy } from "./firebase-provider";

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
      { href: "/debtors", label: "Debtors", icon: CreditCard },
    ],
  },
  {
    title: "Inventory",
    items: [
      { href: "/drugs", label: "Drugs Catalog", icon: Pill },
      { href: "/stock", label: "Stock & FEFO", icon: Boxes },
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
    unreadAuditCount,
    logout,
  } = usePharmacy();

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
            <Activity className="h-3 w-3 text-brand-400" />
            <span className="truncate">
              {isDemo ? "Demo Sandbox · Isolated" : settings.branchName}
            </span>
          </div>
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
                      </Link>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </nav>

        {/* User Profile & Sign Out */}
        <div className="border-t border-[#11305c] px-3 py-2.5">
          <div className="mb-1 flex items-center gap-3 rounded-lg px-2 py-1.5">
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
          <button
            type="button"
            onClick={() => void logout()}
            className="flex w-full items-center gap-2 rounded-lg px-3 py-1.5 text-left text-sm font-medium text-rose-300 transition hover:bg-rose-500/15 hover:text-rose-200"
          >
            <LogOut className="h-4 w-4 shrink-0" />
            {isDemo ? "Exit Demo" : "Sign out"}
          </button>
        </div>
      </aside>
    </>
  );
}
