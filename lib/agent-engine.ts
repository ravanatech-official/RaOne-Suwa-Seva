import { runNightlySyntheticHealthProbe } from "./blaze-ops";
import { verifyAuditChain } from "./crypto-audit";
import { evaluateClinicalSafety } from "./clinical-safety";
import { detectPromptInjectionAttempt, type SanitizedTelemetryDigest } from "./ai-sanitizer";
import {
  buildComplexRegimenSchedule,
  evaluateMultiSymptomTriage,
} from "./jarvis-clinical-skills";
import {
  answerExecutiveFinancialQuestion,
  computeBonusEffectiveCost,
  computeDailySmartCycleCountList,
  detectMarketShortageSignals,
  predictColdChainDriftRisk,
  project30DayCashFlowRunway,
} from "./jarvis-ops-finance-skills";
import {
  calculatePrescriptionSigQuantity,
  expandPharmacySigAbbreviations,
  formatElderlyLargePrintGuide,
  parseVoiceStockAuditCommand,
  parseVoiceStockIntakeCommand,
  phoneticFuzzySkuSearch,
} from "./jarvis-nlp-ext";
import { computeTrueNetProfitSummary } from "./pos-governance";
import {
  buildWeeklyThreatDigest,
  computeDailyMerkleRoot,
  traceRecalledBatchPatients,
} from "./security-forensics";
import {
  analyzeDeadStockRecovery,
  detectChronicDropoffs,
  detectSupplierPriceCreep,
} from "./supply-chain-intelligence";
import {
  type AiLanguage,
  type AiProposalType,
  type AuditEventRecord,
  type BranchRecord,
  type ColdChainLogRecord,
  type ControlledRegisterRecord,
  type DebtorRecord,
  DEFAULT_SETTINGS,
  type DrugWithLiveStock,
  type PettyExpenseRecord,
  type PharmacySettings,
  type PurchaseOrderItem,
  type PurchaseOrderRecord,
  type ReturnRecord,
  type SaleRecord,
  type SessionRecord,
  type ShiftRecord,
  type StockBatchRecord,
  type SupplierRecord,
} from "./pharmacy-types";

export interface GeneratedProposalDraft {
  proposalKey: string;
  type: AiProposalType;
  severity: "INFO" | "WARNING" | "CRITICAL";
  title: string;
  summary: string;
  recommendedAction: string;
  payloadJson: string;
}

export interface AgentScanInput {
  settings: PharmacySettings;
  drugsWithStock: DrugWithLiveStock[];
  stocks: StockBatchRecord[];
  suppliers: SupplierRecord[];
  sales: SaleRecord[];
  debtors: DebtorRecord[];
  purchaseOrders: PurchaseOrderRecord[];
  returns: ReturnRecord[];
  shifts: ShiftRecord[];
  branches: BranchRecord[];
  auditEvents: AuditEventRecord[];
  existingPendingKeys?: Set<string>;
}

export interface AgentScanResult {
  digest: SanitizedTelemetryDigest;
  proposals: GeneratedProposalDraft[];
}

export type LocalJarvisIntent =
  | "ADD_TO_CART"
  | "NAVIGATE"
  | "REORDER_ADVICE"
  | "EXPIRY_CHECK"
  | "BRIEFING"
  | "CLINICAL_EXPLAIN"
  | "COUNSELING"
  | "TRIAGE"
  | "REGIMEN"
  | "FINANCIAL_QA"
  | "SIG_CALC"
  | "EOD_READINESS"
  | "HEALTH_PROBE"
  | "SECURITY_AUDIT"
  | "COLD_CHAIN"
  | "STOCK_INTELLIGENCE"
  | "STAFF_QUIZ"
  | "BONUS_MATH"
  | "BLOCKED_SECURITY"
  | "GENERAL";

export interface LocalJarvisResponse {
  intent: LocalJarvisIntent;
  replyText: string;
  referencedDrugId?: string;
  navigatePath?: string;
  addToCartItems?: { drugId: string; drugName: string; qty: number; unit: string }[];
  suggestedActions?: { label: string; href?: string; actionType?: "ADD_TO_CART" }[];
}

const ROUTE_KEYWORDS: { pattern: RegExp; href: string; label: string }[] = [
  { pattern: /\b(pos|point of sale|cashier|billing|sell|dispense)\b/i, href: "/pos", label: "Open POS Terminal" },
  { pattern: /\b(stock|fefo|batch|expiry|expir)\b/i, href: "/stock", label: "Open Stock & FEFO" },
  { pattern: /\b(order|purchase|po|grn|reorder)\b/i, href: "/orders", label: "Open Purchase Orders" },
  { pattern: /\b(drug|catalog|medicine|formulary)\b/i, href: "/drugs", label: "Open Drugs Catalog" },
  { pattern: /\b(supplier|vendor)\b/i, href: "/suppliers", label: "Open Suppliers" },
  { pattern: /\b(debtor|credit|unpaid)\b/i, href: "/debtors", label: "Open Debtors" },
  { pattern: /\b(report|revenue|analytics|profit)\b/i, href: "/reports", label: "Open Reports" },
  { pattern: /\b(return|narcotic|nmra|credit note)\b/i, href: "/compliance", label: "Open Returns & Narcotics" },
  { pattern: /\b(shift|branch|transfer)\b/i, href: "/operations", label: "Open Shifts & Branches" },
  { pattern: /\b(audit|log|hash|tamper)\b/i, href: "/audit", label: "Open Audit Trail" },
  { pattern: /\b(setting|pin|totp|2fa|webhook)\b/i, href: "/settings", label: "Open Settings" },
  { pattern: /\b(agent|assistant|jarvis|briefing)\b/i, href: "/assistant", label: "Open AI Agent Hub" },
];

