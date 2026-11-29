"use client";

import { useEffect, useMemo, useState } from "react";
import {
  Archive,
  Building2,
  Coins,
  Download,
  FileSpreadsheet,
  Loader2,
  Lock,
  Printer,
  Search,
  TrendingUp,
} from "lucide-react";
import { usePharmacy } from "@/components/firebase-provider";
import {
  buildColdArchiveExportPayload,
  computePreAggregatedDailyStats,
} from "@/lib/blaze-ops";
import { buildCsv, downloadCsv } from "@/lib/csv";
import { parseRange, toDateInput } from "@/lib/dates";
import {
  answerExecutiveFinancialQuestion,
  project30DayCashFlowRunway,
} from "@/lib/jarvis-ops-finance-skills";
import { parseNaturalLanguageReportFilter } from "@/lib/jarvis-nlp-ext";
import { formatMoney, fromCents, SUPPORTED_CURRENCIES } from "@/lib/money";
import { PaymentMethod, SaleItemRecord, SaleRecord } from "@/lib/pharmacy-types";
import {
  computeConsolidatedBranchPnl,
  computeTrueNetProfitSummary,
  convertCurrencySnapshot,
  isPeriodLockedByMonthEndClose,
  splitOpdAndPharmacyRevenue,
} from "@/lib/pos-governance";
import { generateThermalReceiptPdf } from "@/lib/receipt-pdf";
import { buildAccountingBridgeCsvRows } from "@/lib/security-forensics";
import { analyzeDeadStockRecovery } from "@/lib/supply-chain-intelligence";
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

