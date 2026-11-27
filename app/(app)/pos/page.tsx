"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  Barcode,
  CheckCircle2,
  Download,
  PauseCircle,
  PlayCircle,
  Plus,
  Printer,
  Search,
  ShoppingCart,
  Trash2,
} from "lucide-react";
import { usePharmacy } from "@/components/firebase-provider";
import { completePosSale } from "@/lib/firestore-service";
import { formatMoney, tryToCents } from "@/lib/money";
import {
  DrugWithLiveStock,
  PaymentMethod,
  SaleRecord,
} from "@/lib/pharmacy-types";
import { generateThermalReceiptPdf } from "@/lib/receipt-pdf";
import { Button, Card, DialogModal, Input, PageHeader, Select, StatusText } from "@/components/ui";

interface CartLine {
  drugId: string;
  name: string;
  unit: string;
  price: number; // cents
  available: number;
  qty: number;
}

interface ParkedCart {
  id: string;
  label: string;
  lines: CartLine[];
  savedAt: string;
}

export default function PosPage() {
  const { user, profile, drugsWithStock, settings } = usePharmacy();
  const searchRef = useRef<HTMLInputElement>(null);

  const sellableDrugs = useMemo(
    () => drugsWithStock.filter((d) => d.available > 0 && d.price > 0),
    [drugsWithStock],
  );

  const [cart, setCart] = useState<CartLine[]>([]);
  const [parkedCarts, setParkedCarts] = useState<ParkedCart[]>([]);
  const [mode, setMode] = useState<"qty" | "cash">("qty");
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState<DrugWithLiveStock | null>(null);
  const [amount, setAmount] = useState("");
  const [paid, setPaid] = useState("");
  const [discount, setDiscount] = useState("");
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>("CASH");
  const [customerName, setCustomerName] = useState("");
  const [recordDebtor, setRecordDebtor] = useState(false);
  const [debtorPhone, setDebtorPhone] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [receipt, setReceipt] = useState<SaleRecord | null>(null);

  // Press "/" to focus search / barcode scanner
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (
        e.key === "/" &&
        document.activeElement?.tagName !== "INPUT" &&
        document.activeElement?.tagName !== "TEXTAREA"
      ) {
        e.preventDefault();
        searchRef.current?.focus();
      }
    }
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return sellableDrugs;
    return sellableDrugs.filter(
      (d) =>
        d.name.toLowerCase().includes(q) ||
        (d.genericName ?? "").toLowerCase().includes(q) ||
        (d.barcode ?? "").toLowerCase().includes(q),
    );
  }, [sellableDrugs, search]);

  const total = cart.reduce((s, l) => s + l.price * l.qty, 0);
  const paidCents = paid ? tryToCents(paid) : 0;
  const discountCents = discount ? tryToCents(discount) : 0;
  const amountError =
    paidCents === null || discountCents === null
      ? "Enter valid non-negative amounts within range."
      : null;
  const balance = (paidCents ?? 0) + (discountCents ?? 0) - total;

  function inCart(drugId: string) {
    return cart.find((l) => l.drugId === drugId)?.qty ?? 0;
  }

  function addUnitDirect(drug: DrugWithLiveStock, qty: number) {
    setError(null);
    const remaining = drug.available - inCart(drug.id);
    if (qty > remaining) {
      setError(`Only ${remaining} ${drug.unit} of ${drug.name} available.`);
      return;
    }
    setCart((prev) => {
      const existing = prev.find((l) => l.drugId === drug.id);
      if (existing) {
        return prev.map((l) =>
          l.drugId === drug.id ? { ...l, qty: l.qty + qty } : l,
        );
      }
      return [
        ...prev,
        {
          drugId: drug.id,
          name: drug.name,
          unit: drug.unit,
          price: drug.price,
          available: drug.available,
          qty,
        },
      ];
    });
  }

  function handleSearchEnter(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key !== "Enter") return;
    const q = search.trim().toLowerCase();
    if (!q) return;
    // Exact barcode match -> add 1 immediately
    const exactBarcode = sellableDrugs.find(
      (d) => (d.barcode ?? "").toLowerCase() === q,
    );
    if (exactBarcode) {
      e.preventDefault();
      addUnitDirect(exactBarcode, 1);
      setSearch("");
      return;
    }
    if (filtered.length === 1) {
      e.preventDefault();
      setSelected(filtered[0]);
    }
  }

  function addToCart() {
    setError(null);
    if (!selected) {
      setError("Select a medicine first.");
      return;
    }
    const value = Number(amount);
    if (!Number.isFinite(value) || value <= 0) {
      setError("Enter a valid positive number.");
      return;
    }
    let qty: number;
    if (mode === "qty") {
      qty = Math.floor(value);
      if (qty <= 0) {
        setError("Quantity must be at least 1.");
        return;
      }
    } else {
      const cashCents = tryToCents(value);
      if (cashCents === null) {
        setError("Cash amount is out of range.");
        return;
      }
      qty = Math.floor(cashCents / selected.price);
      if (qty <= 0) {
        setError(
          `Amount too low — 1 ${selected.unit} of ${selected.name} costs ${formatMoney(selected.price, settings.currency)}.`,
        );
        return;
      }
      setPaid((p) => String((Number(p) || 0) + value));
    }

    addUnitDirect(selected, qty);
    setAmount("");
  }

  function parkCurrentCart() {
    if (cart.length === 0) return;
    setParkedCarts((prev) => [
      ...prev,
      {
        id: String(Date.now()),
        label: customerName.trim() || `Hold #${prev.length + 1}`,
        lines: cart,
        savedAt: new Date().toLocaleTimeString(),
      },
    ]);
    setCart([]);
    setPaid("");
    setDiscount("");
    setCustomerName("");
    setError(null);
  }

  function resumeParkedCart(id: string) {
    const target = parkedCarts.find((p) => p.id === id);
    if (!target) return;
    setCart(target.lines);
    setParkedCarts((prev) => prev.filter((p) => p.id !== id));
    setError(null);
  }

  async function finalizeSale() {
    setError(null);
    if (!user) return;
    if (cart.length === 0) {
      setError("Cart is empty.");
      return;
    }
    if (amountError || paidCents === null || discountCents === null) {
      setError(amountError || "Invalid payment amounts.");
      return;
    }
    if (discountCents > total) {
      setError("Discount cannot exceed the sale total.");
      return;
    }
    if (balance < 0 && recordDebtor) {
      if (!customerName.trim() || !debtorPhone.trim()) {
        setError("Customer name and phone are required to record a credit debtor.");
        return;
      }
    }

    setPending(true);
    try {
      const actorName = profile
        ? `${profile.firstName} ${profile.lastName}`
        : user.displayName || user.email || "Staff";
      const completed = await completePosSale(
        { uid: user.uid, name: actorName },
        {
          items: cart.map((l) => ({ drugId: l.drugId, qty: l.qty })),
          paidCents,
          discountCents,
          paymentMethod,
          customerName: customerName.trim() || undefined,
          recordShortfallAsDebtor:
            balance < 0 && recordDebtor
              ? { name: customerName.trim(), phone: debtorPhone.trim() }
              : undefined,
        },
      );
      setReceipt(completed);
      setCart([]);
      setPaid("");
      setDiscount("");
      setCustomerName("");
      setDebtorPhone("");
      setRecordDebtor(false);
      setSelected(null);
    } catch (e) {
      if (e instanceof Error && e.message === "INSUFFICIENT_STOCK") {
        setError("Not enough sellable stock in active FEFO batches. Refresh and verify.");
      } else {
        setError(e instanceof Error ? e.message : "Sale could not be completed.");
      }
    } finally {
      setPending(false);
    }
  }

  async function downloadPdf(sale: SaleRecord) {
    const bytes = await generateThermalReceiptPdf({
      serial: sale.serial,
      date: sale.createdAt.toLocaleString(),
      cashier: sale.soldByName,
      paymentMethod: sale.paymentMethod,
      customerName: sale.customerName,
      branchName: settings.branchName,
      currency: settings.currency,
      items: (sale.items ?? []).map((i) => ({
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
        title="Point of Sale"
        subtitle="Atomic FEFO batch dispensing · Press / to scan or search"
        action={
          parkedCarts.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {parkedCarts.map((p) => (
                <Button
                  key={p.id}
                  type="button"
                  variant="secondary"
                  onClick={() => resumeParkedCart(p.id)}
                >
                  <PlayCircle className="h-4 w-4 text-brand-400" />
                  Resume {p.label} ({p.lines.length})
                </Button>
              ))}
            </div>
          )
        }
      />

      <div className="grid gap-6 lg:grid-cols-[1fr_380px]">
        {/* Left: Search, picker, cart */}
        <div className="space-y-4">
          <Card className="p-4">
            <div className="mb-3 grid grid-cols-2 gap-1 rounded-lg border border-[#14396b] bg-[#04142b] p-1">
              <button
                type="button"
                onClick={() => setMode("qty")}
                className={`rounded-md py-1.5 text-xs font-medium transition ${
                  mode === "qty"
                    ? "bg-brand-600 text-white shadow-xs"
                    : "text-sky-200/75 hover:text-white"
                }`}
              >
                Dispense by Quantity
              </button>
              <button
                type="button"
                onClick={() => setMode("cash")}
                className={`rounded-md py-1.5 text-xs font-medium transition ${
                  mode === "cash"
                    ? "bg-brand-600 text-white shadow-xs"
                    : "text-sky-200/75 hover:text-white"
                }`}
              >
                Dispense by Cash Amount
              </button>
            </div>

            <div className="relative mb-3">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-sky-400/60" />
              <input
                ref={searchRef}
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                onKeyDown={handleSearchEnter}
                placeholder="Search brand, generic name, or scan barcode (Enter)..."
                className="w-full rounded-lg border border-[#1a4885] bg-[#04142b] py-2 pl-9 pr-9 text-sm text-sky-50 placeholder:text-sky-400/50 outline-none focus:border-brand-400 focus:ring-2 focus:ring-brand-500/30"
              />
              <Barcode className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-sky-400/60" />
            </div>

            <div className="max-h-60 overflow-y-auto rounded-lg border border-[#14396b] bg-[#04142b]/80 divide-y divide-[#102d56]">
              {filtered.length === 0 ? (
                <p className="p-6 text-center text-sm text-sky-300/60">
                  No sellable medicines match your search.
                </p>
              ) : (
                filtered.map((d) => (
                  <button
                    key={d.id}
                    type="button"
                    onClick={() => setSelected(d)}
                    className={`flex w-full items-center justify-between gap-3 px-3.5 py-2.5 text-left text-sm transition hover:bg-[#0b254b] ${
                      selected?.id === d.id ? "bg-brand-600/25 ring-1 ring-inset ring-brand-400/40" : ""
                    }`}
                  >
                    <div className="min-w-0">
                      <p className="truncate font-medium text-sky-50">{d.name}</p>
                      <p className="truncate text-xs text-sky-300/70">
                        {[d.genericName, d.form, d.barcode].filter(Boolean).join(" · ")}
                      </p>
                    </div>
                    <div className="flex shrink-0 items-center gap-3">
                      <span className="font-mono text-xs font-semibold text-brand-200 tabular-nums">
                        {formatMoney(d.price, settings.currency)}
                      </span>
                      <StatusText
                        tone={d.available <= d.reorderLevel ? "warning" : "success"}
                      >
                        <span className="tabular-nums">
                          {d.available} {d.unit}
                        </span>
                      </StatusText>
                    </div>
                  </button>
                ))
              )}
            </div>

            {selected && (
              <div className="mt-3 flex flex-wrap items-end gap-2 border-t border-[#14396b] pt-3">
                <div className="min-w-[200px] flex-1">
                  <Input
                    label={
                      mode === "qty"
                        ? `Quantity (${selected.unit}) · ${selected.name}`
                        : `Cash amount (${settings.currency}) · ${selected.name}`
                    }
                    type="number"
                    min="0"
                    step={mode === "qty" ? "1" : "0.01"}
                    value={amount}
                    onChange={(e) => setAmount(e.target.value)}
                    onKeyDown={(e) => e.key === "Enter" && addToCart()}
                  />
                </div>
                <Button type="button" onClick={addToCart}>
                  <Plus className="h-4 w-4" />
                  Add to Cart
                </Button>
              </div>
            )}
          </Card>

          <Card className="p-4">
            <div className="mb-3 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <ShoppingCart className="h-4 w-4 text-brand-400" />
                <h2 className="text-sm font-semibold text-sky-50">
                  Active Cart ({cart.length})
                </h2>
              </div>
              {cart.length > 0 && (
                <Button
                  type="button"
                  variant="ghost"
                  onClick={parkCurrentCart}
                  className="text-xs"
                >
                  <PauseCircle className="h-4 w-4" />
                  Park Cart
                </Button>
              )}
            </div>

            {cart.length === 0 ? (
              <p className="py-8 text-center text-sm text-sky-300/60">
                Select a medicine above or scan a barcode to start billing.
              </p>
            ) : (
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-[#14396b] text-left text-xs text-sky-300/75">
                    <th className="pb-2 font-medium">Item</th>
                    <th className="pb-2 font-medium">Qty</th>
                    <th className="pb-2 text-right font-medium">Subtotal</th>
                    <th className="pb-2"></th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#11305c]">
                  {cart.map((l) => (
                    <tr key={l.drugId}>
                      <td className="py-2.5">
                        <p className="font-medium text-sky-50">{l.name}</p>
                        <p className="font-mono text-xs text-sky-300/70 tabular-nums">
                          {formatMoney(l.price, settings.currency)} / {l.unit}
                        </p>
                      </td>
                      <td className="py-2.5 font-mono text-xs text-sky-100 tabular-nums">
                        {l.qty} {l.unit}
                      </td>
                      <td className="py-2.5 text-right font-mono font-medium text-brand-200 tabular-nums">
                        {formatMoney(l.price * l.qty, settings.currency)}
                      </td>
                      <td className="py-2.5 text-right">
                        <button
                          type="button"
                          onClick={() =>
                            setCart((prev) =>
                              prev.filter((x) => x.drugId !== l.drugId),
                            )
                          }
                          aria-label={`Remove ${l.name}`}
                          className="rounded p-1 text-sky-300/60 hover:bg-rose-500/15 hover:text-rose-300"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </Card>
        </div>

        {/* Right: Payment & Checkout */}
        <div>
          <Card className="sticky top-6 space-y-4 p-5">
            <div className="flex items-center justify-between border-b border-[#14396b] pb-3">
              <span className="text-sm font-medium text-sky-200/80">Total Bill</span>
              <span className="font-mono text-xl font-semibold text-sky-50 tabular-nums">
                {formatMoney(total, settings.currency)}
              </span>
            </div>

            <Select
              label="Payment method"
              value={paymentMethod}
              onChange={(e) => setPaymentMethod(e.target.value as PaymentMethod)}
            >
              <option value="CASH">Cash</option>
              <option value="CARD">Card / Terminal</option>
              <option value="DIGITAL">Digital / QR</option>
            </Select>

            <Input
              label="Patient / Customer name (optional)"
              value={customerName}
              onChange={(e) => setCustomerName(e.target.value)}
              maxLength={120}
              placeholder="Walk-in customer"
            />

            <div className="grid grid-cols-2 gap-3">
              <Input
                label={`Paid (${settings.currency})`}
                type="number"
                min="0"
                step="0.01"
                value={paid}
                onChange={(e) => setPaid(e.target.value)}
              />
              <Input
                label={`Discount (${settings.currency})`}
                type="number"
                min="0"
                step="0.01"
                value={discount}
                onChange={(e) => setDiscount(e.target.value)}
              />
            </div>

            <div className="flex items-center justify-between border-t border-[#14396b] pt-3">
              <span className="text-sm text-sky-200/80">
                {balance >= 0 ? "Change due" : "Balance due"}
              </span>
              <span
                className={`font-mono text-base font-semibold tabular-nums ${
                  balance >= 0 ? "text-brand-300" : "text-rose-300"
                }`}
              >
                {formatMoney(Math.abs(balance), settings.currency)}
              </span>
            </div>

            {balance < 0 && cart.length > 0 && (
              <div className="rounded-lg border border-amber-400/35 bg-amber-500/15 p-3 space-y-2.5">
                <label className="flex items-center gap-2 text-xs font-medium text-amber-200">
                  <input
                    type="checkbox"
                    checked={recordDebtor}
                    onChange={(e) => setRecordDebtor(e.target.checked)}
                    className="rounded border-amber-400/60"
                  />
                  Record unpaid balance in Debtors ledger
                </label>
                {recordDebtor && (
                  <Input
                    label="Customer phone"
                    value={debtorPhone}
                    onChange={(e) => setDebtorPhone(e.target.value)}
                    placeholder="+94 77 000 0000"
                    maxLength={40}
                    required
                  />
                )}
              </div>
            )}

            {(error || amountError) && (
              <p className="rounded-lg border border-rose-400/35 bg-rose-500/15 px-3 py-2 text-xs text-rose-200">
                {error || amountError}
              </p>
            )}

            <div className="flex gap-2 pt-1">
              <Button
                type="button"
                variant="secondary"
                className="flex-1"
                onClick={() => {
                  setCart([]);
                  setPaid("");
                  setDiscount("");
                  setError(null);
                }}
                disabled={pending}
              >
                Clear
              </Button>
              <Button
                type="button"
                className="flex-1"
                onClick={() => void finalizeSale()}
                disabled={pending || cart.length === 0 || Boolean(amountError)}
              >
                <CheckCircle2 className="h-4 w-4" />
                {pending ? "Posting..." : "Complete Sale"}
              </Button>
            </div>
          </Card>
        </div>
      </div>

      {/* Receipt Modal */}
      <DialogModal
        open={Boolean(receipt)}
        onClose={() => setReceipt(null)}
        title="Official Thermal Receipt"
        maxWidth="max-w-sm"
      >
        {receipt && (
          <div>
            <div className="print-area rounded-lg border border-slate-200 bg-white px-5 py-4 font-mono text-xs text-slate-800">
              <div className="mb-3 text-center">
                <p className="text-sm font-bold text-slate-900">
                  {settings.appName.toUpperCase()}
                </p>
                <p className="text-[11px] text-slate-500">{settings.branchName}</p>
                <p className="text-[11px] text-slate-500">
                  {settings.companyName} · Sales Receipt
                </p>
              </div>
              <div className="space-y-0.5 border-b border-dashed border-slate-300 pb-2 text-[11px]">
                <div>No: {receipt.serial}</div>
                <div>Date: {receipt.createdAt.toLocaleString()}</div>
                <div>Served: {receipt.soldByName}</div>
                <div>Method: {receipt.paymentMethod}</div>
                {receipt.customerName && <div>Patient: {receipt.customerName}</div>}
              </div>
              <div className="space-y-1 border-b border-dashed border-slate-300 py-2">
                {(receipt.items ?? []).map((it) => (
                  <div key={it.id} className="flex justify-between gap-2">
                    <span className="truncate">
                      {it.drugName} x{it.quantity}
                    </span>
                    <span className="shrink-0 tabular-nums">
                      {formatMoney(it.price * it.quantity, settings.currency)}
                    </span>
                  </div>
                ))}
              </div>
              <div className="space-y-1 pt-2 tabular-nums">
                <div className="flex justify-between font-bold text-slate-900">
                  <span>Total</span>
                  <span>{formatMoney(receipt.total, settings.currency)}</span>
                </div>
                <div className="flex justify-between">
                  <span>Paid</span>
                  <span>{formatMoney(receipt.paid, settings.currency)}</span>
                </div>
                {receipt.discount > 0 && (
                  <div className="flex justify-between">
                    <span>Discount</span>
                    <span>{formatMoney(receipt.discount, settings.currency)}</span>
                  </div>
                )}
                <div className="flex justify-between font-semibold">
                  <span>{receipt.balance >= 0 ? "Change" : "Balance due"}</span>
                  <span>
                    {formatMoney(Math.abs(receipt.balance), settings.currency)}
                  </span>
                </div>
              </div>
            </div>

            <div className="no-print mt-4 flex flex-wrap gap-2">
              <Button
                type="button"
                variant="secondary"
                className="flex-1"
                onClick={() => void downloadPdf(receipt)}
              >
                <Download className="h-4 w-4" />
                PDF
              </Button>
              <Button
                type="button"
                className="flex-1"
                onClick={() => window.print()}
              >
                <Printer className="h-4 w-4" />
                Print
              </Button>
            </div>
          </div>
        )}
      </DialogModal>
    </>
  );
}
