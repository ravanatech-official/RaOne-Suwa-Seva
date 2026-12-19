import { describe, expect, it } from "vitest";
import {
  evaluateClinicalSafety,
  parseBarcodeOrGs1,
} from "../clinical-safety";
import {
  GENESIS_AUDIT_HASH,
  computeAuditEntryHashSync,
  verifyAuditChain,
} from "../crypto-audit";
import {
  generateTotpCode,
  generateTotpSecret,
  verifyTotpCode,
} from "../totp";
import { assertSafeWebhookUrl } from "../security-ssrf";
import {
  createInitialDemoState,
  demoApproveCashierShift,
  demoCloseCashierShift,
  demoCompletePosSale,
  demoCompleteStockTransfer,
  demoCreatePurchaseOrder,
  demoCreateStockTransfer,
  demoOpenCashierShift,
  demoProcessSaleReturn,
  demoReceivePurchaseOrderGrn,
} from "../demo-sandbox";
import type { DrugRecord } from "../pharmacy-types";

function makeDrug(overrides: Partial<DrugRecord> & { id: string; name: string }): DrugRecord {
  const now = new Date();
  return {
    id: overrides.id,
    name: overrides.name,
    genericName: overrides.genericName,
    category: overrides.category,
    barcode: overrides.barcode,
    form: overrides.form || "Tablet",
    unit: overrides.unit || "tabs",
    price: overrides.price ?? 1000,
    reorderLevel: overrides.reorderLevel ?? 10,
    isControlled: overrides.isControlled ?? false,
    scheduleClass: overrides.scheduleClass ?? "OTC",
    createdBy: "tester",
    createdAt: now,
    updatedAt: now,
  };
}

describe("Clinical Safety Engine & GS1 Barcode Parser", () => {
  it("flags CRITICAL Benzodiazepine + Opioid DDI and Anticoagulant + NSAID DDI", () => {
    const diazepam = makeDrug({ id: "d1", name: "Diazepam 5mg", genericName: "Diazepam" });
    const tramadol = makeDrug({ id: "d2", name: "Tramadol 50mg", genericName: "Tramadol" });
    const alerts = evaluateClinicalSafety([diazepam, tramadol], []);
    expect(alerts.some((a) => a.severity === "CRITICAL" && a.kind === "INTERACTION")).toBe(true);

    const warfarin = makeDrug({ id: "w1", name: "Warfarin 5mg", genericName: "Warfarin" });
    const ibuprofen = makeDrug({ id: "i1", name: "Ibuprofen 400mg", genericName: "Ibuprofen" });
    const bleeding = evaluateClinicalSafety([warfarin, ibuprofen], []);
    expect(bleeding[0]?.severity).toBe("CRITICAL");
    expect(bleeding[0]?.title).toContain("Bleeding Risk");
  });

  it("flags HIGH Macrolide + Statin DDI and MODERATE Duplicate Active Ingredient", () => {
    const azith = makeDrug({ id: "a1", name: "Azithromycin 250mg", genericName: "Azithromycin" });
    const atorva = makeDrug({ id: "s1", name: "Atorvastatin 20mg", genericName: "Atorvastatin" });
    const alerts = evaluateClinicalSafety([azith, atorva], []);
    expect(alerts.some((a) => a.severity === "HIGH" && a.kind === "INTERACTION")).toBe(true);

    const p1 = makeDrug({ id: "p1", name: "Panadol 500mg", genericName: "Acetaminophen" });
    const p2 = makeDrug({ id: "p2", name: "Calpol 500mg", genericName: "Acetaminophen" });
    const dup = evaluateClinicalSafety([p1, p2], []);
    expect(dup.some((a) => a.severity === "MODERATE" && a.kind === "DUPLICATE")).toBe(true);
  });

  it("flags CRITICAL Penicillin cross-sensitivity allergy on Amoxicillin", () => {
    const amox = makeDrug({ id: "am1", name: "Amoxicillin 500mg", genericName: "Amoxicillin" });
    const alerts = evaluateClinicalSafety([amox], ["Penicillin"]);
    expect(alerts).toHaveLength(1);
    expect(alerts[0].severity).toBe("CRITICAL");
    expect(alerts[0].kind).toBe("ALLERGY");
    expect(alerts[0].drugsInvolved).toContain("Amoxicillin 500mg");
  });

  it("parses EAN-13, AI parenthesized GS1, compact GS1, and 00-day month-end expiry", () => {
    const ean = parseBarcodeOrGs1("890100100001");
    expect(ean.isGs1).toBe(false);
    expect(ean.barcode).toBe("890100100001");

    const gs1 = parseBarcodeOrGs1("(01)08901001000012(17)270200(10)LOT-XK9");
    expect(gs1.isGs1).toBe(true);
    expect(gs1.barcode).toBe("08901001000012");
    expect(gs1.expiryDateIso).toBe("2027-02-28");
    expect(gs1.batchNo).toBe("LOT-XK9");

    const compact = parseBarcodeOrGs1("010890100100001217281115\u001d10BATCH77");
    expect(compact.isGs1).toBe(true);
    expect(compact.expiryDateIso).toBe("2028-11-15");
    expect(compact.batchNo).toBe("BATCH77");
  });
});

