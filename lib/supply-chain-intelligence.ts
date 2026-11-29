import type {
  BranchRecord,
  DrugRecord,
  DrugWithLiveStock,
  PurchaseOrderRecord,
  ReturnRecord,
  SaleRecord,
  StockBatchRecord,
  StockTransferRecord,
  SupplierRecord,
} from "./pharmacy-types";

// Logic 11: Cold-Chain (2°C–8°C) Excursion Quarantine Evaluator
export function evaluateColdChainExcursion(
  tempCelsius: number,
  stocks: StockBatchRecord[],
  drugs: DrugRecord[],
): {
  inRange: boolean;
  statusLabel: string;
  affectedBatches: StockBatchRecord[];
} {
  const inRange = tempCelsius >= 2 && tempCelsius <= 8;
  const coldChainDrugIds = new Set(
    drugs
      .filter(
        (d) =>
          d.isColdChain ||
          /insulin|vaccine|cold|biologic|glargine|lantus|tetanus|erythropoietin/i.test(
            `${d.name} ${d.genericName ?? ""} ${d.category ?? ""}`,
          ),
      )
      .map((d) => d.id),
  );

  const affectedBatches = inRange
    ? []
    : stocks.filter(
        (b) =>
          !b.quarantined &&
          b.remaining > 0 &&
          (coldChainDrugIds.has(b.drugId) ||
            typeof b.tempMinC === "number" ||
            typeof b.tempMaxC === "number"),
      );

  return {
    inRange,
    statusLabel: inRange
      ? `Safe (${tempCelsius.toFixed(1)}°C within 2.0°C–8.0°C)`
      : `EXCURSION ALERT (${tempCelsius.toFixed(1)}°C outside 2.0°C–8.0°C)`,
    affectedBatches,
  };
}

// Logic 12: Dead-Stock Capital Recovery Analyzer (60-90d zero movement)
export function analyzeDeadStockRecovery(
  drugsWithStock: DrugWithLiveStock[],
  stocks: StockBatchRecord[],
  sales: SaleRecord[],
  daysThreshold = 60,
): {
  drugId: string;
  drugName: string;
  remainingUnits: number;
  capitalTiedCents: number;
  daysSinceLastSale: number | null;
}[] {
  const cutoffMs = Date.now() - daysThreshold * 86_400_000;
  const lastSaleMsByDrug = new Map<string, number>();

  for (const s of sales) {
    const ms = s.createdAt.getTime();
    for (const it of s.items ?? []) {
      const prev = lastSaleMsByDrug.get(it.drugId) ?? 0;
      if (ms > prev) lastSaleMsByDrug.set(it.drugId, ms);
    }
  }

  const out: {
    drugId: string;
    drugName: string;
    remainingUnits: number;
    capitalTiedCents: number;
    daysSinceLastSale: number | null;
  }[] = [];

  for (const d of drugsWithStock) {
    if (d.available <= 0) continue;
    const lastMs = lastSaleMsByDrug.get(d.id) ?? 0;
    if (lastMs === 0 || lastMs < cutoffMs) {
      const costCents = stocks
        .filter((b) => b.drugId === d.id && !b.quarantined && b.remaining > 0)
        .reduce((sum, b) => sum + b.remaining * b.buyingPrice, 0);
      out.push({
        drugId: d.id,
        drugName: d.name,
        remainingUnits: d.available,
        capitalTiedCents: costCents,
        daysSinceLastSale:
          lastMs === 0 ? null : Math.round((Date.now() - lastMs) / 86_400_000),
      });
    }
  }
  return out.sort((a, b) => b.capitalTiedCents - a.capitalTiedCents);
}