export function runAutonomousPharmacyScan(input: AgentScanInput): AgentScanResult {
  const nowMs = Date.now();
  const startOfToday = new Date(nowMs);
  startOfToday.setHours(0, 0, 0, 0);
  const thirtyDaysAgoMs = nowMs - 30 * 86_400_000;
  const expiryWindowMs = nowMs + (input.settings.expiryAlertDays || 30) * 86_400_000;
  const urgentExpiryMs = nowMs + 14 * 86_400_000;

  let todayRevenueCents = 0;
  let todaySalesCount = 0;
  let rolling30DayRevenueCents = 0;
  let rolling30DaySalesCount = 0;
  let highDiscountSalesCount = 0;

  const soldQtyByDrug = new Map<string, number>();

  for (const sale of input.sales) {
    const ms = sale.createdAt.getTime();
    if (ms >= startOfToday.getTime()) {
      todayRevenueCents += sale.total;
      todaySalesCount += 1;
    }
    if (ms >= thirtyDaysAgoMs) {
      rolling30DayRevenueCents += sale.total;
      rolling30DaySalesCount += 1;
      for (const item of sale.items ?? []) {
        soldQtyByDrug.set(
          item.drugId,
          (soldQtyByDrug.get(item.drugId) ?? 0) + item.quantity,
        );
      }
    }
    if (sale.total > 0 && sale.discount / sale.total > 0.15) {
      highDiscountSalesCount += 1;
    }
  }

  const outOfStockDrugs = input.drugsWithStock.filter((d) => d.available <= 0);
  const lowStockDrugs = input.drugsWithStock.filter(
    (d) =>
      d.available > 0 &&
      d.available <= (d.reorderLevel || input.settings.lowStockThreshold || 10),
  );

  const activeBatches = input.stocks.filter((s) => !s.quarantined && s.remaining > 0);
  const expiringBatches = activeBatches.filter(
    (s) => s.expiryDate.getTime() > nowMs && s.expiryDate.getTime() <= expiryWindowMs,
  );
  const expiredBatches = activeBatches.filter((s) => s.expiryDate.getTime() <= nowMs);

  const openDebtors = input.debtors.filter((d) => !d.settled);
  const outstandingDebtCents = openDebtors.reduce(
    (sum, d) => sum + Math.max(0, d.amountOwed - d.deposit),
    0,
  );

  const shiftVariances = input.shifts.filter(
    (sh) => typeof sh.varianceCents === "number" && Math.abs(sh.varianceCents) >= 500,
  );

  const chainCheck = verifyAuditChain(input.auditEvents);
  const proposals: GeneratedProposalDraft[] = [];
  const skipKeys = input.existingPendingKeys ?? new Set<string>();

  // 1. Smart Demand Forecasting & PO Draft Proposals (grouped by supplier or first supplier)
  const existingOpenPoDrugText = input.purchaseOrders
    .filter((po) => po.status === "DRAFT" || po.status === "ORDERED")
    .map((po) => po.itemsSummary.toLowerCase())
    .join(" ");

  const primarySupplierByDrug = new Map<string, { supplierId: string; supplierName: string; unitCost: number }>();
  for (const batch of input.stocks) {
    if (!primarySupplierByDrug.has(batch.drugId)) {
      primarySupplierByDrug.set(batch.drugId, {
        supplierId: batch.supplierId,
        supplierName: batch.supplierName,
        unitCost: batch.buyingPrice,
      });
    }
  }
  const fallbackSupplier = input.suppliers[0];

  const poGroups = new Map<
    string,
    { supplierId: string; supplierName: string; items: PurchaseOrderItem[]; critical: boolean }
  >();

  for (const drug of [...outOfStockDrugs, ...lowStockDrugs]) {
    if (existingOpenPoDrugText.includes(drug.name.toLowerCase())) {
      continue; // Already ordered or in draft PO
    }
    const sold30d = soldQtyByDrug.get(drug.id) ?? 0;
    const dailyVelocity = Math.max(1, Math.ceil(sold30d / 30));
    const targetStock = Math.max((drug.reorderLevel || 20) * 3, dailyVelocity * 21);
    const neededQty = Math.max(10, targetStock - drug.available);

    const supInfo = primarySupplierByDrug.get(drug.id) ??
      (fallbackSupplier
        ? {
            supplierId: fallbackSupplier.id,
            supplierName: fallbackSupplier.name,
            unitCost: Math.max(1, Math.round(drug.price * 0.65)),
          }
        : null);

    if (!supInfo) continue;

    const existingGroup = poGroups.get(supInfo.supplierId) ?? {
      supplierId: supInfo.supplierId,
      supplierName: supInfo.supplierName,
      items: [],
      critical: false,
    };
    existingGroup.items.push({
      drugId: drug.id,
      drugName: drug.name,
      unit: drug.unit,
      orderedQty: neededQty,
      unitCostCents: supInfo.unitCost,
    });
    if (drug.available <= 0) existingGroup.critical = true;
    poGroups.set(supInfo.supplierId, existingGroup);
  }

  const cashflowProjection = project30DayCashFlowRunway({
    sales: input.sales,
    purchaseOrders: input.purchaseOrders,
    pettyExpenses: [],
  });

  for (const group of poGroups.values()) {
    const key = `po_${group.supplierId}_${group.items.map((i) => i.drugId).sort().join("_").slice(0, 48)}`;
    if (skipKeys.has(key)) continue;
    const totalCostCents = group.items.reduce(
      (sum, item) => sum + item.orderedQty * item.unitCostCents,
      0,
    );
    const totalUnits = group.items.reduce((sum, item) => sum + item.orderedQty, 0);
    // Skill 142: Multi-Agent PO x Finance Cross-Check
    const withinRunway =
      cashflowProjection.projectedNetCashflowCents <= 0 ||
      totalCostCents <= Math.max(25_000, cashflowProjection.projected30dInflowCents * 0.45);
    const financeNote = withinRunway
      ? `Finance Agent Cross-Check: PASS (PO ${input.settings.currency} ${(totalCostCents / 100).toFixed(2)} fits 30d cashflow ${cashflowProjection.status}).`
      : `Finance Agent Cross-Check: ADVISORY — Split PO or use supplier credit (exceeds 45% monthly inflow).`;

    proposals.push({
      proposalKey: key,
      type: "PO_DRAFT",
      severity: group.critical ? "CRITICAL" : "WARNING",
      title: `Smart Restock Draft PO · ${group.supplierName}`,
      summary: `${group.items.length} SKU(s) including ${group.items
        .slice(0, 3)
        .map((i) => i.drugName)
        .join(", ")} are below safety stock (${totalUnits} total units forecasted). ${financeNote}`,
      recommendedAction: withinRunway
        ? "Approve to create Draft Purchase Order"
        : "Review Finance split recommendation before creating Draft PO",
      payloadJson: JSON.stringify({
        supplierId: group.supplierId,
        supplierName: group.supplierName,
        totalCostCents,
        financeCrossCheck: { status: withinRunway ? "PASS" : "ADVISORY", cashflowStatus: cashflowProjection.status },
        items: group.items,
      }),
    });
  }

  // 2. FEFO Near-Expiry Rescue & Multi-Branch Rebalancing
  const secondaryBranch = input.branches.find((b) => b.active && b.id !== "branch_main");
  for (const batch of expiringBatches.slice(0, 6)) {
    const daysLeft = Math.max(1, Math.ceil((batch.expiryDate.getTime() - nowMs) / 86_400_000));
    const isUrgent = batch.expiryDate.getTime() <= urgentExpiryMs;
    const suggestedTransferBranch =
      secondaryBranch && batch.branchId !== secondaryBranch.id ? secondaryBranch : null;

    if (suggestedTransferBranch && batch.remaining >= 20) {
      const qtyToTransfer = Math.max(10, Math.floor(batch.remaining / 2));
      const key = `transfer_${batch.id}_${suggestedTransferBranch.id}`;
      if (!skipKeys.has(key)) {
        proposals.push({
          proposalKey: key,
          type: "BRANCH_TRANSFER",
          severity: isUrgent ? "CRITICAL" : "WARNING",
          title: `Transfer Expiring ${batch.drugName} (${daysLeft}d left)`,
          summary: `Batch ${batch.batchNo || batch.id} has ${batch.remaining} units expiring in ${daysLeft} day(s). Rebalance ${qtyToTransfer} units to ${suggestedTransferBranch.name} to prevent expiry write-off.`,
          recommendedAction: `Approve transfer of ${qtyToTransfer} units to ${suggestedTransferBranch.code}`,
          payloadJson: JSON.stringify({
            fromBranchId: batch.branchId || "branch_main",
            toBranchId: suggestedTransferBranch.id,
            toBranchName: suggestedTransferBranch.name,
            drugId: batch.drugId,
            drugName: batch.drugName,
            quantity: qtyToTransfer,
            daysLeft,
          }),
        });
      }
    } else {
      const clearanceDiscountPct = Math.min(input.settings.maxDiscountPct ?? 25, isUrgent ? 20 : 10);
      const key = `expiry_${batch.id}`;
      if (!skipKeys.has(key)) {
        proposals.push({
          proposalKey: key,
          type: "EXPIRY_RESCUE",
          severity: isUrgent ? "CRITICAL" : "WARNING",
          title: `Near-Expiry Action · ${batch.drugName} (${daysLeft}d)`,
          summary: `Batch ${batch.batchNo || batch.id} (${batch.remaining} units) expires in ${daysLeft} day(s). Recommend FEFO priority clearance up to ${clearanceDiscountPct}% discount or supplier return.`,
          recommendedAction: "Acknowledge & schedule FEFO priority promotion",
          payloadJson: JSON.stringify({
            stockId: batch.id,
            drugId: batch.drugId,
            drugName: batch.drugName,
            remaining: batch.remaining,
            daysLeft,
            suggestedDiscountPct: clearanceDiscountPct,
          }),
        });
      }
    }
  }

  // 3. Shrinkage, Variance & Security Anomaly Sentinel
  if (!chainCheck.intact) {
    const key = "anomaly_audit_chain_break";
    if (!skipKeys.has(key)) {
      proposals.push({
        proposalKey: key,
        type: "ANOMALY_ALERT",
        severity: "CRITICAL",
        title: "Cryptographic Audit Chain Integrity Break",
        summary: `SHA-256 verification flagged an unexpected hash link in auditEvents (${chainCheck.validLinks} valid link(s) checked, ${chainCheck.brokenIds.length} broken). Immediate manager investigation recommended.`,
        recommendedAction: "Inspect /audit timeline and export forensic ledger",
        payloadJson: JSON.stringify({
          validLinks: chainCheck.validLinks,
          brokenCount: chainCheck.brokenIds.length,
        }),
      });
    }
  }

  if (shiftVariances.length > 0) {
    const latestVar = shiftVariances[0];
    const key = `anomaly_shift_${latestVar.id}`;
    if (!skipKeys.has(key)) {
      proposals.push({
        proposalKey: key,
        type: "ANOMALY_ALERT",
        severity: "WARNING",
        title: `Cashier Shift Variance · ${latestVar.cashierName}`,
        summary: `Shift drawer variance of ${Math.abs((latestVar.varianceCents ?? 0) / 100).toFixed(2)} ${input.settings.currency} detected on ${latestVar.cashierName}'s shift.`,
        recommendedAction: "Review drawer count in Shifts & Branches",
        payloadJson: JSON.stringify({
          shiftId: latestVar.id,
          varianceCents: latestVar.varianceCents,
        }),
      });
    }
  }

  if (highDiscountSalesCount > 0 || input.returns.length >= 3) {
    const key = `anomaly_shrinkage_${new Date().toISOString().slice(0, 10)}`;
    if (!skipKeys.has(key)) {
      proposals.push({
        proposalKey: key,
        type: "ANOMALY_ALERT",
        severity: "INFO",
        title: "Margin & Return Velocity Sentinel",
        summary: `Detected ${highDiscountSalesCount} sale(s) with >15% discount and ${input.returns.length} recorded customer return credit notes.`,
        recommendedAction: "Audit discount overrides and returns ledger",
        payloadJson: JSON.stringify({
          highDiscountSalesCount,
          returnsCount: input.returns.length,
        }),
      });
    }
  }

  // 4. Supplier Price-Creep Sentinel (>= 8% cost spike)
  const priceCreeps = detectSupplierPriceCreep(input.stocks, 8);
  if (priceCreeps.length > 0) {
    const topCreep = priceCreeps[0];
    const key = `anomaly_price_creep_${topCreep.drugId}`;
    if (!skipKeys.has(key)) {
      proposals.push({
        proposalKey: key,
        type: "ANOMALY_ALERT",
        severity: "WARNING",
        title: `Supplier Price-Creep Alert · ${topCreep.drugName} (+${topCreep.jumpPct}%)`,
        summary: `${topCreep.supplierName} batch cost rose +${topCreep.jumpPct}% compared to historical baseline. Review selling price margin floor before next PO.`,
        recommendedAction: "Inspect supplier pricing & margin floor in Reports",
        payloadJson: JSON.stringify(topCreep),
      });
    }
  }

  // 5. Chronic Patient Drop-Off Sentinel (> 35 days overdue refill)
  const dropOffs = detectChronicDropoffs(input.sales, input.drugsWithStock, 35);
  if (dropOffs.length > 0) {
    const first = dropOffs[0];
    const key = `dropoff_${new Date().toISOString().slice(0, 10)}`;
    if (!skipKeys.has(key)) {
      proposals.push({
        proposalKey: key,
        type: "MORNING_BRIEFING",
        severity: "INFO",
        title: `Chronic Refill Drop-Off Sentinel (${dropOffs.length} patient(s))`,
        summary: `${first.patientKey} is ${first.daysSinceLastFill}d overdue for ${first.drugName}. Send a gentle WhatsApp refill reminder from Patient Care.`,
        recommendedAction: "Open Compliance & Patient Care to follow up",
        payloadJson: JSON.stringify({ count: dropOffs.length, sample: first }),
      });
    }
  }

  const digest: SanitizedTelemetryDigest = {
    branchName: input.settings.branchName,
    currency: input.settings.currency,
    totalSkus: input.drugsWithStock.length,
    outOfStockCount: outOfStockDrugs.length,
    lowStockCount: lowStockDrugs.length,
    expiringBatchCount: expiringBatches.length,
    expiredBatchCount: expiredBatches.length,
    todayRevenueCents,
    todaySalesCount,
    rolling30DaySalesCount,
    rolling30DayRevenueCents,
    outstandingDebtorsCount: openDebtors.length,
    outstandingDebtCents,
    auditChainIntact: chainCheck.intact,
    shiftVarianceCount: shiftVariances.length,
    highDiscountSalesCount,
    topProposals: proposals.slice(0, 8).map((p) => ({
      proposalKey: p.proposalKey,
      type: p.type,
      severity: p.severity,
      title: p.title,
      summary: p.summary,
      recommendedAction: p.recommendedAction,
    })),
  };

  return { digest, proposals };
}

