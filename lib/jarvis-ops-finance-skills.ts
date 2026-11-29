import type {
  AiLanguage,
  ColdChainLogRecord,
  DrugWithLiveStock,
  LoyaltyCustomerRecord,
  PettyExpenseRecord,
  PurchaseOrderRecord,
  SaleRecord,
  ShiftRecord,
  StockBatchRecord,
} from "./pharmacy-types";

// Skills 041 & 043: Multi-Horizon 7/30/90d Forecaster + Dynamic EOQ Optimizer
export function computeMultiHorizonEoqForecast(
  drugs: DrugWithLiveStock[],
  sales: SaleRecord[],
  stocks: StockBatchRecord[],
): {
  drugId: string;
  drugName: string;
  sold7d: number;
  sold30d: number;
  projected90d: number;
  eoqUnits: number;
  suggestedOrderUnits: number;
}[] {
  const now = Date.now();
  const d7 = now - 7 * 86_400_000;
  const d30 = now - 30 * 86_400_000;
  const qty7 = new Map<string, number>();
  const qty30 = new Map<string, number>();

  for (const s of sales) {
    if (s.voided) continue;
    const ms = s.createdAt.getTime();
    for (const it of s.items ?? []) {
      if (ms >= d30) qty30.set(it.drugId, (qty30.get(it.drugId) ?? 0) + it.quantity);
      if (ms >= d7) qty7.set(it.drugId, (qty7.get(it.drugId) ?? 0) + it.quantity);
    }
  }

  return drugs
    .map((d) => {
      const s7 = qty7.get(d.id) ?? 0;
      const s30 = qty30.get(d.id) ?? 0;
      const dailyRate = Math.max(s7 / 7, s30 / 30, 0.25);
      const annualDemand = Math.max(60, Math.round(dailyRate * 365));
      const lot = stocks.find((b) => b.drugId === d.id && b.buyingPrice > 0);
      const unitCost = Math.max(50, lot?.buyingPrice ?? Math.round(d.price * 0.65));
      // Fixed order overhead = 500 cents ($5 equivalent), annual holding = 20% of unitCost
      const eoqUnits = Math.max(
        10,
        Math.round(Math.sqrt((2 * annualDemand * 500) / Math.max(10, unitCost * 0.2))),
      );
      const projected90d = Math.round(dailyRate * 90);
      const target30d = Math.max(d.reorderLevel * 2, Math.round(dailyRate * 30));
      return {
        drugId: d.id,
        drugName: d.name,
        sold7d: s7,
        sold30d: s30,
        projected90d,
        eoqUnits,
        suggestedOrderUnits: Math.max(0, Math.max(eoqUnits, target30d) - d.available),
      };
    })
    .sort((a, b) => b.suggestedOrderUnits - a.suggestedOrderUnits);
}

// Skill 053: Short-Expiry (< 6 Months / 180d) GRN Receiving Guard
export function checkShortExpiryGrnGuard(
  expiryIso: string,
  minMonths = 6,
): { flagged: boolean; daysUntilExpiry: number; warning: string | null } {
  const expMs = new Date(`${expiryIso}T00:00:00Z`).getTime();
  if (!Number.isFinite(expMs)) {
    return { flagged: true, daysUntilExpiry: 0, warning: "Invalid expiry date format." };
  }
  const daysUntilExpiry = Math.ceil((expMs - Date.now()) / 86_400_000);
  const thresholdDays = minMonths * 30;
  if (daysUntilExpiry <= 0) {
    return {
      flagged: true,
      daysUntilExpiry,
      warning: "REJECT BATCH: Medicine is already expired!",
    };
  }
  if (daysUntilExpiry < thresholdDays) {
    return {
      flagged: true,
      daysUntilExpiry,
      warning: `Short-Expiry GRN Warning: Only ${daysUntilExpiry} day(s) shelf life (< ${minMonths} months). Require supplier return-guarantee letter.`,
    };
  }
  return { flagged: false, daysUntilExpiry, warning: null };
}