// Logic 13: Epidemic & Seasonal Surge Multiplier
export function computeSeasonalSurgeMultiplier(
  drug: Pick<DrugRecord, "name" | "category">,
  date = new Date(),
): { multiplier: number; reason: string | null } {
  const month = date.getMonth() + 1; // 1-12
  const cat = `${drug.category ?? ""} ${drug.name}`.toLowerCase();
  const isMonsoon = month === 5 || month === 6 || month === 7 || month >= 10;
  if (isMonsoon && /analgesic|paracetamol|electrolyte|ors|respiratory|antihistamine/.test(cat)) {
    return { multiplier: 1.35, reason: "Monsoon Dengue/Viral Fever Surge (+35%)" };
  }
  if ((month === 12 || month === 1 || month === 2) && /respiratory|inhaler|antibiotic|cough/.test(cat)) {
    return { multiplier: 1.25, reason: "Winter Respiratory Peak (+25%)" };
  }
  return { multiplier: 1.0, reason: null };
}

// Logic 14: Dynamic Lead-Time Safety Stock
export function computeDynamicSafetyStock(
  avgDailySales: number,
  leadTimeDays = 5,
  serviceZ = 1.65,
): { safetyStockUnits: number; reorderPointUnits: number } {
  const stdDevDaily = Math.max(0.5, avgDailySales * 0.35);
  const safetyStockUnits = Math.ceil(serviceZ * stdDevDaily * Math.sqrt(Math.max(1, leadTimeDays)));
  const reorderPointUnits = Math.ceil(avgDailySales * leadTimeDays) + safetyStockUnits;
  return { safetyStockUnits, reorderPointUnits };
}

// Logic 15: Broken-Strip & Sub-Unit Conversion
export function convertSubUnits(params: {
  packSize: number;
  boxes: number;
  looseSubUnits?: number;
  pricePerBoxCents?: number;
}): { totalSubUnits: number; unitPriceCents: number | null } {
  const size = Math.max(1, Math.round(params.packSize));
  const totalSubUnits = Math.max(0, Math.round(params.boxes) * size + Math.round(params.looseSubUnits ?? 0));
  const unitPriceCents =
    typeof params.pricePerBoxCents === "number"
      ? Math.round(params.pricePerBoxCents / size)
      : null;
  return { totalSubUnits, unitPriceCents };
}

// Logic 16: Supplier Delivery & Expiry Quality Scorecard
export function computeSupplierScorecards(
  suppliers: SupplierRecord[],
  stocks: StockBatchRecord[],
  purchaseOrders: PurchaseOrderRecord[],
  returns: ReturnRecord[],
): {
  supplierId: string;
  supplierName: string;
  batchesSupplied: number;
  nearExpiryOrExpiredCount: number;
  poFulfillmentRatePct: number;
  score: number;
}[] {
  const nowMs = Date.now();
  const thirtyDaysMs = nowMs + 30 * 86_400_000;
  return suppliers.map((sup) => {
    const supBatches = stocks.filter((b) => b.supplierId === sup.id);
    const badBatches = supBatches.filter(
      (b) => b.remaining > 0 && (b.expiryDate.getTime() <= thirtyDaysMs || b.quarantined),
    );
    const supPos = purchaseOrders.filter((po) => po.supplierId === sup.id);
    const receivedPos = supPos.filter((po) => po.status === "RECEIVED");
    const poRate = supPos.length > 0 ? Math.round((receivedPos.length / supPos.length) * 100) : 100;
    const expiryPenalty = supBatches.length > 0 ? Math.round((badBatches.length / supBatches.length) * 35) : 0;
    const returnPenalty = Math.min(15, returns.length);
    const score = Math.max(25, Math.min(100, poRate - expiryPenalty - returnPenalty + 10));
    return {
      supplierId: sup.id,
      supplierName: sup.name,
      batchesSupplied: supBatches.length,
      nearExpiryOrExpiredCount: badBatches.length,
      poFulfillmentRatePct: poRate,
      score,
    };
  });
}

