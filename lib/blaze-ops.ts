import { verifyAuditChain } from "./crypto-audit";
import type { QueuedOfflineSale } from "./offline-queue";
import type {
  AuditEventRecord,
  DrugWithLiveStock,
  PharmacySettings,
  SaleRecord,
  StockBatchRecord,
} from "./pharmacy-types";

const READ_COUNTER_STORAGE_KEY = "raone_blaze_read_budget_v1";
const DELTA_WATERMARK_STORAGE_KEY = "raone_delta_watermarks_v1";

// Logic 91: Firebase Blaze Daily Read-Budget Circuit Breaker
export function trackBlazeRead(count = 1): void {
  if (typeof window === "undefined") return;
  try {
    const today = new Date().toISOString().slice(0, 10);
    const raw = window.localStorage.getItem(READ_COUNTER_STORAGE_KEY);
    const parsed = raw ? (JSON.parse(raw) as { date: string; reads: number }) : null;
    const base = parsed && parsed.date === today ? parsed.reads : 0;
    window.localStorage.setItem(
      READ_COUNTER_STORAGE_KEY,
      JSON.stringify({ date: today, reads: base + Math.max(0, count) }),
    );
  } catch {
    // Ignore storage quota issues
  }
}

export function getBlazeReadBudgetStatus(dailyLimit = 45000): {
  todayReads: number;
  dailyLimit: number;
  usagePct: number;
  circuitTripped: boolean;
} {
  if (typeof window === "undefined") {
    return { todayReads: 0, dailyLimit, usagePct: 0, circuitTripped: false };
  }
  try {
    const today = new Date().toISOString().slice(0, 10);
    const raw = window.localStorage.getItem(READ_COUNTER_STORAGE_KEY);
    const parsed = raw ? (JSON.parse(raw) as { date: string; reads: number }) : null;
    const todayReads = parsed && parsed.date === today ? parsed.reads : 0;
    const usagePct = Math.min(100, Math.round((todayReads / Math.max(1, dailyLimit)) * 1000) / 10);
    return {
      todayReads,
      dailyLimit,
      usagePct,
      circuitTripped: todayReads >= dailyLimit,
    };
  } catch {
    return { todayReads: 0, dailyLimit, usagePct: 0, circuitTripped: false };
  }
}

// Logic 92: Delta-Sync Watermark Helper
export function getDeltaSyncWatermark(collectionName: string): number {
  if (typeof window === "undefined") return 0;
  try {
    const raw = window.localStorage.getItem(DELTA_WATERMARK_STORAGE_KEY);
    const map = raw ? (JSON.parse(raw) as Record<string, number>) : {};
    return map[collectionName] ?? 0;
  } catch {
    return 0;
  }
}

