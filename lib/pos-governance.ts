import type {
  BranchRecord,
  ControlledRegisterRecord,
  DebtorRecord,
  DrugRecord,
  DrugWithLiveStock,
  LoyaltyCustomerRecord,
  LoyaltyTier,
  PatientFamilyRecord,
  PaymentMethod,
  PettyExpenseRecord,
  PurchaseOrderRecord,
  SaleRecord,
  StockBatchRecord,
  SubscriptionPackRecord,
  SupplierRecord,
} from "./pharmacy-types";

export interface SplitTenderPart {
  method: PaymentMethod | "POINTS";
  amountCents: number;
}

// Logic 21: NMRA Ceiling Price Cap Lock
export function checkNmraCeilingPrice(
  items: { drug: DrugWithLiveStock; unitPriceCents: number }[],
): { valid: boolean; violations: { drugId: string; drugName: string; priceCents: number; ceilingCents: number }[] } {
  const violations: { drugId: string; drugName: string; priceCents: number; ceilingCents: number }[] = [];
  for (const item of items) {
    const cap = item.drug.ceilingPriceCents;
    if (typeof cap === "number" && cap > 0 && item.unitPriceCents > cap) {
      violations.push({
        drugId: item.drug.id,
        drugName: item.drug.name,
        priceCents: item.unitPriceCents,
        ceilingCents: cap,
      });
    }
  }
  return { valid: violations.length === 0, violations };
}

// Logic 22: Minimum Gross Margin Floor Guard
export function checkMinimumMarginFloor(params: {
  items: { drug: DrugWithLiveStock; qty: number; unitPriceCents: number }[];
  stocks: StockBatchRecord[];
  discountCents: number;
  minMarginFloorPct: number;
}): { belowFloor: boolean; estimatedMarginPct: number; cogsCents: number; netRevenueCents: number } {
  let grossCents = 0;
  let cogsCents = 0;

  for (const it of params.items) {
    grossCents += it.unitPriceCents * it.qty;
    const lot = params.stocks
      .filter((b) => b.drugId === it.drug.id && !b.quarantined && b.remaining > 0)
      .sort((a, b) => a.expiryDate.getTime() - b.expiryDate.getTime())[0];
    const cost = lot?.buyingPrice ?? Math.round(it.drug.price * 0.65);
    cogsCents += cost * it.qty;
  }

  const netRevenueCents = Math.max(1, grossCents - Math.max(0, params.discountCents));
  const marginPct = ((netRevenueCents - cogsCents) / netRevenueCents) * 100;
  return {
    belowFloor: grossCents > 0 && marginPct < params.minMarginFloorPct,
    estimatedMarginPct: Math.round(marginPct * 10) / 10,
    cogsCents,
    netRevenueCents,
  };
}

// Logic 23: Batch-Specific MRP Isolation
export function getBatchSpecificMrpCents(
  drug: DrugRecord,
  stocks: StockBatchRecord[],
): { effectivePriceCents: number; batchNo: string | null; differsFromCatalog: boolean } {
  const nowMs = Date.now();
  const nextLot = stocks
    .filter((b) => b.drugId === drug.id && !b.quarantined && b.remaining > 0 && b.expiryDate.getTime() > nowMs)
    .sort((a, b) => a.expiryDate.getTime() - b.expiryDate.getTime())[0];
  if (!nextLot) {
    return { effectivePriceCents: drug.price, batchNo: null, differsFromCatalog: false };
  }
  const effectivePriceCents =
    typeof nextLot.mrpCents === "number" && nextLot.mrpCents > 0
      ? nextLot.mrpCents
      : nextLot.sellingPrice || drug.price;
  return {
    effectivePriceCents,
    batchNo: nextLot.batchNo || nextLot.id.slice(0, 8),
    differsFromCatalog: effectivePriceCents !== drug.price,
  };
}

