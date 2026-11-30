"use client";

import { useEffect, useMemo, useState } from "react";
import {
  Download,
  FileSpreadsheet,
  Loader2,
  Printer,
  TrendingUp,
} from "lucide-react";
import { usePharmacy } from "@/components/firebase-provider";
import { buildCsv, downloadCsv } from "@/lib/csv";
import { parseRange, toDateInput } from "@/lib/dates";
import { formatMoney, fromCents } from "@/lib/money";
import { PaymentMethod, SaleItemRecord, SaleRecord } from "@/lib/pharmacy-types";
import {
  computeTrueNetProfitSummary,
  isPeriodLockedByMonthEndClose,
  splitOpdAndPharmacyRevenue,
} from "@/lib/pos-governance";
import { generateThermalReceiptPdf } from "@/lib/receipt-pdf";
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
    pettyExpenses,
    settings,
    fetchSaleItems,
    recordCsvExport,
  } = usePharmacy();

  const defaultRange = useMemo(() => parseRange(), []);
  const [fromStr, setFromStr] = useState(() => toDateInput(defaultRange.start));
  const [toStr, setToStr] = useState(() => toDateInput(defaultRange.end));
  const [itemsBySale, setItemsBySale] = useState<Record<string, SaleItemRecord[]>>({});
  const [methodFilter, setMethodFilter] = useState<PaymentMethod | "ALL">("ALL");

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

  const periodLocked = useMemo(
    () => isPeriodLockedByMonthEndClose(start, settings.closedThroughMonth),
    [start, settings.closedThroughMonth],
  );

  const totalRefunds = useMemo(
    () => filteredReturns.reduce((sum, r) => sum + r.refundCents, 0),
    [filteredReturns],
  );

  const netRevenue = truePnl.grossSalesCents - totalRefunds;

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
        subtitle="Sales summary, true net profit, payment breakdown & thermal receipts"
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

      <Card className="no-print mb-6 p-4">
        <div className="flex flex-wrap items-end justify-between gap-4">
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
            <div className="w-44">
              <Select
                label="Payment Method"
                value={methodFilter}
                onChange={(e) =>
                  setMethodFilter(e.target.value as PaymentMethod | "ALL")
                }
              >
                <option value="ALL">All Methods</option>
                <option value="CASH">Cash</option>
                <option value="CARD">Card</option>
                <option value="DIGITAL">Digital / QR</option>
                <option value="INSURANCE">Insurance</option>
              </Select>
            </div>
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
