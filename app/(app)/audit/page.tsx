"use client";

import { useEffect, useMemo, useState } from "react";
import {
  Activity,
  FileSpreadsheet,
  Link2,
  Search,
  ShieldAlert,
  ShieldCheck,
  Users,
} from "lucide-react";
import { ManagerGuard } from "@/components/auth-gate";
import { usePharmacy } from "@/components/firebase-provider";
import {
  computeCharDiffSegments,
  formatChangesInline,
  parseChanges,
} from "@/lib/audit-diff";
import { verifyAuditChain } from "@/lib/crypto-audit";
import { buildCsv, downloadCsv } from "@/lib/csv";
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

const ACTION_FILTERS = [
  "ALL",
  "SALE",
  "RETURN",
  "CONTROLLED",
  "STOCK",
  "PO",
  "TRANSFER",
  "SHIFT",
  "DRUG",
  "SUPPLIER",
  "DEBTOR",
  "STAFF",
  "SESSION",
  "BRANCH",
  "SETTINGS",
  "CSV",
  "USER",
  "SYSTEM",
] as const;

function CharDiffBadge({
  field,
  before,
  after,
}: {
  field: string;
  before: string;
  after: string;
}) {
  const seg = computeCharDiffSegments(before, after);
  return (
    <div className="flex flex-wrap items-center gap-1.5 rounded-md border border-[#14396b] bg-[#04142b] px-2 py-1 font-mono text-[11px]">
      <span className="font-semibold text-sky-300">{field}:</span>
      <span className="text-sky-200/75">
        {seg.prefix}
        {seg.changedBefore && (
          <span className="rounded bg-rose-500/25 px-0.5 text-rose-200 line-through">
            {seg.changedBefore}
          </span>
        )}
        {seg.suffix}
      </span>
      <span className="text-sky-400/60">-&gt;</span>
      <span className="text-sky-50">
        {seg.prefix}
        {seg.changedAfter && (
          <span className="rounded bg-emerald-500/25 px-0.5 font-semibold text-emerald-200">
            {seg.changedAfter}
          </span>
        )}
        {seg.suffix}
      </span>
    </div>
  );
}