// Logic 24: One-Tap Generic Substitute Swap
export function findGenericSubstitutes(
  target: DrugWithLiveStock,
  catalog: DrugWithLiveStock[],
): DrugWithLiveStock[] {
  const gen = (target.genericName || target.genericGroup || "").trim().toLowerCase();
  if (!gen) return [];
  const rootToken = gen.split(/\s+/)[0];
  if (rootToken.length < 4) return [];

  return catalog
    .filter((d) => {
      if (d.id === target.id || d.available <= 0) return false;
      const dg = `${d.genericName ?? ""} ${d.genericGroup ?? ""}`.toLowerCase();
      return dg.includes(rootToken);
    })
    .sort((a, b) => a.price - b.price);
}

// Logic 25: Multi-Tender Split Payment Validator
export function validateSplitTenders(
  tenders: SplitTenderPart[],
  netPayableCents: number,
): { valid: boolean; totalPaidCents: number; shortfallCents: number; changeCents: number } {
  const totalPaidCents = tenders.reduce((sum, t) => sum + Math.max(0, Math.round(t.amountCents)), 0);
  const shortfallCents = Math.max(0, netPayableCents - totalPaidCents);
  const changeCents = Math.max(0, totalPaidCents - netPayableCents);
  return {
    valid: totalPaidCents >= netPayableCents,
    totalPaidCents,
    shortfallCents,
    changeCents,
  };
}

// Logic 26: Insurance Co-Pay Splitter
export function splitInsuranceCopay(totalCents: number, claimCoverageCents: number): {
  insurerCoveredCents: number;
  patientCopayCents: number;
} {
  const covered = Math.max(0, Math.min(totalCents, Math.round(claimCoverageCents)));
  return {
    insurerCoveredCents: covered,
    patientCopayCents: Math.max(0, totalCents - covered),
  };
}

// Logic 27: Refill Reminder Token / WhatsApp Generator
export function buildRefillReminderMessage(params: {
  patientName: string;
  drugNames: string[];
  daysSupply: number;
  pharmacyName: string;
}): string {
  const dueDate = new Date(Date.now() + Math.max(1, params.daysSupply) * 86_400_000)
    .toISOString()
    .slice(0, 10);
  return `Hello ${params.patientName || "Patient"}, thank you for visiting ${params.pharmacyName}. Your ${params.daysSupply}-day refill reminder for ${params.drugNames.join(", ")} is scheduled around ${dueDate}. Reply REFILL to pre-pack via Express Lane.`;
}

// Logic 28: Timed Void / Reversal Lock (Manager 2FA required after 15 mins)
export function checkTimedVoidLock(
  saleCreatedAt: Date,
  isManagerApproved: boolean,
  windowMinutes = 15,
): { allowed: boolean; minutesElapsed: number; requiresManagerStepUp: boolean } {
  const minutesElapsed = Math.max(0, Math.floor((Date.now() - saleCreatedAt.getTime()) / 60_000));
  const pastWindow = minutesElapsed > windowMinutes;
  return {
    allowed: !pastWindow || isManagerApproved,
    minutesElapsed,
    requiresManagerStepUp: pastWindow,
  };
}

// Logic 29: Cash Rounding Variance Ledger
export function computeCashRoundingVariance(rawCents: number, stepCents = 100): {
  roundedCents: number;
  varianceCents: number;
} {
  const step = Math.max(1, stepCents);
  const roundedCents = Math.round(rawCents / step) * step;
  return {
    roundedCents,
    varianceCents: roundedCents - rawCents,
  };
}

// Logic 30: OPD Clinic / Doctor Consultation Fee Splitter
export function splitOpdAndPharmacyRevenue(sales: SaleRecord[]): {
  pharmacyNetSalesCents: number;
  opdDoctorPoolCents: number;
  totalCollectedCents: number;
} {
  let opdDoctorPoolCents = 0;
  let totalCollectedCents = 0;
  for (const s of sales) {
    if (s.voided) continue;
    totalCollectedCents += s.total;
    opdDoctorPoolCents += s.opdFeeCents ?? 0;
  }
  return {
    pharmacyNetSalesCents: Math.max(0, totalCollectedCents - opdDoctorPoolCents),
    opdDoctorPoolCents,
    totalCollectedCents,
  };
}

