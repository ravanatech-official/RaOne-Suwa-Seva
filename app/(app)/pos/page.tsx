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
  ShieldCheck,
  ShoppingCart,
  Trash2,
  Users,
} from "lucide-react";
import { BarcodeScannerModal } from "@/components/barcode-scanner-modal";
import { usePharmacy, type JarvisCartQueueItem } from "@/components/firebase-provider";
import { PrescriptionScannerModal } from "@/components/prescription-scanner-modal";
import { buildDeterministicCounseling } from "@/lib/agent-engine";
import {
  buildEscPosReceiptCommands,
  createHardwareBarcodeListener,
  dispatchToWebSerialThermalPrinter,
} from "@/lib/blaze-ops";
import {
  calculatePediatricDose,
  evaluateExtendedPharmacology,
  formatLasaTallMan,
  getDrugFoodTimingAdvisories,
} from "@/lib/clinical-pharmacology";
import {
  COMMON_ALLERGY_TAGS,
  evaluateClinicalSafety,
  type ParsedBarcode,
} from "@/lib/clinical-safety";
import { findSaleBySerial } from "@/lib/firestore-service";
import {
  buildComplexRegimenSchedule,
  evaluateDeepClinicalMatrix,
} from "@/lib/jarvis-clinical-skills";
import {
  buildVisualPictogramLabel,
  phoneticFuzzySkuSearch,
} from "@/lib/jarvis-nlp-ext";
import { formatMoney, fromCents, tryToCents } from "@/lib/money";
import {
  type AiLanguage,
  DrugWithLiveStock,
  FIELD_LIMITS,
  PaymentMethod,
  SaleRecord,
} from "@/lib/pharmacy-types";
import {
  buildRefillReminderMessage,
  checkDebtorCreditHold,
  checkMinimumMarginFloor,
  checkNmraCeilingPrice,
  checkSafeDropThreshold,
  computeCardMdrFeeCents,
  computeCashRoundingVariance,
  computeTaxVatSummary,
  createPosIdempotencyKey,
  getBatchSpecificMrpCents,
  isDuplicateSaleIdempotencyKey,
  matchFamilyAllergies,
  splitInsuranceCopay,
  validateSplitTenders,
} from "@/lib/pos-governance";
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
    isDemo,
    drugs,
    drugsWithStock,
    stocks,
    sales,
    debtors,
    shifts,
    patientFamilies,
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

  // Payment & Checkout + Split Tender + OPD + Cash Rounding
  const [paid, setPaid] = useState("");
  const [discount, setDiscount] = useState("");
  const [opdFeeInput, setOpdFeeInput] = useState("");
  const [roundCash, setRoundCash] = useState(false);
  const [useSplitTender, setUseSplitTender] = useState(false);
  const [splitCash, setSplitCash] = useState("");
  const [splitCard, setSplitCard] = useState("");
  const [splitDigital, setSplitDigital] = useState("");
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>("CASH");
  const [customerName, setCustomerName] = useState("");
  const [recordDebtor, setRecordDebtor] = useState(false);
  const [debtorPhone, setDebtorPhone] = useState("");

  // Clinical Safety, Patient Profile & Allergies
  const [selectedAllergies, setSelectedAllergies] = useState<string[]>([]);
  const [customAllergy, setCustomAllergy] = useState("");
  const [clinicalOverrideConfirmed, setClinicalOverrideConfirmed] = useState(false);
  const [showPatientProfile, setShowPatientProfile] = useState(false);
  const [patientAge, setPatientAge] = useState("");
  const [patientWeightKg, setPatientWeightKg] = useState("");
  const [patientEgfr, setPatientEgfr] = useState("");
  const [isPregnant, setIsPregnant] = useState(false);
  const [isLactating, setIsLactating] = useState(false);
  const [hepaticImpairment, setHepaticImpairment] = useState(false);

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
  const [verifySerial, setVerifySerial] = useState("");
  const [receiptVerified, setReceiptVerified] = useState<boolean | null>(null);
  const [verifyMsg, setVerifyMsg] = useState<string | null>(null);
  const [verifying, setVerifying] = useState(false);
  const [printStatus, setPrintStatus] = useState<string | null>(null);
  const [copiedReceipt, setCopiedReceipt] = useState(false);
  const idempotencyKeyRef = useRef<string>(createPosIdempotencyKey());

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
    const direct = sellableDrugs.filter(
      (d) =>
        d.name.toLowerCase().includes(q) ||
        (d.genericName ?? "").toLowerCase().includes(q) ||
        (d.barcode ?? "").toLowerCase().includes(q),
    );
    if (direct.length > 0) return direct;
    return phoneticFuzzySkuSearch(q, sellableDrugs);
  }, [sellableDrugs, search]);

  const cartDrugRecords = useMemo(() => {
    const ids = new Set(cart.map((c) => c.drugId));
    return drugs.filter((d) => ids.has(d.id));
  }, [cart, drugs]);

  const cartDrugWithStockItems = useMemo(
    () =>
      cart
        .map((c) => {
          const drug = drugsWithStock.find((d) => d.id === c.drugId);
          return drug ? { drug, qty: c.qty, unitPriceCents: c.price } : null;
        })
        .filter((x): x is { drug: DrugWithLiveStock; qty: number; unitPriceCents: number } => Boolean(x)),
    [cart, drugsWithStock],
  );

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

  const familyMatch = useMemo(
    () => matchFamilyAllergies(loyaltyPhone || customerName, patientFamilies),
    [loyaltyPhone, customerName, patientFamilies],
  );

  const allAllergies = useMemo(() => {
    const extra = customAllergy
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    return [...new Set([...selectedAllergies, ...extra])];
  }, [selectedAllergies, customAllergy]);

  const clinicalAlerts = useMemo(
    () => evaluateClinicalSafety(cartDrugRecords, allAllergies),
    [cartDrugRecords, allAllergies],
  );

  const extendedAlerts = useMemo(
    () =>
      evaluateExtendedPharmacology({
        items: cartDrugWithStockItems.map((i) => ({ drug: i.drug, qty: i.qty })),
        patient: {
          ageYears: patientAge ? Number(patientAge) : undefined,
          weightKg: patientWeightKg ? Number(patientWeightKg) : undefined,
          egfr: patientEgfr ? Number(patientEgfr) : undefined,
          hepaticImpairment,
          isPregnant,
          isLactating,
          patientKey: loyaltyPhone.trim() || customerName.trim() || undefined,
          hasPrescriptionRef: Boolean(prescriptionRef.trim()),
        },
        recentSales: sales,
      }),
    [
      cartDrugWithStockItems,
      patientAge,
      patientWeightKg,
      patientEgfr,
      hepaticImpairment,
      isPregnant,
      isLactating,
      loyaltyPhone,
      customerName,
      prescriptionRef,
      sales,
    ],
  );

  const foodTimingAdvisories = useMemo(
    () => getDrugFoodTimingAdvisories(cartDrugWithStockItems.map((i) => i.drug)),
    [cartDrugWithStockItems],
  );

  const pediatricDoseCalc = useMemo(() => {
    if (!selected) return null;
    const w = Number(patientWeightKg);
    const age = patientAge ? Number(patientAge) : undefined;
    if ((!Number.isFinite(w) || w <= 0) && (!age || age >= 16)) return null;
    return calculatePediatricDose({
      drugName: selected.name,
      weightKg: Number.isFinite(w) && w > 0 ? w : 18,
      ageYears: age,
      mgPer5Ml: selected.form.toLowerCase().includes("syrup") ? 120 : undefined,
    });
  }, [selected, patientWeightKg, patientAge]);

  const deepClinicalAlerts = useMemo(
    () =>
      evaluateDeepClinicalMatrix(
        cartDrugWithStockItems.map((i) => i.drug),
        {
          ageYears: patientAge ? Number(patientAge) : undefined,
          egfr: patientEgfr ? Number(patientEgfr) : undefined,
        },
      ),
    [cartDrugWithStockItems, patientAge, patientEgfr],
  );

  const hasHardClinicalLock =
    extendedAlerts.some((a) => a.hardLock) || deepClinicalAlerts.some((a) => a.hardLock);
  const hasHighClinicalRisk =
    clinicalAlerts.some((a) => a.severity === "CRITICAL" || a.severity === "HIGH") ||
    extendedAlerts.some((a) => a.severity === "CRITICAL" || a.severity === "WARNING") ||
    deepClinicalAlerts.some((a) => a.severity === "CRITICAL" || a.severity === "WARNING");

  const matchedLoyalty = useMemo(() => {
    const clean = loyaltyPhone.trim();
    if (!clean) return null;
    return loyaltyCustomers.find((c) => c.phone.trim() === clean) ?? null;
  }, [loyaltyCustomers, loyaltyPhone]);

  const openShift = useMemo(() => shifts.find((s) => s.status === "OPEN"), [shifts]);
  const safeDropAlert = useMemo(() => {
    if (!openShift) return null;
    const todayCash = sales
      .filter((s) => !s.voided && s.paymentMethod === "CASH" && s.createdAt >= openShift.openedAt)
      .reduce((sum, s) => sum + s.total, 0);
    return checkSafeDropThreshold(
      openShift.openingFloatCents + todayCash,
      openShift.safeDropTotalCents ?? 0,
      settings.safeDropThresholdCents ?? 150000,
    );
  }, [openShift, sales, settings.safeDropThresholdCents]);

  const itemsSubtotal = cart.reduce((s, l) => s + l.price * l.qty, 0);
  const opdFeeCentsRaw = opdFeeInput ? tryToCents(opdFeeInput) : 0;
  const rawTotal = itemsSubtotal + (opdFeeCentsRaw ?? 0);
  const roundingSummary = useMemo(
    () =>
      roundCash && paymentMethod === "CASH" && !useSplitTender
        ? computeCashRoundingVariance(rawTotal, 100)
        : { roundedCents: rawTotal, varianceCents: 0 },
    [roundCash, paymentMethod, useSplitTender, rawTotal],
  );
  const total = roundingSummary.roundedCents;

  const discountCents = discount ? tryToCents(discount) : 0;
  const splitCashCents = splitCash ? (tryToCents(splitCash) ?? 0) : 0;
  const splitCardCents = splitCard ? (tryToCents(splitCard) ?? 0) : 0;
  const splitDigitalCents = splitDigital ? (tryToCents(splitDigital) ?? 0) : 0;
  const splitSummary = useMemo(
    () =>
      validateSplitTenders(
        [
          { method: "CASH", amountCents: splitCashCents },
          { method: "CARD", amountCents: splitCardCents },
          { method: "DIGITAL", amountCents: splitDigitalCents },
        ],
        Math.max(0, total - (discountCents ?? 0)),
      ),
    [splitCashCents, splitCardCents, splitDigitalCents, total, discountCents],
  );
  const paidCents = useSplitTender
    ? splitSummary.totalPaidCents
    : paid
      ? tryToCents(paid)
      : 0;
  const insuranceClaimCents =
    paymentMethod === "INSURANCE" && insuranceClaim ? tryToCents(insuranceClaim) : 0;

  const ceilingCheck = useMemo(
    () =>
      checkNmraCeilingPrice(
        cartDrugWithStockItems.map((i) => ({ drug: i.drug, unitPriceCents: i.unitPriceCents })),
      ),
    [cartDrugWithStockItems],
  );

  const marginCheck = useMemo(
    () =>
      checkMinimumMarginFloor({
        items: cartDrugWithStockItems,
        stocks,
        discountCents: discountCents ?? 0,
        minMarginFloorPct: settings.minMarginFloorPct ?? 8,
      }),
    [cartDrugWithStockItems, stocks, discountCents, settings.minMarginFloorPct],
  );

  const taxSummary = useMemo(
    () =>
      computeTaxVatSummary(
        cartDrugWithStockItems.map((i) => ({
          drug: i.drug,
          qty: i.qty,
          unitPriceCents: i.unitPriceCents,
        })),
        settings.vatRatePct ?? 0,
      ),
    [cartDrugWithStockItems, settings.vatRatePct],
  );

  const mdrFeeCents = useMemo(() => {
    if (useSplitTender) {
      return computeCardMdrFeeCents(splitCardCents + splitDigitalCents, "CARD", settings.mdrRatePct ?? 2.5);
    }
    return computeCardMdrFeeCents(Math.max(0, total - (discountCents ?? 0)), paymentMethod, settings.mdrRatePct ?? 2.5);
  }, [useSplitTender, splitCardCents, splitDigitalCents, total, discountCents, paymentMethod, settings.mdrRatePct]);

  const copayBreakdown = useMemo(
    () => splitInsuranceCopay(Math.max(0, total - (discountCents ?? 0)), insuranceClaimCents ?? 0),
    [total, discountCents, insuranceClaimCents],
  );

  const debtorHoldCheck = useMemo(() => {
    if (!recordDebtor || !debtorPhone.trim()) return null;
    const shortfall = Math.max(0, total - (discountCents ?? 0) - (paidCents ?? 0));
    return checkDebtorCreditHold({
      phone: debtorPhone,
      newCreditCents: shortfall,
      debtors,
    });
  }, [recordDebtor, debtorPhone, total, discountCents, paidCents, debtors]);

  const amountError =
    paidCents === null ||
    discountCents === null ||
    insuranceClaimCents === null ||
    opdFeeCentsRaw === null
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
    const mrpInfo = getBatchSpecificMrpCents(drug, stocks);
    const unitPrice = mrpInfo.effectivePriceCents || drug.price;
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
          price: unitPrice,
          available: drug.available,
          qty,
        },
      ];
    });
  }

  // Logic 97: Global Hardware USB/Bluetooth Barcode Scanner Listener
  useEffect(() => {
    return createHardwareBarcodeListener((code) => {
      const target = code.toLowerCase();
      const matched = sellableDrugs.find(
        (d) =>
          d.barcode &&
          (d.barcode.toLowerCase() === target ||
            d.barcode.replace(/^0+/, "").toLowerCase() === target.replace(/^0+/, "")),
      );
      if (matched) {
        addUnitDirect(matched, 1);
      } else {
        setSearch(code);
      }
    });
  });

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
    if (!ceilingCheck.valid) {
      setError(
        `NMRA Ceiling Price Cap Lock: ${ceilingCheck.violations.map((v) => v.drugName).join(", ")} exceeds statutory price ceiling.`,
      );
      return;
    }
    if (hasHardClinicalLock && !clinicalOverrideConfirmed) {
      setError(
        "Clinical Hard Lock Active (Pregnancy Cat D/X, Severe Renal/eGFR, or Reserve Antibiotic without Rx Ref). Resolve or confirm specialist Pharmacist Override.",
      );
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
      if (debtorHoldCheck?.blocked) {
        setError(debtorHoldCheck.reason || "Customer credit hold active.");
        return;
      }
    }

    const dup = isDuplicateSaleIdempotencyKey(idempotencyKeyRef.current, sales);
    if (dup) {
      setReceipt(dup);
      setError(`Duplicate checkout prevented by Idempotency Guard (${dup.serial}).`);
      return;
    }

    setPending(true);
    try {
      const resolvedCustomerName =
        customerName.trim() || matchedLoyalty?.name || undefined;
      const splitTendersJson = useSplitTender
        ? JSON.stringify([
            ...(splitCashCents > 0 ? [{ method: "CASH", amountCents: splitCashCents }] : []),
            ...(splitCardCents > 0 ? [{ method: "CARD", amountCents: splitCardCents }] : []),
            ...(splitDigitalCents > 0 ? [{ method: "DIGITAL", amountCents: splitDigitalCents }] : []),
          ])
        : undefined;

      const completed = await completePosSale({
        items: cart.map((l) => ({ drugId: l.drugId, qty: l.qty })),
        paidCents,
        discountCents,
        paymentMethod: useSplitTender
          ? splitCardCents >= splitCashCents
            ? "CARD"
            : "CASH"
          : paymentMethod,
        customerName: resolvedCustomerName,
        loyaltyPhone: loyaltyPhone.trim() || undefined,
        loyaltyPointsRedeemed: loyaltyRedeemPts > 0 ? loyaltyRedeemPts : undefined,
        insuranceProvider:
          paymentMethod === "INSURANCE" ? insuranceProvider.trim() : undefined,
        insurancePolicyNo:
          paymentMethod === "INSURANCE" ? insurancePolicyNo.trim() : undefined,
        insuranceClaimCents:
          paymentMethod === "INSURANCE" ? insuranceClaimCents : undefined,
        idempotencyKey: idempotencyKeyRef.current,
        splitTendersJson,
        opdFeeCents: opdFeeCentsRaw && opdFeeCentsRaw > 0 ? opdFeeCentsRaw : undefined,
        vatCents: taxSummary.vatCents > 0 ? taxSummary.vatCents : undefined,
        mdrFeeCents: mdrFeeCents > 0 ? mdrFeeCents : undefined,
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
      setVerifySerial(completed.serial);
      setReceiptVerified(null);
      setVerifyMsg(null);
      setPrintStatus(null);
      setCopiedReceipt(false);
      idempotencyKeyRef.current = createPosIdempotencyKey();
      setCart([]);
      setPaid("");
      setDiscount("");
      setOpdFeeInput("");
      setSplitCash("");
      setSplitCard("");
      setSplitDigital("");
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
          parkedCarts.length > 0 ? (
            <div className="flex flex-wrap items-center gap-2">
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
          ) : undefined
        }
      />

      {safeDropAlert?.dropRecommended && (
        <div className="mb-4 flex items-center justify-between gap-2 rounded-lg border border-amber-400/45 bg-amber-500/15 px-4 py-2.5 text-xs text-amber-100">
          <span>
            <strong>Safe-Drop Skim Alert:</strong> Net drawer cash (
            {formatMoney(safeDropAlert.netDrawerCashCents, settings.currency)}) exceeded threshold.
            Suggested safe skim: {formatMoney(safeDropAlert.suggestedSkimCents, settings.currency)}.
          </span>
        </div>
      )}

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
                filtered.map((d) => {
                  const lasa = formatLasaTallMan(d.name);
                  const mrpInfo = getBatchSpecificMrpCents(d, stocks);
                  return (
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
                          <p className="truncate font-medium text-sky-50">{lasa.display}</p>
                          {(d.isControlled ||
                            d.scheduleClass === "CONTROLLED_S2" ||
                            d.scheduleClass === "NARCOTIC_S3") && (
                            <span className="shrink-0 font-mono text-[10px] font-semibold uppercase text-amber-300">
                              {d.scheduleClass === "NARCOTIC_S3" ? "S3" : "S2"}
                            </span>
                          )}
                        </div>
                        <p className="truncate text-xs text-sky-300/70">
                          {[d.genericName, d.form, d.barcode]
                            .filter(Boolean)
                            .join(" · ")}
                        </p>
                      </div>
                      <div className="flex shrink-0 items-center gap-3">
                        <span className="font-mono text-xs font-semibold text-brand-200 tabular-nums">
                          {formatMoney(mrpInfo.effectivePriceCents || d.price, settings.currency)}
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
                  );
                })
              )}
            </div>

            {selected && (
              <div className="mt-3 space-y-2.5 border-t border-[#14396b] pt-3">
                <div className="flex flex-wrap items-end gap-2">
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

                {pediatricDoseCalc?.applicable && (
                  <div className="rounded-lg border border-sky-400/35 bg-sky-500/10 px-3 py-2 text-xs text-sky-100">
                    <strong>Pediatric Dose Guide:</strong> Recommended{" "}
                    <span className="font-mono font-semibold text-brand-200">
                      {pediatricDoseCalc.recommendedSingleMg}mg/dose
                    </span>{" "}
                    ({pediatricDoseCalc.recommendedDailyMg}mg/day)
                    {pediatricDoseCalc.mlPerDose ? ` · ~${pediatricDoseCalc.mlPerDose} mL/dose` : ""}
                    {pediatricDoseCalc.warning ? ` · ⚠️ ${pediatricDoseCalc.warning}` : ""}
                  </div>
                )}

              </div>
            )}
          </Card>

          {/* Allergy & Clinical Safety */}
          <Card className="p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <HeartHandshake className="h-4 w-4 text-brand-300" />
                <h2 className="text-xs font-semibold uppercase tracking-wide text-sky-200">
                  Allergy &amp; Clinical Safety
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setShowPatientProfile((v) => !v)}
                className="text-[11px] font-medium text-brand-300 hover:underline"
              >
                {showPatientProfile ? "Hide Patient Details" : "Patient Details (Optional)"}
              </button>
            </div>

            {showPatientProfile && (
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-6">
                <input
                  type="number"
                  min={0}
                  max={120}
                  value={patientAge}
                  onChange={(e) => setPatientAge(e.target.value)}
                  placeholder="Age (yrs)"
                  aria-label="Patient Age"
                  className="rounded-md border border-[#1a4885] bg-[#04142b] px-2.5 py-1.5 text-xs text-sky-100 placeholder:text-sky-400/50 outline-none focus:border-brand-400"
                />
                <input
                  type="number"
                  min={1}
                  max={250}
                  value={patientWeightKg}
                  onChange={(e) => setPatientWeightKg(e.target.value)}
                  placeholder="Weight (kg)"
                  aria-label="Patient Weight kg"
                  className="rounded-md border border-[#1a4885] bg-[#04142b] px-2.5 py-1.5 text-xs text-sky-100 placeholder:text-sky-400/50 outline-none focus:border-brand-400"
                />
                <input
                  type="number"
                  min={5}
                  max={160}
                  value={patientEgfr}
                  onChange={(e) => setPatientEgfr(e.target.value)}
                  placeholder="eGFR"
                  aria-label="Patient eGFR"
                  className="rounded-md border border-[#1a4885] bg-[#04142b] px-2.5 py-1.5 text-xs text-sky-100 placeholder:text-sky-400/50 outline-none focus:border-brand-400"
                />
                <label className="flex items-center gap-1.5 rounded-md border border-[#1a4885] bg-[#04142b] px-2.5 py-1.5 text-xs text-sky-100">
                  <input
                    type="checkbox"
                    checked={isPregnant}
                    onChange={(e) => setIsPregnant(e.target.checked)}
                  />
                  Pregnant
                </label>
                <label className="flex items-center gap-1.5 rounded-md border border-[#1a4885] bg-[#04142b] px-2.5 py-1.5 text-xs text-sky-100">
                  <input
                    type="checkbox"
                    checked={isLactating}
                    onChange={(e) => setIsLactating(e.target.checked)}
                  />
                  Lactating
                </label>
                <label className="flex items-center gap-1.5 rounded-md border border-[#1a4885] bg-[#04142b] px-2.5 py-1.5 text-xs text-sky-100">
                  <input
                    type="checkbox"
                    checked={hepaticImpairment}
                    onChange={(e) => setHepaticImpairment(e.target.checked)}
                  />
                  Hepatic
                </label>
              </div>
            )}

            {familyMatch && familyMatch.allergies.length > 0 && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-brand-400/35 bg-brand-600/15 px-3 py-2 text-xs text-sky-100">
                <span className="flex items-center gap-1.5">
                  <Users className="h-3.5 w-3.5 text-brand-300" />
                  Family Graph ({familyMatch.family.householdName}): Shared allergy{" "}
                  <strong>{familyMatch.allergies.join(", ")}</strong>
                </span>
                <Button
                  type="button"
                  variant="secondary"
                  className="px-2 py-0.5 text-[11px]"
                  onClick={() =>
                    setSelectedAllergies((prev) => [
                      ...new Set([...prev, ...familyMatch.allergies]),
                    ])
                  }
                >
                  Apply Family Allergies
                </Button>
              </div>
            )}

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

            {foodTimingAdvisories.length > 0 && (
              <div className="flex flex-wrap gap-1.5 border-t border-[#14396b] pt-2.5">
                {foodTimingAdvisories.map((adv) => (
                  <span
                    key={adv.drugId}
                    title={adv.instruction}
                    className="rounded border border-sky-400/30 bg-sky-500/10 px-2 py-0.5 text-[11px] text-sky-200"
                  >
                    <strong>{adv.drugName}:</strong> {adv.timingTag}
                  </span>
                ))}
              </div>
            )}

            {(clinicalAlerts.length > 0 || extendedAlerts.length > 0 || deepClinicalAlerts.length > 0) && (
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

                {extendedAlerts.map((alert) => (
                  <div
                    key={`${alert.code}_${alert.affectedDrugIds.join("_")}`}
                    className={`rounded-lg border p-3 text-xs ${
                      alert.severity === "CRITICAL"
                        ? "border-rose-400/50 bg-rose-500/15 text-rose-100"
                        : alert.severity === "WARNING"
                          ? "border-amber-400/50 bg-amber-500/15 text-amber-100"
                          : "border-sky-400/35 bg-sky-500/10 text-sky-100"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 font-semibold">
                      <span className="flex items-center gap-2">
                        <AlertTriangle className="h-4 w-4 shrink-0" />
                        {alert.severity}: {alert.title}
                      </span>
                      {alert.hardLock && (
                        <span className="text-[10px] font-semibold uppercase text-rose-200">
                          Restricted
                        </span>
                      )}
                    </div>
                    <p className="mt-1 opacity-90">{alert.detail}</p>
                  </div>
                ))}

                {deepClinicalAlerts.map((alert) => (
                  <div
                    key={`${alert.code}_${alert.skillId}`}
                    className={`rounded-lg border p-3 text-xs ${
                      alert.severity === "CRITICAL"
                        ? "border-rose-400/50 bg-rose-500/15 text-rose-100"
                        : alert.severity === "WARNING"
                          ? "border-amber-400/50 bg-amber-500/15 text-amber-100"
                          : "border-sky-400/35 bg-sky-500/10 text-sky-100"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 font-semibold">
                      <span className="flex items-center gap-2">
                        <AlertTriangle className="h-4 w-4 shrink-0" />
                        {alert.severity}: {alert.title}
                      </span>
                      {alert.hardLock && (
                        <span className="text-[10px] font-semibold uppercase text-rose-200">
                          Restricted
                        </span>
                      )}
                    </div>
                    <p className="mt-1 opacity-90">{alert.detail}</p>
                  </div>
                ))}

                {(hasHighClinicalRisk || hasHardClinicalLock) && (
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
              <div>
                <span className="text-sm font-medium text-sky-200/80">Total Bill</span>
                {(taxSummary.vatCents > 0 || mdrFeeCents > 0) && (
                  <p className="text-[11px] text-sky-300/65">
                    VAT incl: {formatMoney(taxSummary.vatCents, settings.currency)} · Est. MDR:{" "}
                    {formatMoney(mdrFeeCents, settings.currency)}
                  </p>
                )}
              </div>
              <span className="font-mono text-xl font-semibold text-sky-50 tabular-nums">
                {formatMoney(total, settings.currency)}
              </span>
            </div>

            {marginCheck.belowFloor && cart.length > 0 && (
              <div className="rounded-lg border border-amber-400/45 bg-amber-500/15 px-3 py-2 text-xs text-amber-100">
                <strong>Margin Floor Guard:</strong> Est. margin {marginCheck.estimatedMarginPct}% is
                below policy floor ({settings.minMarginFloorPct ?? 8}%).
              </div>
            )}

            {!ceilingCheck.valid && (
              <div className="rounded-lg border border-rose-400/45 bg-rose-500/15 px-3 py-2 text-xs text-rose-100">
                <strong>NMRA Ceiling Cap Exceeded:</strong>{" "}
                {ceilingCheck.violations.map((v) => v.drugName).join(", ")}
              </div>
            )}

            <div className="flex items-center justify-between gap-2 text-xs">
              <label className="flex items-center gap-1.5 text-sky-200">
                <input
                  type="checkbox"
                  checked={useSplitTender}
                  onChange={(e) => setUseSplitTender(e.target.checked)}
                />
                Split Tender (Cash + Card/QR)
              </label>
              <label className="flex items-center gap-1.5 text-sky-200">
                <input
                  type="checkbox"
                  checked={roundCash}
                  onChange={(e) => setRoundCash(e.target.checked)}
                />
                Round Cash
              </label>
            </div>

            {!useSplitTender ? (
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
            ) : (
              <div className="grid grid-cols-3 gap-2 rounded-lg border border-[#14396b] bg-[#04142b] p-2.5">
                <Input
                  label="Cash"
                  type="number"
                  min="0"
                  step="0.01"
                  value={splitCash}
                  onChange={(e) => setSplitCash(e.target.value)}
                />
                <Input
                  label="Card"
                  type="number"
                  min="0"
                  step="0.01"
                  value={splitCard}
                  onChange={(e) => setSplitCard(e.target.value)}
                />
                <Input
                  label="QR/Digital"
                  type="number"
                  min="0"
                  step="0.01"
                  value={splitDigital}
                  onChange={(e) => setSplitDigital(e.target.value)}
                />
              </div>
            )}

            {paymentMethod === "INSURANCE" && !useSplitTender && (
              <div className="space-y-2.5 rounded-lg border border-brand-400/35 bg-brand-600/10 p-3">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-brand-200">
                  <Building2 className="h-3.5 w-3.5" />
                  Insurance Co-Pay Splitter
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
                <p className="text-[11px] text-sky-200/80">
                  Insurer: {formatMoney(copayBreakdown.insurerCoveredCents, settings.currency)} ·
                  Patient Co-Pay: {formatMoney(copayBreakdown.patientCopayCents, settings.currency)}
                </p>
              </div>
            )}

            <div className="grid grid-cols-2 gap-2">
              <Input
                label="Patient / Customer (optional)"
                value={customerName}
                onChange={(e) => setCustomerName(e.target.value)}
                maxLength={120}
                placeholder={matchedLoyalty?.name || "Walk-in customer"}
              />
              <Input
                label={`OPD Doctor Fee (${settings.currency})`}
                type="number"
                min="0"
                step="0.01"
                value={opdFeeInput}
                onChange={(e) => setOpdFeeInput(e.target.value)}
                placeholder="0.00"
              />
            </div>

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
              {!useSplitTender && (
                <Input
                  label={`Paid (${settings.currency})`}
                  type="number"
                  min="0"
                  step="0.01"
                  value={paid}
                  onChange={(e) => setPaid(e.target.value)}
                />
              )}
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
                  <>
                    <Input
                      label="Customer phone"
                      value={debtorPhone}
                      onChange={(e) => setDebtorPhone(e.target.value)}
                      placeholder="+94 77 000 0000"
                      maxLength={40}
                      required
                    />
                    {debtorHoldCheck?.blocked && (
                      <p className="text-xs text-rose-200">{debtorHoldCheck.reason}</p>
                    )}
                  </>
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
                  setOpdFeeInput("");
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
                  onClick={async () => {
                    const escpos = buildEscPosReceiptCommands(
                      receipt,
                      settings.appName,
                      settings.branchName,
                      settings.currency,
                    );
                    const res = await dispatchToWebSerialThermalPrinter(escpos);
                    setPrintStatus(res.message);
                  }}
                >
                  <Printer className="h-4 w-4" />
                  ESC/POS Print
                </Button>
              </div>
              {printStatus && (
                <p className="text-[11px] text-sky-300/80">{printStatus}</p>
              )}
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
                  href={`https://wa.me/?text=${encodeURIComponent(
                    buildRefillReminderMessage({
                      patientName: receipt.customerName || "Patient",
                      drugNames: (receipt.items ?? []).map((i) => i.drugName),
                      daysSupply: 30,
                      pharmacyName: settings.appName,
                    }),
                  )}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg border border-emerald-400/35 bg-emerald-600/20 px-3 py-2 text-xs font-medium text-emerald-200 transition hover:bg-emerald-600/30"
                >
                  <MessageSquareShare className="h-3.5 w-3.5" />
                  WhatsApp Refill
                </a>
              </div>

              {/* Receipt authenticity: Firestore serial lookup (zero-cost
                  replacement for server HMAC sign/verify). Online check
                  against the sales record; no offline paper-only proof. */}
              <div className="space-y-2 rounded-lg border border-[#14396b] bg-[#04142b] px-3 py-2 text-[11px]">
                <div className="flex items-center gap-2">
                  <input
                    aria-label="Receipt serial to verify"
                    value={verifySerial}
                    onChange={(e) => {
                      setVerifySerial(e.target.value);
                      setReceiptVerified(null);
                      setVerifyMsg(null);
                    }}
                    placeholder="Receipt serial e.g. RSS-..."
                    className="min-w-0 flex-1 rounded border border-[#1a4885] bg-[#051836] px-2 py-1 font-mono text-[11px] text-sky-100 outline-none focus:border-brand-400"
                  />
                  <Button
                    type="button"
                    variant="secondary"
                    className="shrink-0 px-2 py-1 text-[11px]"
                    disabled={verifying || !verifySerial.trim()}
                    onClick={async () => {
                      const serial = verifySerial.trim();
                      setVerifying(true);
                      setVerifyMsg(null);
                      try {
                        // Demo/offline: check the locally known sales list.
                        // Online: query Firestore `sales` by serial.
                        const local = sales.find((x) => x.serial === serial);
                        const found =
                          local ??
                          (isDemo || !isOnline
                            ? null
                            : await findSaleBySerial(serial));
                        if (!found) {
                          setReceiptVerified(false);
                          setVerifyMsg(
                            isOnline && !isDemo
                              ? `No sale with serial ${serial} exists in Firestore \u2014 treat this receipt as not authentic.`
                              : `Serial ${serial} not found in locally synced sales (offline/demo check only).`,
                          );
                          return;
                        }
                        const matchesReceipt =
                          serial === receipt.serial && found.total === receipt.total;
                        setReceiptVerified(matchesReceipt);
                        setVerifyMsg(
                          matchesReceipt
                            ? `Authentic: serial ${found.serial} exists in sales with total ${formatMoney(found.total, settings.currency)}.`
                            : `Serial ${found.serial} exists in sales (total ${formatMoney(found.total, settings.currency)}) but does not match this receipt's serial/total.`,
                        );
                      } catch {
                        setReceiptVerified(null);
                        setVerifyMsg(
                          "Could not check Firestore right now \u2014 verify again when online.",
                        );
                      } finally {
                        setVerifying(false);
                      }
                    }}
                  >
                    <ShieldCheck className="h-3 w-3 text-emerald-300" />
                    {verifying
                      ? "Checking..."
                      : receiptVerified === null
                        ? "Verify Serial in Firestore"
                        : receiptVerified
                          ? "Authentic"
                          : "Mismatch / Not Found"}
                  </Button>
                </div>
                {verifyMsg && <p className="text-sky-300/85">{verifyMsg}</p>}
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
                    {dispensedDrugs.length > 0 && (
                      <div className="mt-2 space-y-1 border-t border-[#14396b] pt-2">
                        {dispensedDrugs.slice(0, 3).map((d) => {
                          const pic = buildVisualPictogramLabel(d.name, d.category, counselingLang);
                          return (
                            <p key={d.id} className="text-[11px] text-sky-100">
                              <strong>{d.name}:</strong> {pic.line}
                            </p>
                          );
                        })}
                      </div>
                    )}
                    <div className="mt-2 flex flex-wrap items-center gap-3">
                      <button
                        type="button"
                        onClick={async () => {
                          if (navigator.clipboard) {
                            await navigator.clipboard.writeText(advice);
                            setCopiedCounseling(true);
                            setTimeout(() => setCopiedCounseling(false), 2000);
                          }
                        }}
                        className="inline-flex items-center gap-1 text-[11px] font-medium text-brand-300 hover:underline"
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
                    {dispensedDrugs.length > 1 && (
                      <div className="mt-2 space-y-1 border-t border-[#14396b] pt-2 text-[11px]">
                        <p className="font-semibold text-sky-200">Daily Timing Schedule</p>
                        {buildComplexRegimenSchedule(dispensedDrugs, counselingLang).map((slot) => (
                          <p key={slot.timeLabel} className="text-sky-200/85">
                            <span className="font-mono font-semibold text-brand-200">
                              {slot.timeLabel}
                            </span>{" "}
                            ({slot.mealRelation}):{" "}
                            {slot.medicines.map((m) => m.drugName).join(", ")}
                          </p>
                        ))}
                      </div>
                    )}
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