export function buildDeterministicBriefingText(
  digest: SanitizedTelemetryDigest,
  language: AiLanguage,
): string {
  const todayRev = (digest.todayRevenueCents / 100).toFixed(2);
  if (language === "si") {
    return [
      `සුබ උදෑසනක්! ${digest.branchName} ස්වයංක්‍රීය සාරාංශය:`,
      `• අද විකුණුම්: ${digest.todaySalesCount} (${digest.currency} ${todayRev})`,
      `• තොග අවසන් (Out of Stock): ${digest.outOfStockCount} | අඩු තොග: ${digest.lowStockCount}`,
      `• කල් ඉකුත් වීමට ආසන්න batches: ${digest.expiringBatchCount} (දැනටමත් expire: ${digest.expiredBatchCount})`,
      `• ආරක්ෂක SHA-256 Audit Chain: ${digest.auditChainIntact ? "100% සුරක්ෂිතයි" : "පරීක්ෂාව අවශ්‍යයි"}`,
      digest.topProposals.length > 0
        ? `• අනුමැතිය බලාපොරොත්තු වන යෝජනා: ${digest.topProposals.length}ක් ඇත.`
        : "• අද හදිසි යෝජනා කිසිවක් නොමැත.",
    ].join("\n");
  }
  if (language === "ta") {
    return [
      `காலை வணக்கம்! ${digest.branchName} தானியங்கி சுருக்கம்:`,
      `• இன்றைய விற்பனை: ${digest.todaySalesCount} (${digest.currency} ${todayRev})`,
      `• கையிருப்பு இல்லை: ${digest.outOfStockCount} | குறைந்த கையிருப்பு: ${digest.lowStockCount}`,
      `• காலாவதியாகும் தொகுதிகள்: ${digest.expiringBatchCount} (காலாவதியானது: ${digest.expiredBatchCount})`,
      `• SHA-256 தணிக்கை சங்கிலி: ${digest.auditChainIntact ? "பாதுகாப்பானது" : "சரிபார்ப்பு தேவை"}`,
    ].join("\n");
  }
  return [
    `Morning Watch · ${digest.branchName}:`,
    `• Today's POS: ${digest.todaySalesCount} sale(s) totaling ${digest.currency} ${todayRev}.`,
    `• Inventory health: ${digest.outOfStockCount} out-of-stock SKUs, ${digest.lowStockCount} low-stock alerts, ${digest.expiringBatchCount} expiring batch(es).`,
    `• Security & Compliance: SHA-256 Audit Chain is ${digest.auditChainIntact ? "INTACT" : "FLAGGED FOR REVIEW"}; ${digest.shiftVarianceCount} shift variance(s).`,
    digest.topProposals.length > 0
      ? `• Autonomous Agent prepared ${digest.topProposals.length} Pending Approval card(s) ready for review.`
      : "• All stock and operational metrics are within healthy thresholds.",
  ].join("\n");
}