// Logic 61 & 62 & 67 & 68: True Net Profit, VAT/SSCL Split, Petty Expenses & MDR Fees
export function computeTrueNetProfitSummary(params: {
  sales: SaleRecord[];
  pettyExpenses: PettyExpenseRecord[];
  mdrRatePct: number;
}): {
  grossSalesCents: number;
  vatCollectedCents: number;
  opdFeeCents: number;
  cogsCents: number;
  grossMarginCents: number;
  mdrCommissionCents: number;
  pettyExpenseCents: number;
  trueNetProfitCents: number;
  netMarginPct: number;
} {
  let grossSalesCents = 0;
  let vatCollectedCents = 0;
  let opdFeeCents = 0;
  let cogsCents = 0;
  let mdrCommissionCents = 0;

  for (const s of params.sales) {
    if (s.voided) continue;
    grossSalesCents += s.total;
    vatCollectedCents += s.vatCents ?? 0;
    opdFeeCents += s.opdFeeCents ?? 0;
    cogsCents += s.cogsCents ?? Math.round(s.total * 0.68);
    if (typeof s.mdrFeeCents === "number") {
      mdrCommissionCents += s.mdrFeeCents;
    } else if (s.paymentMethod === "CARD" || s.paymentMethod === "DIGITAL") {
      mdrCommissionCents += Math.round((s.total * params.mdrRatePct) / 100);
    }
  }

  const pettyExpenseCents = params.pettyExpenses.reduce((sum, e) => sum + e.amountCents, 0);
  const netPharmacyRev = grossSalesCents - vatCollectedCents - opdFeeCents;
  const grossMarginCents = netPharmacyRev - cogsCents;
  const trueNetProfitCents = grossMarginCents - mdrCommissionCents - pettyExpenseCents;
  const netMarginPct =
    netPharmacyRev > 0 ? Math.round((trueNetProfitCents / netPharmacyRev) * 1000) / 10 : 0;

  return {
    grossSalesCents,
    vatCollectedCents,
    opdFeeCents,
    cogsCents,
    grossMarginCents,
    mdrCommissionCents,
    pettyExpenseCents,
    trueNetProfitCents,
    netMarginPct,
  };
}

// Logic 62: Itemized VAT / Exempt Tax Calculator
export function computeTaxVatSummary(
  items: { drug: DrugRecord; qty: number; unitPriceCents: number }[],
  defaultVatRatePct = 0,
): { taxableBaseCents: number; exemptBaseCents: number; vatCents: number } {
  let taxableBaseCents = 0;
  let exemptBaseCents = 0;
  let vatCents = 0;

  for (const it of items) {
    const lineTotal = it.unitPriceCents * it.qty;
    const isExempt = it.drug.vatExempt !== false && !it.drug.taxRatePct;
    const rate = it.drug.taxRatePct ?? (isExempt ? 0 : defaultVatRatePct);
    if (rate > 0) {
      taxableBaseCents += lineTotal;
      vatCents += Math.round((lineTotal * rate) / (100 + rate));
    } else {
      exemptBaseCents += lineTotal;
    }
  }

  return { taxableBaseCents, exemptBaseCents, vatCents };
}

// Logic 63: Supplier Credit Terms & AP Aging Calendar
export function computeSupplierApAging(
  purchaseOrders: PurchaseOrderRecord[],
  suppliers: SupplierRecord[],
): {
  poId: string;
  poNumber: string;
  supplierName: string;
  totalCostCents: number;
  creditTermDays: number;
  dueDate: Date;
  daysRemaining: number;
  overdue: boolean;
}[] {
  const supById = new Map(suppliers.map((s) => [s.id, s]));
  const nowMs = Date.now();
  return purchaseOrders
    .filter((po) => po.status === "ORDERED" || po.status === "RECEIVED")
    .map((po) => {
      const sup = supById.get(po.supplierId);
      const termDays = sup?.creditTermDays ?? 30;
      const dueDate = new Date(po.createdAt.getTime() + termDays * 86_400_000);
      const daysRemaining = Math.ceil((dueDate.getTime() - nowMs) / 86_400_000);
      return {
        poId: po.id,
        poNumber: po.poNumber,
        supplierName: po.supplierName,
        totalCostCents: po.totalCostCents,
        creditTermDays: termDays,
        dueDate,
        daysRemaining,
        overdue: daysRemaining < 0,
      };
    })
    .sort((a, b) => a.daysRemaining - b.daysRemaining);
}

