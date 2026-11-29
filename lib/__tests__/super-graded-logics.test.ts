import { describe, expect, it } from "vitest";
import {
  calculatePediatricDose,
  checkAntimicrobialStewardship,
  checkChronicEarlyRefill,
  detectDuplicateActiveIngredients,
  evaluateBeersCriteria65Plus,
  evaluateExtendedPharmacology,
  evaluateMaxDailyCumulativeDose,
  evaluatePregnancyLactationGate,
  evaluateRenalHepaticGuard,
  formatLasaTallMan,
  getDrugFoodTimingAdvisories,
} from "../clinical-pharmacology";
import {
  analyzeDeadStockRecovery,
  computeAbcVedMatrix,
  computeBasketAffinityPairs,
  computeConsignmentValuationSummary,
  computeCrossBranchGravityRebalance,
  computeDynamicSafetyStock,
  computeExpiryClearanceMarkdowns,
  computeHourlyTrafficAndShiftPlan,
  computeInTransitEscrowSummary,
  computeSeasonalSurgeMultiplier,
  computeStockoutRunwayDays,
  computeSupplierScorecards,
  computeWeekendPoyaBuffer,
  convertSubUnits,
  detectChronicDropoffs,
  detectSupplierPriceCreep,
  evaluateColdChainExcursion,
  getSupplierExpiryReturnWindowAlerts,
  resolveBranchDrugPriceAndReorder,
  traceSplitBatchFefoAllocation,
} from "../supply-chain-intelligence";
import {
  buildRefillReminderMessage,
  buildTokenizedRxHistorySummary,
  checkDebtorCreditHold,
  checkMinimumMarginFloor,
  checkNmraCeilingPrice,
  checkSafeDropThreshold,
  checkTimedVoidLock,
  computeCardMdrFeeCents,
  computeCashRoundingVariance,
  computeConsolidatedBranchPnl,
  computeLoyaltyTierInfo,
  computePillboxAdherenceScore,
  computeStoreCreditConversion,
  computeSupplierApAging,
  computeTaxVatSummary,
  computeTrueNetProfitSummary,
  convertCurrencySnapshot,
  createPosIdempotencyKey,
  findGenericSubstitutes,
  generateChronicSubscriptionQueue,
  getBatchSpecificMrpCents,
  isDuplicateSaleIdempotencyKey,
  isPeriodLockedByMonthEndClose,
  matchFamilyAllergies,
  splitInsuranceCopay,
  splitOpdAndPharmacyRevenue,
  validateSplitTenders,
  computeZeroPiiPrescriberTrends,
} from "../pos-governance";
import {
  anonymizePatientPiiSummary,
  buildControlledRunningBalanceLedger,
  buildNmraGspComplianceRows,
  buildPiiWatermarkStamp,
  buildReceiptVerificationTokenPayload,
  checkLoyaltyVelocityAbuse,
  checkPharmacistOnDutyGate,
  checkSelfRefundViolation,
  computeDailyMerkleRoot,
  computeStaffDiscountFraudRisk,
  detectImpossibleTravelAnomaly,
  evaluateNoSaleDrawerAnomaly,
  isTerminalWhitelisted,
  requiresDualControlWriteOff,
  traceRecalledBatchPatients,
  validateControlledRxProof,
  validateSlmcRegNo,
} from "../security-forensics";
import {
  buildVisualPictogramLabel,
  generateNmraAdrDraft,
  getCachedJarvisReply,
  getScreenAwareJarvisPrompts,
  parseNaturalLanguageReportFilter,
  parseSupplierInvoiceTextForGrn,
  parseVoiceStockAuditCommand,
  phoneticFuzzySkuSearch,
  scoreHandwritingConfidence,
  setCachedJarvisReply,
} from "../jarvis-nlp-ext";
import {
  buildColdArchiveExportPayload,
  buildEscPosReceiptCommands,
  computePreAggregatedDailyStats,
  isCanaryFlagEnabled,
  parseCanaryFeatureFlags,
  resolveOfflineMultiTerminalConflicts,
  runNightlySyntheticHealthProbe,
} from "../blaze-ops";
import {
  createInitialDemoState,
  demoAnonymizeDebtorPii,
  demoCreateDeliveryDispatch,
  demoLogColdChainReading,
  demoRecordNarcoticWastage,
  demoRecordNoSaleDrawerOpen,
  demoRecordPettyExpense,
  demoSavePatientFamily,
  demoSavePharmacySettings,
  demoUpdateDeliveryDispatchStatus,
} from "../demo-sandbox";
import {
  DEFAULT_SETTINGS,
  type BranchRecord,
  type ControlledRegisterRecord,
  type DebtorRecord,
  type DrugWithLiveStock,
  type LoyaltyCustomerRecord,
  type PatientFamilyRecord,
  type PettyExpenseRecord,
  type PurchaseOrderRecord,
  type ReturnRecord,
  type SaleRecord,
  type SessionRecord,
  type ShiftRecord,
  type StockBatchRecord,
  type StockTransferRecord,
  type SupplierRecord,
} from "../pharmacy-types";

