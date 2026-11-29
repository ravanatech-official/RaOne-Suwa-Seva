"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  Award,
  Barcode,
  Bot,
  Building2,
  Camera,
  Check,
  CheckCircle2,
  Copy,
  Download,
  FileScan,
  HeartHandshake,
  Languages,
  MessageSquareShare,
  PauseCircle,
  PlayCircle,
  Plus,
  Printer,
  Search,
  ShieldAlert,
  ShoppingCart,
  Trash2,
} from "lucide-react";
import { BarcodeScannerModal } from "@/components/barcode-scanner-modal";
import { usePharmacy, type JarvisCartQueueItem } from "@/components/firebase-provider";
import { PrescriptionScannerModal } from "@/components/prescription-scanner-modal";
import { buildDeterministicCounseling } from "@/lib/agent-engine";
import {
  COMMON_ALLERGY_TAGS,
  evaluateClinicalSafety,
  type ParsedBarcode,
} from "@/lib/clinical-safety";
import { formatMoney, fromCents, tryToCents } from "@/lib/money";
import {
  type AiLanguage,
  DrugWithLiveStock,
  FIELD_LIMITS,
  PaymentMethod,
  SaleRecord,
} from "@/lib/pharmacy-types";
import { generateThermalReceiptPdf } from "@/lib/receipt-pdf";
import {
  Button,
  Card,
  DialogModal,
  Input,
  PageHeader,
  Select,
  StatusText,
} from "@/components/ui";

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
  const {
    isAuthorized,
    drugs,
    drugsWithStock,
    loyaltyCustomers,
    settings,
    isOnline,
    jarvisCartQueue,
    clearJarvisCartQueue,
    setJarvisOpen,
    completePosSale,
    upsertLoyaltyCustomer,
  } = usePharmacy();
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
  const [scannerOpen, setScannerOpen] = useState(false);
  const [rxModalOpen, setRxModalOpen] = useState(false);
  const [counselingLang, setCounselingLang] = useState<AiLanguage>("en");
  const [copiedCounseling, setCopiedCounseling] = useState(false);

  // Payment & Checkout
  const [paid, setPaid] = useState("");
  const [discount, setDiscount] = useState("");
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>("CASH");
  const [customerName, setCustomerName] = useState("");
  const [recordDebtor, setRecordDebtor] = useState(false);
  const [debtorPhone, setDebtorPhone] = useState("");

  // Clinical Safety & Allergies
  const [selectedAllergies, setSelectedAllergies] = useState<string[]>([]);
  const [customAllergy, setCustomAllergy] = useState("");
  const [clinicalOverrideConfirmed, setClinicalOverrideConfirmed] = useState(false);

  // NMRA Schedule II/III Controlled Compliance
  const [patientIdNo, setPatientIdNo] = useState("");
  const [doctorRegNo, setDoctorRegNo] = useState("");
  const [prescriptionRef, setPrescriptionRef] = useState("");

  // Loyalty Points
  const [loyaltyPhone, setLoyaltyPhone] = useState("");
  const [loyaltyRedeemPts, setLoyaltyRedeemPts] = useState(0);
  const [enrollingLoyalty, setEnrollingLoyalty] = useState(false);

  // Insurance Claim
  const [insuranceProvider, setInsuranceProvider] = useState("");
  const [insurancePolicyNo, setInsurancePolicyNo] = useState("");
  const [insuranceClaim, setInsuranceClaim] = useState("");

  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [receipt, setReceipt] = useState<SaleRecord | null>(null);
  const [copiedReceipt, setCopiedReceipt] = useState(false);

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

  const cartDrugRecords = useMemo(() => {
    const ids = new Set(cart.map((c) => c.drugId));
    return drugs.filter((d) => ids.has(d.id));
  }, [cart, drugs]);

  const controlledInCart = useMemo(
    () =>
      cartDrugRecords.filter(
        (d) =>
          d.isControlled ||
          d.scheduleClass === "CONTROLLED_S2" ||
          d.scheduleClass === "NARCOTIC_S3",
      ),
    [cartDrugRecords],
  );

  const allAllergies = useMemo(() => {
    const extra = customAllergy
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    return [...selectedAllergies, ...extra];
  }, [selectedAllergies, customAllergy]);

  const clinicalAlerts = useMemo(
    () => evaluateClinicalSafety(cartDrugRecords, allAllergies),
    [cartDrugRecords, allAllergies],
  );

  const hasHighClinicalRisk = clinicalAlerts.some(
    (a) => a.severity === "CRITICAL" || a.severity === "HIGH",
  );

  const matchedLoyalty = useMemo(() => {
    const clean = loyaltyPhone.trim();
    if (!clean) return null;
    return loyaltyCustomers.find((c) => c.phone.trim() === clean) ?? null;
  }, [loyaltyCustomers, loyaltyPhone]);

  const total = cart.reduce((s, l) => s + l.price * l.qty, 0);
  const paidCents = paid ? tryToCents(paid) : 0;
  const discountCents = discount ? tryToCents(discount) : 0;
  const insuranceClaimCents =
    paymentMethod === "INSURANCE" && insuranceClaim ? tryToCents(insuranceClaim) : 0;

  const amountError =
    paidCents === null || discountCents === null || insuranceClaimCents === null
      ? "Enter valid non-negative amounts within range."
      : null;

  const balance = (paidCents ?? 0) + (discountCents ?? 0) - total;

  function inCart(drugId: string) {
    return cart.find((l) => l.drugId === drugId)?.qty ?? 0;
  }

  function addUnitDirect(drug: DrugWithLiveStock, qty: number) {
    setError(null);
    setClinicalOverrideConfirmed(false);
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

  function applyQueuedItemsToCart(items: JarvisCartQueueItem[]) {
    if (items.length === 0) return;
    setError(null);
    setClinicalOverrideConfirmed(false);
    setCart((prev) => {
      const next = [...prev];
      for (const item of items) {
        const drug = sellableDrugs.find((d) => d.id === item.drugId);
        if (!drug) continue;
        const existingIdx = next.findIndex((l) => l.drugId === drug.id);
        const already = existingIdx >= 0 ? next[existingIdx].qty : 0;
        const allowedAdd = Math.min(Math.max(1, item.qty), Math.max(0, drug.available - already));
        if (allowedAdd <= 0) continue;
        if (existingIdx >= 0) {
          next[existingIdx] = {
            ...next[existingIdx],
            qty: next[existingIdx].qty + allowedAdd,
          };
        } else {
          next.push({
            drugId: drug.id,
            name: drug.name,
            unit: drug.unit,
            price: drug.price,
            available: drug.available,
            qty: allowedAdd,
          });
        }
      }
      return next;
    });
  }

  // Safely apply J.A.R.V.I.S queued items asynchronously so React 19 effect lint rules stay clean
  useEffect(() => {
    if (jarvisCartQueue.length === 0) return;
    const queued = [...jarvisCartQueue];
    const timer = setTimeout(() => {
      setClinicalOverrideConfirmed(false);
      setCart((prev) => {
        const next = [...prev];
        for (const item of queued) {
          const drug = sellableDrugs.find((d) => d.id === item.drugId);
          if (!drug) continue;
          const existingIdx = next.findIndex((l) => l.drugId === drug.id);
          const already = existingIdx >= 0 ? next[existingIdx].qty : 0;
          const allowedAdd = Math.min(Math.max(1, item.qty), Math.max(0, drug.available - already));
          if (allowedAdd <= 0) continue;
          if (existingIdx >= 0) {
            next[existingIdx] = {
              ...next[existingIdx],
              qty: next[existingIdx].qty + allowedAdd,
            };
          } else {
            next.push({
              drugId: drug.id,
              name: drug.name,
              unit: drug.unit,
              price: drug.price,
              available: drug.available,
              qty: allowedAdd,
            });
          }
        }
        return next;
      });
      clearJarvisCartQueue();
    }, 0);
    return () => clearTimeout(timer);
  }, [jarvisCartQueue, sellableDrugs, clearJarvisCartQueue]);

  function handleCameraScan(parsed: ParsedBarcode) {
    const target = parsed.barcode.toLowerCase();
    const matched = sellableDrugs.find(
      (d) =>
        d.barcode &&
        (d.barcode.toLowerCase() === target ||
          d.barcode.replace(/^0+/, "").toLowerCase() === target.replace(/^0+/, "")),
    );
    if (!matched) {
      setSearch(parsed.barcode);
      setError(`Scanned barcode "${parsed.barcode}" not matched to any in-stock medicine.`);
      return;
    }
    addUnitDirect(matched, 1);
  }

  function handleSearchEnter(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key !== "Enter") return;
    const q = search.trim().toLowerCase();
    if (!q) return;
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
    setAmount("1");
  }

  function toggleAllergy(tag: string) {
    setClinicalOverrideConfirmed(false);
    setSelectedAllergies((prev) =>
      prev.includes(tag) ? prev.filter((t) => t !== tag) : [...prev, tag],
    );
  }

  function redeemLoyaltyPoints() {
    if (!matchedLoyalty || matchedLoyalty.points < 100) return;
    const redeemUnits = Math.min(matchedLoyalty.points, 500);
    const currentDiscount = tryToCents(discount || "0") ?? 0;
    const addedDiscountCents = redeemUnits; // 100 pts = 1.00 unit
    setDiscount(fromCents(currentDiscount + addedDiscountCents).toFixed(2));
    setLoyaltyRedeemPts((p) => p + redeemUnits);
  }

  async function enrollLoyaltyCustomer() {
    if (!loyaltyPhone.trim()) return;
    setEnrollingLoyalty(true);
    try {
      await upsertLoyaltyCustomer(
        loyaltyPhone.trim(),
        customerName.trim() || "Loyalty Member",
      );
    } finally {
      setEnrollingLoyalty(false);
    }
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
    setClinicalOverrideConfirmed(false);
    setError(null);
  }

  function resumeParkedCart(id: string) {
    const target = parkedCarts.find((p) => p.id === id);
    if (!target) return;
    setCart(target.lines);
    setParkedCarts((prev) => prev.filter((p) => p.id !== id));
    setClinicalOverrideConfirmed(false);
    setError(null);
  }

  async function finalizeSale() {
    setError(null);
    if (!isAuthorized) return;
    if (cart.length === 0) {
      setError("Cart is empty.");
      return;
    }
    if (
      amountError ||
      paidCents === null ||
      discountCents === null ||
      insuranceClaimCents === null
    ) {
      setError(amountError || "Invalid payment amounts.");
      return;
    }
    if (discountCents > total) {
      setError("Discount cannot exceed the sale total.");
      return;
    }
    if (hasHighClinicalRisk && !clinicalOverrideConfirmed) {
      setError(
        "Resolve Critical/High clinical interaction or allergy alerts or confirm Pharmacist Clinical Override.",
      );
      return;
    }
    if (controlledInCart.length > 0) {
      if (!patientIdNo.trim() || !doctorRegNo.trim() || !prescriptionRef.trim()) {
        setError(
          "NMRA Schedule II/III compliance requires Patient ID/NIC, Doctor SLMC Reg No., and Prescription Reference.",
        );
        return;
      }
    }
    if (paymentMethod === "INSURANCE") {
      if (!insuranceProvider.trim() || !insurancePolicyNo.trim()) {
        setError("Enter Insurance Provider and Policy Number for insurance billing.");
        return;
      }
    }
    if (balance < 0 && recordDebtor) {
      if (!customerName.trim() || !debtorPhone.trim()) {
        setError("Customer name and phone are required to record a credit debtor.");
        return;
      }
    }

    setPending(true);
    try {
      const resolvedCustomerName =
        customerName.trim() || matchedLoyalty?.name || undefined;

      const completed = await completePosSale({
        items: cart.map((l) => ({ drugId: l.drugId, qty: l.qty })),
        paidCents,
        discountCents,
        paymentMethod,
        customerName: resolvedCustomerName,
        loyaltyPhone: loyaltyPhone.trim() || undefined,
        loyaltyPointsRedeemed: loyaltyRedeemPts > 0 ? loyaltyRedeemPts : undefined,
        insuranceProvider:
          paymentMethod === "INSURANCE" ? insuranceProvider.trim() : undefined,
        insurancePolicyNo:
          paymentMethod === "INSURANCE" ? insurancePolicyNo.trim() : undefined,
        insuranceClaimCents:
          paymentMethod === "INSURANCE" ? insuranceClaimCents : undefined,
        controlledCompliance:
          controlledInCart.length > 0
            ? {
                patientName: resolvedCustomerName || "Walk-in Patient",
                patientIdNo: patientIdNo.trim(),
                doctorRegNo: doctorRegNo.trim(),
                prescriptionRef: prescriptionRef.trim(),
              }
            : undefined,
        recordShortfallAsDebtor:
          balance < 0 && recordDebtor
            ? {
                name: resolvedCustomerName || "Credit Customer",
                phone: debtorPhone.trim(),
              }
            : undefined,
      });

      setReceipt(completed);
      setCopiedReceipt(false);
      setCart([]);
      setPaid("");
      setDiscount("");
      setCustomerName("");
      setDebtorPhone("");
      setRecordDebtor(false);
      setSelected(null);
      setClinicalOverrideConfirmed(false);
      setPatientIdNo("");
      setDoctorRegNo("");
      setPrescriptionRef("");
      setLoyaltyRedeemPts(0);
      setInsuranceProvider("");
      setInsurancePolicyNo("");
      setInsuranceClaim("");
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

  function buildReceiptText(sale: SaleRecord): string {
    const lines = (sale.items ?? [])
      .map(
        (it) =>
          `• ${it.drugName} x${it.quantity} (${formatMoney(it.price * it.quantity, settings.currency)})`,
      )
      .join("\n");
    return [
      `*${settings.appName}* — ${settings.branchName}`,
      `Receipt: ${sale.serial}`,
      `Date: ${sale.createdAt.toLocaleString()}`,
      `Payment: ${sale.paymentMethod}`,
      sale.customerName ? `Patient: ${sale.customerName}` : null,
      "",
      lines,
      "",
      `Total: ${formatMoney(sale.total, settings.currency)}`,
      sale.discount > 0
        ? `Discount: ${formatMoney(sale.discount, settings.currency)}`
        : null,
      `Paid: ${formatMoney(sale.paid, settings.currency)}`,
      sale.loyaltyPointsEarned
        ? `Loyalty Points Earned: +${sale.loyaltyPointsEarned}`
        : null,
      `Thank you for choosing ${settings.companyName}.`,
    ]
      .filter(Boolean)
      .join("\n");
  }

  async function copyWhatsAppReceipt(sale: SaleRecord) {
    if (typeof navigator === "undefined" || !navigator.clipboard) return;
    await navigator.clipboard.writeText(buildReceiptText(sale));
    setCopiedReceipt(true);
    setTimeout(() => setCopiedReceipt(false), 2500);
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
        subtitle={
          isOnline
            ? "Atomic FEFO dispensing, Clinical DDI Guard & NMRA compliance · Press / to scan"
            : "Offline POS Mode · Sales are queued encrypted locally and auto-synced when online"
        }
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

      <div className="grid gap-6 lg:grid-cols-[1fr_400px]">
        {/* Left: Search, picker, allergies, clinical alerts, cart */}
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

            <div className="mb-3 flex flex-wrap gap-2">
              <div className="relative min-w-[200px] flex-1">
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
              <Button
                type="button"
                variant="secondary"
                onClick={() => setScannerOpen(true)}
                aria-label="Open camera barcode scanner"
              >
                <Camera className="h-4 w-4 text-brand-300" />
                Scan
              </Button>
              <Button
                type="button"
                variant="secondary"
                onClick={() => setRxModalOpen(true)}
                aria-label="Open Prescription AI Scanner"
              >
                <FileScan className="h-4 w-4 text-brand-300" />
                Prescription AI
              </Button>
              <Button
                type="button"
                variant="ghost"
                onClick={() => setJarvisOpen(true)}
                aria-label="Ask J.A.R.V.I.S"
              >
                <Bot className="h-4 w-4 text-brand-300" />
              </Button>
            </div>

            <div className="max-h-56 overflow-y-auto divide-y divide-[#102d56] rounded-lg border border-[#14396b] bg-[#04142b]/80">
              {filtered.length === 0 ? (
                <p className="p-6 text-center text-sm text-sky-300/60">
                  No sellable medicines match your search.
                </p>
              ) : (
                filtered.map((d) => (
                  <button
                    key={d.id}
                    type="button"
                    onClick={() => {
                      setSelected(d);
                      if (!amount) setAmount("1");
                    }}
                    className={`flex w-full items-center justify-between gap-3 px-3.5 py-2.5 text-left text-sm transition hover:bg-[#0b254b] ${
                      selected?.id === d.id
                        ? "bg-brand-600/25 ring-1 ring-inset ring-brand-400/40"
                        : ""
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <p className="truncate font-medium text-sky-50">{d.name}</p>
                        {(d.isControlled ||
                          d.scheduleClass === "CONTROLLED_S2" ||
                          d.scheduleClass === "NARCOTIC_S3") && (
                          <span className="shrink-0 font-mono text-[10px] font-semibold uppercase text-amber-300">
                            {d.scheduleClass === "NARCOTIC_S3" ? "S3" : "S2"}
                          </span>
                        )}
                      </div>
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

          {/* Patient Allergy Profile & Clinical Safety Screening */}
          <Card className="p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <HeartHandshake className="h-4 w-4 text-brand-300" />
                <h2 className="text-xs font-semibold uppercase tracking-wide text-sky-200">
                  Patient Allergy &amp; Clinical DDI Screening
                </h2>
              </div>
              <span className="text-[11px] text-sky-300/70">
                Real-time interaction &amp; cross-sensitivity guard
              </span>
            </div>

            <div className="flex flex-wrap gap-2">
              {COMMON_ALLERGY_TAGS.map((tag) => {
                const active = selectedAllergies.includes(tag);
                return (
                  <button
                    key={tag}
                    type="button"
                    onClick={() => toggleAllergy(tag)}
                    className={`rounded-md border px-2.5 py-1 text-xs font-medium transition ${
                      active
                        ? "border-rose-400/60 bg-rose-500/20 text-rose-100"
                        : "border-[#1a4885] bg-[#04142b] text-sky-200/80 hover:border-brand-400/50"
                    }`}
                  >
                    {tag}
                  </button>
                );
              })}
              <input
                value={customAllergy}
                onChange={(e) => {
                  setCustomAllergy(e.target.value);
                  setClinicalOverrideConfirmed(false);
                }}
                placeholder="Other allergies (comma separated)..."
                className="min-w-[180px] flex-1 rounded-md border border-[#1a4885] bg-[#04142b] px-2.5 py-1 text-xs text-sky-100 placeholder:text-sky-400/50 outline-none focus:border-brand-400"
              />
            </div>

            {clinicalAlerts.length > 0 && (
              <div className="space-y-2 border-t border-[#14396b] pt-3">
                {clinicalAlerts.map((alert) => (
                  <div
                    key={alert.id}
                    className={`rounded-lg border p-3 text-xs ${
                      alert.severity === "CRITICAL"
                        ? "border-rose-400/50 bg-rose-500/15 text-rose-100"
                        : alert.severity === "HIGH"
                          ? "border-amber-400/50 bg-amber-500/15 text-amber-100"
                          : "border-sky-400/35 bg-sky-500/10 text-sky-100"
                    }`}
                  >
                    <div className="flex items-center gap-2 font-semibold">
                      <AlertTriangle className="h-4 w-4 shrink-0" />
                      <span>
                        [{alert.severity}] {alert.title}
                      </span>
                    </div>
                    <p className="mt-1 opacity-90">{alert.detail}</p>
                    <p className="mt-1 font-mono text-[11px] opacity-85">
                      Drugs: {alert.drugsInvolved.join(" + ")}
                    </p>
                  </div>
                ))}

                {hasHighClinicalRisk && (
                  <label className="flex items-center gap-2 rounded-lg border border-amber-400/40 bg-amber-500/10 px-3 py-2 text-xs font-medium text-amber-100">
                    <input
                      type="checkbox"
                      checked={clinicalOverrideConfirmed}
                      onChange={(e) => setClinicalOverrideConfirmed(e.target.checked)}
                      className="rounded border-amber-400/60"
                    />
                    Pharmacist Clinical Override Confirmed (Prescriber Consulted)
                  </label>
                )}
              </div>
            )}
          </Card>

          {/* Active Cart */}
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
                          onClick={() => {
                            setClinicalOverrideConfirmed(false);
                            setCart((prev) =>
                              prev.filter((x) => x.drugId !== l.drugId),
                            );
                          }}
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

        {/* Right: Payment, Controlled Compliance, Loyalty, Insurance & Checkout */}
        <div>
          <Card className="sticky top-6 space-y-3.5 p-5">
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
              <option value="INSURANCE">Insurance Claim</option>
            </Select>

            {paymentMethod === "INSURANCE" && (
              <div className="space-y-2.5 rounded-lg border border-brand-400/35 bg-brand-600/10 p-3">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-brand-200">
                  <Building2 className="h-3.5 w-3.5" />
                  Insurance Billing Details
                </div>
                <Input
                  label="Insurance Provider"
                  value={insuranceProvider}
                  onChange={(e) => setInsuranceProvider(e.target.value)}
                  maxLength={FIELD_LIMITS.providerNameMax}
                  placeholder="e.g. Ceylinco Health / AIA"
                />
                <div className="grid grid-cols-2 gap-2">
                  <Input
                    label="Policy / Member ID"
                    value={insurancePolicyNo}
                    onChange={(e) => setInsurancePolicyNo(e.target.value)}
                    maxLength={FIELD_LIMITS.policyNoMax}
                    placeholder="POL-2026-..."
                  />
                  <Input
                    label={`Claim (${settings.currency})`}
                    type="number"
                    min="0"
                    step="0.01"
                    value={insuranceClaim}
                    onChange={(e) => setInsuranceClaim(e.target.value)}
                  />
                </div>
              </div>
            )}

            <Input
              label="Patient / Customer name (optional)"
              value={customerName}
              onChange={(e) => setCustomerName(e.target.value)}
              maxLength={120}
              placeholder={matchedLoyalty?.name || "Walk-in customer"}
            />

            {/* Loyalty Lookup */}
            <div className="space-y-2 rounded-lg border border-[#14396b] bg-[#04142b] p-3">
              <div className="flex items-center justify-between text-xs">
                <span className="flex items-center gap-1.5 font-medium text-sky-200">
                  <Award className="h-3.5 w-3.5 text-brand-300" />
                  Loyalty Phone
                </span>
                {matchedLoyalty && (
                  <span className="font-mono text-[11px] font-semibold text-emerald-300 tabular-nums">
                    {matchedLoyalty.name} · {matchedLoyalty.points} pts
                  </span>
                )}
              </div>
              <div className="flex gap-2">
                <input
                  value={loyaltyPhone}
                  onChange={(e) => setLoyaltyPhone(e.target.value)}
                  placeholder="+94 77 123 4567"
                  maxLength={FIELD_LIMITS.phoneMax}
                  className="flex-1 rounded-lg border border-[#1a4885] bg-[#061836] px-2.5 py-1.5 text-xs text-sky-100 placeholder:text-sky-400/50 outline-none focus:border-brand-400"
                />
                {matchedLoyalty && matchedLoyalty.points >= 100 ? (
                  <Button
                    type="button"
                    variant="secondary"
                    className="px-2.5 py-1 text-xs"
                    onClick={redeemLoyaltyPoints}
                  >
                    Redeem Pts
                  </Button>
                ) : loyaltyPhone.trim().length >= 6 && !matchedLoyalty ? (
                  <Button
                    type="button"
                    variant="secondary"
                    className="px-2.5 py-1 text-xs"
                    disabled={enrollingLoyalty}
                    onClick={() => void enrollLoyaltyCustomer()}
                  >
                    Enroll
                  </Button>
                ) : null}
              </div>
            </div>

            {/* NMRA Schedule II/III Mandatory Compliance */}
            {controlledInCart.length > 0 && (
              <div className="space-y-2.5 rounded-lg border border-amber-400/45 bg-amber-500/10 p-3">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-amber-200">
                  <ShieldAlert className="h-4 w-4 shrink-0" />
                  NMRA Controlled Register Required ({controlledInCart.length})
                </div>
                <Input
                  label="Patient National ID / Passport"
                  value={patientIdNo}
                  onChange={(e) => setPatientIdNo(e.target.value)}
                  maxLength={FIELD_LIMITS.regNoMax}
                  placeholder="e.g. 921450882V"
                  required
                />
                <div className="grid grid-cols-2 gap-2">
                  <Input
                    label="Doctor SLMC Reg No."
                    value={doctorRegNo}
                    onChange={(e) => setDoctorRegNo(e.target.value)}
                    maxLength={FIELD_LIMITS.regNoMax}
                    placeholder="SLMC-31042"
                    required
                  />
                  <Input
                    label="Prescription Ref"
                    value={prescriptionRef}
                    onChange={(e) => setPrescriptionRef(e.target.value)}
                    maxLength={FIELD_LIMITS.regNoMax}
                    placeholder="RX-2026-009"
                    required
                  />
                </div>
              </div>
            )}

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
              <div className="space-y-2.5 rounded-lg border border-amber-400/35 bg-amber-500/15 p-3">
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
                  setClinicalOverrideConfirmed(false);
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

      <BarcodeScannerModal
        open={scannerOpen}
        onClose={() => setScannerOpen(false)}
        onDetected={handleCameraScan}
        title="Scan Medicine Barcode (POS)"
      />

      <PrescriptionScannerModal
        open={rxModalOpen}
        onClose={() => setRxModalOpen(false)}
        onApplyItems={applyQueuedItemsToCart}
      />

      {/* Receipt Modal */}
      <DialogModal
        open={Boolean(receipt)}
        onClose={() => setReceipt(null)}
        title="Official Thermal Receipt"
        maxWidth="max-w-sm"
      >
        {receipt && (
          <div>
            {receipt.serial.startsWith("OFFLINE-") && (
              <div className="no-print mb-3 rounded-lg border border-amber-400/40 bg-amber-500/15 px-3 py-2 text-xs text-amber-100">
                <strong>Offline Queued Receipt:</strong> Saved in encrypted IndexedDB and will
                auto-sync to <span className="font-mono">suwaseva-db</span> once internet returns.
              </div>
            )}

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
                {receipt.insuranceProvider && (
                  <div>
                    Insurer: {receipt.insuranceProvider} ({receipt.insurancePolicyNo})
                  </div>
                )}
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
                {(receipt.loyaltyPointsEarned ?? 0) > 0 && (
                  <div className="pt-1 text-[10px] text-emerald-700">
                    Loyalty Earned: +{receipt.loyaltyPointsEarned} pts
                  </div>
                )}
              </div>
            </div>

            <div className="no-print mt-4 space-y-2">
              <div className="flex gap-2">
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
              <div className="flex gap-2">
                <Button
                  type="button"
                  variant="secondary"
                  className="flex-1 text-xs"
                  onClick={() => void copyWhatsAppReceipt(receipt)}
                >
                  {copiedReceipt ? (
                    <>
                      <Check className="h-3.5 w-3.5 text-emerald-300" />
                      Copied Text
                    </>
                  ) : (
                    <>
                      <Copy className="h-3.5 w-3.5" />
                      Copy Receipt Text
                    </>
                  )}
                </Button>
                <a
                  href={`https://wa.me/?text=${encodeURIComponent(buildReceiptText(receipt))}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg border border-emerald-400/35 bg-emerald-600/20 px-3 py-2 text-xs font-medium text-emerald-200 transition hover:bg-emerald-600/30"
                >
                  <MessageSquareShare className="h-3.5 w-3.5" />
                  WhatsApp
                </a>
              </div>

              {/* Trilingual Patient Counseling Card */}
              {(() => {
                const dispensedIds = new Set((receipt.items ?? []).map((i) => i.drugId));
                const dispensedDrugs = drugsWithStock.filter((d) => dispensedIds.has(d.id));
                const advice = buildDeterministicCounseling(
                  dispensedDrugs,
                  allAllergies,
                  counselingLang,
                );
                return (
                  <div className="mt-3 rounded-lg border border-[#14396b] bg-[#04142b] p-3 text-xs">
                    <div className="mb-2 flex items-center justify-between gap-2">
                      <span className="flex items-center gap-1.5 font-semibold text-sky-100">
                        <Languages className="h-3.5 w-3.5 text-brand-300" />
                        Patient Counseling
                      </span>
                      <div className="flex gap-1">
                        {(
                          [
                            { code: "en", label: "EN" },
                            { code: "si", label: "සිංහල" },
                            { code: "ta", label: "தமிழ்" },
                          ] as const
                        ).map((l) => (
                          <button
                            key={l.code}
                            type="button"
                            onClick={() => {
                              setCounselingLang(l.code);
                              setCopiedCounseling(false);
                            }}
                            className={`rounded px-2 py-0.5 text-[10px] font-medium ${
                              counselingLang === l.code
                                ? "bg-brand-600 text-white"
                                : "text-sky-300/75 hover:text-white"
                            }`}
                          >
                            {l.label}
                          </button>
                        ))}
                      </div>
                    </div>
                    <p className="max-h-28 overflow-y-auto whitespace-pre-line text-[11px] leading-relaxed text-sky-200/85">
                      {advice}
                    </p>
                    <button
                      type="button"
                      onClick={async () => {
                        if (navigator.clipboard) {
                          await navigator.clipboard.writeText(advice);
                          setCopiedCounseling(true);
                          setTimeout(() => setCopiedCounseling(false), 2000);
                        }
                      }}
                      className="mt-2 inline-flex items-center gap-1 text-[11px] font-medium text-brand-300 hover:underline"
                    >
                      {copiedCounseling ? (
                        <>
                          <Check className="h-3 w-3 text-emerald-300" />
                          Copied Counseling Instructions
                        </>
                      ) : (
                        <>
                          <Copy className="h-3 w-3" />
                          Copy Patient Instructions
                        </>
                      )}
                    </button>
                  </div>
                );
              })()}
            </div>
          </div>
        )}
      </DialogModal>
    </>
  );
}
