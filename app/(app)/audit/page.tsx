"use client";

import { useMemo, useState } from "react";
import { Search } from "lucide-react";
import { ManagerGuard } from "@/components/auth-gate";
import { usePharmacy } from "@/components/firebase-provider";
import {
  Card,
  EmptyState,
  PageHeader,
  Select,
  StatusText,
  Table,
  Td,
  Th,
} from "@/components/ui";

const ACTION_FILTERS = [
  "ALL",
  "SALE",
  "STOCK",
  "DRUG",
  "SUPPLIER",
  "DEBTOR",
  "STAFF",
  "SETTINGS",
  "SYSTEM",
] as const;

function AuditView() {
  const { auditEvents, isDemo } = usePharmacy();
  const [search, setSearch] = useState("");
  const [actionGroup, setActionGroup] = useState<string>("ALL");

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return auditEvents.filter((ev) => {
      if (actionGroup !== "ALL" && !ev.action.startsWith(actionGroup)) return false;
      if (!q) return true;
      return (
        ev.userName.toLowerCase().includes(q) ||
        ev.action.toLowerCase().includes(q) ||
        ev.description.toLowerCase().includes(q)
      );
    });
  }, [auditEvents, search, actionGroup]);

  function toneForAction(action: string): "neutral" | "success" | "warning" | "danger" {
    if (action.includes("DELETE") || action.includes("QUARANTINE")) return "danger";
    if (action.includes("SALE") || action.includes("REPAY")) return "success";
    if (action.includes("UPDATE") || action.includes("SETTINGS")) return "warning";
    return "neutral";
  }

  return (
    <>
      <PageHeader
        title="Immutable Audit Trail"
        subtitle={
          isDemo
            ? "Chronological compliance log recorded in Demo Sandbox (isolated from production DB)"
            : "Chronological compliance log recorded in suwaseva-db (append-only for staff)"
        }
      />

      <Card className="mb-4 p-4">
        <div className="flex flex-wrap items-center gap-3">
          <div className="relative min-w-[240px] flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-sky-400/60" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search by staff name, event code, or description..."
              className="w-full rounded-lg border border-[#1a4885] bg-[#04142b] py-2 pl-9 pr-3 text-sm text-sky-50 placeholder:text-sky-400/50 outline-none focus:border-brand-400 focus:ring-2 focus:ring-brand-500/30"
            />
          </div>
          <div className="w-48">
            <Select
              value={actionGroup}
              onChange={(e) => setActionGroup(e.target.value)}
              aria-label="Filter by event category"
            >
              {ACTION_FILTERS.map((f) => (
                <option key={f} value={f}>
                  {f === "ALL" ? "All Event Types" : `${f} Events`}
                </option>
              ))}
            </Select>
          </div>
        </div>
      </Card>

      <Card>
        {filtered.length === 0 ? (
          <EmptyState message="No audit events match your filter." />
        ) : (
          <Table>
            <thead>
              <tr>
                <Th>Timestamp</Th>
                <Th>Actor</Th>
                <Th>Event</Th>
                <Th>Description</Th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((ev) => (
                <tr key={ev.id} className="hover:bg-[#0b254b]/60">
                  <Td className="whitespace-nowrap font-mono text-xs text-sky-300/70">
                    {ev.createdAt.toLocaleString()}
                  </Td>
                  <Td className="font-medium text-sky-50">{ev.userName}</Td>
                  <Td>
                    <StatusText tone={toneForAction(ev.action)}>
                      <span className="font-mono">{ev.action}</span>
                    </StatusText>
                  </Td>
                  <Td className="text-xs text-sky-200/85">{ev.description}</Td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>
    </>
  );
}

export default function AuditPage() {
  return (
    <ManagerGuard>
      <AuditView />
    </ManagerGuard>
  );
}
