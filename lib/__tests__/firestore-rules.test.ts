import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";

/**
 * Static verification test suite for firestore.rules against the
 * Eight Pillars, "Dirty Dozen" security invariants, and all 17 enterprise collections.
 */
describe("firestore.rules security invariants", () => {
  const rules = fs.readFileSync(path.resolve(process.cwd(), "firestore.rules"), "utf8");

  it("enforces rules_version 2 and default-deny safety net", () => {
    expect(rules).toContain("rules_version = '2';");
    expect(rules).toMatch(/match \/\{document=\*\*\}[\s\S]*allow read, write: if false;/);
  });

  it("enforces verified emails and database-backed RBAC (never custom claims)", () => {
    expect(rules).toContain("request.auth.token.email_verified == true");
    expect(rules).not.toContain("request.auth.token.role");
    expect(rules).not.toContain("request.auth.token.admin");
    expect(rules).toContain("staffDoc().role == 'MANAGER'");
    expect(rules).toContain("staffDoc().active == true");
  });

  it("covers all collections from firebase-blueprint.json", () => {
    const blueprint = JSON.parse(
      fs.readFileSync(path.resolve(process.cwd(), "firebase-blueprint.json"), "utf8"),
    );
    const collections = Object.keys(blueprint.firestore).map((p) => p.split("/")[1]);
    for (const col of new Set(collections)) {
      expect(rules).toContain(`match /${col}/`);
    }
  });

  it("explicitly guards all enterprise operational & compliance collections", () => {
    const expectedCollections = [
      "users",
      "suppliers",
      "drugs",
      "stocks",
      "sales",
      "debtors",
      "auditEvents",
      "settings",
      "branches",
      "stockTransfers",
      "purchaseOrders",
      "controlledRegister",
      "returns",
      "shifts",
      "loyaltyCustomers",
      "sessions",
      "aiProposals",
      "coldChainLogs",
      "pettyExpenses",
      "narcoticWastage",
      "patientFamilies",
      "deliveries",
    ];
    for (const col of expectedCollections) {
      expect(rules).toContain(`match /${col}/`);
    }
  });

  it("enforces isValidId, strict keys hasAll/hasOnly, server timestamps, and terminal locks", () => {
    expect(rules).toContain("function isValidId(id)");
    expect(rules).toContain("data.keys().hasAll(");
    expect(rules).toContain("data.keys().hasOnly(");
    expect(rules).toContain("request.time");
    expect(rules).toContain("existing().settled == false");
    expect(rules).toContain("existsAfter(");
    expect(rules).toContain("getAfter(");
    expect(rules).toContain("affectedKeys().hasOnly(");
  });

  it("enforces append-only immutability on auditEvents, controlledRegister, returns, coldChainLogs, and narcoticWastage", () => {
    expect(rules).toMatch(/match \/auditEvents\/\{eventId\}[\s\S]*allow update, delete: if false;/);
    expect(rules).toMatch(/match \/controlledRegister\/\{entryId\}[\s\S]*allow update, delete: if false;/);
    expect(rules).toMatch(/match \/returns\/\{returnId\}[\s\S]*allow update, delete: if false;/);
    expect(rules).toMatch(/match \/coldChainLogs\/\{logId\}[\s\S]*allow update, delete: if false;/);
    expect(rules).toMatch(/match \/narcoticWastage\/\{entryId\}[\s\S]*allow update, delete: if false;/);
  });

  it("enforces session revocation controls and unprivileged list protection", () => {
    expect(rules).toMatch(/match \/auditEvents\/\{eventId\}[\s\S]*allow list: if isAdmin\(\);/);
    expect(rules).toMatch(/match \/purchaseOrders\/\{poId\}[\s\S]*allow list: if isAdmin\(\);/);
    expect(rules).toMatch(/match \/sessions\/\{sessionId\}[\s\S]*incoming\(\)\.revoked == false/);
    expect(rules).not.toMatch(/allow list:\s*if isSignedIn\(\);/);
    expect(rules).not.toMatch(/allow read:\s*if isSignedIn\(\);/);
    expect(rules).toContain("settingId == 'pharmacy'");
    expect(rules).toContain("incoming().email == existing().email");
    expect(rules).toMatch(/match \/sales\/\{saleId\}[\s\S]*isValidSale\(incoming\(\)\)/);
    expect(rules).toContain("function isValidAiProposal(data)");
    expect(rules).toMatch(/match \/aiProposals\/\{proposalId\}[\s\S]*allow list: if isAdmin\(\);/);
    expect(rules).toMatch(/match \/aiProposals\/\{proposalId\}[\s\S]*existing\(\)\.status == 'PENDING'/);
  });
});