export function buildDeterministicCounseling(
  drugs: DrugWithLiveStock[],
  allergies: string[],
  language: AiLanguage,
): string {
  if (drugs.length === 0) {
    if (language === "si") return "රෝගියාට උපදෙස් ලබා දීමට බෙහෙත් 1ක් හෝ ඊට වැඩි ගණනක් තෝරන්න.";
    if (language === "ta") return "நோயாளி ஆலோசனைக்கு குறைந்தது ஒரு மருந்தையாவது தேர்ந்தெடுக்கவும்.";
    return "Select or add at least one medicine to generate trilingual patient counseling.";
  }

  const alerts = evaluateClinicalSafety(drugs, allergies);
  const lines = drugs.map((d) => {
    const isAntibiotic = (d.category || "").toLowerCase().includes("antibiotic");
    const isAnalgesic = (d.category || "").toLowerCase().includes("analgesic");
    if (language === "si") {
      if (isAntibiotic) {
        return `• ${d.name}: වෛද්‍ය උපදෙස් අනුව නියමිත දින ගණන සම්පූර්ණ වන තෙක් නොකඩවා ගන්න (අතරමගදී නවත්වන්න එපා). ආහාරයෙන් පසු වතුර වීදුරුවක් සමඟ බොන්න.`;
      }
      if (isAnalgesic) {
        return `• ${d.name}: වේදනාව හෝ උණ ඇති විට ආහාරයෙන් පසු නියමිත මාත්‍රාව පමණක් ගන්න. දිනකට උපරිම සීමාව ඉක්මවන්න එපා.`;
      }
      return `• ${d.name}: වෛද්‍ය නිර්දේශය අනුව නියමිත වේලාවට ගන්න. අතුරු ආබාධ ඇති වුවහොත් වහාම වෛද්‍යවරයා හෝ ඖෂධවේදියා හමුවන්න.`;
    }
    if (language === "ta") {
      if (isAntibiotic) {
        return `• ${d.name}: மருத்துவர் பரிந்துரைத்த முழு கால அளவையும் தவறாமல் எடுத்துக்கொள்ளவும். உணவுக்குப் பின் தண்ணீருடன் உட்கொள்ளவும்.`;
      }
      return `• ${d.name}: மருத்துவரின் அறிவுறுத்தலின்படி சரியான நேரத்தில் எடுத்துக்கொள்ளவும். பக்கவிளைவுகள் ஏற்பட்டால் மருத்துவரை அணுகவும்.`;
    }
    if (isAntibiotic) {
      return `• ${d.name}: Complete the full prescribed antibiotic course even if symptoms improve early. Take with a full glass of water as directed.`;
    }
    if (isAnalgesic) {
      return `• ${d.name}: Take after food at the prescribed interval. Do not exceed the maximum daily dose or combine duplicate active ingredients.`;
    }
    return `• ${d.name}: Take exactly as directed on the prescription label. Store in a cool, dry place below 25°C away from children.`;
  });

  if (alerts.length > 0) {
    const firstAlert = alerts[0];
    if (language === "si") {
      lines.push(`\n⚠️ ඖෂධ ආරක්ෂණ සටහන (${firstAlert.severity}): ${firstAlert.title} — ${firstAlert.detail}`);
    } else if (language === "ta") {
      lines.push(`\n⚠️ மருத்துவ எச்சரிக்கை (${firstAlert.severity}): ${firstAlert.title} — ${firstAlert.detail}`);
    } else {
      lines.push(`\n⚠️ Clinical Safety Advisory (${firstAlert.severity}): ${firstAlert.title} — ${firstAlert.detail}`);
    }
  }
  return lines.join("\n");
}

/**
 * Local deterministic J.A.R.V.I.S Command Parser & Demo Sandbox Responder.
 * Runs in 0ms with $0 API cost for quick POS additions, navigation, expiry/reorder checks,
 * Multi-Turn Pronoun Resolution (Skill 024), Symptom Triage (Skill 001), Regimen Timetables (Skill 002),
 * Sig Quantity Calculation (Skill 092), Executive P&L Q&A (Skill 120), and Prompt-Injection Protection (Skill 074).
 */