describe("Tamper-Evident SHA-256 Audit Chain", () => {
  it("verifies initial demo audit chain and catches description tampering", () => {
    const state = createInitialDemoState();
    const ok = verifyAuditChain(state.auditEvents);
    expect(ok.intact).toBe(true);
    expect(ok.chainedEvents).toBe(state.auditEvents.length);
    expect(ok.brokenIds).toHaveLength(0);

    // Mutate one description to simulate DB tampering
    const tampered = state.auditEvents.map((e, i) =>
      i === 0 ? { ...e, description: "Tampered record amount" } : e,
    );
    const bad = verifyAuditChain(tampered);
    expect(bad.intact).toBe(false);
    expect(bad.brokenIds).toContain(tampered[0].id);
  });

  it("links genesis hash cleanly", () => {
    const hash = computeAuditEntryHashSync(GENESIS_AUDIT_HASH, {
      userId: "u1",
      action: "SALE",
      description: "Test sale",
    });
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe("RFC-6238 TOTP & SSRF Webhook Guard", () => {
  it("generates and verifies 6-digit TOTP codes accurately", async () => {
    const secret = generateTotpSecret();
    const now = 1_780_000_000_000;
    const code = await generateTotpCode(secret, now);
    expect(code).toMatch(/^\d{6}$/);
    expect(await verifyTotpCode(secret, code, now)).toBe(true);
    expect(await verifyTotpCode(secret, "000000", now + 120_000)).toBe(false);
  });

  it("blocks internal IPs, metadata endpoints, HTTP, and credentialed URLs", () => {
    expect(() => assertSafeWebhookUrl("http://hooks.slack.com/services/123")).toThrow();
    expect(() => assertSafeWebhookUrl("https://127.0.0.1/hook")).toThrow();
    expect(() => assertSafeWebhookUrl("https://169.254.169.254/latest/meta-data")).toThrow();
    expect(() => assertSafeWebhookUrl("https://10.0.0.1/internal")).toThrow();
    expect(() => assertSafeWebhookUrl("https://metadata.google.internal/computeMetadata")).toThrow();
    expect(() => assertSafeWebhookUrl("https://user:pass@hooks.slack.com/services/a/b")).toThrow();

    const safe = assertSafeWebhookUrl("https://hooks.slack.com/services/T00/B00/XXX");
    expect(safe.hostname).toBe("hooks.slack.com");
  });
});

describe("Enterprise Sandbox End-to-End Reducers", () => {
  it("runs POS controlled dispense, loyalty, return credit note, PO/GRN, STN & shift with intact SHA-256 chain", () => {
    let state = createInitialDemoState();
    const initialCtrl = state.controlledRegister.length;
    const initialReturns = state.returns.length;
    const controlledDrug = state.drugs.find((d) => d.scheduleClass === "CONTROLLED_S2")!;
    expect(controlledDrug).toBeTruthy();

    // 1. Complete Controlled POS sale with Loyalty & Insurance
    const saleRes = demoCompletePosSale(state, {
      items: [{ drugId: controlledDrug.id, qty: 2 }],
      paidCents: controlledDrug.price * 2,
      discountCents: 0,
      paymentMethod: "INSURANCE",
      customerName: "Ruwan Jayasinghe",
      branchId: state.branches[0].id,
      loyaltyPhone: "+94779998888",
      loyaltyEarnRate: 2,
      insuranceProvider: "Ceylinco Health",
      insurancePolicyNo: "POL-9921",
      insuranceClaimCents: controlledDrug.price * 2,
      controlledCompliance: {
        patientName: "Ruwan Jayasinghe",
        patientIdNo: "910220441V",
        doctorRegNo: "SLMC-22410",
        prescriptionRef: "RX-8841",
      },
    });
    state = saleRes.nextState;
    expect(state.controlledRegister.length).toBe(initialCtrl + 1);
    expect(state.loyaltyCustomers.some((c) => c.phone === "+94779998888" && c.points > 0)).toBe(true);

    // 2. Process Return Credit Note with Restock
    state = demoProcessSaleReturn(state, {
      sale: saleRes.sale,
      drugId: controlledDrug.id,
      drugName: controlledDrug.name,
      quantity: 1,
      refundCents: controlledDrug.price,
      restocked: true,
      reason: "Doctor reduced prescribed duration",
    });
    expect(state.returns.length).toBe(initialReturns + 1);

    // 3. Create PO and Receive GRN
    const supplier = state.suppliers[0];
    const regularDrug = state.drugs[0];
    state = demoCreatePurchaseOrder(state, {
      supplier,
      items: [{ drug: regularDrug, orderedQty: 50, unitCostCents: 100 }],
      markOrdered: true,
    });
    const latestPo = state.purchaseOrders[0];
    state = demoReceivePurchaseOrderGrn(state, latestPo, [
      {
        drug: regularDrug,
        supplier,
        batchNo: "GRN-UNIT-01",
        branchId: state.branches[0].id,
        quantity: 50,
        buyingPriceCents: 100,
        sellingPriceCents: regularDrug.price,
        expiryDate: new Date(Date.now() + 365 * 86_400_000),
      },
    ]);
    expect(state.purchaseOrders[0].status).toBe("RECEIVED");

    // 4. Create & Complete Inter-Branch Stock Transfer
    state = demoCreateStockTransfer(state, {
      fromBranch: state.branches[0],
      toBranch: state.branches[1],
      drug: regularDrug,
      quantity: 5,
    });
    state = demoCompleteStockTransfer(state, state.stockTransfers[0], "COMPLETED");
    expect(state.stockTransfers[0].status).toBe("COMPLETED");

    // 5. Open, Close, and Approve Cashier Shift
    state = demoOpenCashierShift(state, 5000, state.branches[0].id, "Night Counter");
    state = demoCloseCashierShift(state, state.shifts[0], 5000, 5000);
    state = demoApproveCashierShift(state, state.shifts[0]);
    expect(state.shifts[0].status).toBe("APPROVED");

    // 6. Verify SHA-256 chain remains 100% intact across all mutations
    const check = verifyAuditChain(state.auditEvents);
    expect(check.intact).toBe(true);
    expect(check.brokenIds).toHaveLength(0);
    expect(check.validLinks).toBe(state.auditEvents.length);
  });
});