// Logic 17: Supplier Expiry-Return Window Alert (45-90d before expiry)
export function getSupplierExpiryReturnWindowAlerts(
  stocks: StockBatchRecord[],
  minDays = 45,
  maxDays = 90,
): {
  stockId: string;
  drugName: string;
  supplierName: string;
  batchNo: string;
  remaining: number;
  daysUntilExpiry: number;
  creditValueCents: number;
}[] {
  const nowMs = Date.now();
  return stocks
    .filter((b) => !b.quarantined && b.remaining > 0)
    .map((b) => ({
      stock: b,
      days: Math.ceil((b.expiryDate.getTime() - nowMs) / 86_400_000),
    }))
    .filter((x) => x.days >= minDays && x.days <= maxDays)
    .map((x) => ({
      stockId: x.stock.id,
      drugName: x.stock.drugName,
      supplierName: x.stock.supplierName,
      batchNo: x.stock.batchNo || x.stock.id,
      remaining: x.stock.remaining,
      daysUntilExpiry: x.days,
      creditValueCents: x.stock.remaining * x.stock.buyingPrice,
    }))
    .sort((a, b) => a.daysUntilExpiry - b.daysUntilExpiry);
}

// Logic 18: Split-Batch Multi-Lot FEFO Trace
export interface SplitBatchLotSlice {
  stockId: string;
  batchNo: string;
  expiryDate: Date;
  qtyAllocated: number;
  buyingPrice: number;
  sellingPrice: number;
}

export function traceSplitBatchFefoAllocation(
  drugId: string,
  requestedQty: number,
  stocks: StockBatchRecord[],
  branchId?: string,
): { allocations: SplitBatchLotSlice[]; shortQty: number; totalCogsCents: number } {
  const nowMs = Date.now();
  const eligible = stocks
    .filter(
      (b) =>
        b.drugId === drugId &&
        !b.quarantined &&
        b.remaining > 0 &&
        b.expiryDate.getTime() > nowMs &&
        (!branchId || branchId === "ALL" || !b.branchId || b.branchId === branchId),
    )
    .sort((a, b) => a.expiryDate.getTime() - b.expiryDate.getTime());

  let left = Math.max(0, Math.round(requestedQty));
  const allocations: SplitBatchLotSlice[] = [];
  let totalCogsCents = 0;

  for (const batch of eligible) {
    if (left <= 0) break;
    const take = Math.min(left, batch.remaining);
    allocations.push({
      stockId: batch.id,
      batchNo: batch.batchNo || batch.id.slice(0, 8),
      expiryDate: batch.expiryDate,
      qtyAllocated: take,
      buyingPrice: batch.buyingPrice,
      sellingPrice: batch.mrpCents && batch.mrpCents > 0 ? batch.mrpCents : batch.sellingPrice,
    });
    totalCogsCents += take * batch.buyingPrice;
    left -= take;
  }

  return { allocations, shortQty: left, totalCogsCents };
}

// Logic 19: Consignment Stock Isolation
export function computeConsignmentValuationSummary(stocks: StockBatchRecord[]): {
  ownedUnits: number;
  ownedCostCents: number;
  consignmentUnits: number;
  consignmentValueCents: number;
} {
  let ownedUnits = 0;
  let ownedCostCents = 0;
  let consignmentUnits = 0;
  let consignmentValueCents = 0;
  for (const b of stocks) {
    if (b.remaining <= 0) continue;
    if (b.isConsignment) {
      consignmentUnits += b.remaining;
      consignmentValueCents += b.remaining * b.buyingPrice;
    } else {
      ownedUnits += b.remaining;
      ownedCostCents += b.remaining * b.buyingPrice;
    }
  }
  return { ownedUnits, ownedCostCents, consignmentUnits, consignmentValueCents };
}

