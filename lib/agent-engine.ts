import { verifyAuditChain } from "./crypto-audit";
import { evaluateClinicalSafety } from "./clinical-safety";
import type { SanitizedTelemetryDigest } from "./ai-sanitizer";
import type {
  AiLanguage,
  AiProposalType,
  AuditEventRecord,
  BranchRecord,
  DebtorRecord,
  DrugWithLiveStock,
  PharmacySettings,
  PurchaseOrderItem,
  PurchaseOrderRecord,
  ReturnRecord,
  SaleRecord,
  ShiftRecord,
  StockBatchRecord,
  SupplierRecord,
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
  | "GENERAL";

export interface LocalJarvisResponse {
  intent: LocalJarvisIntent;
  replyText: string;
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

  for (const group of poGroups.values()) {
    const key = `po_${group.supplierId}_${group.items.map((i) => i.drugId).sort().join("_").slice(0, 48)}`;
    if (skipKeys.has(key)) continue;
    const totalCostCents = group.items.reduce(
      (sum, item) => sum + item.orderedQty * item.unitCostCents,
      0,
    );
    const totalUnits = group.items.reduce((sum, item) => sum + item.orderedQty, 0);
    proposals.push({
      proposalKey: key,
      type: "PO_DRAFT",
      severity: group.critical ? "CRITICAL" : "WARNING",
      title: `Smart Restock Draft PO · ${group.supplierName}`,
      summary: `${group.items.length} SKU(s) including ${group.items
        .slice(0, 3)
        .map((i) => i.drugName)
        .join(", ")} are below safety stock (${totalUnits} total units forecasted).`,
      recommendedAction: "Approve to create Draft Purchase Order",
      payloadJson: JSON.stringify({
        supplierId: group.supplierId,
        supplierName: group.supplierName,
        totalCostCents,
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
        summary: `SHA-256 verification flagged an unexpected hash link in auditEvents (${chainCheck.checkedCount} verified before break). Immediate manager investigation recommended.`,
        recommendedAction: "Inspect /audit timeline and export forensic ledger",
        payloadJson: JSON.stringify({ checkedCount: chainCheck.checkedCount }),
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
 * and offline/Demo Sandbox responsiveness.
 */
export function runLocalJarvisCommand(params: {
  query: string;
  drugs: DrugWithLiveStock[];
  digest: SanitizedTelemetryDigest;
  language: AiLanguage;
  allergies?: string[];
}): LocalJarvisResponse {
  const q = params.query.trim();
  const lower = q.toLowerCase();

  // Check Add-to-POS intent e.g. "Add 20 Paracetamol 500mg" or "dispense 10 amoxicillin"
  if (/\b(add|dispense|sell|put|දාන්න|சேர்)\b/i.test(lower)) {
    const qtyMatch = lower.match(/\b(\d{1,4})\b/);
    const requestedQty = qtyMatch ? Math.max(1, Number(qtyMatch[1])) : 1;
    const matched = params.drugs.filter((d) => {
      const nameWords = d.name.toLowerCase().split(/\s+/).filter((w) => w.length >= 4);
      const genWords = (d.genericName || "").toLowerCase().split(/\s+/).filter((w) => w.length >= 4);
      return [...nameWords, ...genWords].some((w) => lower.includes(w));
    });
    if (matched.length > 0) {
      const target = matched[0];
      return {
        intent: "ADD_TO_CART",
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

  // Default helpful drug search fallback
  const catalogHits = params.drugs.filter(
    (d) =>
      d.name.toLowerCase().includes(lower) ||
      (d.genericName ?? "").toLowerCase().includes(lower),
  );
  if (catalogHits.length > 0) {
    const top = catalogHits.slice(0, 4);
    return {
      intent: "GENERAL",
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