// Logic 64: Debtor Credit Limit & Overdue Auto-Hold Gate
export function checkDebtorCreditHold(params: {
  phone: string;
  newCreditCents: number;
  debtors: DebtorRecord[];
  defaultLimitCents?: number;
}): { blocked: boolean; reason: string | null; currentExposureCents: number; creditLimitCents: number } {
  const cleanPhone = params.phone.trim();
  const matching = params.debtors.filter((d) => !d.settled && d.phone.trim() === cleanPhone);
  const currentExposureCents = matching.reduce(
    (sum, d) => sum + Math.max(0, d.amountOwed - d.deposit),
    0,
  );
  const limit = matching[0]?.creditLimitCents ?? params.defaultLimitCents ?? 50000;
  const nowMs = Date.now();
  const hasOverdue = matching.some((d) => d.dueDate && d.dueDate.getTime() < nowMs);

  if (hasOverdue) {
    return {
      blocked: true,
      reason: `Account (${cleanPhone}) has overdue balance(s) past due date — settle before extending credit.`,
      currentExposureCents,
      creditLimitCents: limit,
    };
  }
  if (currentExposureCents + params.newCreditCents > limit) {
    return {
      blocked: true,
      reason: `Projected credit (${((currentExposureCents + params.newCreditCents) / 100).toFixed(2)}) exceeds limit (${(limit / 100).toFixed(2)}).`,
      currentExposureCents,
      creditLimitCents: limit,
    };
  }
  return {
    blocked: false,
    reason: null,
    currentExposureCents,
    creditLimitCents: limit,
  };
}

// Logic 65: Store Credit Wallet vs Cash Refund
export function computeStoreCreditConversion(refundCents: number, asStoreCredit: boolean): {
  cashRefundCents: number;
  storeCreditPoints: number;
} {
  if (!asStoreCredit) {
    return { cashRefundCents: refundCents, storeCreditPoints: 0 };
  }
  // 1 point = $0.05 (5 cents) so store credit grants equivalent wallet points
  return {
    cashRefundCents: 0,
    storeCreditPoints: Math.max(1, Math.round(refundCents / 5)),
  };
}

// Logic 66: Safe-Drop / Cash Drawer Skim Alert
export function checkSafeDropThreshold(
  expectedCashCents: number,
  safeDropTotalCents: number,
  thresholdCents: number,
): { dropRecommended: boolean; netDrawerCashCents: number; suggestedSkimCents: number } {
  const net = Math.max(0, expectedCashCents - safeDropTotalCents);
  return {
    dropRecommended: thresholdCents > 0 && net >= thresholdCents,
    netDrawerCashCents: net,
    suggestedSkimCents: thresholdCents > 0 && net >= thresholdCents ? Math.round(net * 0.6) : 0,
  };
}

// Logic 68: Card/QR MDR Fee Helper
export function computeCardMdrFeeCents(
  amountCents: number,
  method: PaymentMethod,
  mdrRatePct: number,
): number {
  if (method !== "CARD" && method !== "DIGITAL") return 0;
  return Math.max(0, Math.round((amountCents * mdrRatePct) / 100));
}

// Logic 69: Multi-Currency FX Snapshot Converter
const DEFAULT_FX_FROM_USD: Record<string, number> = {
  USD: 1,
  LKR: 298,
  EUR: 0.92,
  GBP: 0.79,
  INR: 84,
};

export function convertCurrencySnapshot(
  amountCents: number,
  fromCurrency: string,
  toCurrency: string,
): { convertedCents: number; rate: number } {
  const rFrom = DEFAULT_FX_FROM_USD[fromCurrency.toUpperCase()] ?? 1;
  const rTo = DEFAULT_FX_FROM_USD[toCurrency.toUpperCase()] ?? 1;
  const rate = rTo / rFrom;
  return {
    convertedCents: Math.round(amountCents * rate),
    rate: Math.round(rate * 10000) / 10000,
  };
}