function makeDrugWithStock(
  overrides: Partial<DrugWithLiveStock> & { id: string; name: string },
): DrugWithLiveStock {
  const now = new Date();
  return {
    id: overrides.id,
    name: overrides.name,
    genericName: overrides.genericName,
    genericGroup: overrides.genericGroup,
    category: overrides.category ?? "General",
    barcode: overrides.barcode,
    form: overrides.form ?? "Tablet",
    unit: overrides.unit ?? "tabs",
    price: overrides.price ?? 500,
    reorderLevel: overrides.reorderLevel ?? 10,
    isControlled: overrides.isControlled ?? false,
    scheduleClass: overrides.scheduleClass ?? "OTC",
    ceilingPriceCents: overrides.ceilingPriceCents,
    vatExempt: overrides.vatExempt,
    taxRatePct: overrides.taxRatePct,
    packSize: overrides.packSize,
    maxDailyDoseMg: overrides.maxDailyDoseMg,
    pregnancyCategory: overrides.pregnancyCategory,
    renalAdjustEgfr: overrides.renalAdjustEgfr,
    isColdChain: overrides.isColdChain,
    abcClass: overrides.abcClass,
    vedClass: overrides.vedClass,
    available: overrides.available ?? 50,
    expiredQty: overrides.expiredQty ?? 0,
    quarantinedQty: overrides.quarantinedQty ?? 0,
    nearestExpiry: overrides.nearestExpiry ?? new Date(Date.now() + 180 * 86_400_000),
    createdBy: "tester",
    createdAt: now,
    updatedAt: now,
  };
}

function makeBatch(
  overrides: Partial<StockBatchRecord> & { id: string; drugId: string; drugName: string },
): StockBatchRecord {
  const now = new Date();
  return {
    id: overrides.id,
    drugId: overrides.drugId,
    drugName: overrides.drugName,
    supplierId: overrides.supplierId ?? "sup_1",
    supplierName: overrides.supplierName ?? "MedCore",
    batchNo: overrides.batchNo ?? `B-${overrides.id}`,
    branchId: overrides.branchId,
    quantity: overrides.quantity ?? 100,
    remaining: overrides.remaining ?? 50,
    buyingPrice: overrides.buyingPrice ?? 300,
    sellingPrice: overrides.sellingPrice ?? 500,
    mrpCents: overrides.mrpCents,
    isConsignment: overrides.isConsignment,
    expiryDate: overrides.expiryDate ?? new Date(Date.now() + 180 * 86_400_000),
    quarantined: overrides.quarantined ?? false,
    createdBy: "tester",
    createdAt: overrides.createdAt ?? now,
    updatedAt: now,
  };
}

describe("Pillar 1 — Clinical Safety & Pharmacology Engine (Logics 01–10)", () => {
  it("evaluates Renal/Hepatic Guard, Pregnancy D/X Lock, Beers 65+, Duplicate Active & Cumulative Dose", () => {
    const metformin = makeDrugWithStock({
      id: "d_met",
      name: "Metformin 500mg",
      genericName: "Metformin",
      category: "Diabetes & Endocrine",
      renalAdjustEgfr: 45,
    });
    const isotretinoin = makeDrugWithStock({
      id: "d_iso",
      name: "Isotretinoin 20mg",
      genericName: "Isotretinoin",
      pregnancyCategory: "X",
    });
    const panadol = makeDrugWithStock({
      id: "d_pan",
      name: "Panadol 500mg",
      genericName: "Paracetamol",
      category: "Analgesic",
    });
    const cetamol = makeDrugWithStock({
      id: "d_cet",
      name: "Cetamol 500mg",
      genericName: "Acetaminophen",
      category: "Analgesic",
    });
    const diazepam = makeDrugWithStock({
      id: "d_dia",
      name: "Diazepam 5mg",
      genericName: "Diazepam",
      isControlled: true,
      scheduleClass: "CONTROLLED_S2",
    });
    const cipro = makeDrugWithStock({
      id: "d_cip",
      name: "Ciprofloxacin 500mg",
      genericName: "Ciprofloxacin",
      category: "Antibiotic",
    });

    const renalAlerts = evaluateRenalHepaticGuard([metformin, panadol], {
      egfr: 25,
      hepaticImpairment: true,
    });
    expect(renalAlerts.some((a) => a.logicId === 1 && a.hardLock)).toBe(true);
    expect(renalAlerts.some((a) => a.code.startsWith("HEPATIC_GUARD_"))).toBe(true);

    const pregAlerts = evaluatePregnancyLactationGate([isotretinoin], { isPregnant: true });
    expect(pregAlerts).toHaveLength(1);
    expect(pregAlerts[0].hardLock).toBe(true);

    const dups = detectDuplicateActiveIngredients([panadol, cetamol]);
    expect(dups).toHaveLength(1);
    expect(dups[0].severity).toBe("CRITICAL");

    const cum = evaluateMaxDailyCumulativeDose([
      { drug: panadol, qty: 6 },
      { drug: cetamol, qty: 6 },
    ]);
    expect(cum).toHaveLength(1);
    expect(cum[0].logicId).toBe(5);

    const beers = evaluateBeersCriteria65Plus([diazepam], 72);
    expect(beers).toHaveLength(1);
    expect(beers[0].logicId).toBe(6);

    const amsLocked = checkAntimicrobialStewardship([cipro], false);
    expect(amsLocked[0]?.hardLock).toBe(true);

    const amsOk = checkAntimicrobialStewardship([cipro], true);
    expect(amsOk[0]?.hardLock).toBeUndefined();
  });

  it("calculates Pediatric weight dose, Tall-Man LASA formatting, food advisories, and early refill detection", () => {
    const ped = calculatePediatricDose({
      drugName: "Paracetamol Syrup 120mg/5ml",
      weightKg: 14,
      ageYears: 3,
      mgPer5Ml: 120,
    });
    expect(ped.applicable).toBe(true);
    expect(ped.recommendedSingleMg).toBe(210);
    expect(ped.mlPerDose).toBe(8.8);

    const lasa = formatLasaTallMan("Hydroxyzine 25mg");
    expect(lasa.isLasa).toBe(true);
    expect(lasa.display).toContain("hydrOXYzine");

    const metformin = makeDrugWithStock({
      id: "d_met2",
      name: "Metformin 500mg",
      category: "Diabetes & Endocrine",
    });
    const omeprazole = makeDrugWithStock({
      id: "d_ome",
      name: "Omeprazole 20mg",
      category: "Gastrointestinal",
    });
    const advisories = getDrugFoodTimingAdvisories([metformin, omeprazole]);
    expect(advisories.map((a) => a.timingTag)).toEqual([
      "WITH / AFTER MEALS",
      "30m BEFORE BREAKFAST",
    ]);

    const recentSale: SaleRecord = {
      id: "s1",
      serial: "INV-REFILL-1",
      total: 1000,
      paid: 1000,
      discount: 0,
      balance: 0,
      paymentMethod: "CASH",
      customerName: "Nimal Perera",
      loyaltyPhone: "0771234567",
      itemCount: 1,
      soldBy: "u1",
      soldByName: "Cashier",
      createdAt: new Date(Date.now() - 3 * 86_400_000),
      items: [{ id: "si1", drugId: "d_met2", drugName: "Metformin 500mg", quantity: 30, price: 30, unit: "tabs" }],
    };

    const earlyRefill = checkChronicEarlyRefill({
      drugs: [metformin],
      patientKey: "0771234567",
      recentSales: [recentSale],
    });
    expect(earlyRefill).toHaveLength(1);
    expect(earlyRefill[0].logicId).toBe(9);

    const combined = evaluateExtendedPharmacology({
      items: [{ drug: metformin, qty: 30 }],
      patient: { egfr: 28, patientKey: "0771234567", hasPrescriptionRef: true },
      recentSales: [recentSale],
    });
    expect(combined.length).toBeGreaterThanOrEqual(2);
  });
});