export function setDeltaSyncWatermark(collectionName: string, epochMs = Date.now()): void {
  if (typeof window === "undefined") return;
  try {
    const raw = window.localStorage.getItem(DELTA_WATERMARK_STORAGE_KEY);
    const map = raw ? (JSON.parse(raw) as Record<string, number>) : {};
    map[collectionName] = epochMs;
    window.localStorage.setItem(DELTA_WATERMARK_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // Ignore storage errors
  }
}

// Logic 93: Pre-Aggregated DailyStats Rollup Builder
export function computePreAggregatedDailyStats(sales: SaleRecord[]): {
  dateIso: string;
  salesCount: number;
  revenueCents: number;
  cogsCents: number;
  profitCents: number;
}[] {
  const byDay = new Map<
    string,
    { dateIso: string; salesCount: number; revenueCents: number; cogsCents: number }
  >();
  for (const s of sales) {
    if (s.voided) continue;
    const d = s.createdAt.toISOString().slice(0, 10);
    const cur = byDay.get(d) ?? { dateIso: d, salesCount: 0, revenueCents: 0, cogsCents: 0 };
    cur.salesCount += 1;
    cur.revenueCents += s.total;
    cur.cogsCents += s.cogsCents ?? Math.round(s.total * 0.68);
    byDay.set(d, cur);
  }
  return [...byDay.values()]
    .map((x) => ({ ...x, profitCents: x.revenueCents - x.cogsCents }))
    .sort((a, b) => b.dateIso.localeCompare(a.dateIso));
}

// Logic 94: Offline Multi-Terminal FEFO Conflict Resolver
export function resolveOfflineMultiTerminalConflicts(
  queuedSales: QueuedOfflineSale[],
  drugsWithStock: DrugWithLiveStock[],
): {
  localId: string;
  hasConflict: boolean;
  conflicts: { drugName: string; queuedQty: number; liveAvailable: number }[];
}[] {
  const drugMap = new Map(drugsWithStock.map((d) => [d.id, d]));
  return queuedSales.map((q) => {
    const conflicts: { drugName: string; queuedQty: number; liveAvailable: number }[] = [];
    for (const item of q.items) {
      const drug = drugMap.get(item.drugId);
      const live = drug?.available ?? 0;
      if (item.qty > live) {
        conflicts.push({
          drugName: drug?.name ?? item.drugId,
          queuedQty: item.qty,
          liveAvailable: live,
        });
      }
    }
    return {
      localId: q.localId,
      hasConflict: conflicts.length > 0,
      conflicts,
    };
  });
}

// Logic 95: Cold-Archive Compaction Exporter
export function buildColdArchiveExportPayload(params: {
  sales: SaleRecord[];
  auditEvents: AuditEventRecord[];
  olderThanDays?: number;
}): { archiveJson: string; archivedSalesCount: number; archivedAuditCount: number } {
  const cutoffMs = Date.now() - (params.olderThanDays ?? 90) * 86_400_000;
  const oldSales = params.sales.filter((s) => s.createdAt.getTime() < cutoffMs);
  const oldAudits = params.auditEvents.filter((a) => a.createdAt.getTime() < cutoffMs);
  return {
    archiveJson: JSON.stringify(
      {
        exportedAt: new Date().toISOString(),
        cutoffIso: new Date(cutoffMs).toISOString(),
        sales: oldSales,
        auditEvents: oldAudits,
      },
      null,
      2,
    ),
    archivedSalesCount: oldSales.length,
    archivedAuditCount: oldAudits.length,
  };
}

// Logic 96: Direct ESC/POS 80mm Thermal Print Bridge
export function buildEscPosReceiptCommands(
  sale: SaleRecord,
  appName: string,
  branchName: string,
  currency: string,
): string {
  const hr = "----------------------------------------";
  const lines = [
    "\x1B@", // ESC @ initialize printer
    "\x1Ba\x01", // Center align
    `${appName.toUpperCase()}`,
    branchName,
    hr,
    "\x1Ba\x00", // Left align
    `Receipt: ${sale.serial}`,
    `Date: ${sale.createdAt.toISOString().replace("T", " ").slice(0, 19)}`,
    `Served By: ${sale.soldByName}`,
    hr,
    ...(sale.items ?? []).map(
      (i) => `${i.drugName.slice(0, 22).padEnd(22)} x${String(i.quantity).padEnd(3)} ${currency} ${((i.price * i.quantity) / 100).toFixed(2)}`,
    ),
    hr,
    `TOTAL: ${currency} ${(sale.total / 100).toFixed(2)}`,
    `PAID:  ${currency} ${(sale.paid / 100).toFixed(2)}`,
    hr,
    "Thank you — Get well soon!",
    "\n\n\n",
    "\x1DV\x00", // Cut paper
  ];
  return lines.join("\n");
}

export async function dispatchToWebSerialThermalPrinter(payloadText: string): Promise<{
  mode: "WEBSERIAL" | "BROWSER_PRINT";
  message: string;
}> {
  const nav = typeof navigator !== "undefined" ? (navigator as Navigator & { serial?: { requestPort: () => Promise<{ open: (o: { baudRate: number }) => Promise<void>; writable: WritableStream<Uint8Array>; close: () => Promise<void> }> } }) : null;
  if (nav?.serial) {
    try {
      const port = await nav.serial.requestPort();
      await port.open({ baudRate: 9600 });
      const writer = port.writable.getWriter();
      await writer.write(new TextEncoder().encode(payloadText));
      writer.releaseLock();
      await port.close();
      return { mode: "WEBSERIAL", message: "Sent ESC/POS payload directly to thermal printer." };
    } catch {
      // Fall back safely to browser print if user cancelled serial picker
    }
  }
  if (typeof window !== "undefined") window.print();
  return { mode: "BROWSER_PRINT", message: "Opened browser thermal print dialog (80mm fallback)." };
}

// Logic 97: Global Hardware Barcode Scanner Buffer Tracker
export function createHardwareBarcodeListener(onBarcode: (code: string) => void): () => void {
  if (typeof window === "undefined") return () => {};
  let buffer = "";
  let lastKeyMs = 0;

  function handleKeyDown(e: KeyboardEvent) {
    const target = e.target as HTMLElement | null;
    const isTypingInInput =
      target &&
      (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable);
    // Allow rapid scanner bursts when not editing normal textboxes, or clear on long gaps
    const now = Date.now();
    if (now - lastKeyMs > 90) buffer = "";
    lastKeyMs = now;

    if (e.key === "Enter" && buffer.length >= 6 && !isTypingInInput) {
      e.preventDefault();
      const scanned = buffer.trim();
      buffer = "";
      onBarcode(scanned);
      return;
    }

    if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
      buffer += e.key;
      if (buffer.length > 48) buffer = buffer.slice(-48);
    }
  }

  window.addEventListener("keydown", handleKeyDown);
  return () => window.removeEventListener("keydown", handleKeyDown);
}

