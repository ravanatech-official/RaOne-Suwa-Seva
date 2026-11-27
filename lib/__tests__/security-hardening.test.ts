import { describe, expect, it } from "vitest";
import {
  isSafeReceiptSerial,
  ReceiptPayloadSchema,
} from "../receipt-validation";
import {
  createInitialDemoState,
  demoCompletePosSale,
  demoSavePharmacySettings,
} from "../demo-sandbox";

describe("Receipt API input & header-injection validation", () => {
  const validPayload = {
    serial: "RSS-1001-AB",
    date: "2026-11-27 10:30:00",
    cashier: "Roshinee Fernando",
    paymentMethod: "CASH" as const,
    customerName: "Walk-in",
    branchName: "Global Flagship Pharmacy",
    currency: "USD",
    items: [
      {
        drugName: "Paracetamol 500mg",
        quantity: 2,
        price: 150,
        unit: "tabs",
      },
    ],
    total: 300,
    paid: 500,
    discount: 0,
    balance: 200,
  };

  it("accepts a well-formed receipt payload", () => {
    const res = ReceiptPayloadSchema.safeParse(validPayload);
    expect(res.success).toBe(true);
  });

  it("rejects header/filename injection in receipt serial", () => {
    expect(isSafeReceiptSerial("RSS-1001")).toBe(true);
    expect(isSafeReceiptSerial('evil"\r\nX-Injected: 1')).toBe(false);
    expect(isSafeReceiptSerial("../etc/passwd")).toBe(false);

    const res = ReceiptPayloadSchema.safeParse({
      ...validPayload,
      serial: 'RSS-1"\r\nSet-Cookie: a=b',
    });
    expect(res.success).toBe(false);
  });

  it("rejects unexpected shadow properties and mismatched financial totals", () => {
    const extraField = ReceiptPayloadSchema.safeParse({
      ...validPayload,
      isAdminOverride: true,
    });
    expect(extraField.success).toBe(false);

    const badBalance = ReceiptPayloadSchema.safeParse({
      ...validPayload,
      balance: 99999,
    });
    expect(badBalance.success).toBe(false);
  });
});

describe("Isolated Demo Sandbox FEFO & immutability", () => {
  it("deducts earliest-expiring FEFO batch first inside memory without mutating initial snapshot", () => {
    const initial = createInitialDemoState();
    const { nextState, sale } = demoCompletePosSale(initial, {
      items: [{ drugId: "demo_drug_01", qty: 100 }],
      paidCents: 15000,
      discountCents: 0,
      paymentMethod: "CARD",
    });

    expect(sale.total).toBe(15000);

    // Paracetamol had 80 in earliest batch (25d) and 400 in newer batch (365d):
    // FEFO must deplete all 80 from demo_stk_01a and take remaining 20 from demo_stk_01b.
    const batch1After = nextState.stocks.find((b) => b.id === "demo_stk_01a");
    const batch2After = nextState.stocks.find((b) => b.id === "demo_stk_01b");
    expect(batch1After?.remaining).toBe(0);
    expect(batch2After?.remaining).toBe(380);

    // Original initial state untouched
    const batch1Initial = initial.stocks.find((b) => b.id === "demo_stk_01a");
    expect(batch1Initial?.remaining).toBe(80);
  });

  it("clamps sandbox settings bounds safely", () => {
    const initial = createInitialDemoState();
    const updated = demoSavePharmacySettings(initial, {
      ...initial.settings,
      lowStockThreshold: 0,
      expiryAlertDays: 999,
    });
    expect(updated.settings.lowStockThreshold).toBe(1);
    expect(updated.settings.expiryAlertDays).toBe(365);
  });
});