// Skill 049: Bonus / Free-Goods Effective Unit Cost Analyzer (e.g., 10 + 2 free)
export function computeBonusEffectiveCost(params: {
  paidQty: number;
  freeBonusQty: number;
  invoiceUnitCostCents: number;
  sellingPriceCents: number;
}): { effectiveUnitCostCents: number; effectiveMarginPct: number; savingsPerUnitCents: number } {
  const paid = Math.max(1, params.paidQty);
  const totalUnits = paid + Math.max(0, params.freeBonusQty);
  const totalSpend = paid * Math.max(0, params.invoiceUnitCostCents);
  const effectiveUnitCostCents = Math.round(totalSpend / totalUnits);
  const savingsPerUnitCents = Math.max(0, params.invoiceUnitCostCents - effectiveUnitCostCents);
  const effectiveMarginPct =
    params.sellingPriceCents > 0
      ? Math.round(((params.sellingPriceCents - effectiveUnitCostCents) / params.sellingPriceCents) * 1000) / 10
      : 0;
  return { effectiveUnitCostCents, effectiveMarginPct, savingsPerUnitCents };
}

// Skill 055: Smart Daily Top-5 Cycle Count Scheduler (Class A & Controlled SKUs first)
export function computeDailySmartCycleCountList(
  drugs: DrugWithLiveStock[],
  sales: SaleRecord[],
  count = 5,
): { drugId: string; drugName: string; available: number; priorityReason: string }[] {
  const revMap = new Map<string, number>();
  for (const s of sales) {
    for (const it of s.items ?? []) {
      revMap.set(it.drugId, (revMap.get(it.drugId) ?? 0) + it.price * it.quantity);
    }
  }
  return [...drugs]
    .map((d) => {
      const controlled = d.isControlled || d.scheduleClass === "CONTROLLED_S2" || d.scheduleClass === "NARCOTIC_S3";
      const rev = revMap.get(d.id) ?? 0;
      const score = (controlled ? 1_000_000 : 0) + rev + (d.available <= d.reorderLevel ? 50_000 : 0);
      const priorityReason = controlled
        ? "Controlled S2/S3 Mandatory Verification"
        : rev > 0
          ? "High-Velocity Class-A SKU"
          : "Reorder Boundary Check";
      return {
        drugId: d.id,
        drugName: d.name,
        available: d.available,
        priorityReason,
        score,
      };
    })
    .sort((a, b) => b.score - a.score)
    .slice(0, count)
    .map(({ drugId, drugName, available, priorityReason }) => ({
      drugId,
      drugName,
      available,
      priorityReason,
    }));
}

// Skill 054: Cold-Chain Drift Root-Cause Slope Predictor
export function predictColdChainDriftRisk(logs: ColdChainLogRecord[]): {
  drifting: boolean;
  latestTempC: number | null;
  slopeCPerReading: number;
  message: string;
} {
  if (logs.length < 3) {
    const latest = logs[0]?.tempCelsius ?? null;
    return {
      drifting: false,
      latestTempC: latest,
      slopeCPerReading: 0,
      message: latest !== null ? `Latest fridge log ${latest.toFixed(1)}°C (collect >=3 logs for drift trend).` : "No cold-chain logs yet.",
    };
  }
  const ordered = [...logs].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime()).slice(-4);
  const first = ordered[0].tempCelsius;
  const last = ordered[ordered.length - 1].tempCelsius;
  const slope = (last - first) / Math.max(1, ordered.length - 1);
  const drifting = slope >= 0.35 && last >= 6.5;
  return {
    drifting,
    latestTempC: last,
    slopeCPerReading: Math.round(slope * 100) / 100,
    message: drifting
      ? `Pre-Excursion Warning: Fridge temperature rising (+${slope.toFixed(2)}°C/reading, now ${last.toFixed(1)}°C). Inspect door seal & compressor before breaching 8.0°C!`
      : `Thermal stability nominal (latest ${last.toFixed(1)}°C, slope ${slope >= 0 ? "+" : ""}${slope.toFixed(2)}°C/reading).`,
  };
}

// Skill 102: Dynamic Margin-Safe Maximum Discount Negotiator
export function computeMarginSafeMaxDiscount(params: {
  grossTotalCents: number;
  cogsCents: number;
  minMarginFloorPct: number;
  maxSettingDiscountPct: number;
}): { maxSafeDiscountCents: number; maxSafeDiscountPct: number; note: string } {
  if (params.grossTotalCents <= 0) {
    return { maxSafeDiscountCents: 0, maxSafeDiscountPct: 0, note: "Empty cart." };
  }
  const minRequiredRevenue = params.cogsCents / Math.max(0.05, 1 - params.minMarginFloorPct / 100);
  const floorDiscountCap = Math.max(0, Math.floor(params.grossTotalCents - minRequiredRevenue));
  const settingCap = Math.floor((params.grossTotalCents * params.maxSettingDiscountPct) / 100);
  const maxSafeDiscountCents = Math.min(floorDiscountCap, settingCap);
  const maxSafeDiscountPct = Math.round((maxSafeDiscountCents / params.grossTotalCents) * 1000) / 10;
  return {
    maxSafeDiscountCents,
    maxSafeDiscountPct,
    note: `Max margin-safe discount preserving >=${params.minMarginFloorPct}% gross margin is ${maxSafeDiscountPct}%.`,
  };
}