// Logic 20: Automated ABC / VED 9-Cell Matrix
export function computeAbcVedMatrix(
  drugs: DrugWithLiveStock[],
  sales: SaleRecord[],
): {
  classified: {
    drugId: string;
    drugName: string;
    abc: "A" | "B" | "C";
    ved: "V" | "E" | "D";
    revenueCents: number;
  }[];
  counts: Record<string, number>;
} {
  const revByDrug = new Map<string, number>();
  for (const s of sales) {
    for (const it of s.items ?? []) {
      revByDrug.set(it.drugId, (revByDrug.get(it.drugId) ?? 0) + it.price * it.quantity);
    }
  }

  const sorted = [...drugs]
    .map((d) => ({ drug: d, rev: revByDrug.get(d.id) ?? d.price * 2 }))
    .sort((a, b) => b.rev - a.rev);

  const totalRev = Math.max(1, sorted.reduce((sum, x) => sum + x.rev, 0));
  let cumulative = 0;
  const counts: Record<string, number> = {
    AV: 0, AE: 0, AD: 0,
    BV: 0, BE: 0, BD: 0,
    CV: 0, CE: 0, CD: 0,
  };

  const classified = sorted.map(({ drug, rev }) => {
    cumulative += rev;
    const share = cumulative / totalRev;
    const abc: "A" | "B" | "C" = drug.abcClass ?? (share <= 0.7 ? "A" : share <= 0.9 ? "B" : "C");
    const ved: "V" | "E" | "D" =
      drug.vedClass ??
      (drug.isControlled || /cardio|diabetes|insulin|emergency|respiratory/i.test(`${drug.category ?? ""} ${drug.name}`)
        ? "V"
        : /otc|vitamin|supplement|dermatology/i.test(`${drug.category ?? ""} ${drug.name}`)
          ? "D"
          : "E");
    counts[`${abc}${ved}`] = (counts[`${abc}${ved}`] ?? 0) + 1;
    return { drugId: drug.id, drugName: drug.name, abc, ved, revenueCents: rev };
  });

  return { classified, counts };
}

// Logic 41: Stockout Runway Countdown Timer
export function computeStockoutRunwayDays(
  drugsWithStock: DrugWithLiveStock[],
  sales: SaleRecord[],
): {
  drugId: string;
  drugName: string;
  available: number;
  dailyVelocity: number;
  runwayDays: number;
}[] {
  const thirtyDaysAgoMs = Date.now() - 30 * 86_400_000;
  const soldQty = new Map<string, number>();
  for (const s of sales) {
    if (s.createdAt.getTime() < thirtyDaysAgoMs) continue;
    for (const it of s.items ?? []) {
      soldQty.set(it.drugId, (soldQty.get(it.drugId) ?? 0) + it.quantity);
    }
  }

  return drugsWithStock
    .map((d) => {
      const velocity = Math.max(0.2, (soldQty.get(d.id) ?? 6) / 30);
      const runwayDays = d.available <= 0 ? 0 : Math.round((d.available / velocity) * 10) / 10;
      return {
        drugId: d.id,
        drugName: d.name,
        available: d.available,
        dailyVelocity: Math.round(velocity * 10) / 10,
        runwayDays,
      };
    })
    .sort((a, b) => a.runwayDays - b.runwayDays);
}

// Logic 42: Expiry Clearance Markdown Optimizer (30d/15d/7d tiers)
export function computeExpiryClearanceMarkdowns(
  stocks: StockBatchRecord[],
  maxDiscountPct = 25,
): {
  stockId: string;
  drugName: string;
  batchNo: string;
  daysLeft: number;
  suggestedDiscountPct: number;
  discountedPriceCents: number;
  remaining: number;
}[] {
  const nowMs = Date.now();
  return stocks
    .filter((b) => !b.quarantined && b.remaining > 0 && b.expiryDate.getTime() > nowMs)
    .map((b) => ({
      batch: b,
      daysLeft: Math.ceil((b.expiryDate.getTime() - nowMs) / 86_400_000),
    }))
    .filter((x) => x.daysLeft <= 30)
    .map((x) => {
      const rawPct = x.daysLeft <= 7 ? 25 : x.daysLeft <= 15 ? 15 : 10;
      const pct = Math.min(maxDiscountPct, rawPct);
      const basePrice = x.batch.mrpCents ?? x.batch.sellingPrice;
      return {
        stockId: x.batch.id,
        drugName: x.batch.drugName,
        batchNo: x.batch.batchNo || x.batch.id.slice(0, 8),
        daysLeft: x.daysLeft,
        suggestedDiscountPct: pct,
        discountedPriceCents: Math.max(1, Math.round(basePrice * (1 - pct / 100))),
        remaining: x.batch.remaining,
      };
    })
    .sort((a, b) => a.daysLeft - b.daysLeft);
}

