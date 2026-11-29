import { expect, test } from "@playwright/test";

test.describe("RaOne Suwa Seva Enterprise E2E Suite", () => {
  test("redirects protected routes when unauthenticated and enforces strict 401 on secured API routes", async ({
    page,
    request,
  }) => {
    await page.goto("/pos");
    await expect(page).toHaveURL(/\/login/);
    await expect(
      page.getByRole("button", { name: /Launch Demo Sandbox/i }),
    ).toBeVisible();

    const posVerify = await request.post("/api/pos/verify", {
      data: { totalCents: 1000, discountCents: 0, maxDiscountPct: 20 },
    });
    expect(posVerify.status()).toBe(401);

    const totpPost = await request.post("/api/security/totp", {
      data: { action: "enroll" },
    });
    expect(totpPost.status()).toBe(401);

    const webhookPost = await request.post("/api/alerts/webhook", {
      data: { url: "https://hooks.slack.com/services/a/b/c", event: "TEST" },
    });
    expect(webhookPost.status()).toBe(401);

    const receiptPost = await request.post("/api/receipt", {
      data: { serial: "INV-1" },
    });
    expect(receiptPost.status()).toBe(401);

    for (const aiEndpoint of [
      "/api/ai/agent",
      "/api/ai/jarvis",
      "/api/ai/prescription",
      "/api/ai/voice",
    ]) {
      const aiRes = await request.post(aiEndpoint, { data: {} });
      expect(aiRes.status()).toBe(401);
    }
  });

  test("serves valid PWA manifest, service worker, and icon assets", async ({
    request,
  }) => {
    const manifestRes = await request.get("/manifest.webmanifest");
    expect(manifestRes.status()).toBe(200);
    const manifest = await manifestRes.json();
    expect(manifest.name).toContain("RaOne Suwa Seva");
    expect(manifest.display).toBe("standalone");

    const swRes = await request.get("/sw.js");
    expect(swRes.status()).toBe(200);
    const swText = await swRes.text();
    expect(swText).toContain("raone-suwa-seva");

    const icon192 = await request.get("/pwa-192x192.png");
    expect(icon192.status()).toBe(200);
    expect(icon192.headers()["content-type"]).toContain("image/png");

    const icon512 = await request.get("/pwa-512x512.png");
    expect(icon512.status()).toBe(200);
    expect(icon512.headers()["content-type"]).toContain("image/png");
  });

  test("verifies clinical safety allergy override, NMRA controlled dispense, PO GRN, Returns, Shifts, SHA-256 Audit & Settings in Demo Sandbox", async ({
    page,
  }) => {
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    page.on("console", (msg) => {
      if (msg.type() === "error") {
        consoleErrors.push(msg.text());
      }
    });
    page.on("pageerror", (err) => {
      pageErrors.push(err.message);
    });

    await page.goto("/login");
    await page.getByRole("button", { name: /Launch Demo Sandbox/i }).click();
    await expect(page).toHaveURL(/\/dashboard/);

    // 1. Navigate to POS Terminal via Sidebar
    await page.getByRole("link", { name: /^Point of Sale$/i }).click();
    await expect(
      page.getByRole("heading", { name: /^Point of Sale$/i }),
    ).toBeVisible();

    // Add Amoxicillin 500mg and trigger Penicillin Allergy Critical Guard
    await page.getByRole("button", { name: /Amoxicillin 500mg/i }).first().click();
    await page.getByRole("button", { name: /Add to Cart/i }).click();
    await page.getByRole("button", { name: "Penicillin", exact: true }).click();
    await expect(page.getByText(/\[CRITICAL\] Allergy Alert/i)).toBeVisible();

    // Also add Diazepam 5mg (Schedule II Controlled Drug)
    await page.getByRole("button", { name: /Diazepam 5mg/i }).first().click();
    await page.getByRole("button", { name: /Add to Cart/i }).click();
    await expect(
      page.getByText(/NMRA Controlled Register Required/i),
    ).toBeVisible();

    // Fill NMRA Compliance fields and cash tendered
    await page.getByPlaceholder("e.g. 921450882V").fill("901122334V");
    await page.getByPlaceholder("SLMC-31042").fill("SLMC-40991");
    await page.getByPlaceholder("RX-2026-009").fill("RX-E2E-101");
    await page.getByLabel(/Paid \(USD\)/i).fill("20.00");

    // Attempt sale BEFORE clinical override confirmation -> blocked by clinical guard
    await page.getByRole("button", { name: /Complete Sale/i }).click();
    await expect(
      page.getByText(/Resolve Critical\/High clinical interaction or allergy alerts/i),
    ).toBeVisible();

    // Confirm Pharmacist Clinical Override and complete sale
    await page
      .getByLabel(/Pharmacist Clinical Override Confirmed/i)
      .check();
    await page.getByRole("button", { name: /Complete Sale/i }).click();
    await expect(
      page.getByRole("button", { name: /Copy Receipt Text/i }),
    ).toBeVisible();

    // Close receipt modal
    await page.getByRole("button", { name: "Close modal" }).click();

    // 2. Smart Purchase Orders & GRN
    await page.getByRole("link", { name: /^Purchase Orders$/i }).click();
    await expect(page.getByText("PO-DEMO-8801")).toBeVisible();
    await page.getByRole("button", { name: /Receive GRN/i }).first().click();
    await page
      .getByRole("button", { name: /Receive GRN into FEFO Stock/i })
      .click();
    await expect(page.getByText("RECEIVED").first()).toBeVisible();

    // 3. Returns & NMRA Narcotics Register
    await page.getByRole("link", { name: /^Returns & Narcotics$/i }).click();
    await expect(
      page.getByRole("heading", {
        name: /Returns, Credit Notes & NMRA Narcotics Register/i,
      }),
    ).toBeVisible();
    await page.getByLabel(/Return Reason/i).fill("Patient medication changed by prescriber");
    await page.getByRole("button", { name: /^Issue Credit Note$/i }).click();
    await page
      .getByRole("button", { name: /NMRA Schedule II \/ III Register/i })
      .click();
    await expect(page.getByText("901122334V")).toBeVisible();

    // 4. Cashier Shifts & Branches Operations
    await page.getByRole("link", { name: /^Shifts & Branches$/i }).click();
    await expect(
      page.getByRole("heading", {
        name: /Shift Handover & Multi-Branch Operations/i,
      }),
    ).toBeVisible();
    await page.getByLabel(/Counted Drawer Cash/i).fill("95.00");
    await page.getByRole("button", { name: /Close Shift & Reconcile/i }).click();
    await page.getByRole("button", { name: /^Approve$/i }).first().click();
    await expect(page.getByText("APPROVED").first()).toBeVisible();

    await page.getByRole("button", { name: /Branches .* Transfers/i }).click();
    await expect(page.getByText("KDY-02", { exact: true })).toBeVisible();

    // 5. Cryptographic SHA-256 Audit Chain Verification
    await page.getByRole("link", { name: /Audit Trail/i }).click();
    await expect(
      page.getByText(/SHA-256 Tamper-Evident Chain Integrity Verified/i),
    ).toBeVisible();
    await expect(page.getByText("Cryptographic Chain Intact")).toBeVisible();

    // 6. Settings Security Policies
    await page.getByRole("link", { name: /^Settings$/i }).click();
    await page.getByRole("button", { name: /Save Global Settings/i }).click();
    const verifyProceed = page.getByRole("button", { name: /Verify & Proceed/i });
    if (await verifyProceed.isVisible({ timeout: 1500 }).catch(() => false)) {
      await verifyProceed.click();
    }
    await expect(
      page.getByText(/Demo pharmacy settings & security policies updated/i),
    ).toBeVisible();

    // 7. Autonomous Agent & J.A.R.V.I.S Copilot Hub
    await page.getByRole("link", { name: /J\.A\.R\.V\.I\.S & Agent/i }).click();
    await expect(
      page.getByRole("heading", { name: /Autonomous Agent & J\.A\.R\.V\.I\.S Hub/i }),
    ).toBeVisible();
    await page.getByRole("button", { name: /Run Autonomous Scan/i }).click();
    await expect(page.getByText(/Pending Human-Approval Proposals/i)).toBeVisible();
    await page.getByRole("button", { name: /Approve & Execute/i }).first().click();
    await expect(page.getByText(/Approved and logged to SHA-256 Audit Trail/i)).toBeVisible();

    // Trigger J.A.R.V.I.S Command Bar and queue Paracetamol directly into POS Cart
    await page.getByRole("button", { name: /Open J\.A\.R\.V\.I\.S/i }).click();
    await page.getByRole("button", { name: /Add 10 Paracetamol/i }).click();
    await page.getByRole("button", { name: /Add to POS & Open/i }).click();
    await expect(page).toHaveURL(/\/pos/);
    await expect(page.getByText(/Active Cart \(1\)/i)).toBeVisible({ timeout: 5000 });

    // Exercise Prescription AI Sample Rx flow on POS
    await page.getByRole("button", { name: /Open Prescription AI Scanner/i }).click();
    await page.getByRole("button", { name: /Load Sample Rx \(Demo\)/i }).click();
    await page.getByRole("button", { name: /Add Verified Items to POS Cart/i }).click();
    await expect(page.getByText(/Active Cart \(3\)/i)).toBeVisible();

    expect(pageErrors).toEqual([]);
    const unexpectedConsole = consoleErrors.filter(
      (e) => !e.includes("WebSocket") && !e.includes("favicon"),
    );
    expect(unexpectedConsole).toEqual([]);
  });
});