export function runLocalJarvisCommand(params: {
  query: string;
  drugs: DrugWithLiveStock[];
  digest: SanitizedTelemetryDigest;
  language: AiLanguage;
  allergies?: string[];
  lastReferencedDrugId?: string;
  sales?: SaleRecord[];
  stocks?: StockBatchRecord[];
  purchaseOrders?: PurchaseOrderRecord[];
  pettyExpenses?: PettyExpenseRecord[];
  shifts?: ShiftRecord[];
  auditEvents?: AuditEventRecord[];
  sessions?: SessionRecord[];
  returns?: ReturnRecord[];
  controlledRegister?: ControlledRegisterRecord[];
  coldChainLogs?: ColdChainLogRecord[];
  settings?: PharmacySettings;
  pendingProposalsCount?: number;
}): LocalJarvisResponse {
  const q = params.query.trim();
  const lower = q.toLowerCase();

  // Skill 074: Prompt-Injection & AI Jailbreak Shield
  const injection = detectPromptInjectionAttempt(q);
  if (injection.blocked) {
    return {
      intent: "BLOCKED_SECURITY",
      replyText: injection.reason || "Request blocked by security policy.",
    };
  }

  // Skill 146: Closing-Bell EOD Reconciliation Agent
  if (/\b(eod|closing\s*bell|end\s*of\s*day|close\s*checklist|closing\s*checklist)\b/i.test(lower)) {
    const eod = runClosingBellEodChecklist({
      shifts: params.shifts ?? [],
      stocks: params.stocks ?? [],
      auditEvents: params.auditEvents ?? [],
      pendingProposalsCount: params.pendingProposalsCount ?? params.digest.topProposals.length,
    });
    return {
      intent: "EOD_READINESS",
      navigatePath: "/operations",
      replyText: [
        `Closing-Bell EOD Readiness: ${eod.scorePct}% (${eod.readyToClose ? "Ready to Close" : "Attention Needed"})`,
        ...eod.items.map((it) => `• ${it.passed ? "PASS" : "CHECK"} — ${it.label}: ${it.detail}`),
      ].join("\n"),
    };
  }

  // Logic 99: Nightly Synthetic Health Probe
  if (/\b(health\s*probe|system\s*health|synthetic\s*probe|integrity\s*check)\b/i.test(lower)) {
    const probe = runNightlySyntheticHealthProbe({
      auditEvents: params.auditEvents ?? [],
      stocks: params.stocks ?? [],
      drugsWithStock: params.drugs,
      settings: params.settings ?? DEFAULT_SETTINGS,
    });
    return {
      intent: "HEALTH_PROBE",
      replyText: [
        `System Health Score: ${probe.healthScore}/100`,
        ...probe.checks.map((c) => `• [${c.status}] ${c.name}: ${c.detail}`),
      ].join("\n"),
    };
  }

  // Skill 080 + Merkle Root + Zero-Trust Forensics
  if (/\b(threat\s*digest|fraud|merkle|impossible\s*travel|smurfing|audit\s*chain|security\s*digest)\b/i.test(lower)) {
    const events = params.auditEvents ?? [];
    const chain = verifyAuditChain(events);
    const merkle = computeDailyMerkleRoot(events);
    const threat = buildWeeklyThreatDigest({
      sales: params.sales ?? [],
      returns: params.returns ?? [],
      shifts: params.shifts ?? [],
      sessions: params.sessions ?? [],
      controlledRegister: params.controlledRegister ?? [],
      auditChainIntact: chain.intact,
    });
    return {
      intent: "SECURITY_AUDIT",
      navigatePath: "/audit",
      replyText: `${threat.summaryLine}\n• SHA-256 Chain: ${chain.intact ? `Intact (${chain.validLinks}/${chain.chainedEvents} links)` : `${chain.brokenIds.length} break(s) flagged`}\n• Daily Merkle Root (${merkle.dateUtc}): ${merkle.merkleRoot.slice(0, 24)}...`,
    };
  }

  // Skill 054 & Logic 11: Cold-Chain Drift & Temperature Guard
  if (/\b(cold\s*chain|fridge|refrigerator|temperature|excursion)\b/i.test(lower)) {
    const drift = predictColdChainDriftRisk(params.coldChainLogs ?? []);
    return {
      intent: "COLD_CHAIN",
      navigatePath: "/stock",
      replyText: drift.message,
    };
  }

  // Logic 74: NMRA Batch Recall Patient Trace
  if (/\b(batch\s*recall|recall\s*trace)\b/i.test(lower) || /\brecall\s+([a-z0-9\-]+)\b/i.test(lower)) {
    const match = q.match(/\brecall(?:\s+batch)?\s+([a-z0-9\-]+)/i);
    const batchQuery = match?.[1] || "";
    const trace = traceRecalledBatchPatients(
      batchQuery,
      params.stocks ?? [],
      params.sales ?? [],
      params.controlledRegister ?? [],
    );
    return {
      intent: "STOCK_INTELLIGENCE",
      navigatePath: "/stock",
      replyText: batchQuery
        ? `Batch Recall Trace (${batchQuery}): ${trace.matchingStockIds.length} lot(s) on file, ${trace.affectedDrugIds.length} affected SKU(s), ${trace.impactedSales.length} impacted sale/register record(s).`
        : "Specify a manufacturer batch number (e.g. 'recall LOT-2026-01') to trace impacted lots and patients.",
    };
  }

  // Skill 049: Bonus / Free-Goods Effective Unit Cost Analyzer
  const bonusMatch = lower.match(/(\d+)\s*(?:paid|buy|\+)\s*(\d+)\s*free/i);
  if (bonusMatch || /\b(free\s*goods|bonus\s*cost|bonus\s*unit)\b/i.test(lower)) {
    const paidQty = bonusMatch ? Number(bonusMatch[1]) : 10;
    const freeBonusQty = bonusMatch ? Number(bonusMatch[2]) : 2;
    const refDrug = params.drugs[0];
    const sellCents = refDrug?.price ?? 200;
    const costCents = Math.round(sellCents * 0.7);
    const res = computeBonusEffectiveCost({
      paidQty,
      freeBonusQty,
      invoiceUnitCostCents: costCents,
      sellingPriceCents: sellCents,
    });
    return {
      intent: "BONUS_MATH",
      replyText: `Bonus Deal (${paidQty} paid + ${freeBonusQty} free): Effective unit cost drops to ${params.digest.currency} ${(res.effectiveUnitCostCents / 100).toFixed(2)} (saving ${params.digest.currency} ${(res.savingsPerUnitCents / 100).toFixed(2)}/unit, effective margin ${res.effectiveMarginPct}%).`,
    };
  }

  // Dead Stock, Shortage Radar & Smart Top-5 Cycle Count
  if (/\b(dead\s*stock|shortage\s*radar|market\s*shortage|cycle\s*count)\b/i.test(lower)) {
    const cycle = computeDailySmartCycleCountList(params.drugs, params.sales ?? [], 5);
    const shortages = detectMarketShortageSignals(params.drugs, params.purchaseOrders ?? []);
    const dead = analyzeDeadStockRecovery(params.drugs, params.stocks ?? [], params.sales ?? [], 60);
    return {
      intent: "STOCK_INTELLIGENCE",
      navigatePath: "/stock",
      replyText: [
        `• Daily Smart Cycle Count (Top ${cycle.length}): ${cycle.map((c) => `${c.drugName} (${c.available})`).join(", ") || "None"}`,
        `• Market Shortage Radar: ${shortages.length} SKU(s) at low supply (${shortages.slice(0, 3).map((s) => s.drugName).join(", ") || "None"})`,
        `• 60d Dead Stock Capital: ${dead.length} SKU(s) (${params.digest.currency} ${(dead.reduce((s, d) => s + d.capitalTiedCents, 0) / 100).toFixed(2)})`,
      ].join("\n"),
    };
  }

  // Skill 197: Staff Competency Micro-Quiz
  if (/\b(quiz|competency|staff\s*training)\b/i.test(lower)) {
    const sample = STAFF_COMPETENCY_QUIZ[0];
    return {
      intent: "STAFF_QUIZ",
      replyText: `Clinical Safety Quiz (${STAFF_COMPETENCY_QUIZ.length} questions):\nQ: ${sample.question}\nAnswer: ${sample.options[sample.correctIndex]} — ${sample.explanation}`,
    };
  }

  // Skill 024: Multi-Turn Conversational Memory Pronoun Resolution ("it", "that", "eka", "same medicine")
  const prevDrug = params.lastReferencedDrugId
    ? params.drugs.find((d) => d.id === params.lastReferencedDrugId)
    : undefined;
  const usesPronoun = /\b(it|that|this\s+drug|eka|eke|price\s+of\s+it|substitute\s+for\s+it|counsel\s+for\s+it)\b/i.test(lower);
  if (prevDrug && usesPronoun) {
    if (/\b(substitute|alternative|cheaper|generic)\b/i.test(lower)) {
      const root = (prevDrug.genericName || prevDrug.name).split(/\s+/)[0].toLowerCase();
      const subs = params.drugs.filter(
        (d) =>
          d.id !== prevDrug.id &&
          d.available > 0 &&
          `${d.name} ${d.genericName ?? ""}`.toLowerCase().includes(root),
      );
      return {
        intent: "CLINICAL_EXPLAIN",
        referencedDrugId: prevDrug.id,
        replyText:
          subs.length > 0
            ? `Generic / therapeutic options matching ${prevDrug.name}: ${subs.map((s) => `${s.name} (${(s.price / 100).toFixed(2)}, ${s.available} ${s.unit})`).join(", ")}.`
            : `No alternate generic SKU found in catalog matching ${prevDrug.name}.`,
      };
    }
    if (/\b(counsel|how\s+to\s+take|dose|elderly|large\s*print|side\s*effect)\b/i.test(lower)) {
      const guide = buildDeterministicCounseling([prevDrug], params.allergies ?? [], params.language);
      return {
        intent: "COUNSELING",
        referencedDrugId: prevDrug.id,
        replyText: guide,
      };
    }
    return {
      intent: "GENERAL",
      referencedDrugId: prevDrug.id,
      replyText: `${prevDrug.name} (${prevDrug.genericName || prevDrug.form}): ${prevDrug.available} ${prevDrug.unit} available · Unit price ${params.digest.currency} ${(prevDrug.price / 100).toFixed(2)}.`,
    };
  }

  // Skill 028: Voice Multi-Item Stock Intake Parser
  const intakeCmd = parseVoiceStockIntakeCommand(q, params.drugs);
  if (intakeCmd.matched && intakeCmd.drug) {
    return {
      intent: "REORDER_ADVICE",
      referencedDrugId: intakeCmd.drug.id,
      navigatePath: "/stock",
      replyText: `Parsed Voice GRN Stock Intake: ${intakeCmd.drug.name} · Qty ${intakeCmd.quantity}${intakeCmd.batchNo ? ` · Batch ${intakeCmd.batchNo}` : ""}. Open Stock & FEFO to commit the batch receipt.`,
      suggestedActions: [{ label: "Open Stock & FEFO", href: "/stock" }],
    };
  }

  // Voice Stock Audit intent e.g. "stock audit panadol count 42"
  const auditCmd = parseVoiceStockAuditCommand(q, params.drugs);
  if (auditCmd.matched && auditCmd.drug) {
    const diff = (auditCmd.countedQty ?? 0) - auditCmd.drug.available;
    return {
      intent: "EXPIRY_CHECK",
      referencedDrugId: auditCmd.drug.id,
      replyText: `Voice Stock Audit logged for ${auditCmd.drug.name}${auditCmd.batchNo ? ` (Batch ${auditCmd.batchNo})` : ""}: Physical count = ${auditCmd.countedQty} vs System FEFO = ${auditCmd.drug.available} (${diff === 0 ? "Exact Match" : diff > 0 ? `+${diff} surplus` : `${diff} variance`}).`,
      suggestedActions: [{ label: "Open Stock & FEFO", href: "/stock" }],
    };
  }

  // Skill 092 + 034: Prescription Sig Quantity Calculator & Abbreviation Expander (e.g. "1 tds x 5/7")
  if (/\b\d+\s*(?:od|bd|bid|tds|tid|qid|om|on|hs|prn|sos)\b/i.test(lower)) {
    const sigCalc = calculatePrescriptionSigQuantity(q);
    const expanded = expandPharmacySigAbbreviations(q, params.language);
    return {
      intent: "SIG_CALC",
      replyText: sigCalc.matched
        ? `Rx Quantity Calculator: ${sigCalc.explanation}\nExpanded Directions: ${expanded}`
        : `Expanded Directions: ${expanded}`,
    };
  }

  // Skill 001: Multi-Symptom Triage Copilot
  if (/\b(symptom|triage|fever|chest pain|shortness of breath|gastritis|diarrhea|allergy|wheeze|una|kassa|bada davilla|husma)\b/i.test(lower) && !/\b(add|dispense|sell)\b/i.test(lower)) {
    const triage = evaluateMultiSymptomTriage(q, params.drugs, params.language);
    const otcList =
      triage.suggestedOtcDrugs.length > 0
        ? `\nSuggested In-Stock OTC Options: ${triage.suggestedOtcDrugs.map((d) => `${d.name} (${d.available} ${d.unit})`).join(", ")}`
        : "";
    return {
      intent: "TRIAGE",
      navigatePath: triage.isRedFlag ? undefined : "/pos",
      referencedDrugId: triage.suggestedOtcDrugs[0]?.id,
      replyText: `${triage.headline}\n${triage.guidance}${otcList}`,
    };
  }

  // Skill 002 & 030: Complex Regimen Schedule & Elderly Large-Print Counseling
  if (/\b(schedule|timetable|regimen|timing|large\s*print|elderly|counsel)\b/i.test(lower)) {
    const mentioned = phoneticFuzzySkuSearch(
      lower.replace(/\b(schedule|timetable|regimen|timing|large\s*print|elderly|counsel|for|build|make)\b/gi, " "),
      params.drugs,
    ).slice(0, 5);
    const targetList = mentioned.length > 0 ? mentioned : params.drugs.slice(0, 3);
    if (/\b(large\s*print|elderly)\b/i.test(lower)) {
      const slots = buildComplexRegimenSchedule(targetList, params.language);
      const guide = formatElderlyLargePrintGuide(
        targetList.map((d) => {
          const slot = slots.find((s) => s.medicines.some((m) => m.drugName === d.name));
          return {
            drugName: d.name,
            timingLine: slot ? `${slot.timeLabel} (${slot.mealRelation})` : "Follow prescriber timing",
          };
        }),
        params.language,
      );
      return {
        intent: "COUNSELING",
        referencedDrugId: targetList[0]?.id,
        replyText: guide,
      };
    }
    const slots = buildComplexRegimenSchedule(targetList, params.language);
    return {
      intent: "REGIMEN",
      referencedDrugId: targetList[0]?.id,
      replyText: slots
        .map(
          (s) =>
            `${s.timeLabel} · ${s.mealRelation}\n  - ${s.medicines.map((m) => `${m.drugName}: ${m.instruction}`).join("\n  - ")}`,
        )
        .join("\n"),
    };
  }

  // Skill 120: Natural-Language Executive P&L & Cash-Flow Q&A
  if (/\b(net\s*profit|margin|cash\s*flow|runway|p&l|pnl|dead\s*stock|vat|mdr|opd\s*fee)\b/i.test(lower) && params.sales) {
    const pnl = computeTrueNetProfitSummary({
      sales: params.sales,
      pettyExpenses: params.pettyExpenses ?? [],
      mdrRatePct: 2.5,
    });
    const cashflow = project30DayCashFlowRunway({
      sales: params.sales,
      purchaseOrders: params.purchaseOrders ?? [],
      pettyExpenses: params.pettyExpenses ?? [],
    });
    const dead = analyzeDeadStockRecovery(params.drugs, params.stocks ?? [], params.sales, 60);
    const deadCapital = dead.reduce((s, d) => s + d.capitalTiedCents, 0);
    return {
      intent: "FINANCIAL_QA",
      navigatePath: "/reports",
      replyText: answerExecutiveFinancialQuestion({
        query: q,
        currency: params.digest.currency,
        pnl,
        cashflow,
        deadStockCapitalCents: deadCapital,
      }),
      suggestedActions: [{ label: "Open Reports", href: "/reports" }],
    };
  }

  // Check Add-to-POS intent e.g. "Add 20 Paracetamol 500mg" or "Add 10 sugar pethi"
  if (/\b(add|dispense|sell|put|දාන්න|சேர்)\b/i.test(lower)) {
    const qtyMatch = lower.match(/\b(\d{1,4})\b/);
    const requestedQty = qtyMatch ? Math.max(1, Number(qtyMatch[1])) : 1;
    const stripped = lower
      .replace(/\b(add|dispense|sell|put|to|cart|the|of|දාන්න|சேர்)\b/gi, " ")
      .replace(/\b\d+\b/g, " ")
      .trim();
    const matched = phoneticFuzzySkuSearch(stripped || lower, params.drugs);
    if (matched.length > 0) {
      const target = matched[0];
      return {
        intent: "ADD_TO_CART",
        referencedDrugId: target.id,
        navigatePath: "/pos",
        addToCartItems: [
          {
            drugId: target.id,
            drugName: target.name,
            qty: Math.min(requestedQty, Math.max(1, target.available)),
            unit: target.unit,
          },
        ],
        replyText:
          params.language === "si"
            ? `${target.name} (${requestedQty} ${target.unit}) POS Cart එකට දාන්න සූදානම්. පහත බොත්තම ඔබන්න (දැනට ඇති තොගය: ${target.available}).`
            : `Ready to add ${requestedQty} ${target.unit} of ${target.name} to POS Cart (${target.available} available in FEFO stock).`,
        suggestedActions: [
          { label: `Add ${target.name} & Open POS`, href: "/pos", actionType: "ADD_TO_CART" },
        ],
      };
    }
  }

  // Reorder / Low Stock inquiry
  if (/\b(reorder|low stock|out of stock|shortage|order|අඩු|ඉවර)\b/i.test(lower)) {
    const low = params.drugs
      .filter((d) => d.available <= (d.reorderLevel || 10))
      .slice(0, 6);
    const list = low.map((d) => `${d.name} (${d.available} ${d.unit})`).join(", ");
    return {
      intent: "REORDER_ADVICE",
      referencedDrugId: low[0]?.id,
      replyText:
        low.length > 0
          ? params.language === "si"
            ? `අඩු තොග සහ අවසන් වී ඇති බෙහෙත් ${low.length}ක් හමුවුණා: ${list}. Smart PO Drafts අනුමත කිරීමට AI Agent Hub වෙත යන්න.`
            : `Found ${low.length} SKU(s) needing restock: ${list}. Visit AI Agent Hub or Purchase Orders to approve smart PO drafts.`
          : "All catalog medicines are currently above their reorder levels.",
      suggestedActions: [
        { label: "Review AI PO Drafts", href: "/assistant" },
        { label: "Open Purchase Orders", href: "/orders" },
      ],
    };
  }

  // Expiry inquiry
  if (/\b(expir|fefo|batch|quarantine|කල් ඉකුත්|காலாவதி)\b/i.test(lower)) {
    return {
      intent: "EXPIRY_CHECK",
      replyText:
        params.language === "si"
          ? `දැනට කල් ඉකුත් වීමට ආසන්න batches ${params.digest.expiringBatchCount}ක් සහ කල් ඉකුත් වූ batches ${params.digest.expiredBatchCount}ක් ඇත.`
          : `Detected ${params.digest.expiringBatchCount} batch(es) approaching expiry and ${params.digest.expiredBatchCount} expired batch(es) locked by FEFO.`,
      suggestedActions: [
        { label: "Open Stock & FEFO", href: "/stock" },
        { label: "Review Rescue Proposals", href: "/assistant" },
      ],
    };
  }

  // Morning Briefing
  if (/\b(briefing|summary|status|morning|today|විස්තර|සාරාංශ)\b/i.test(lower)) {
    return {
      intent: "BRIEFING",
      replyText: buildDeterministicBriefingText(params.digest, params.language),
      suggestedActions: [
        { label: "Open AI Agent Hub", href: "/assistant" },
        { label: "Open Dashboard", href: "/dashboard" },
      ],
    };
  }

  // Direct route navigation
  for (const route of ROUTE_KEYWORDS) {
    if (route.pattern.test(lower)) {
      return {
        intent: "NAVIGATE",
        navigatePath: route.href,
        replyText:
          params.language === "si"
            ? `${route.label} පිටුව විවෘත කිරීමට පහත බොත්තම භාවිතා කරන්න.`
            : `I can take you straight to ${route.label.replace(/^Open\s+/i, "")}.`,
        suggestedActions: [{ label: route.label, href: route.href }],
      };
    }
  }

  // Phonetic & Singlish/Tanglish fuzzy catalog search fallback
  const catalogHits = phoneticFuzzySkuSearch(q, params.drugs);
  if (catalogHits.length > 0) {
    const top = catalogHits.slice(0, 4);
    return {
      intent: "GENERAL",
      referencedDrugId: top[0].id,
      replyText: top
        .map(
          (d) =>
            `• ${d.name} (${d.genericName || d.form}): ${d.available} ${d.unit} in stock · Price ${(d.price / 100).toFixed(2)}`,
        )
        .join("\n"),
      suggestedActions: [{ label: "Open POS Terminal", href: "/pos" }],
    };
  }

  return {
    intent: "GENERAL",
    replyText: buildDeterministicBriefingText(params.digest, params.language),
    suggestedActions: [
      { label: "Open POS Terminal", href: "/pos" },
      { label: "Open AI Agent Hub", href: "/assistant" },
    ],
  };
}