// Logic 70: Month-End Stock Valuation Closing Lock
export function isPeriodLockedByMonthEndClose(
  targetDate: Date,
  closedThroughMonth?: string,
): boolean {
  if (!closedThroughMonth || !/^\d{4}-\d{2}$/.test(closedThroughMonth)) return false;
  const yyyyMm = targetDate.toISOString().slice(0, 7);
  return yyyyMm <= closedThroughMonth;
}

// Logic 83: Family-Linked Shared Allergies & Chronic Conditions Lookup
export function matchFamilyAllergies(
  patientKey: string,
  families: PatientFamilyRecord[],
): { family: PatientFamilyRecord; allergies: string[] } | null {
  const q = patientKey.trim().toLowerCase();
  if (q.length < 3) return null;
  const hit = families.find(
    (f) =>
      f.primaryPhone.toLowerCase().includes(q) ||
      f.householdName.toLowerCase().includes(q) ||
      f.membersSummary.toLowerCase().includes(q),
  );
  if (!hit) return null;
  const allergies = (hit.sharedAllergies ?? "")
    .split(/[,;|]/)
    .map((s) => s.trim())
    .filter(Boolean);
  return { family: hit, allergies };
}

// Logic 84: Tiered Loyalty (Silver/Gold/Platinum) Discounts & Points Expiry Alerts
export function computeLoyaltyTierInfo(customer: LoyaltyCustomerRecord): {
  tier: LoyaltyTier;
  tierDiscountPct: number;
  pointsExpiringSoon: boolean;
} {
  const spend = customer.lifetimeSpendCents;
  const tier: LoyaltyTier =
    customer.tierOverride ??
    (spend >= 100_000 ? "PLATINUM" : spend >= 35_000 ? "GOLD" : "SILVER");
  const tierDiscountPct = tier === "PLATINUM" ? 8 : tier === "GOLD" ? 5 : 2;
  const nowMs = Date.now();
  const pointsExpiringSoon = Boolean(
    customer.pointsExpiresAt &&
      customer.pointsExpiresAt.getTime() > nowMs &&
      customer.pointsExpiresAt.getTime() - nowMs <= 30 * 86_400_000 &&
      customer.points > 0,
  );
  return { tier, tierDiscountPct, pointsExpiringSoon };
}

// Logic 85: Digital Pillbox Adherence Score (0-100)
export function computePillboxAdherenceScore(expectedRefills: number, completedRefills: number, missedDays = 0): number {
  if (expectedRefills <= 0) return 100;
  const base = Math.min(1, completedRefills / expectedRefills) * 100;
  return Math.max(0, Math.min(100, Math.round(base - missedDays * 2)));
}

// Logic 86: Consolidated Enterprise Multi-Branch P&L Rollup
export function computeConsolidatedBranchPnl(
  branches: BranchRecord[],
  sales: SaleRecord[],
  expenses: PettyExpenseRecord[],
): {
  branchId: string;
  branchName: string;
  revenueCents: number;
  cogsCents: number;
  expensesCents: number;
  netProfitCents: number;
  salesCount: number;
}[] {
  const defaultBranchId = branches[0]?.id ?? "branch_main";
  return branches.map((b) => {
    const bSales = sales.filter((s) => !s.voided && (s.branchId || defaultBranchId) === b.id);
    const bExp = expenses.filter((e) => (e.branchId || defaultBranchId) === b.id);
    const rev = bSales.reduce((s, x) => s + x.total, 0);
    const cogs = bSales.reduce((s, x) => s + (x.cogsCents ?? Math.round(x.total * 0.68)), 0);
    const exp = bExp.reduce((s, x) => s + x.amountCents, 0);
    return {
      branchId: b.id,
      branchName: b.name,
      revenueCents: rev,
      cogsCents: cogs,
      expensesCents: exp,
      netProfitCents: rev - cogs - exp,
      salesCount: bSales.length,
    };
  });
}