// Skill 107: 30-Day Cash-Flow Runway Projector
export function project30DayCashFlowRunway(params: {
  sales: SaleRecord[];
  purchaseOrders: PurchaseOrderRecord[];
  pettyExpenses: PettyExpenseRecord[];
}): {
  projected30dInflowCents: number;
  committedPoOutflowCents: number;
  projectedPettyOpexCents: number;
  projectedNetCashflowCents: number;
  status: "HEALTHY" | "TIGHT" | "DEFICIT";
} {
  const cutoff = Date.now() - 30 * 86_400_000;
  const recentSales = params.sales.filter((s) => !s.voided && s.createdAt.getTime() >= cutoff);
  const recentRev = recentSales.reduce((s, x) => s + x.total, 0);
  const projected30dInflowCents = recentRev > 0 ? recentRev : params.sales.reduce((s, x) => s + x.total, 0);
  const committedPoOutflowCents = params.purchaseOrders
    .filter((p) => p.status === "DRAFT" || p.status === "ORDERED")
    .reduce((s, p) => s + p.totalCostCents, 0);
  const projectedPettyOpexCents = params.pettyExpenses
    .filter((e) => e.createdAt.getTime() >= cutoff)
    .reduce((s, e) => s + e.amountCents, 0);
  const projectedNetCashflowCents =
    projected30dInflowCents - committedPoOutflowCents - projectedPettyOpexCents;
  const status =
    projectedNetCashflowCents > 25_000
      ? "HEALTHY"
      : projectedNetCashflowCents >= 0
        ? "TIGHT"
        : "DEFICIT";
  return {
    projected30dInflowCents,
    committedPoOutflowCents,
    projectedPettyOpexCents,
    projectedNetCashflowCents,
    status,
  };
}

// Skill 110: Markdown Break-Even Simulator
export function simulateMarkdownBreakEven(params: {
  costCents: number;
  sellingPriceCents: number;
  discountPct: number;
  remainingUnits: number;
}): {
  discountedUnitPriceCents: number;
  recoveredCashCents: number;
  netGainVsWriteOffCents: number;
  profitableAboveCost: boolean;
} {
  const discountedUnitPriceCents = Math.max(
    1,
    Math.round(params.sellingPriceCents * (1 - params.discountPct / 100)),
  );
  const recoveredCashCents = discountedUnitPriceCents * params.remainingUnits;
  // Compared to letting stock expire (total loss = costCents * remainingUnits), any positive cash > 0 recovers capital
  const netGainVsWriteOffCents = recoveredCashCents;
  return {
    discountedUnitPriceCents,
    recoveredCashCents,
    netGainVsWriteOffCents,
    profitableAboveCost: discountedUnitPriceCents >= params.costCents,
  };
}

// Skill 115: Peak-Hour Revenue Per Staff Member
export function computePeakHourRevenuePerStaff(
  sales: SaleRecord[],
  shifts: ShiftRecord[],
): { peakHour: number; peakHourRevenueCents: number; revenuePerActiveShiftCents: number } {
  const hourRev = new Array<number>(24).fill(0);
  for (const s of sales) {
    if (s.voided) continue;
    hourRev[s.createdAt.getHours()] += s.total;
  }
  let peakHour = 10;
  let peakHourRevenueCents = 0;
  hourRev.forEach((v, idx) => {
    if (v > peakHourRevenueCents) {
      peakHourRevenueCents = v;
      peakHour = idx;
    }
  });
  const totalSales = sales.filter((s) => !s.voided).reduce((s, x) => s + x.total, 0);
  const shiftCount = Math.max(1, shifts.length);
  return {
    peakHour,
    peakHourRevenueCents,
    revenuePerActiveShiftCents: Math.round(totalSales / shiftCount),
  };
}