function AuditView() {
  const { auditEvents, isDemo, markAuditRead, recordCsvExport } = usePharmacy();
  const [search, setSearch] = useState("");
  const [actionGroup, setActionGroup] = useState<string>("ALL");
  const [actorFilter, setActorFilter] = useState<string>("ALL");

  // Clear live unread badge while Owner is viewing the Audit Trail
  useEffect(() => {
    markAuditRead();
  }, [auditEvents.length, markAuditRead]);

  const actors = useMemo(() => {
    const names = new Set<string>();
    for (const ev of auditEvents) {
      if (ev.userName) names.add(ev.userName);
    }
    return [...names].sort((a, b) => a.localeCompare(b));
  }, [auditEvents]);

  const chainCheck = useMemo(() => verifyAuditChain(auditEvents), [auditEvents]);

  const stats = useMemo(() => {
    const startOfToday = new Date();
    startOfToday.setHours(0, 0, 0, 0);
    let today = 0;
    let withDiffs = 0;
    for (const ev of auditEvents) {
      if (ev.createdAt >= startOfToday) today += 1;
      if (ev.changes) withDiffs += 1;
    }
    return {
      total: auditEvents.length,
      today,
      actors: actors.length,
      withDiffs,
    };
  }, [auditEvents, actors.length]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return auditEvents.filter((ev) => {
      if (actionGroup !== "ALL" && !ev.action.startsWith(actionGroup)) return false;
      if (actorFilter !== "ALL" && ev.userName !== actorFilter) return false;
      if (!q) return true;
      return (
        ev.userName.toLowerCase().includes(q) ||
        ev.action.toLowerCase().includes(q) ||
        ev.description.toLowerCase().includes(q) ||
        (ev.entity ?? "").toLowerCase().includes(q) ||
        (ev.target ?? "").toLowerCase().includes(q) ||
        (ev.changes ?? "").toLowerCase().includes(q)
      );
    });
  }, [auditEvents, search, actionGroup, actorFilter]);

  function toneForAction(action: string): "neutral" | "success" | "warning" | "danger" {
    if (action.includes("DELETE") || action.includes("QUARANTINE")) return "danger";
    if (action.includes("SALE") || action.includes("REPAY") || action.includes("IMPORT")) {
      return "success";
    }
    if (
      action.includes("UPDATE") ||
      action.includes("SETTINGS") ||
      action.includes("EXPORT")
    ) {
      return "warning";
    }
    return "neutral";
  }

  async function handleExportCsv() {
    const headers = [
      "Timestamp",
      "Actor",
      "Actor UID",
      "Event",
      "Entity",
      "Target",
      "Description",
      "Exact Field Diffs",
    ];
    const rows = filtered.map((ev) => {
      const diffs = parseChanges(ev.changes);
      return [
        ev.createdAt.toISOString(),
        ev.userName,
        ev.userId,
        ev.action,
        ev.entity || "",
        ev.target || "",
        ev.description,
        formatChangesInline(diffs, 25),
      ];
    });
    const csv = buildCsv(headers, rows);
    const stamp = new Date().toISOString().slice(0, 10);
    downloadCsv(`raone-suwa-seva-audit-${stamp}.csv`, csv);
    await recordCsvExport("Audit Trail", filtered.length);
  }

  return (
    <>
      <PageHeader
        title="Immutable Audit Trail & Field Diffs"
        subtitle={
          isDemo
            ? "Character-level user change tracking in Demo Sandbox (isolated from production DB)"
            : "Character-level user change tracking recorded in suwaseva-db (append-only)"
        }
        action={
          <Button
            type="button"
            variant="secondary"
            disabled={filtered.length === 0}
            onClick={() => void handleExportCsv()}
          >
            <FileSpreadsheet className="h-4 w-4" />
            Export Audit CSV
          </Button>
        }
      />

      <Card
        className={`mb-4 p-4 ${
          chainCheck.intact
            ? "border-emerald-400/35 bg-emerald-500/10"
            : "border-rose-400/50 bg-rose-500/15"
        }`}
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            {chainCheck.intact ? (
              <Link2 className="h-5 w-5 shrink-0 text-emerald-300" />
            ) : (
              <ShieldAlert className="h-5 w-5 shrink-0 text-rose-300" />
            )}
            <div className="text-xs">
              <p className="font-semibold text-white">
                {chainCheck.intact
                  ? `SHA-256 Tamper-Evident Chain Integrity Verified (${chainCheck.validLinks}/${chainCheck.chainedEvents} linked events)`
                  : `Audit Chain Tampering Detected (${chainCheck.brokenIds.length} broken link(s))`}
              </p>
              <p className="mt-0.5 font-mono text-[11px] text-sky-200/80">
                Chain Head Digest:{" "}
                {chainCheck.headHash ? chainCheck.headHash.slice(0, 24) + "..." : "Genesis"}
              </p>
            </div>
          </div>
          <StatusText tone={chainCheck.intact ? "success" : "danger"}>
            {chainCheck.intact ? "Cryptographic Chain Intact" : "Tamper Alert"}
          </StatusText>
        </div>
      </Card>

      <div className="mb-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Card className="p-4">
          <div className="flex items-center justify-between text-xs text-sky-300/75">
            <span>Total Events</span>
            <Activity className="h-4 w-4 text-brand-400" />
          </div>
          <p className="mt-1 font-mono text-xl font-semibold text-sky-50 tabular-nums">
            {stats.total}
          </p>
        </Card>
        <Card className="p-4">
          <div className="flex items-center justify-between text-xs text-sky-300/75">
            <span>Events Today</span>
            <ShieldCheck className="h-4 w-4 text-emerald-400" />
          </div>
          <p className="mt-1 font-mono text-xl font-semibold text-emerald-300 tabular-nums">
            {stats.today}
          </p>
        </Card>
        <Card className="p-4">
          <div className="flex items-center justify-between text-xs text-sky-300/75">
            <span>Tracked Staff Actors</span>
            <Users className="h-4 w-4 text-brand-400" />
          </div>
          <p className="mt-1 font-mono text-xl font-semibold text-sky-50 tabular-nums">
            {stats.actors}
          </p>
        </Card>
        <Card className="p-4">
          <div className="flex items-center justify-between text-xs text-sky-300/75">
            <span>Character-Level Diffs</span>
            <FileSpreadsheet className="h-4 w-4 text-amber-300" />
          </div>
          <p className="mt-1 font-mono text-xl font-semibold text-amber-200 tabular-nums">
            {stats.withDiffs}
          </p>
        </Card>
      </div>

      <Card className="mb-4 p-4">
        <div className="flex flex-wrap items-center gap-3">
          <div className="relative min-w-[240px] flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-sky-400/60" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search staff name, target, event code, description, or exact changed value..."
              className="w-full rounded-lg border border-[#1a4885] bg-[#04142b] py-2 pl-9 pr-3 text-sm text-sky-50 placeholder:text-sky-400/50 outline-none focus:border-brand-400 focus:ring-2 focus:ring-brand-500/30"
            />
          </div>
          <div className="w-48">
            <Select
              value={actorFilter}
              onChange={(e) => setActorFilter(e.target.value)}
              aria-label="Filter by staff actor"
            >
              <option value="ALL">All Staff Users</option>
              {actors.map((name) => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
            </Select>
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
                <Th>Event &amp; Target</Th>
                <Th>Summary &amp; Exact Character Diffs (Before -&gt; After)</Th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((ev) => {
                const diffs = parseChanges(ev.changes);
                return (
                  <tr key={ev.id} className="align-top hover:bg-[#0b254b]/60">
                    <Td className="whitespace-nowrap font-mono text-xs text-sky-300/70">
                      {ev.createdAt.toLocaleString()}
                    </Td>
                    <Td className="font-medium text-sky-50">{ev.userName}</Td>
                    <Td>
                      <div className="space-y-1">
                        <StatusText tone={toneForAction(ev.action)}>
                          <span className="font-mono">{ev.action}</span>
                        </StatusText>
                        {(ev.entity || ev.target) && (
                          <p className="text-[11px] text-sky-300/75">
                            {[ev.entity, ev.target].filter(Boolean).join(" · ")}
                          </p>
                        )}
                      </div>
                    </Td>
                    <Td>
                      <p className="text-xs text-sky-100/90">{ev.description}</p>
                      {ev.entryHash && (
                        <p className="mt-1 font-mono text-[10px] text-sky-400/70">
                          SHA-256: {ev.entryHash.slice(0, 16)}...
                        </p>
                      )}
                      {diffs.length > 0 && (
                        <div className="mt-2 flex flex-wrap gap-1.5">
                          {diffs.map((c, idx) => (
                            <CharDiffBadge
                              key={`${ev.id}-${c.field}-${idx}`}
                              field={c.field}
                              before={c.before}
                              after={c.after}
                            />
                          ))}
                        </div>
                      )}
                    </Td>
                  </tr>
                );
              })}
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
