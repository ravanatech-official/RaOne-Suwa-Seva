import { describe, expect, it } from "vitest";
import {
  buildDeterministicBriefingText,
  buildDeterministicCounseling,
  runAutonomousPharmacyScan,
  runLocalJarvisCommand,
} from "../agent-engine";
import {
  redactPiiText,
  sanitizeCatalogForAi,
  validateBase64Audio,
  validateBase64Image,
} from "../ai-sanitizer";
import { createInitialDemoState } from "../demo-sandbox";
import { computeDrugsWithLiveStock } from "../firestore-service";

describe("Zero-PII Sanitizer & Media Validators", () => {
  it("redacts Sri Lankan NICs, phone numbers, emails, and SLMC numbers", () => {
    const raw =
      "Patient Kasun Perera NIC 921450882V or 199512345678, phone +94 77 412 8890, email kasun@example.com, Dr SLMC-31042.";
    const clean = redactPiiText(raw);
    expect(clean).not.toContain("921450882V");
    expect(clean).not.toContain("199512345678");
    expect(clean).not.toContain("412 8890");
    expect(clean).not.toContain("kasun@example.com");
    expect(clean).not.toContain("SLMC-31042");
    expect(clean).toContain("[REDACTED_ID]");
    expect(clean).toContain("[REDACTED_EMAIL]");
    expect(clean).toContain("[REDACTED_REG]");
    expect(clean).toContain("[REDACTED_PHONE]");
  });

  it("validates allowed image and audio MIME types and rejects unsupported payloads", () => {
    const sampleImg = Buffer.from("fakejpegdata-valid-payload-sample-123456").toString("base64");
    const validImg = validateBase64Image(`data:image/jpeg;base64,${sampleImg}`, "image/jpeg");
    expect(validImg.mimeType).toBe("image/jpeg");
    expect(validImg.cleanBase64).toBe(sampleImg);

    expect(() => validateBase64Image(sampleImg, "image/svg+xml")).toThrow(/Unsupported/);

    const sampleAudio = Buffer.from("fakewebmdata-valid-payload-sample-123456").toString("base64");
    const validAudio = validateBase64Audio(sampleAudio, "audio/webm;codecs=opus");
    expect(validAudio.mimeType).toBe("audio/webm");
    expect(() => validateBase64Audio(sampleAudio, "application/pdf")).toThrow(/Unsupported/);
  });

  it("sanitizes catalog safely without exposing internal staff IDs", () => {
    const demo = createInitialDemoState();
    const drugsWithStock = computeDrugsWithLiveStock(demo.drugs, demo.stocks, "ALL");
    const safeCatalog = sanitizeCatalogForAi(drugsWithStock);
    expect(safeCatalog.length).toBeGreaterThan(0);
    expect(safeCatalog[0]).toHaveProperty("id");
    expect(safeCatalog[0]).toHaveProperty("available");
    expect(safeCatalog[0]).not.toHaveProperty("createdBy");
  });
});

describe("Autonomous Pharmacy Agent & J.A.R.V.I.S Engine", () => {
  it("generates PO drafts, FEFO branch transfers, and detects audit tampering or shift variances", () => {
    const demo = createInitialDemoState();
    const drugsWithStock = computeDrugsWithLiveStock(demo.drugs, demo.stocks, "ALL");

    // Inject a synthetic shift variance and tamper audit event hash
    const tamperedAudit = [
      {
        ...demo.auditEvents[0],
        entryHash: "0000tamperedhash",
      },
      ...demo.auditEvents.slice(1),
    ];
    const varianceShifts = [
      {
        ...demo.shifts[0],
        varianceCents: -1200,
      },
    ];

    const res = runAutonomousPharmacyScan({
      settings: demo.settings,
      drugsWithStock,
      stocks: demo.stocks,
      suppliers: demo.suppliers,
      sales: demo.sales,
      debtors: demo.debtors,
      purchaseOrders: demo.purchaseOrders,
      returns: demo.returns,
      shifts: varianceShifts,
      branches: demo.branches,
      auditEvents: tamperedAudit,
    });

    const types = new Set(res.proposals.map((p) => p.type));
    expect(types.has("PO_DRAFT")).toBe(true);
    expect(types.has("BRANCH_TRANSFER") || types.has("EXPIRY_RESCUE")).toBe(true);
    expect(types.has("ANOMALY_ALERT")).toBe(true);
    expect(res.digest.auditChainIntact).toBe(false);
    expect(res.proposals.some((p) => p.proposalKey === "anomaly_audit_chain_break")).toBe(true);
  });

  it("produces trilingual morning briefings and clinical patient counseling", () => {
    const demo = createInitialDemoState();
    const drugsWithStock = computeDrugsWithLiveStock(demo.drugs, demo.stocks, "ALL");
    const scan = runAutonomousPharmacyScan({
      settings: demo.settings,
      drugsWithStock,
      stocks: demo.stocks,
      suppliers: demo.suppliers,
      sales: demo.sales,
      debtors: demo.debtors,
      purchaseOrders: demo.purchaseOrders,
      returns: demo.returns,
      shifts: demo.shifts,
      branches: demo.branches,
      auditEvents: demo.auditEvents,
    });

    const siBrief = buildDeterministicBriefingText(scan.digest, "si");
    const taBrief = buildDeterministicBriefingText(scan.digest, "ta");
    const enBrief = buildDeterministicBriefingText(scan.digest, "en");
    expect(siBrief).toContain("සුබ උදෑසනක්");
    expect(taBrief).toContain("காலை வணக்கம்");
    expect(enBrief).toContain("Morning Watch");

    const amox = drugsWithStock.filter((d) => d.name.includes("Amoxicillin"));
    const siCounsel = buildDeterministicCounseling(amox, ["Penicillin"], "si");
    expect(siCounsel).toContain("Amoxicillin");
    expect(siCounsel).toContain("⚠️");
  });

  it("dispatches local J.A.R.V.I.S POS add-to-cart and navigation commands deterministically", () => {
    const demo = createInitialDemoState();
    const drugsWithStock = computeDrugsWithLiveStock(demo.drugs, demo.stocks, "ALL");
    const scan = runAutonomousPharmacyScan({
      settings: demo.settings,
      drugsWithStock,
      stocks: demo.stocks,
      suppliers: demo.suppliers,
      sales: demo.sales,
      debtors: demo.debtors,
      purchaseOrders: demo.purchaseOrders,
      returns: demo.returns,
      shifts: demo.shifts,
      branches: demo.branches,
      auditEvents: demo.auditEvents,
    });

    const cartRes = runLocalJarvisCommand({
      query: "Add 10 Paracetamol 500mg to cart",
      drugs: drugsWithStock,
      digest: scan.digest,
      language: "en",
    });
    expect(cartRes.intent).toBe("ADD_TO_CART");
    expect(cartRes.addToCartItems?.[0]?.qty).toBe(10);
    expect(cartRes.addToCartItems?.[0]?.drugName).toContain("Paracetamol");

    const navRes = runLocalJarvisCommand({
      query: "Show expiring batches FEFO",
      drugs: drugsWithStock,
      digest: scan.digest,
      language: "en",
    });
    expect(navRes.intent).toBe("EXPIRY_CHECK");
  });
});