// Skill 200: Closed-Loop Self-Improving Agent Feedback Brain (Blaze $0 local tuning)
const AGENT_FEEDBACK_KEY = "raone_agent_feedback_v1";

export type AgentFeedbackMap = Record<
  AiProposalType,
  { approved: number; dismissed: number }
>;

const DEFAULT_FEEDBACK: AgentFeedbackMap = {
  PO_DRAFT: { approved: 0, dismissed: 0 },
  EXPIRY_RESCUE: { approved: 0, dismissed: 0 },
  BRANCH_TRANSFER: { approved: 0, dismissed: 0 },
  ANOMALY_ALERT: { approved: 0, dismissed: 0 },
  MORNING_BRIEFING: { approved: 0, dismissed: 0 },
};

export function getAgentFeedbackStats(): AgentFeedbackMap {
  if (typeof window === "undefined") return { ...DEFAULT_FEEDBACK };
  try {
    const raw = window.localStorage.getItem(AGENT_FEEDBACK_KEY);
    if (!raw) return { ...DEFAULT_FEEDBACK };
    return { ...DEFAULT_FEEDBACK, ...(JSON.parse(raw) as Partial<AgentFeedbackMap>) };
  } catch {
    return { ...DEFAULT_FEEDBACK };
  }
}

export function recordAgentFeedback(
  type: AiProposalType,
  outcome: "APPROVED" | "DISMISSED",
): AgentFeedbackMap {
  const current = getAgentFeedbackStats();
  const bucket = current[type] ?? { approved: 0, dismissed: 0 };
  const nextBucket = {
    approved: bucket.approved + (outcome === "APPROVED" ? 1 : 0),
    dismissed: bucket.dismissed + (outcome === "DISMISSED" ? 1 : 0),
  };
  const updated: AgentFeedbackMap = { ...current, [type]: nextBucket };
  if (typeof window !== "undefined") {
    try {
      window.localStorage.setItem(AGENT_FEEDBACK_KEY, JSON.stringify(updated));
    } catch {
      // Ignore storage quota errors
    }
  }
  return updated;
}