// Logic 43: Cross-Branch Gravity Balancer
export function computeCrossBranchGravityRebalance(
  drugs: DrugRecord[],
  stocks: StockBatchRecord[],
  branches: BranchRecord[],
): {
  drugId: string;
  drugName: string;
  fromBranchId: string;
  fromBranchName: string;
  toBranchId: string;
  toBranchName: string;
  suggestedQty: number;
}[] {
  const activeBranches = branches.filter((b) => b.active);
  if (activeBranches.length < 2) return [];

  const suggestions: {
    drugId: string;
    drugName: string;
    fromBranchId: string;
    fromBranchName: string;
    toBranchId: string;
    toBranchName: string;
    suggestedQty: number;
  }[] = [];

  for (const d of drugs) {
    const qtyByBranch = new Map<string, number>();
    for (const b of activeBranches) qtyByBranch.set(b.id, 0);

    for (const lot of stocks) {
      if (lot.drugId !== d.id || lot.quarantined || lot.remaining <= 0) continue;
      const bId = lot.branchId || activeBranches[0].id;
      qtyByBranch.set(bId, (qtyByBranch.get(bId) ?? 0) + lot.remaining);
    }

    const sorted = [...qtyByBranch.entries()].sort((a, b) => b[1] - a[1]);
    const highest = sorted[0];
    const lowest = sorted[sorted.length - 1];
    if (highest && lowest && highest[0] !== lowest[0] && highest[1] >= Math.max(20, d.reorderLevel * 2) && lowest[1] <= d.reorderLevel) {
      const fromB = activeBranches.find((b) => b.id === highest[0])!;
      const toB = activeBranches.find((b) => b.id === lowest[0])!;
      suggestions.push({
        drugId: d.id,
        drugName: d.name,
        fromBranchId: fromB.id,
        fromBranchName: fromB.name,
        toBranchId: toB.id,
        toBranchName: toB.name,
        suggestedQty: Math.max(5, Math.floor((highest[1] - lowest[1]) / 3)),
      });
    }
  }
  return suggestions;
}

// Logic 44: Supplier Price-Creep Sentinel (>= 8% cost jump)
export function detectSupplierPriceCreep(
  stocks: StockBatchRecord[],
  thresholdPct = 8,
): {
  drugId: string;
  drugName: string;
  supplierName: string;
  previousCostCents: number;
  latestCostCents: number;
  jumpPct: number;
}[] {
  const byDrug = new Map<string, StockBatchRecord[]>();
  for (const b of stocks) {
    const list = byDrug.get(b.drugId) ?? [];
    list.push(b);
    byDrug.set(b.drugId, list);
  }
  const alerts: {
    drugId: string;
    drugName: string;
    supplierName: string;
    previousCostCents: number;
    latestCostCents: number;
    jumpPct: number;
  }[] = [];

  for (const [, lots] of byDrug.entries()) {
    if (lots.length < 2) continue;
    const ordered = [...lots].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
    const latest = ordered[0];
    const baseline = ordered[ordered.length - 1];
    if (baseline.buyingPrice <= 0) continue;
    const jumpPct = ((latest.buyingPrice - baseline.buyingPrice) / baseline.buyingPrice) * 100;
    if (jumpPct >= thresholdPct) {
      alerts.push({
        drugId: latest.drugId,
        drugName: latest.drugName,
        supplierName: latest.supplierName,
        previousCostCents: baseline.buyingPrice,
        latestCostCents: latest.buyingPrice,
        jumpPct: Math.round(jumpPct * 10) / 10,
      });
    }
  }
  return alerts;
}

// Logic 45: Basket Affinity / Co-Dispensing Recommender
export function computeBasketAffinityPairs(
  sales: SaleRecord[],
  drugsWithStock: DrugWithLiveStock[],
  cartDrugIds: string[],
): DrugWithLiveStock[] {
  if (cartDrugIds.length === 0) return [];
  const inCart = new Set(cartDrugIds);
  const coCounts = new Map<string, number>();

  for (const s of sales) {
    const ids = (s.items ?? []).map((i) => i.drugId);
    if (!ids.some((id) => inCart.has(id))) continue;
    for (const id of ids) {
      if (!inCart.has(id)) {
        coCounts.set(id, (coCounts.get(id) ?? 0) + 1);
      }
    }
  }

  return [...coCounts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3)
    .map(([id]) => drugsWithStock.find((d) => d.id === id && d.available > 0))
    .filter((d): d is DrugWithLiveStock => Boolean(d));
}