export default function ReportsPage() {
  const {
    sales,
    returns,
    branches,
    purchaseOrders,
    drugsWithStock,
    stocks,
    pettyExpenses,
    auditEvents,
    settings,
    fetchSaleItems,
    recordCsvExport,
  } = usePharmacy();

  const defaultRange = useMemo(() => parseRange(), []);
  const [fromStr, setFromStr] = useState(() => toDateInput(defaultRange.start));
  const [toStr, setToStr] = useState(() => toDateInput(defaultRange.end));
  const [itemsBySale, setItemsBySale] = useState<Record<string, SaleItemRecord[]>>({});
  const [nlQuery, setNlQuery] = useState("");
  const [pnlQuestion, setPnlQuestion] = useState("");
  const [pnlAnswer, setPnlAnswer] = useState<string | null>(null);
  const [methodFilter, setMethodFilter] = useState<PaymentMethod | "ALL">("ALL");
  const [fxCurrency, setFxCurrency] = useState(settings.currency || "USD");

  const { start, end } = useMemo(() => parseRange(fromStr, toStr), [fromStr, toStr]);

  const filteredSales = useMemo(
    () =>
      sales.filter((s) => {
        if (s.createdAt.getTime() < start.getTime() || s.createdAt.getTime() > end.getTime()) {
          return false;
        }
        if (methodFilter !== "ALL" && s.paymentMethod !== methodFilter) return false;
        return true;
      }),
    [sales, start, end, methodFilter],
  );

  const missingSales = useMemo(
    () => filteredSales.filter((s) => !itemsBySale[s.id] && !s.items),
    [filteredSales, itemsBySale],
  );
  const loadingItems = missingSales.length > 0;

  // Fetch line items for sales in the active window (cached by sale ID)
  useEffect(() => {
    if (missingSales.length === 0) return;

    let cancelled = false;
    Promise.all(
      missingSales.slice(0, 60).map(async (s) => {
        const items = await fetchSaleItems(s.id);
        return [s.id, items] as const;
      }),
    ).then((entries) => {
      if (cancelled) return;
      setItemsBySale((prev) => {
        const next = { ...prev };
        for (const [id, items] of entries) {
          next[id] = items;
        }
        return next;
      });
    });

    return () => {
      cancelled = true;
    };
  }, [missingSales, fetchSaleItems]);

  const filteredReturns = useMemo(
    () =>
      returns.filter(
        (r) =>
          r.createdAt.getTime() >= start.getTime() &&
          r.createdAt.getTime() <= end.getTime(),
      ),
    [returns, start, end],
  );

  const filteredExpenses = useMemo(
    () =>
      pettyExpenses.filter(
        (e) =>
          e.createdAt.getTime() >= start.getTime() &&
          e.createdAt.getTime() <= end.getTime(),
      ),
    [pettyExpenses, start, end],
  );

  const truePnl = useMemo(
    () =>
      computeTrueNetProfitSummary({
        sales: filteredSales,
        pettyExpenses: filteredExpenses,
        mdrRatePct: settings.mdrRatePct ?? 2.5,
      }),
    [filteredSales, filteredExpenses, settings.mdrRatePct],
  );

  const opdSplit = useMemo(
    () => splitOpdAndPharmacyRevenue(filteredSales),
    [filteredSales],
  );

  const branchPnl = useMemo(
    () => computeConsolidatedBranchPnl(branches, filteredSales, filteredExpenses),
    [branches, filteredSales, filteredExpenses],
  );

  const dailyRollup = useMemo(
    () => computePreAggregatedDailyStats(filteredSales),
    [filteredSales],
  );

  const periodLocked = useMemo(
    () => isPeriodLockedByMonthEndClose(start, settings.closedThroughMonth),
    [start, settings.closedThroughMonth],
  );

  const totalRefunds = useMemo(
    () => filteredReturns.reduce((sum, r) => sum + r.refundCents, 0),
    [filteredReturns],
  );

  const netRevenue = truePnl.grossSalesCents - totalRefunds;

  const fxConverted = useMemo(
    () => convertCurrencySnapshot(truePnl.trueNetProfitCents, settings.currency, fxCurrency),
    [truePnl.trueNetProfitCents, settings.currency, fxCurrency],
  );

  const cashflowRunway = useMemo(
    () =>
      project30DayCashFlowRunway({
        sales,
        purchaseOrders,
        pettyExpenses,
      }),
    [sales, purchaseOrders, pettyExpenses],
  );

  const deadStockCapitalCents = useMemo(
    () =>
      analyzeDeadStockRecovery(drugsWithStock, stocks, sales, 60).reduce(
        (sum, d) => sum + d.capitalTiedCents,
        0,
      ),
    [drugsWithStock, stocks, sales],
  );

  const paymentBreakdown = useMemo(() => {
    const map = { CASH: 0, CARD: 0, DIGITAL: 0, INSURANCE: 0 };
    for (const s of filteredSales) {
      map[s.paymentMethod] = (map[s.paymentMethod] ?? 0) + s.total;
    }
    return map;
  }, [filteredSales]);

  const { unitsSold, topDrugs } = useMemo(() => {
    let units = 0;
    const byDrug = new Map<string, { qty: number; revenue: number }>();
    for (const s of filteredSales) {
      const lines = s.items ?? itemsBySale[s.id] ?? [];
      for (const line of lines) {
        units += line.quantity;
        const cur = byDrug.get(line.drugName) ?? { qty: 0, revenue: 0 };
        cur.qty += line.quantity;
        cur.revenue += line.price * line.quantity;
        byDrug.set(line.drugName, cur);
      }
    }
    const top = [...byDrug.entries()]
      .map(([name, stats]) => ({ name, ...stats }))
      .sort((a, b) => b.revenue - a.revenue)
      .slice(0, 6);
    return { unitsSold: units, topDrugs: top };
  }, [filteredSales, itemsBySale]);

  function applyPreset(days: number) {
    const endD = new Date();
    const startD = new Date();
    if (days > 1) {
      startD.setDate(startD.getDate() - (days - 1));
    }
    setFromStr(toDateInput(startD));
    setToStr(toDateInput(endD));
  }

  function applyNaturalLanguageFilter(e: React.FormEvent) {
    e.preventDefault();
    const parsed = parseNaturalLanguageReportFilter(nlQuery);
    if (parsed.daysWindow !== null) {
      applyPreset(parsed.daysWindow);
    }
    setMethodFilter(parsed.paymentMethod);
  }

  function handleColdArchiveDownload() {
    const payload = buildColdArchiveExportPayload({
      sales,
      auditEvents,
      olderThanDays: 90,
    });
    const blob = new Blob([payload.archiveJson], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `raone-cold-archive-90d-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  }

  async function exportCsv() {
    const headers = [
      "Receipt",
      "Date",
      "Payment Method",
      "Patient",
      "Drug",
      "Quantity",
      "Unit",
      `Unit Price (${settings.currency})`,
      `Line Total (${settings.currency})`,
      "Served By",
    ];
    const rows: unknown[][] = [];

    for (const s of filteredSales) {
      const lines = s.items ?? itemsBySale[s.id] ?? (await fetchSaleItems(s.id));
      for (const it of lines) {
        rows.push([
          s.serial,
          s.createdAt.toISOString(),
          s.paymentMethod,
          s.customerName || "Walk-in",
          it.drugName,
          it.quantity,
          it.unit,
          fromCents(it.price).toFixed(2),
          fromCents(it.price * it.quantity).toFixed(2),
          s.soldByName,
        ]);
      }
    }

    const csv = buildCsv(headers, rows);
    downloadCsv(`raone-suwa-seva-sales-${fromStr}-to-${toStr}.csv`, csv);
    await recordCsvExport("Sales Line Items", rows.length);
  }

  async function exportErpBridgeCsv() {
    const matrix = buildAccountingBridgeCsvRows({
      sales: filteredSales,
      pettyExpenseTotalCents: truePnl.pettyExpenseCents,
      currency: settings.currency,
    });
    const [headers, ...bodyRows] = matrix;
    const csv = buildCsv(headers, bodyRows);
    downloadCsv(`raone-erp-accounting-bridge-${fromStr}-to-${toStr}.csv`, csv);
    await recordCsvExport("ERP Accounting Bridge", bodyRows.length);
  }

  function handleExecutiveQa(e: React.FormEvent) {
    e.preventDefault();
    if (!pnlQuestion.trim()) return;
    setPnlAnswer(
      answerExecutiveFinancialQuestion({
        query: pnlQuestion,
        currency: settings.currency,
        pnl: truePnl,
        cashflow: cashflowRunway,
        deadStockCapitalCents,
      }),
    );
  }

  async function downloadSaleReceipt(sale: SaleRecord) {
    const items = sale.items ?? itemsBySale[sale.id] ?? (await fetchSaleItems(sale.id));
    const bytes = await generateThermalReceiptPdf({
      serial: sale.serial,
      date: sale.createdAt.toLocaleString(),
      cashier: sale.soldByName,
      paymentMethod: sale.paymentMethod,
      customerName: sale.customerName,
      branchName: settings.branchName,
      currency: settings.currency,
      items: items.map((i) => ({
        drugName: i.drugName,
        quantity: i.quantity,
        price: i.price,
        unit: i.unit,
      })),
      total: sale.total,
      paid: sale.paid,
      discount: sale.discount,
      balance: sale.balance,
    });
    const blob = new Blob([Buffer.from(bytes)], { type: "application/pdf" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `receipt-${sale.serial}.pdf`;
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <>
      <PageHeader
        title="Financial & Dispensing Reports"
        subtitle="True Net Profit (Batch COGS, VAT, OPD split, Card MDR, Petty Expenses), multi-branch P&L & cold-archive export"
        action={
          <div className="no-print flex flex-wrap items-center gap-2">
            {periodLocked && (
              <StatusText tone="warning">
                Month-End Locked (&lt;= {settings.closedThroughMonth})
              </StatusText>
            )}
            <Button
              type="button"
              variant="secondary"
              onClick={handleColdArchiveDownload}
            >
              <Archive className="h-4 w-4" />
              Cold Archive JSON
            </Button>
            <Button
              type="button"
              variant="secondary"
              onClick={() => void exportErpBridgeCsv()}
            >
              <FileSpreadsheet className="h-4 w-4" />
              ERP Bridge CSV
            </Button>
            <Button
              type="button"
              variant="secondary"
              onClick={() => void exportCsv()}
              disabled={filteredSales.length === 0}
            >
              <FileSpreadsheet className="h-4 w-4" />
              Export CSV
            </Button>
            <Button type="button" variant="secondary" onClick={() => window.print()}>
              <Printer className="h-4 w-4" />
              Print View
            </Button>
          </div>
        }
      />

      {/* Natural Language J.A.R.V.I.S Report Filter + Date Picker */}
      <Card className="no-print mb-6 space-y-4 p-4">
        <form onSubmit={applyNaturalLanguageFilter} className="flex flex-wrap gap-2">
          <div className="relative min-w-[240px] flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-brand-300" />
            <input
              value={nlQuery}
              onChange={(e) => setNlQuery(e.target.value)}
              placeholder='Ask J.A.R.V.I.S Filter: e.g. "last 7 days card sales", "today cash", "this month insurance"'
              className="w-full rounded-lg border border-[#1a4885] bg-[#04142b] py-2 pl-9 pr-3 text-sm text-sky-50 placeholder:text-sky-400/50 outline-none focus:border-brand-400"
            />
          </div>
          <Button type="submit" variant="secondary">
            Apply NL Filter
          </Button>
          {methodFilter !== "ALL" && (
            <Button
              type="button"
              variant="ghost"
              onClick={() => setMethodFilter("ALL")}
            >
              Clear {methodFilter}
            </Button>
          )}
        </form>

        <div className="flex flex-wrap items-end justify-between gap-4 border-t border-[#14396b] pt-3">
          <div className="flex flex-wrap items-end gap-3">
            <label className="block">
              <span className="mb-1.5 block text-xs font-medium text-sky-200/85">
                From
              </span>
              <input
                type="date"
                value={fromStr}
                onChange={(e) => setFromStr(e.target.value)}
                className="rounded-lg border border-[#1a4885] bg-[#04142b] px-3 py-2 text-sm text-sky-50 outline-none focus:border-brand-400 focus:ring-2 focus:ring-brand-500/30"
              />
            </label>
            <label className="block">
              <span className="mb-1.5 block text-xs font-medium text-sky-200/85">
                To
              </span>
              <input
                type="date"
                value={toStr}
                onChange={(e) => setToStr(e.target.value)}
                className="rounded-lg border border-[#1a4885] bg-[#04142b] px-3 py-2 text-sm text-sky-50 outline-none focus:border-brand-400 focus:ring-2 focus:ring-brand-500/30"
              />
            </label>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <Button type="button" variant="ghost" onClick={() => applyPreset(1)}>
              Today
            </Button>
            <Button type="button" variant="ghost" onClick={() => applyPreset(7)}>
              Last 7 days
            </Button>
            <Button type="button" variant="ghost" onClick={() => applyPreset(30)}>
              Last 30 days
            </Button>
          </div>
        </div>
      </Card>

      {/* Primary KPIs + True Net Profit Waterfall */}
      <div className="mb-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
        <Card className="p-5">
          <p className="text-xs font-medium text-sky-300/75">Gross Receipts</p>
          <p className="mt-1 font-mono text-2xl font-semibold text-sky-50 tabular-nums">
            {formatMoney(truePnl.grossSalesCents, settings.currency)}
          </p>
          <p className="mt-1 text-[11px] text-sky-300/65">
            Returns: -{formatMoney(totalRefunds, settings.currency)}
          </p>
        </Card>
        <Card className="p-5">
          <p className="text-xs font-medium text-sky-300/75">Batch FIFO COGS</p>
          <p className="mt-1 font-mono text-2xl font-semibold text-amber-200 tabular-nums">
            {formatMoney(truePnl.cogsCents, settings.currency)}
          </p>
          <p className="mt-1 text-[11px] text-sky-300/65">
            {loadingItems ? "..." : unitsSold} units dispensed
          </p>
        </Card>
        <Card className="p-5">
          <p className="text-xs font-medium text-sky-300/75">VAT + OPD Pool</p>
          <p className="mt-1 font-mono text-xl font-semibold text-sky-100 tabular-nums">
            {formatMoney(truePnl.vatCollectedCents + opdSplit.opdDoctorPoolCents, settings.currency)}
          </p>
          <p className="mt-1 text-[11px] text-sky-300/65">
            OPD Doctor: {formatMoney(opdSplit.opdDoctorPoolCents, settings.currency)}
          </p>
        </Card>
        <Card className="p-5">
          <p className="text-xs font-medium text-sky-300/75">MDR Fees + Petty Cash</p>
          <p className="mt-1 font-mono text-xl font-semibold text-rose-300 tabular-nums">
            -{formatMoney(truePnl.mdrCommissionCents + truePnl.pettyExpenseCents, settings.currency)}
          </p>
          <p className="mt-1 text-[11px] text-sky-300/65">
            MDR: {formatMoney(truePnl.mdrCommissionCents, settings.currency)} · Exp:{" "}
            {formatMoney(truePnl.pettyExpenseCents, settings.currency)}
          </p>
        </Card>
        <Card className="border-emerald-400/35 bg-emerald-500/10 p-5">
          <div className="flex items-center justify-between text-xs font-medium text-emerald-200">
            <span>True Net Profit</span>
            <TrendingUp className="h-4 w-4" />
          </div>
          <p className="mt-1 font-mono text-2xl font-semibold text-emerald-300 tabular-nums">
            {formatMoney(truePnl.trueNetProfitCents, settings.currency)}
          </p>
          <p className="mt-1 text-[11px] text-emerald-200/80">
            {truePnl.netMarginPct}% Net Margin · Net Rev{" "}
            {formatMoney(netRevenue, settings.currency)}
          </p>
        </Card>
      </div>

      {/* Multi-Currency FX Snapshot + Period Lock Bar */}
      <Card className="mb-6 flex flex-wrap items-center justify-between gap-4 p-4">
        <div className="flex items-center gap-2.5 text-xs text-sky-100">
          <Coins className="h-4 w-4 text-brand-300" />
          <span>
            <strong>Multi-Currency FX Snapshot:</strong> True Net Profit ≈{" "}
            <span className="font-mono font-semibold text-brand-200">
              {formatMoney(fxConverted.convertedCents, fxCurrency)}
            </span>{" "}
            (Rate: {fxConverted.rate} {settings.currency}-&gt;{fxCurrency})
          </span>
        </div>
        <div className="flex items-center gap-3">
          {periodLocked && (
            <span className="inline-flex items-center gap-1 text-xs text-amber-300">
              <Lock className="h-3.5 w-3.5" />
              Closed Period
            </span>
          )}
          <div className="w-40">
            <Select
              value={fxCurrency}
              onChange={(e) => setFxCurrency(e.target.value)}
              aria-label="Preview currency"
            >
              {SUPPORTED_CURRENCIES.map((c) => (
                <option key={c.code} value={c.code}>
                  FX: {c.code}
                </option>
              ))}
            </Select>
          </div>
        </div>
      </Card>

      {/* 30-Day Cash-Flow Runway & J.A.R.V.I.S Executive P&L Q&A (Skills 107 & 120) */}
      <div className="no-print mb-6 grid gap-4 lg:grid-cols-2">
        <Card className="p-4 space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold uppercase tracking-wide text-sky-200">
              30-Day Cash-Flow Runway Projector
            </span>
            <StatusText
              tone={
                cashflowRunway.status === "HEALTHY"
                  ? "success"
                  : cashflowRunway.status === "TIGHT"
                    ? "warning"
                    : "danger"
              }
            >
              {cashflowRunway.status}
            </StatusText>
          </div>
          <div className="grid grid-cols-3 gap-2 text-xs">
            <div className="rounded border border-[#14396b] bg-[#04142b] p-2.5">
              <span className="text-[10px] text-sky-300/75">30d Inflow</span>
              <p className="font-mono font-semibold text-emerald-300 tabular-nums">
                {formatMoney(cashflowRunway.projected30dInflowCents, settings.currency)}
              </p>
            </div>
            <div className="rounded border border-[#14396b] bg-[#04142b] p-2.5">
              <span className="text-[10px] text-sky-300/75">PO Commitments</span>
              <p className="font-mono font-semibold text-amber-200 tabular-nums">
                -{formatMoney(cashflowRunway.committedPoOutflowCents, settings.currency)}
              </p>
            </div>
            <div className="rounded border border-[#14396b] bg-[#04142b] p-2.5">
              <span className="text-[10px] text-sky-300/75">Net Runway</span>
              <p className="font-mono font-semibold text-sky-50 tabular-nums">
                {formatMoney(cashflowRunway.projectedNetCashflowCents, settings.currency)}
              </p>
            </div>
          </div>
        </Card>

        <Card className="p-4 space-y-2.5">
          <span className="block text-xs font-semibold uppercase tracking-wide text-sky-200">
            Executive Financial Q&amp;A ($0 Instant)
          </span>
          <form onSubmit={handleExecutiveQa} className="flex gap-2">
            <input
              value={pnlQuestion}
              onChange={(e) => setPnlQuestion(e.target.value)}
              placeholder='Ask e.g. "What is true net profit?", "cashflow runway", "dead stock capital"'
              className="flex-1 rounded-lg border border-[#1a4885] bg-[#04142b] px-3 py-1.5 text-xs text-sky-50 placeholder:text-sky-400/50 outline-none focus:border-brand-400"
            />
            <Button type="submit" variant="secondary">
              Ask P&amp;L
            </Button>
          </form>
          {pnlAnswer && (
            <p className="rounded-lg border border-brand-400/35 bg-brand-600/15 px-3 py-2 text-xs text-sky-100">
              {pnlAnswer}
            </p>
          )}
        </Card>
      </div>

      <Card className="mb-6 p-4">
        <p className="mb-3 text-xs font-semibold uppercase tracking-wide text-sky-300/80">
          Tender &amp; Insurance Breakdown
        </p>
        <div className="grid gap-3 sm:grid-cols-4">
          {(["CASH", "CARD", "DIGITAL", "INSURANCE"] as const).map((method) => (
            <div
              key={method}
              className="rounded-lg border border-[#14396b] bg-[#04142b] px-3.5 py-2.5"
            >
              <span className="text-[11px] font-medium text-sky-300/75">{method}</span>
              <p className="mt-0.5 font-mono text-sm font-semibold text-brand-200 tabular-nums">
                {formatMoney(paymentBreakdown[method], settings.currency)}
              </p>
            </div>
          ))}
        </div>
      </Card>

      {/* Consolidated Multi-Branch P&L + Pre-Aggregated DailyStats Rollup */}
      <div className="mb-6 grid gap-6 lg:grid-cols-2">
        <Card>
          <div className="flex items-center gap-2 border-b border-[#11305c] px-5 py-3.5">
            <Building2 className="h-4 w-4 text-brand-300" />
            <h2 className="text-sm font-semibold text-sky-50">
              Consolidated Multi-Branch P&amp;L
            </h2>
          </div>
          {branchPnl.length === 0 ? (
            <EmptyState message="No branches configured." />
          ) : (
            <Table>
              <thead>
                <tr>
                  <Th>Branch</Th>
                  <Th>Sales</Th>
                  <Th>Revenue</Th>
                  <Th className="text-right">Net Profit</Th>
                </tr>
              </thead>
              <tbody>
                {branchPnl.map((b) => (
                  <tr key={b.branchId}>
                    <Td className="text-xs font-medium text-sky-50">{b.branchName}</Td>
                    <Td className="font-mono text-xs tabular-nums">{b.salesCount}</Td>
                    <Td className="font-mono text-xs tabular-nums">
                      {formatMoney(b.revenueCents, settings.currency)}
                    </Td>
                    <Td className="text-right font-mono text-xs font-semibold text-emerald-300 tabular-nums">
                      {formatMoney(b.netProfitCents, settings.currency)}
                    </Td>
                  </tr>
                ))}
              </tbody>
            </Table>
          )}
        </Card>

        <Card>
          <div className="border-b border-[#11305c] px-5 py-3.5">
            <h2 className="text-sm font-semibold text-sky-50">
              Pre-Aggregated DailyStats Rollup ({dailyRollup.length} day(s))
            </h2>
          </div>
          {dailyRollup.length === 0 ? (
            <EmptyState message="No sales days in selected range." />
          ) : (
            <Table>
              <thead>
                <tr>
                  <Th>Date</Th>
                  <Th>Receipts</Th>
                  <Th>Revenue</Th>
                  <Th className="text-right">Gross Profit</Th>
                </tr>
              </thead>
              <tbody>
                {dailyRollup.slice(0, 7).map((d) => (
                  <tr key={d.dateIso}>
                    <Td className="font-mono text-xs text-sky-200">{d.dateIso}</Td>
                    <Td className="font-mono text-xs tabular-nums">{d.salesCount}</Td>
                    <Td className="font-mono text-xs tabular-nums">
                      {formatMoney(d.revenueCents, settings.currency)}
                    </Td>
                    <Td className="text-right font-mono text-xs font-semibold text-brand-200 tabular-nums">
                      {formatMoney(d.profitCents, settings.currency)}
                    </Td>
                  </tr>
                ))}
              </tbody>
            </Table>
          )}
        </Card>
      </div>

      {topDrugs.length > 0 && (
        <Card className="mb-6">
          <div className="flex items-center justify-between border-b border-[#11305c] px-5 py-3.5">
            <h2 className="text-sm font-semibold text-sky-50">
              Top Dispensed Medicines
            </h2>
            {loadingItems && (
              <span className="inline-flex items-center gap-1.5 text-xs text-sky-300/70">
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                Syncing lines...
              </span>
            )}
          </div>
          <Table>
            <thead>
              <tr>
                <Th>Medicine</Th>
                <Th>Units Dispensed</Th>
                <Th className="text-right">Revenue</Th>
              </tr>
            </thead>
            <tbody>
              {topDrugs.map((d) => (
                <tr key={d.name} className="hover:bg-[#0b254b]/60">
                  <Td className="font-medium text-sky-50">{d.name}</Td>
                  <Td className="font-mono text-xs tabular-nums">{d.qty}</Td>
                  <Td className="text-right font-mono text-xs font-semibold text-brand-200 tabular-nums">
                    {formatMoney(d.revenue, settings.currency)}
                  </Td>
                </tr>
              ))}
            </tbody>
          </Table>
        </Card>
      )}

      <Card>
        <div className="border-b border-[#11305c] px-5 py-3.5">
          <h2 className="text-sm font-semibold text-sky-50">
            Sales Ledger ({filteredSales.length})
          </h2>
        </div>
        {filteredSales.length === 0 ? (
          <EmptyState message="No sales recorded in this date window." />
        ) : (
          <Table>
            <thead>
              <tr>
                <Th>Receipt</Th>
                <Th>Date</Th>
                <Th>Method</Th>
                <Th>Lines</Th>
                <Th>Served By</Th>
                <Th className="text-right">Total</Th>
                <Th className="no-print text-right">PDF</Th>
              </tr>
            </thead>
            <tbody>
              {filteredSales.map((s) => (
                <tr key={s.id} className="hover:bg-[#0b254b]/60">
                  <Td className="font-mono text-xs font-semibold text-sky-50">
                    {s.serial}
                  </Td>
                  <Td className="text-xs text-sky-300/70">
                    {s.createdAt.toLocaleString()}
                  </Td>
                  <Td>
                    <StatusText tone="neutral">{s.paymentMethod}</StatusText>
                  </Td>
                  <Td className="font-mono text-xs tabular-nums">{s.itemCount}</Td>
                  <Td className="text-xs text-sky-200/80">{s.soldByName}</Td>
                  <Td className="text-right font-mono text-xs font-semibold text-brand-200 tabular-nums">
                    {formatMoney(s.total, settings.currency)}
                  </Td>
                  <Td className="no-print text-right">
                    <button
                      type="button"
                      onClick={() => void downloadSaleReceipt(s)}
                      className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-brand-300 hover:bg-brand-600/20"
                    >
                      <Download className="h-3.5 w-3.5" />
                      Receipt
                    </button>
                  </Td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>
    </>
  );
}