// Skill 120: Natural-Language Executive P&L Q&A Solver ($0 Deterministic)
export function answerExecutiveFinancialQuestion(params: {
  query: string;
  currency: string;
  pnl: {
    grossSalesCents: number;
    cogsCents: number;
    vatCollectedCents: number;
    opdFeeCents: number;
    mdrCommissionCents: number;
    pettyExpenseCents: number;
    trueNetProfitCents: number;
    netMarginPct: number;
  };
  cashflow: ReturnType<typeof project30DayCashFlowRunway>;
  deadStockCapitalCents: number;
}): string {
  const q = params.query.toLowerCase();
  const fmt = (c: number) => `${params.currency} ${(c / 100).toFixed(2)}`;

  if (/profit|margin|net/i.test(q)) {
    return `True Net Profit is ${fmt(params.pnl.trueNetProfitCents)} (${params.pnl.netMarginPct}% net margin) on Gross Receipts of ${fmt(params.pnl.grossSalesCents)} after Batch COGS (${fmt(params.pnl.cogsCents)}), MDR (${fmt(params.pnl.mdrCommissionCents)}), and Petty Cash (${fmt(params.pnl.pettyExpenseCents)}).`;
  }
  if (/cash\s*flow|runway|liquidity|po\b/i.test(q)) {
    return `30-Day Cashflow Runway (${params.cashflow.status}): Projected Sales Inflow ${fmt(params.cashflow.projected30dInflowCents)} minus Open/Draft PO Commitments ${fmt(params.cashflow.committedPoOutflowCents)} & Petty Opex ${fmt(params.cashflow.projectedPettyOpexCents)} = Net ${fmt(params.cashflow.projectedNetCashflowCents)}.`;
  }
  if (/dead\s*stock|capital|tied/i.test(q)) {
    return `Estimated Dead-Stock Capital Tied Up (>=60d zero movement): ${fmt(params.deadStockCapitalCents)}. Check Stock Intelligence tab to run supplier swap or clearance.`;
  }
  if (/vat|tax|mdr|card\s*fee|opd/i.test(q)) {
    return `Deductions Breakdown: VAT Pool ${fmt(params.pnl.vatCollectedCents)}, OPD Doctor Fee Pool ${fmt(params.pnl.opdFeeCents)}, Card/QR MDR Fees ${fmt(params.pnl.mdrCommissionCents)}, Petty Cash ${fmt(params.pnl.pettyExpenseCents)}.`;
  }
  return `Executive P&L Snapshot: Gross ${fmt(params.pnl.grossSalesCents)} · COGS ${fmt(params.pnl.cogsCents)} · True Net Profit ${fmt(params.pnl.trueNetProfitCents)} (${params.pnl.netMarginPct}% margin).`;
}

// Skill 126: Expiring Loyalty Points Nudge Detector
export function findExpiringLoyaltyNudges(
  customers: LoyaltyCustomerRecord[],
  withinDays = 30,
): { customerName: string; phone: string; points: number; daysLeft: number }[] {
  const now = Date.now();
  const limit = now + withinDays * 86_400_000;
  return customers
    .filter((c) => c.points > 0 && c.pointsExpiresAt && c.pointsExpiresAt.getTime() > now && c.pointsExpiresAt.getTime() <= limit)
    .map((c) => ({
      customerName: c.name,
      phone: c.phone,
      points: c.points,
      daysLeft: Math.ceil((c.pointsExpiresAt!.getTime() - now) / 86_400_000),
    }));
}

// Skill 135: Bilingual Side-Effect Reassurance Sheet
export function buildBilingualSideEffectSheet(drugName: string, lang: AiLanguage = "en"): string {
  const lower = drugName.toLowerCase();
  if (/amoxicillin|azithromycin|ciprofloxacin/.test(lower)) {
    return lang === "si"
      ? `${drugName}: සුළු බඩේ අමාරුවක් හෝ ඔක්කාරයක් ඇතිවීම සාමාන්‍යය (ආහාරයෙන් පසු ගන්න). නමුත් සමේ පලු දැමීම, ඉදිමීම හෝ හුස්ම ගැනීමේ අපහසුවක් ඇති වුවහොත් වහාම නවත්වා වෛද්‍ය උපදෙස් ගන්න.`
      : `${drugName}: Mild stomach upset is common (take after food). STOP immediately and seek medical help if rash, facial swelling, or wheezing develops.`;
  }
  if (/metformin/.test(lower)) {
    return lang === "si"
      ? `${drugName}: මුල් සතියේ සුළු බඩ පිපුමක් ඇති විය හැක — කෑම සමඟ ගන්න. අධික වමනය හෝ හුස්ම ගැනීමේ වේගවත් බවක් ඇතිවුවහොත් වහාම වෛද්‍යවරයා හමුවන්න.`
      : `${drugName}: Mild GI adjustment is common in week 1 (take with meals). Seek urgent care for unusual muscle pain, severe vomiting, or rapid breathing.`;
  }
  return lang === "si"
    ? `${drugName}: සුළු අපහසුතා බොහෝ විට දින කිහිපයකින් සමනය වේ. අසාත්මිකතා ලක්ෂණ (පලු, කැසීම, හුස්ම අපහසුව) ඇති වුවහොත් වහාම නවත්වන්න.`
    : `${drugName}: Mild side effects typically settle within a few days. Discontinue and seek medical attention if allergic signs (rash, hives, breathing difficulty) appear.`;
}