// Logic 46: Weekend / Poya Holiday Surge Buffer (+20%)
export function computeWeekendPoyaBuffer(avgDailyQty: number, isHolidayOrWeekend: boolean): number {
  return isHolidayOrWeekend ? Math.ceil(avgDailyQty * 1.2) : Math.ceil(avgDailyQty);
}

// Logic 47: Hourly Peak Traffic & Shift Planner
export function computeHourlyTrafficAndShiftPlan(
  sales: SaleRecord[],
): { hour: number; count: number; recommendedStaff: number }[] {
  const buckets = Array.from({ length: 24 }, (_, hour) => ({ hour, count: 0 }));
  for (const s of sales) {
    const h = s.createdAt.getHours();
    if (h >= 0 && h < 24) buckets[h].count += 1;
  }
  return buckets.map((b) => ({
    hour: b.hour,
    count: b.count,
    recommendedStaff: b.count >= 12 ? 3 : b.count >= 5 ? 2 : 1,
  }));
}

// Logic 48: Chronic Patient Drop-Off Sentinel
export function detectChronicDropoffs(
  sales: SaleRecord[],
  drugs: DrugRecord[],
  daysOverdueThreshold = 35,
): {
  patientKey: string;
  drugName: string;
  lastPurchasedAt: Date;
  daysSinceLastFill: number;
}[] {
  const chronicDrugIds = new Set(
    drugs
      .filter((d) => /cardio|diabetes|metformin|atorvastatin|losartan|amlodipine/i.test(`${d.category ?? ""} ${d.name}`))
      .map((d) => d.id),
  );
  const latestMap = new Map<string, { patientKey: string; drugName: string; date: Date }>();
  for (const s of sales) {
    const pKey = s.loyaltyPhone || s.customerName;
    if (!pKey) continue;
    for (const it of s.items ?? []) {
      if (!chronicDrugIds.has(it.drugId)) continue;
      const k = `${pKey.toLowerCase()}__${it.drugId}`;
      const existing = latestMap.get(k);
      if (!existing || s.createdAt.getTime() > existing.date.getTime()) {
        latestMap.set(k, { patientKey: pKey, drugName: it.drugName, date: s.createdAt });
      }
    }
  }
  const nowMs = Date.now();
  return [...latestMap.values()]
    .map((x) => ({
      patientKey: x.patientKey,
      drugName: x.drugName,
      lastPurchasedAt: x.date,
      daysSinceLastFill: Math.floor((nowMs - x.date.getTime()) / 86_400_000),
    }))
    .filter((x) => x.daysSinceLastFill >= daysOverdueThreshold)
    .sort((a, b) => b.daysSinceLastFill - a.daysSinceLastFill);
}

// Logic 81: In-Transit Stock Escrow Summary
export function computeInTransitEscrowSummary(transfers: StockTransferRecord[]): {
  pendingCount: number;
  inTransitUnits: number;
  pendingTransfers: StockTransferRecord[];
} {
  const pendingTransfers = transfers.filter((t) => t.status === "PENDING");
  return {
    pendingCount: pendingTransfers.length,
    inTransitUnits: pendingTransfers.reduce((sum, t) => sum + t.quantity, 0),
    pendingTransfers,
  };
}

// Logic 82: Branch-Specific Price & Reorder Overrides
export function resolveBranchDrugPriceAndReorder(
  drug: DrugRecord,
  branchId: string,
  overrides: Record<string, { priceCents?: number; reorderLevel?: number }> = {},
): { priceCents: number; reorderLevel: number } {
  const key = `${branchId}::${drug.id}`;
  const ov = overrides[key];
  return {
    priceCents: ov?.priceCents ?? drug.price,
    reorderLevel: ov?.reorderLevel ?? drug.reorderLevel,
  };
}