// Logic 99: Nightly Synthetic Health Probe
export function runNightlySyntheticHealthProbe(params: {
  auditEvents: AuditEventRecord[];
  stocks: StockBatchRecord[];
  drugsWithStock: DrugWithLiveStock[];
  settings: PharmacySettings;
}): {
  healthScore: number;
  checks: { name: string; status: "PASS" | "WARN" | "FAIL"; detail: string }[];
} {
  const chain = verifyAuditChain(params.auditEvents);
  const expiredActive = params.stocks.filter(
    (s) => !s.quarantined && s.remaining > 0 && s.expiryDate.getTime() <= Date.now(),
  );
  const budget = getBlazeReadBudgetStatus(params.settings.dailyReadBudgetLimit ?? 45000);
  const negativeStocks = params.stocks.filter((s) => s.remaining < 0);

  const checks: { name: string; status: "PASS" | "WARN" | "FAIL"; detail: string }[] = [
    {
      name: "SHA-256 Audit Chain Integrity",
      status: chain.intact ? "PASS" : "FAIL",
      detail: chain.intact ? `${chain.validLinks} links verified intact` : `${chain.brokenIds.length} break(s) found`,
    },
    {
      name: "FEFO Expired Stock Barrier",
      status: expiredActive.length === 0 ? "PASS" : "WARN",
      detail: `${expiredActive.length} unquarantined expired batch(es)`,
    },
    {
      name: "Inventory Non-Negative Invariant",
      status: negativeStocks.length === 0 ? "PASS" : "FAIL",
      detail: negativeStocks.length === 0 ? "All batch counters >= 0" : `${negativeStocks.length} negative balance(s)`,
    },
    {
      name: "Blaze Free-Tier Read Budget",
      status: budget.circuitTripped ? "WARN" : "PASS",
      detail: `${budget.todayReads}/${budget.dailyLimit} daily reads (${budget.usagePct}%)`,
    },
  ];

  const passCount = checks.filter((c) => c.status === "PASS").length;
  const healthScore = Math.round((passCount / checks.length) * 100);
  return { healthScore, checks };
}

// Logic 100: Branch Canary Feature-Flag Registry
export function parseCanaryFeatureFlags(csv?: string): Set<string> {
  return new Set(
    (csv ?? "")
      .split(/[,;\s]+/)
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean),
  );
}

export function isCanaryFlagEnabled(csv: string | undefined, flagName: string): boolean {
  const flags = parseCanaryFeatureFlags(csv);
  return flags.has(flagName.trim().toLowerCase());
}