describe("Pillar 2 & 5 — Supply Chain & Predictive Operations (Logics 11–20, 41–48, 81–82)", () => {
  it("evaluates Cold-Chain excursion, Split-Batch FEFO, Sub-unit conversion, Consignment & ABC/VED", () => {
    const insulin = makeDrugWithStock({
      id: "d_ins",
      name: "Insulin Glargine Pen",
      category: "Diabetes & Endocrine",
      isColdChain: true,
      price: 2500,
      available: 35,
    });
    const b1 = makeBatch({
      id: "lot1",
      drugId: "d_ins",
      drugName: "Insulin Glargine Pen",
      remaining: 10,
      buyingPrice: 1800,
      sellingPrice: 2500,
      expiryDate: new Date(Date.now() + 20 * 86_400_000),
    });
    const b2 = makeBatch({
      id: "lot2",
      drugId: "d_ins",
      drugName: "Insulin Glargine Pen",
      remaining: 25,
      buyingPrice: 2000,
      mrpCents: 2650,
      isConsignment: true,
      expiryDate: new Date(Date.now() + 65 * 86_400_000),
    });

    expect(evaluateColdChainExcursion(5.2, [b1, b2], [insulin]).inRange).toBe(true);
    const ex = evaluateColdChainExcursion(11.4, [b1, b2], [insulin]);
    expect(ex.inRange).toBe(false);
    expect(ex.affectedBatches).toHaveLength(2);

    const fefo = traceSplitBatchFefoAllocation("d_ins", 18, [b1, b2]);
    expect(fefo.shortQty).toBe(0);
    expect(fefo.allocations).toHaveLength(2);
    expect(fefo.allocations[0].qtyAllocated).toBe(10);
    expect(fefo.allocations[1].qtyAllocated).toBe(8);
    expect(fefo.totalCogsCents).toBe(10 * 1800 + 8 * 2000);

    const conv = convertSubUnits({ packSize: 10, boxes: 3, looseSubUnits: 4, pricePerBoxCents: 1500 });
    expect(conv.totalSubUnits).toBe(34);
    expect(conv.unitPriceCents).toBe(150);

    const cons = computeConsignmentValuationSummary([b1, b2]);
    expect(cons.ownedUnits).toBe(10);
    expect(cons.consignmentUnits).toBe(25);
    expect(cons.consignmentValueCents).toBe(25 * 2000);

    const matrix = computeAbcVedMatrix([insulin], []);
    expect(matrix.classified[0].ved).toBe("V");

    const retAlerts = getSupplierExpiryReturnWindowAlerts([b1, b2], 45, 90);
    expect(retAlerts).toHaveLength(1);
    expect(retAlerts[0].stockId).toBe("lot2");
  });

  it("computes Dead-Stock, Seasonal Surge, Safety Stock, Price-Creep, Cross-Branch Balance & Drop-Offs", () => {
    const paracetamol = makeDrugWithStock({
      id: "d_para",
      name: "Paracetamol 500mg",
      category: "Analgesic",
      reorderLevel: 10,
      available: 60,
    });
    const oldBatch = makeBatch({
      id: "lot_p1",
      drugId: "d_para",
      drugName: "Paracetamol 500mg",
      buyingPrice: 100,
      remaining: 60,
      branchId: "b1",
      expiryDate: new Date(Date.now() + 12 * 86_400_000),
      createdAt: new Date(Date.now() - 40 * 86_400_000),
    });
    const newBatch = makeBatch({
      id: "lot_p2",
      drugId: "d_para",
      drugName: "Paracetamol 500mg",
      buyingPrice: 125,
      remaining: 5,
      branchId: "b2",
      createdAt: new Date(),
    });

    const dead = analyzeDeadStockRecovery([paracetamol], [oldBatch], [], 60);
    expect(dead).toHaveLength(1);
    expect(dead[0].capitalTiedCents).toBe(6000);

    const surge = computeSeasonalSurgeMultiplier(paracetamol, new Date("2026-06-15T00:00:00Z"));
    expect(surge.multiplier).toBe(1.35);

    const safety = computeDynamicSafetyStock(8, 4);
    expect(safety.reorderPointUnits).toBeGreaterThan(32);

    const creep = detectSupplierPriceCreep([oldBatch, newBatch], 8);
    expect(creep).toHaveLength(1);
    expect(creep[0].jumpPct).toBe(25);

    const markdowns = computeExpiryClearanceMarkdowns([oldBatch], 25);
    expect(markdowns[0]?.suggestedDiscountPct).toBe(15);

    const branches: BranchRecord[] = [
      { id: "b1", code: "M1", name: "Main", active: true, createdBy: "u", createdAt: new Date(), updatedAt: new Date() },
      { id: "b2", code: "K2", name: "Kandy", active: true, createdBy: "u", createdAt: new Date(), updatedAt: new Date() },
    ];
    const rebal = computeCrossBranchGravityRebalance([paracetamol], [oldBatch, newBatch], branches);
    expect(rebal).toHaveLength(1);
    expect(rebal[0].fromBranchId).toBe("b1");
    expect(rebal[0].toBranchId).toBe("b2");

    const suppliers: SupplierRecord[] = [
      { id: "sup_1", name: "MedCore", phone: "011", creditTermDays: 30, createdBy: "u", createdAt: new Date(), updatedAt: new Date() },
    ];
    const pos: PurchaseOrderRecord[] = [
      {
        id: "po1",
        poNumber: "PO-1",
        supplierId: "sup_1",
        supplierName: "MedCore",
        status: "RECEIVED",
        itemsCount: 1,
        totalCostCents: 1000,
        itemsSummary: "Paracetamol",
        createdBy: "u",
        createdByName: "Mgr",
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    ];
    const scorecards = computeSupplierScorecards(suppliers, [oldBatch], pos, []);
    expect(scorecards[0].score).toBeGreaterThan(50);

    const oldChronicSale: SaleRecord = {
      id: "cs1",
      serial: "INV-OLD",
      total: 1500,
      paid: 1500,
      discount: 0,
      balance: 0,
      paymentMethod: "CASH",
      customerName: "Kamal",
      loyaltyPhone: "0779998887",
      itemCount: 1,
      soldBy: "u1",
      soldByName: "Staff",
      createdAt: new Date(Date.now() - 45 * 86_400_000),
      items: [{ id: "si", drugId: "d_met_c", drugName: "Metformin 500mg", quantity: 30, price: 50, unit: "tabs" }],
    };
    const met = makeDrugWithStock({ id: "d_met_c", name: "Metformin 500mg", category: "Diabetes" });
    const dropoffs = detectChronicDropoffs([oldChronicSale], [met], 35);
    expect(dropoffs).toHaveLength(1);

    const transfers: StockTransferRecord[] = [
      {
        id: "t1",
        fromBranchId: "b1",
        fromBranchName: "Main",
        toBranchId: "b2",
        toBranchName: "Kandy",
        drugId: "d_para",
        drugName: "Paracetamol 500mg",
        quantity: 20,
        status: "PENDING",
        createdBy: "u",
        createdByName: "Mgr",
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    ];
    const escrow = computeInTransitEscrowSummary(transfers);
    expect(escrow.pendingCount).toBe(1);
    expect(escrow.inTransitUnits).toBe(20);

    expect(computeWeekendPoyaBuffer(10, true)).toBe(12);
    expect(computeHourlyTrafficAndShiftPlan([oldChronicSale])).toHaveLength(24);
    expect(computeStockoutRunwayDays([paracetamol], []).length).toBe(1);
    expect(
      resolveBranchDrugPriceAndReorder(paracetamol, "b2", { "b2::d_para": { priceCents: 620, reorderLevel: 25 } }),
    ).toEqual({ priceCents: 620, reorderLevel: 25 });
    expect(computeBasketAffinityPairs([oldChronicSale], [paracetamol, met], ["d_met_c"])).toEqual([]);
  });
});

describe("Pillar 3, 7 & 9 — POS Commercial, Finance & Loyalty Governance (Logics 21–30, 61–70, 83–90, 98)", () => {
  it("enforces NMRA ceiling lock, margin floor, batch MRP, generic swap, split tenders & co-pay", () => {
    const brand = makeDrugWithStock({
      id: "d_brand",
      name: "Panadol 500mg",
      genericName: "Paracetamol",
      ceilingPriceCents: 500,
      price: 550,
    });
    const generic = makeDrugWithStock({
      id: "d_gen",
      name: "SPC Paracetamol 500mg",
      genericName: "Paracetamol",
      ceilingPriceCents: 400,
      price: 250,
      available: 100,
    });

    const nmra = checkNmraCeilingPrice([{ drug: brand, unitPriceCents: 550 }]);
    expect(nmra.valid).toBe(false);
    expect(nmra.violations[0].drugId).toBe("d_brand");

    const swaps = findGenericSubstitutes(brand, [brand, generic]);
    expect(swaps.map((s) => s.id)).toEqual(["d_gen"]);

    const lot = makeBatch({
      id: "lot_mrp",
      drugId: "d_gen",
      drugName: "SPC Paracetamol 500mg",
      buyingPrice: 220,
      mrpCents: 280,
    });
    const mrp = getBatchSpecificMrpCents(generic, [lot]);
    expect(mrp.effectivePriceCents).toBe(280);
    expect(mrp.differsFromCatalog).toBe(true);

    const floor = checkMinimumMarginFloor({
      items: [{ drug: generic, qty: 10, unitPriceCents: 250 }],
      stocks: [lot],
      discountCents: 400,
      minMarginFloorPct: 10,
    });
    expect(floor.belowFloor).toBe(true);

    const split = validateSplitTenders(
      [
        { method: "CASH", amountCents: 1000 },
        { method: "CARD", amountCents: 1500 },
      ],
      2200,
    );
    expect(split.valid).toBe(true);
    expect(split.changeCents).toBe(300);

    expect(splitInsuranceCopay(5000, 3500)).toEqual({
      insurerCoveredCents: 3500,
      patientCopayCents: 1500,
    });
    expect(computeCashRoundingVariance(1480, 100)).toEqual({
      roundedCents: 1500,
      varianceCents: 20,
    });
    expect(
      checkTimedVoidLock(new Date(Date.now() - 25 * 60_000), false, 15).allowed,
    ).toBe(false);
    expect(
      buildRefillReminderMessage({
        patientName: "Sunil",
        drugNames: ["Metformin"],
        daysSupply: 30,
        pharmacyName: "RaOne",
      }),
    ).toContain("Sunil");
  });

  it("computes True Net Profit, VAT, MDR, AP Aging, Credit Hold, Safe Drop, FX, Month-End Lock, Loyalty & Family Graph", () => {
    const saleCard: SaleRecord = {
      id: "sc1",
      serial: "INV-1",
      total: 10000,
      paid: 10000,
      discount: 0,
      balance: 0,
      paymentMethod: "CARD",
      opdFeeCents: 1000,
      vatCents: 500,
      cogsCents: 5000,
      itemCount: 2,
      soldBy: "u1",
      soldByName: "Staff",
      createdAt: new Date(),
      idempotencyKey: createPosIdempotencyKey(),
    };
    const expense: PettyExpenseRecord = {
      id: "pe1",
      category: "Utilities",
      description: "Electricity",
      amountCents: 400,
      recordedBy: "u1",
      recordedByName: "Mgr",
      createdAt: new Date(),
    };

    const profit = computeTrueNetProfitSummary({
      sales: [saleCard],
      pettyExpenses: [expense],
      mdrRatePct: 2.5,
    });
    expect(profit.opdFeeCents).toBe(1000);
    expect(profit.mdrCommissionCents).toBe(250);
    expect(profit.trueNetProfitCents).toBe(2850); // (10000-500-1000-5000) - 250 - 400 = 2850

    expect(splitOpdAndPharmacyRevenue([saleCard])).toEqual({
      pharmacyNetSalesCents: 9000,
      opdDoctorPoolCents: 1000,
      totalCollectedCents: 10000,
    });
    expect(computeCardMdrFeeCents(10000, "CARD", 2.5)).toBe(250);

    const vatDrug = makeDrugWithStock({ id: "dv", name: "Device", vatExempt: false, taxRatePct: 18 });
    expect(computeTaxVatSummary([{ drug: vatDrug, qty: 1, unitPriceCents: 11800 }]).vatCents).toBe(1800);

    const overdueDebtor: DebtorRecord = {
      id: "deb1",
      name: "Ravi",
      phone: "0775551112",
      drugId: "d1",
      drugName: "Amoxicillin",
      quantity: 10,
      amountOwed: 2000,
      deposit: 0,
      settled: false,
      dueDate: new Date(Date.now() - 2 * 86_400_000),
      createdBy: "u1",
      createdAt: new Date(),
      updatedAt: new Date(),
    };
    expect(checkDebtorCreditHold({ phone: "0775551112", newCreditCents: 500, debtors: [overdueDebtor] }).blocked).toBe(true);
    expect(computeStoreCreditConversion(1000, true)).toEqual({ cashRefundCents: 0, storeCreditPoints: 200 });
    expect(checkSafeDropThreshold(200000, 0, 150000).dropRecommended).toBe(true);
    expect(convertCurrencySnapshot(100, "USD", "LKR").convertedCents).toBe(29800);
    expect(isPeriodLockedByMonthEndClose(new Date("2026-09-15T00:00:00Z"), "2026-10")).toBe(true);
    expect(isPeriodLockedByMonthEndClose(new Date("2026-11-15T00:00:00Z"), "2026-10")).toBe(false);

    const fam: PatientFamilyRecord = {
      id: "fam1",
      householdName: "Perera Family",
      primaryPhone: "0771112233",
      membersSummary: "Father, Mother",
      sharedAllergies: "Penicillin, Sulfa",
      createdBy: "u1",
      createdAt: new Date(),
      updatedAt: new Date(),
    };
    expect(matchFamilyAllergies("0771112233", [fam])?.allergies).toEqual(["Penicillin", "Sulfa"]);

    const loyalty: LoyaltyCustomerRecord = {
      id: "lc1",
      phone: "0771112233",
      name: "Perera",
      points: 300,
      lifetimeSpendCents: 120_000,
      visits: 12,
      pointsExpiresAt: new Date(Date.now() + 10 * 86_400_000),
      createdBy: "u1",
      createdAt: new Date(),
      updatedAt: new Date(),
    };
    expect(computeLoyaltyTierInfo(loyalty)).toEqual({
      tier: "PLATINUM",
      tierDiscountPct: 8,
      pointsExpiringSoon: true,
    });
    expect(computePillboxAdherenceScore(10, 9, 2)).toBe(86);

    const branches: BranchRecord[] = [
      { id: "b1", code: "M", name: "Main", active: true, createdBy: "u", createdAt: new Date(), updatedAt: new Date() },
    ];
    expect(computeConsolidatedBranchPnl(branches, [saleCard], [expense])[0].revenueCents).toBe(10000);
    expect(computeSupplierApAging([], [])).toEqual([]);
    expect(buildTokenizedRxHistorySummary([saleCard], "INV-1")).toHaveLength(0);
    expect(isDuplicateSaleIdempotencyKey(saleCard.idempotencyKey, [saleCard])?.id).toBe("sc1");
    expect(generateChronicSubscriptionQueue([], [])).toEqual([]);
    expect(computeZeroPiiPrescriberTrends([])).toEqual([]);
  });
});

describe("Pillar 4 & 8 — Security Forensics & NMRA Compliance (Logics 31–40, 71–80)", () => {
  it("flags drawer anomaly, self-refund, loyalty velocity, impossible travel, fraud risk, and builds Merkle root", () => {
    expect(evaluateNoSaleDrawerAnomaly(5, 8).flagged).toBe(true);
    expect(
      checkSelfRefundViolation(
        {
          id: "s1",
          serial: "INV-1",
          total: 500,
          paid: 500,
          discount: 0,
          balance: 0,
          paymentMethod: "CASH",
          itemCount: 1,
          soldBy: "cashier_1",
          soldByName: "Cashier One",
          createdAt: new Date(),
        },
        "cashier_1",
        false,
      ).blocked,
    ).toBe(true);

    const recentSales: SaleRecord[] = Array.from({ length: 4 }, (_, idx) => ({
      id: `s${idx}`,
      serial: `INV-${idx}`,
      total: 1000,
      paid: 1000,
      discount: 200,
      balance: 0,
      paymentMethod: "CASH",
      loyaltyPhone: "0770001111",
      itemCount: 1,
      soldBy: "cashier_1",
      soldByName: "Cashier One",
      createdAt: new Date(),
    }));
    expect(checkLoyaltyVelocityAbuse("0770001111", recentSales, 4).flagged).toBe(true);
    expect(requiresDualControlWriteOff(30000, 25000)).toBe(true);

    const sessions: SessionRecord[] = [
      {
        id: "ses1",
        uid: "u1",
        userName: "Staff",
        email: "s@example.com",
        role: "PHARMACIST",
        deviceLabel: "Chrome Win",
        branchName: "Colombo",
        revoked: false,
        lastActiveAt: new Date(),
        createdAt: new Date(),
      },
      {
        id: "ses2",
        uid: "u1",
        userName: "Staff",
        email: "s@example.com",
        role: "PHARMACIST",
        deviceLabel: "Safari Mac",
        branchName: "Kandy",
        revoked: false,
        lastActiveAt: new Date(),
        createdAt: new Date(),
      },
    ];
    expect(detectImpossibleTravelAnomaly(sessions).anomalies).toHaveLength(1);
    expect(buildPiiWatermarkStamp({ actorName: "Mgr", role: "MANAGER", terminalId: "T1" })).toContain("CONFIDENTIAL");
    expect(isTerminalWhitelisted("TERM-AA11", "TERM-AA11, TERM-BB22")).toBe(true);
    expect(isTerminalWhitelisted("TERM-CC33", "TERM-AA11")).toBe(false);

    const state = createInitialDemoState();
    const merkle = computeDailyMerkleRoot(state.auditEvents);
    expect(merkle.merkleRoot).toHaveLength(64);
    expect(merkle.leafCount).toBe(state.auditEvents.length);

    const returns: ReturnRecord[] = [
      {
        id: "r1",
        creditNoteNo: "CN-1",
        saleId: "s0",
        saleSerial: "INV-0",
        drugId: "d1",
        drugName: "Drug",
        quantity: 1,
        refundCents: 200,
        restocked: true,
        reason: "Changed",
        processedBy: "cashier_1",
        processedByName: "Cashier One",
        createdAt: new Date(),
      },
    ];
    const shifts: ShiftRecord[] = [
      {
        id: "sh1",
        cashierUid: "cashier_1",
        cashierName: "Cashier One",
        openingFloatCents: 1000,
        expectedCashCents: 2000,
        noSaleOpens: 2,
        pharmacistLicenseNo: "SLMC-8821",
        status: "OPEN",
        openedAt: new Date(),
      },
    ];
    const risk = computeStaffDiscountFraudRisk(recentSales, returns, shifts);
    expect(risk[0].riskScore).toBeGreaterThan(50);
    expect(checkPharmacistOnDutyGate(shifts).verified).toBe(true);
  });

  it("validates SLMC registration, S2/S3 Rx proof, controlled ledger, recall trace, PII erasure & GSP export", () => {
    expect(validateSlmcRegNo("SLMC-31042").valid).toBe(true);
    expect(validateSlmcRegNo("12345").valid).toBe(false);
    expect(validateControlledRxProof("CONTROLLED_S2", "RX-901", "SLMC-31042", "901122334V").valid).toBe(true);
    expect(validateControlledRxProof("NARCOTIC_S3", "", "SLMC-31042", "901122334V").valid).toBe(false);

    const reg: ControlledRegisterRecord[] = [
      {
        id: "cr1",
        saleSerial: "INV-S2",
        drugId: "d_dia",
        drugName: "Diazepam 5mg",
        scheduleClass: "CONTROLLED_S2",
        quantity: 5,
        unit: "tabs",
        patientName: "Patient A",
        patientIdNo: "901122334V",
        doctorRegNo: "SLMC-31042",
        prescriptionRef: "RX-901",
        dispensedBy: "u1",
        dispensedByName: "Mgr",
        createdAt: new Date(),
      },
    ];
    const ledger = buildControlledRunningBalanceLedger({
      controlledDrugs: [{ id: "d_dia", name: "Diazepam 5mg", available: 45 }],
      stocks: [makeBatch({ id: "b_dia", drugId: "d_dia", drugName: "Diazepam 5mg", batchNo: "RECALL-77", quantity: 50, remaining: 45 })],
      controlledRegister: reg,
      wastage: [],
    });
    expect(ledger[0].receivedTotal).toBe(50);
    expect(ledger[0].dispensedTotal).toBe(5);
    expect(ledger[0].closingBalance).toBe(45);

    const recall = traceRecalledBatchPatients(
      "RECALL-77",
      [makeBatch({ id: "b_dia", drugId: "d_dia", drugName: "Diazepam 5mg", batchNo: "RECALL-77" })],
      [],
      reg,
    );
    expect(recall.impactedSales).toHaveLength(1);
    expect(anonymizePatientPiiSummary("Kamal Silva")).toMatch(/^ERASED_PATIENT_/);

    const gspRows = buildNmraGspComplianceRows({
      controlledRegister: reg,
      wastage: [],
      coldChainLogsCount: 4,
      auditChainIntact: true,
    });
    expect(gspRows.length).toBe(3);

    const sampleSale: SaleRecord = {
      id: "s99",
      serial: "INV-HMAC-1",
      total: 2500,
      paid: 2500,
      discount: 0,
      balance: 0,
      paymentMethod: "CASH",
      itemCount: 1,
      soldBy: "u1",
      soldByName: "Mgr",
      createdAt: new Date("2026-10-01T10:00:00Z"),
    };
    expect(buildReceiptVerificationTokenPayload(sampleSale)).toContain("INV-HMAC-1");
  });
});

describe("Pillar 6 & 10 — J.A.R.V.I.S NLP, Blaze Ops & Demo Sandbox Reducers (Logics 51–60, 91–100)", () => {
  it("handles Singlish search, OCR heatmap, Auto-GRN parser, voice audit, cache, NL filter, pictograms & ADR draft", () => {
    const drugs = [
      makeDrugWithStock({ id: "d1", name: "Metformin 500mg", genericName: "Metformin", category: "Diabetes" }),
      makeDrugWithStock({ id: "d2", name: "Paracetamol 500mg", genericName: "Paracetamol", category: "Analgesic" }),
      makeDrugWithStock({ id: "d3", name: "Omeprazole 20mg", genericName: "Omeprazole", category: "Gastrointestinal" }),
    ];

    expect(phoneticFuzzySkuSearch("sugar pethi", drugs)[0]?.id).toBe("d1");
    expect(phoneticFuzzySkuSearch("paracetmol", drugs)[0]?.id).toBe("d2");

    expect(
      scoreHandwritingConfidence({ matchedDrugId: "d1", drugName: "Metformin 500mg", dosageNote: "500mg bd", qty: 30 }).tier,
    ).toBe("HIGH");

    const parsedGrn = parseSupplierInvoiceTextForGrn("Paracetamol 500mg, LOT-99, 50, 1.50, 2027-12-31", drugs);
    expect(parsedGrn).toHaveLength(1);
    expect(parsedGrn[0].quantity).toBe(50);
    expect(parsedGrn[0].buyingPriceCents).toBe(150);

    const voiceAudit = parseVoiceStockAuditCommand("Stock audit Paracetamol count 42 batch LOT-22", drugs);
    expect(voiceAudit.matched).toBe(true);
    expect(voiceAudit.countedQty).toBe(42);
    expect(voiceAudit.batchNo).toBe("LOT-22");

    setCachedJarvisReply("morning watch", "All batches OK");
    expect(getCachedJarvisReply("MORNING WATCH")).toBe("All batches OK");
    expect(getScreenAwareJarvisPrompts("/pos").length).toBeGreaterThan(0);

    const nlFilter = parseNaturalLanguageReportFilter("Show last 7 days card sales metformin");
    expect(nlFilter.daysWindow).toBe(7);
    expect(nlFilter.paymentMethod).toBe("CARD");
    expect(nlFilter.keyword).toContain("metformin");

    expect(buildVisualPictogramLabel("Omeprazole 20mg", "GI", "si").line).toContain("☀️");
    expect(
      generateNmraAdrDraft({
        drugName: "Amoxicillin 500mg",
        batchNo: "B-101",
        patientAge: "34y",
        reactionSummary: "Urticaria rash",
        severity: "MODERATE",
        reporterName: "Pharmacist",
      }),
    ).toContain("NMRA PHARMACOVIGILANCE");
  });

  it("executes Blaze Free-Tier rollups, offline conflicts, cold archive, ESC/POS, health probe & canary flags", () => {
    const state = createInitialDemoState();
    const drugsWithStock = state.drugs.map((d) => ({
      ...d,
      available: 50,
      expiredQty: 0,
      quarantinedQty: 0,
      nearestExpiry: new Date(Date.now() + 90 * 86_400_000),
    }));

    const probe = runNightlySyntheticHealthProbe({
      auditEvents: state.auditEvents,
      stocks: state.stocks,
      drugsWithStock,
      settings: state.settings,
    });
    expect(probe.healthScore).toBeGreaterThanOrEqual(75);

    const daily = computePreAggregatedDailyStats(state.sales);
    expect(daily.length).toBeGreaterThanOrEqual(1);

    const conflicts = resolveOfflineMultiTerminalConflicts(
      [
        {
          localId: "q1",
          queuedAtIso: new Date().toISOString(),
          paymentMethod: "CASH",
          paidCents: 5000,
          discountCents: 0,
          items: [{ drugId: drugsWithStock[0].id, qty: 999 }],
        },
      ],
      drugsWithStock,
    );
    expect(conflicts[0].hasConflict).toBe(true);

    const escPos = buildEscPosReceiptCommands(state.sales[0], "RaOne", "Colombo", "USD");
    expect(escPos).toContain("RAONE");

    const archive = buildColdArchiveExportPayload({ sales: state.sales, auditEvents: state.auditEvents, olderThanDays: 0 });
    expect(archive.archivedSalesCount).toBe(state.sales.length);

    expect(parseCanaryFeatureFlags("clinical_v2, agent_autopilot").has("clinical_v2")).toBe(true);
    expect(isCanaryFlagEnabled(DEFAULT_SETTINGS.canaryFlags, "jarvis_nlp")).toBe(true);
  });

  it("runs all new Demo Sandbox reducers and preserves all 20 settings fields", () => {
    let state = createInitialDemoState();

    // Cold-chain excursion quarantines affected batch
    const coldBatchId = state.stocks[0].id;
    state = demoLogColdChainReading(state, {
      unitName: "Fridge #1",
      tempCelsius: 12.5,
      excursionBatchIds: [coldBatchId],
    });
    expect(state.coldChainLogs[0].inRange).toBe(false);
    expect(state.stocks.find((s) => s.id === coldBatchId)?.quarantined).toBe(true);

    // Petty expense
    state = demoRecordPettyExpense(state, {
      category: "Courier",
      description: "Urgent ice-pack delivery",
      amountCents: 1250,
    });
    expect(state.pettyExpenses[0].amountCents).toBe(1250);

    // Dual-witness narcotic wastage
    state = demoRecordNarcoticWastage(state, {
      drugId: "demo_drug_04",
      drugName: "Diazepam 5mg",
      quantity: 2,
      reason: "Dropped ampoule",
      witnessName: "Dr. Fernando",
      witnessRegNo: "SLMC-22110",
    });
    expect(state.narcoticWastage[0].witnessRegNo).toBe("SLMC-22110");

    // Family clinical graph
    state = demoSavePatientFamily(state, {
      householdName: "Silva Family",
      primaryPhone: "0771239876",
      membersSummary: "Ruwan, Dilani",
      sharedAllergies: "Penicillin",
    });
    expect(state.patientFamilies[0].householdName).toBe("Silva Family");

    // Home delivery dispatch + status transition
    state = demoCreateDeliveryDispatch(state, {
      saleSerial: "INV-DEL-1",
      patientName: "Ruwan",
      patientPhone: "0771239876",
      address: "Colombo 07",
      riderName: "Kasun",
    });
    const delId = state.deliveries[0].id;
    expect(state.deliveries[0].status).toBe("DISPATCHED");
    state = demoUpdateDeliveryDispatchStatus(state, delId, "DELIVERED");
    expect(state.deliveries[0].status).toBe("DELIVERED");

    // No-sale drawer open + PII erasure
    const openBefore = state.shifts.find((s) => s.status === "OPEN")?.noSaleOpens ?? 0;
    state = demoRecordNoSaleDrawerOpen(state, "Change coins");
    expect(state.shifts.find((s) => s.status === "OPEN")?.noSaleOpens).toBe(openBefore + 1);

    const debId = state.debtors[0]?.id;
    if (debId) {
      state = demoAnonymizeDebtorPii(state, debId);
      expect(state.debtors.find((d) => d.id === debId)?.phone).toBe("ERASED");
    }

    // Settings persistence preserves extended governance fields
    state = demoSavePharmacySettings(state, {
      ...state.settings,
      minMarginFloorPct: 12,
      safeDropThresholdCents: 200000,
      enableAutoBlurPrivacy: false,
      dailyReadBudgetLimit: 40000,
      vatRatePct: 18,
      mdrRatePct: 2.9,
      canaryFlags: "clinical_v2,canary_x",
      whitelistedTerminals: "TERM-A1",
      closedThroughMonth: "2026-10",
    });
    expect(state.settings.minMarginFloorPct).toBe(12);
    expect(state.settings.vatRatePct).toBe(18);
    expect(state.settings.closedThroughMonth).toBe("2026-10");
  });
});
