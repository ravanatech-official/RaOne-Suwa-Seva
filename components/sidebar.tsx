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
  const { profile, user, isManager, settings, logout } = usePharmacy();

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
      <div className="no-print flex items-center justify-between border-b border-slate-200 bg-white px-4 py-3 md:hidden">
        <div className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-brand-600 text-white">
            <ShieldPlus className="h-4 w-4" />
          </div>
          <span className="text-sm font-semibold text-slate-900">
            {settings.appName}
          </span>
        </div>
        <button
          onClick={() => setOpen((o) => !o)}
          className="rounded-lg p-2 text-slate-600 hover:bg-slate-100"
          aria-label="Toggle navigation"
        >
          {open ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
        </button>
      </div>

      <aside
        className={clsx(
          "no-print flex w-64 shrink-0 flex-col border-r border-slate-200 bg-white md:sticky md:top-0 md:h-screen",
          open ? "block" : "hidden md:flex",
        )}
      >
        {/* Brand Header */}
        <div className="border-b border-slate-100 px-5 py-4">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-brand-600 text-white">
              <ShieldPlus className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <p className="truncate text-sm font-semibold tracking-tight text-slate-900">
                {settings.appName}
              </p>
              <p className="truncate text-xs text-slate-500">
                {settings.companyName}
              </p>
            </div>
          </div>
          <div className="mt-2.5 flex items-center gap-1.5 text-[11px] text-slate-400">
            <Activity className="h-3 w-3 text-brand-600" />
            <span className="truncate">{settings.branchName}</span>
          </div>
        </div>

        {/* Navigation */}
        <nav className="flex-1 space-y-5 overflow-y-auto p-3">
          {NAV_GROUPS.map((group) => {
            const visible = group.items.filter(
              (item) => !item.managerOnly || isManager,
            );
            if (visible.length === 0) return null;
            return (
              <div key={group.title}>
                <p className="px-3 pb-1.5 text-xs font-medium text-slate-400">
                  {group.title}
                </p>
                <div className="space-y-0.5">
                  {visible.map((item) => {
                    const Icon = item.icon;
                    const active =
                      pathname === item.href ||
                      pathname.startsWith(item.href + "/");
                    return (
                      <Link
                        key={item.href}
                        href={item.href}
                        onClick={() => setOpen(false)}
                        className={clsx(
                          "flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition whitespace-nowrap",
                          active
                            ? "bg-brand-50 text-brand-700"
                            : "text-slate-600 hover:bg-slate-50 hover:text-slate-900",
                        )}
                      >
                        <Icon
                          className={clsx(
                            "h-4 w-4 shrink-0",
                            active ? "text-brand-600" : "text-slate-400",
                          )}
                        />
                        {item.label}
                      </Link>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </nav>

        {/* User Profile & Sign Out */}
        <div className="border-t border-slate-100 p-3">
          <div className="mb-2 flex items-center gap-3 rounded-lg px-2 py-2">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-slate-900 text-xs font-semibold text-white">
              {initials || "RS"}
            </div>
            <div className="min-w-0">
              <p className="truncate text-sm font-medium text-slate-900">
                {fullName}
              </p>
              <p className="truncate text-xs text-slate-500">
                {isManager ? "Manager" : "Pharmacist"} · {profile?.pfno || "SSO"}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => void logout()}
            className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm font-medium text-red-600 transition hover:bg-red-50"
          >
            <LogOut className="h-4 w-4 shrink-0" />
            Sign out
          </button>
        </div>
      </aside>
    </>
  );
}