// Skill 136: Travel-Health Kit Recommender
export function recommendTravelHealthKit(
  destinationType: "TROPICAL" | "ALTITUDE" | "GENERAL",
  catalog: DrugWithLiveStock[],
): { itemLabel: string; matchedSku: DrugWithLiveStock | null }[] {
  const targets =
    destinationType === "TROPICAL"
      ? ["paracetamol", "ors", "cetirizine", "loperamide", "mosquito"]
      : destinationType === "ALTITUDE"
        ? ["paracetamol", "acetazolamide", "ondansetron", "ors"]
        : ["paracetamol", "cetirizine", "omeprazole", "ors"];
  return targets.map((kw) => ({
    itemLabel: kw.toUpperCase(),
    matchedSku:
      catalog.find((d) => d.available > 0 && `${d.name} ${d.genericName ?? ""}`.toLowerCase().includes(kw)) ?? null,
  }));
}

// Skill 138: Queue & Compounding ETA Predictor
export function estimateQueueWaitMinutes(activeCartCount: number, compoundItemsCount: number): number {
  return Math.max(2, activeCartCount * 2 + compoundItemsCount * 7);
}

// Skill 139: Patient Feedback Sentiment Analyzer
export function analyzePatientFeedbackSentiment(text: string): {
  sentiment: "POSITIVE" | "NEUTRAL" | "NEGATIVE";
  urgentEscalation: boolean;
} {
  const lower = text.toLowerCase();
  const neg = /\b(rude|wrong drug|wrong medicine|expired|delay|angry|overcharged|complaint|bad|horrible)\b/i.test(lower);
  const pos = /\b(fast|helpful|polite|thank|great|clean|excellent|good)\b/i.test(lower);
  return {
    sentiment: neg ? "NEGATIVE" : pos ? "POSITIVE" : "NEUTRAL",
    urgentEscalation: /\b(wrong drug|wrong medicine|expired)\b/i.test(lower),
  };
}

// Skill 187: B2B Clinic / Hospital Bulk Tax Invoice Helper
export function buildB2BClinicBulkSummary(params: {
  clinicName: string;
  items: { drugName: string; qty: number; unitPriceCents: number; discountPct?: number }[];
  vatRatePct: number;
}): {
  clinicName: string;
  subtotalCents: number;
  discountCents: number;
  vatCents: number;
  grandTotalCents: number;
} {
  let subtotalCents = 0;
  let discountCents = 0;
  for (const it of params.items) {
    const gross = it.qty * it.unitPriceCents;
    const disc = Math.round((gross * (it.discountPct ?? 0)) / 100);
    subtotalCents += gross;
    discountCents += disc;
  }
  const taxable = Math.max(0, subtotalCents - discountCents);
  const vatCents = Math.round((taxable * params.vatRatePct) / 100);
  return {
    clinicName: params.clinicName,
    subtotalCents,
    discountCents,
    vatCents,
    grandTotalCents: taxable + vatCents,
  };
}

// Skill 194: Market Drug-Shortage Early Radar (detects chronic supply stagnation or repeat PO unfulfilled SKUs)
export function detectMarketShortageSignals(
  drugs: DrugWithLiveStock[],
  purchaseOrders: PurchaseOrderRecord[],
): { drugName: string; available: number; pendingPoCount: number; riskLevel: "HIGH" | "MEDIUM" }[] {
  const openPos = purchaseOrders.filter((p) => p.status === "ORDERED" || p.status === "DRAFT");
  return drugs
    .filter((d) => d.available <= Math.max(3, Math.floor(d.reorderLevel / 2)))
    .map((d) => {
      const pendingPoCount = openPos.filter((po) =>
        po.itemsSummary.toLowerCase().includes(d.name.toLowerCase()),
      ).length;
      return {
        drugName: d.name,
        available: d.available,
        pendingPoCount,
        riskLevel: d.available === 0 && pendingPoCount > 0 ? ("HIGH" as const) : ("MEDIUM" as const),
      };
    })
    .slice(0, 8);
}