export function computeProposalAcceptanceRatePct(
  stats: AgentFeedbackMap,
  type: AiProposalType,
): number | null {
  const b = stats[type];
  if (!b) return null;
  const total = b.approved + b.dismissed;
  if (total === 0) return null;
  return Math.round((b.approved / total) * 100);
}

// Skill 146: Closing-Bell EOD Reconciliation Agent
export interface EodChecklistItem {
  id: string;
  label: string;
  passed: boolean;
  detail: string;
}

export function runClosingBellEodChecklist(params: {
  shifts: ShiftRecord[];
  stocks: StockBatchRecord[];
  auditEvents: AuditEventRecord[];
  pendingProposalsCount: number;
}): { readyToClose: boolean; scorePct: number; items: EodChecklistItem[] } {
  const openShifts = params.shifts.filter((s) => s.status === "OPEN");
  const expiredUnquarantined = params.stocks.filter(
    (s) => !s.quarantined && s.remaining > 0 && s.expiryDate.getTime() <= Date.now(),
  );
  const chain = verifyAuditChain(params.auditEvents);
  const items: EodChecklistItem[] = [
    {
      id: "eod_shifts",
      label: "Cashier Drawer Reconciliation",
      passed: openShifts.length === 0,
      detail:
        openShifts.length === 0
          ? "All cashier shifts closed cleanly."
          : `${openShifts.length} cashier shift(s) still OPEN — close drawer in Operations before exit.`,
    },
    {
      id: "eod_expiry",
      label: "FEFO Expired Stock Barrier",
      passed: expiredUnquarantined.length === 0,
      detail:
        expiredUnquarantined.length === 0
          ? "Zero expired active batches on floor."
          : `${expiredUnquarantined.length} expired batch(es) require quarantine.`,
    },
    {
      id: "eod_chain",
      label: "SHA-256 Immutable Audit Seal",
      passed: chain.intact,
      detail: chain.intact ? `${chain.validLinks} hash link(s) verified.` : "Chain break flagged!",
    },
    {
      id: "eod_proposals",
      label: "Critical Agent Proposals Triaged",
      passed: params.pendingProposalsCount <= 3,
      detail: `${params.pendingProposalsCount} pending proposal(s) queued.`,
    },
  ];
  const passedCount = items.filter((i) => i.passed).length;
  return {
    readyToClose: items.slice(0, 3).every((i) => i.passed),
    scorePct: Math.round((passedCount / items.length) * 100),
    items,
  };
}