// Logic 88: Monthly Chronic Subscription Auto-Pack Queue
export function generateChronicSubscriptionQueue(
  sales: SaleRecord[],
  drugs: DrugRecord[],
): SubscriptionPackRecord[] {
  const chronicIds = new Set(
    drugs
      .filter((d) => /cardio|diabetes|metformin|atorvastatin|amlodipine|losartan/i.test(`${d.category ?? ""} ${d.name}`))
      .map((d) => d.id),
  );
  const byPatient = new Map<
    string,
    { patientName: string; patientPhone: string; drugs: Set<string>; lastSale: Date }
  >();

  for (const s of sales) {
    const key = s.loyaltyPhone || s.customerName;
    if (!key) continue;
    const chronicItems = (s.items ?? []).filter((it) => chronicIds.has(it.drugId));
    if (chronicItems.length === 0) continue;
    const entry = byPatient.get(key) ?? {
      patientName: s.customerName || key,
      patientPhone: s.loyaltyPhone || "N/A",
      drugs: new Set<string>(),
      lastSale: s.createdAt,
    };
    for (const it of chronicItems) entry.drugs.add(it.drugName);
    if (s.createdAt.getTime() > entry.lastSale.getTime()) entry.lastSale = s.createdAt;
    byPatient.set(key, entry);
  }

  return [...byPatient.entries()].map(([k, v], idx) => {
    const nextDue = new Date(v.lastSale.getTime() + 30 * 86_400_000);
    const dueNow = nextDue.getTime() <= Date.now() + 5 * 86_400_000;
    return {
      id: `sub_${idx}_${k.replace(/[^a-z0-9]/gi, "").slice(0, 8)}`,
      patientName: v.patientName,
      patientPhone: v.patientPhone,
      regimenSummary: [...v.drugs].join(", "),
      cycleDays: 30,
      nextDueDate: nextDue,
      status: dueNow ? "DUE" : "PACKED",
    };
  });
}

// Logic 89: Zero-PII Prescriber Trend Stocking Insights
export function computeZeroPiiPrescriberTrends(
  register: ControlledRegisterRecord[],
): { doctorRegNo: string; totalDispenses: number; topMedicines: string[] }[] {
  const byDoc = new Map<string, { count: number; drugs: Map<string, number> }>();
  for (const r of register) {
    const docCode = r.doctorRegNo.trim().toUpperCase();
    const cur = byDoc.get(docCode) ?? { count: 0, drugs: new Map<string, number>() };
    cur.count += 1;
    cur.drugs.set(r.drugName, (cur.drugs.get(r.drugName) ?? 0) + r.quantity);
    byDoc.set(docCode, cur);
  }
  return [...byDoc.entries()]
    .map(([doctorRegNo, v]) => ({
      doctorRegNo,
      totalDispenses: v.count,
      topMedicines: [...v.drugs.entries()]
        .sort((a, b) => b[1] - a[1])
        .slice(0, 3)
        .map(([name]) => name),
    }))
    .sort((a, b) => b.totalDispenses - a.totalDispenses);
}

// Logic 90: Tokenized Patient Digital Prescription History Summary
export function buildTokenizedRxHistorySummary(
  sales: SaleRecord[],
  customerQuery: string,
): { serial: string; dateIso: string; medicines: string[]; totalCents: number }[] {
  const q = customerQuery.trim().toLowerCase();
  if (!q) return [];
  return sales
    .filter(
      (s) =>
        (s.customerName ?? "").toLowerCase().includes(q) ||
        (s.loyaltyPhone ?? "").toLowerCase().includes(q),
    )
    .slice(0, 8)
    .map((s) => ({
      serial: s.serial,
      dateIso: s.createdAt.toISOString().slice(0, 10),
      medicines: (s.items ?? []).map((i) => `${i.drugName} x${i.quantity}`),
      totalCents: s.total,
    }));
}

// Logic 98: Idempotency Key Generator & Deduplication Guard
export function createPosIdempotencyKey(): string {
  const rnd = Math.random().toString(36).slice(2, 10);
  return `idem_${Date.now().toString(36)}_${rnd}`;
}

export function isDuplicateSaleIdempotencyKey(
  idempotencyKey: string | undefined,
  recentSales: SaleRecord[],
): SaleRecord | null {
  if (!idempotencyKey) return null;
  return recentSales.find((s) => s.idempotencyKey === idempotencyKey) ?? null;
}