// Skill 197: Staff Competency Micro-Quiz Engine
export interface StaffQuizQuestion {
  id: string;
  topic: string;
  question: string;
  options: string[];
  correctIndex: number;
  explanation: string;
}

export const STAFF_COMPETENCY_QUIZ: StaffQuizQuestion[] = [
  {
    id: "q_lasa",
    topic: "LASA Safety (Skill 082)",
    question: "Why does the POS display hydrOXYzine and hydrALAzine in Tall-Man lettering?",
    options: [
      "To show price ceiling discount",
      "To prevent Look-Alike Sound-Alike dispensing mix-ups",
      "To mark cold-chain storage",
    ],
    correctIndex: 1,
    explanation: "FDA/WHO Tall-Man lettering highlights dissimilar syllables to prevent lethal dispensing errors.",
  },
  {
    id: "q_preg",
    topic: "Pregnancy Category X (Skill 003)",
    question: "Which drug triggers an absolute Pregnancy Category X Hard Lock?",
    options: ["Paracetamol 500mg", "Isotretinoin", "Oral Rehydration Salts"],
    correctIndex: 1,
    explanation: "Isotretinoin is a severe teratogen strictly contraindicated in pregnancy.",
  },
  {
    id: "q_qt",
    topic: "QT-Prolongation Stacking (Skill 005)",
    question: "Combining Azithromycin with Domperidone or Ondansetron creates which risk?",
    options: [
      "Additive QTc prolongation / arrhythmia risk",
      "Vitamin B12 deficiency",
      "Hypoglycemia",
    ],
    correctIndex: 0,
    explanation: "Multiple QT-prolonging drugs stacked together can trigger Torsades de Pointes.",
  },
  {
    id: "q_cold",
    topic: "Cold-Chain Excursion (Skill 054)",
    question: "What is the mandatory safe temperature band for insulins and vaccines?",
    options: ["0°C to 15°C", "2.0°C to 8.0°C", "10°C to 18°C"],
    correctIndex: 1,
    explanation: "NMRA GSP mandates 2°C–8°C continuous storage; any excursion flags affected lots for quarantine.",
  },
  {
    id: "q_sig",
    topic: "Rx Sig Calculation (Skill 092)",
    question: "How many capsules should be dispensed for 'Amoxicillin 500mg 1 TDS x 5/7'?",
    options: ["10 capsules", "15 capsules", "21 capsules"],
    correctIndex: 1,
    explanation: "1 capsule × 3 times daily (TDS) × 5 days = 15 capsules.",
  },
];

