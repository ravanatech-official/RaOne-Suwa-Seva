import { sha256HexSync } from "./crypto-audit";
import type {
  AuditEventRecord,
  ControlledRegisterRecord,
  NarcoticWastageRecord,
  ReturnRecord,
  SaleRecord,
  ScheduleClass,
  SessionRecord,
  ShiftRecord,
  StockBatchRecord,
} from "./pharmacy-types";

// Logic 31: No-Sale Drawer Open Anomaly Counter
export function evaluateNoSaleDrawerAnomaly(
  noSaleOpens: number,
  completedSalesCount: number,
): { flagged: boolean; ratioPct: number; message: string } {
  const ratioPct =
    completedSalesCount > 0
      ? Math.round((noSaleOpens / completedSalesCount) * 100)
      : noSaleOpens > 0
        ? 100
        : 0;
  const flagged = noSaleOpens >= 4 || (completedSalesCount >= 3 && ratioPct >= 40);
  return {
    flagged,
    ratioPct,
    message: flagged
      ? `High No-Sale drawer frequency: ${noSaleOpens} manual opens vs ${completedSalesCount} completed sale(s).`
      : `Normal drawer cadence (${noSaleOpens} no-sale opens).`,
  };
}

// Logic 32: Self-Refund Prevention (Anti-Phantom Return)
export function checkSelfRefundViolation(
  originalSale: SaleRecord | undefined,
  currentActorUid: string,
  isManagerOverride: boolean,
): { blocked: boolean; reason: string | null } {
  if (!originalSale) return { blocked: false, reason: null };
  if (originalSale.soldBy === currentActorUid && !isManagerOverride) {
    return {
      blocked: true,
      reason: `Zero-Trust Control: Staff member (${originalSale.soldByName}) cannot self-refund their own sale (${originalSale.serial}) without Manager approval.`,
    };
  }
  return { blocked: false, reason: null };
}

// Logic 33: Ghost Loyalty Point Abuse Velocity Guard
export function checkLoyaltyVelocityAbuse(
  loyaltyPhone: string,
  recentSales: SaleRecord[],
  maxTxPer24h = 4,
): { flagged: boolean; count24h: number } {
  const clean = loyaltyPhone.trim();
  if (!clean) return { flagged: false, count24h: 0 };
  const cutoff = Date.now() - 86_400_000;
  const count24h = recentSales.filter(
    (s) => s.createdAt.getTime() >= cutoff && (s.loyaltyPhone ?? "").trim() === clean,
  ).length;
  return { flagged: count24h >= maxTxPer24h, count24h };
}

// Logic 34: Dual-Control High-Value Write-Off Rule
export function requiresDualControlWriteOff(
  writeOffCostCents: number,
  thresholdCents = 25_000,
): boolean {
  return writeOffCostCents >= thresholdCents;
}

// Logic 35: Impossible-Travel / Concurrent Multi-Device Session Anomaly
export function detectImpossibleTravelAnomaly(sessions: SessionRecord[]): {
  anomalies: { uid: string; userName: string; reason: string }[];
} {
  const activeByUid = new Map<string, SessionRecord[]>();
  const cutoff = Date.now() - 10 * 60_000;
  for (const s of sessions) {
    if (s.revoked || s.lastActiveAt.getTime() < cutoff) continue;
    const list = activeByUid.get(s.uid) ?? [];
    list.push(s);
    activeByUid.set(s.uid, list);
  }
  const anomalies: { uid: string; userName: string; reason: string }[] = [];
  for (const [uid, list] of activeByUid.entries()) {
    const distinctDevices = new Set(list.map((s) => `${s.deviceLabel}::${s.branchName}`));
    if (distinctDevices.size > 1) {
      anomalies.push({
        uid,
        userName: list[0].userName,
        reason: `Concurrent active sessions detected across ${distinctDevices.size} distinct terminals/branches within 10 minutes.`,
      });
    }
  }
  return { anomalies };
}

// Logic 36: PII Screen / Export Watermarking
export function buildPiiWatermarkStamp(params: {
  actorName: string;
  role: string;
  terminalId: string;
}): string {
  const ts = new Date().toISOString().replace("T", " ").slice(0, 19);
  return `CONFIDENTIAL · ${params.actorName} (${params.role}) · ${params.terminalId} · ${ts}Z`;
}

// Logic 37: Terminal Hardware ID Fingerprint & Whitelisting
export function getBrowserTerminalId(): string {
  if (typeof window === "undefined") return "TERM-SSR-01";
  try {
    const stored = window.localStorage.getItem("raone_terminal_id");
    if (stored) return stored;
    const raw = `${navigator.userAgent}|${screen.width}x${screen.height}|${Intl.DateTimeFormat().resolvedOptions().timeZone}`;
    const id = `TERM-${sha256HexSync(raw).slice(0, 8).toUpperCase()}`;
    window.localStorage.setItem("raone_terminal_id", id);
    return id;
  } catch {
    return "TERM-LOCAL-01";
  }
}

export function isTerminalWhitelisted(terminalId: string, whitelistCsv?: string): boolean {
  const raw = (whitelistCsv ?? "").trim();
  if (!raw) return true; // Open unless manager specifies strict allow-list
  const allowed = raw
    .split(/[,\s]+/)
    .map((x) => x.trim().toUpperCase())
    .filter(Boolean);
  if (allowed.length === 0) return true;
  return allowed.includes(terminalId.toUpperCase());
}

// Logic 38: External Daily Merkle Root Digest
export function computeDailyMerkleRoot(events: AuditEventRecord[]): {
  merkleRoot: string;
  leafCount: number;
  dateUtc: string;
} {
  const todayUtc = new Date().toISOString().slice(0, 10);
  const leaves = events.map(
    (e) =>
      e.entryHash ||
      sha256HexSync(`${e.id}|${e.action}|${e.userId}|${e.createdAt.toISOString()}`),
  );
  if (leaves.length === 0) {
    return { merkleRoot: sha256HexSync(`EMPTY:${todayUtc}`), leafCount: 0, dateUtc: todayUtc };
  }
  let layer = [...leaves];
  while (layer.length > 1) {
    const next: string[] = [];
    for (let i = 0; i < layer.length; i += 2) {
      const left = layer[i];
      const right = layer[i + 1] ?? left;
      next.push(sha256HexSync(`${left}:${right}`));
    }
    layer = next;
  }
  return { merkleRoot: layer[0], leafCount: leaves.length, dateUtc: todayUtc };
}

// Logic 39: Staff Discount & Void Velocity Fraud Risk Score (0-100)
export function computeStaffDiscountFraudRisk(
  sales: SaleRecord[],
  returns: ReturnRecord[],
  shifts: ShiftRecord[],
): {
  uid: string;
  name: string;
  riskScore: number;
  highDiscountCount: number;
  returnsCount: number;
  noSaleOpens: number;
}[] {
  const map = new Map<
    string,
    { uid: string; name: string; highDiscountCount: number; returnsCount: number; noSaleOpens: number }
  >();

  for (const s of sales) {
    const cur = map.get(s.soldBy) ?? {
      uid: s.soldBy,
      name: s.soldByName,
      highDiscountCount: 0,
      returnsCount: 0,
      noSaleOpens: 0,
    };
    if (s.total > 0 && s.discount / s.total >= 0.15) cur.highDiscountCount += 1;
    map.set(s.soldBy, cur);
  }
  for (const r of returns) {
    const cur = map.get(r.processedBy) ?? {
      uid: r.processedBy,
      name: r.processedByName,
      highDiscountCount: 0,
      returnsCount: 0,
      noSaleOpens: 0,
    };
    cur.returnsCount += 1;
    map.set(r.processedBy, cur);
  }
  for (const sh of shifts) {
    const cur = map.get(sh.cashierUid) ?? {
      uid: sh.cashierUid,
      name: sh.cashierName,
      highDiscountCount: 0,
      returnsCount: 0,
      noSaleOpens: 0,
    };
    cur.noSaleOpens += sh.noSaleOpens ?? 0;
    map.set(sh.cashierUid, cur);
  }

  return [...map.values()]
    .map((x) => ({
      ...x,
      riskScore: Math.min(
        100,
        x.highDiscountCount * 15 + x.returnsCount * 18 + x.noSaleOpens * 10,
      ),
    }))
    .sort((a, b) => b.riskScore - a.riskScore);
}

// Logic 71: Controlled Drug Running Balance Ledger (Opening -> Sold -> Wasted -> Closing)
export function buildControlledRunningBalanceLedger(params: {
  controlledDrugs: { id: string; name: string; available: number }[];
  stocks: StockBatchRecord[];
  controlledRegister: ControlledRegisterRecord[];
  wastage: NarcoticWastageRecord[];
}): {
  drugId: string;
  drugName: string;
  receivedTotal: number;
  dispensedTotal: number;
  wastedTotal: number;
  closingBalance: number;
}[] {
  return params.controlledDrugs.map((d) => {
    const receivedTotal = params.stocks
      .filter((s) => s.drugId === d.id)
      .reduce((sum, s) => sum + s.quantity, 0);
    const dispensedTotal = params.controlledRegister
      .filter((r) => r.drugId === d.id)
      .reduce((sum, r) => sum + r.quantity, 0);
    const wastedTotal = params.wastage
      .filter((w) => w.drugId === d.id)
      .reduce((sum, w) => sum + w.quantity, 0);
    return {
      drugId: d.id,
      drugName: d.name,
      receivedTotal,
      dispensedTotal,
      wastedTotal,
      closingBalance: d.available,
    };
  });
}

// Logic 72: SLMC Registration Format & Anomaly Validator
export function validateSlmcRegNo(regNo: string): { valid: boolean; normalized: string; warning?: string } {
  const trimmed = regNo.trim().toUpperCase();
  if (!trimmed) return { valid: false, normalized: "", warning: "Doctor SLMC Registration No is required." };
  const normalized = trimmed.replace(/\s+/g, "-");
  if (!/^(SLMC|REG|MD|MBBS)?[- ]?\d{3,6}$/i.test(trimmed)) {
    return {
      valid: false,
      normalized,
      warning: "Invalid format. Expected SLMC-12345 or 4–6 digit registration number.",
    };
  }
  const digits = trimmed.replace(/\D/g, "");
  if (/^(\d)\1+$/.test(digits) || digits === "12345" || digits === "0000") {
    return {
      valid: false,
      normalized,
      warning: "Flagged sequential/dummy registration number pattern (e.g., 0000 / 12345).",
    };
  }
  return { valid: true, normalized };
}

// Logic 73: Mandatory Rx Reference Proof Check for S2/S3
export function validateControlledRxProof(
  scheduleClass: ScheduleClass | undefined,
  prescriptionRef: string,
  doctorRegNo: string,
  patientIdNo: string,
): { valid: boolean; error?: string } {
  if (scheduleClass !== "CONTROLLED_S2" && scheduleClass !== "NARCOTIC_S3") {
    return { valid: true };
  }
  if (!patientIdNo.trim() || !prescriptionRef.trim()) {
    return { valid: false, error: "Patient NIC/ID and Prescription Ref are mandatory for Schedule II/III." };
  }
  const slmc = validateSlmcRegNo(doctorRegNo);
  if (!slmc.valid) {
    return { valid: false, error: slmc.warning || "Invalid SLMC registration number." };
  }
  return { valid: true };
}

// Logic 74: 1-Click NMRA Batch Recall Patient Trace
export function traceRecalledBatchPatients(
  batchQuery: string,
  stocks: StockBatchRecord[],
  sales: SaleRecord[],
  controlledRegister: ControlledRegisterRecord[],
): {
  matchingStockIds: string[];
  affectedDrugIds: string[];
  impactedSales: { serial: string; patient: string; phone: string; dateIso: string }[];
} {
  const q = batchQuery.trim().toLowerCase();
  if (!q) return { matchingStockIds: [], affectedDrugIds: [], impactedSales: [] };
  const matchingBatches = stocks.filter(
    (b) => (b.batchNo ?? "").toLowerCase().includes(q) || b.id.toLowerCase() === q,
  );
  const drugIds = [...new Set(matchingBatches.map((b) => b.drugId))];
  const drugSet = new Set(drugIds);
  const impacted: { serial: string; patient: string; phone: string; dateIso: string }[] = [];

  for (const r of controlledRegister) {
    if (drugSet.has(r.drugId)) {
      impacted.push({
        serial: r.saleSerial,
        patient: `${r.patientName} (ID: ${r.patientIdNo})`,
        phone: r.doctorRegNo,
        dateIso: r.createdAt.toISOString().slice(0, 10),
      });
    }
  }
  for (const s of sales) {
    if ((s.items ?? []).some((i) => drugSet.has(i.drugId))) {
      impacted.push({
        serial: s.serial,
        patient: s.customerName || "Walk-in Patient",
        phone: s.loyaltyPhone || "N/A",
        dateIso: s.createdAt.toISOString().slice(0, 10),
      });
    }
  }

  return {
    matchingStockIds: matchingBatches.map((b) => b.id),
    affectedDrugIds: drugIds,
    impactedSales: impacted,
  };
}

// Logic 75: Pharmacist-on-Duty License Shift Gate
export function checkPharmacistOnDutyGate(shifts: ShiftRecord[]): {
  verified: boolean;
  activeLicenseNo: string | null;
  cashierName: string | null;
} {
  const openShift = shifts.find((s) => s.status === "OPEN");
  if (!openShift) return { verified: false, activeLicenseNo: null, cashierName: null };
  return {
    verified: Boolean(openShift.pharmacistLicenseNo?.trim()),
    activeLicenseNo: openShift.pharmacistLicenseNo?.trim() || null,
    cashierName: openShift.cashierName,
  };
}

// Logic 77: Right-to-Erasure PII Anonymizer
export function anonymizePatientPiiSummary(text: string): string {
  const hash = sha256HexSync(text).slice(0, 8).toUpperCase();
  return `ERASED_PATIENT_${hash}`;
}

// Logic 78: Receipt Verification Payload Builder
export function buildReceiptVerificationTokenPayload(sale: SaleRecord): string {
  return JSON.stringify({
    serial: sale.serial,
    totalCents: sale.total,
    issuedAt: sale.createdAt.toISOString(),
    soldBy: sale.soldByName,
  });
}

// Logic 80: One-Click NMRA GSP Inspection Compliance Report Builder
export function buildNmraGspComplianceRows(params: {
  controlledRegister: ControlledRegisterRecord[];
  wastage: NarcoticWastageRecord[];
  coldChainLogsCount: number;
  auditChainIntact: boolean;
}): string[][] {
  const rows: string[][] = [
    ["RecordType", "Reference", "Medicine", "Quantity", "PractitionerOrWitness", "ComplianceStatus", "TimestampUTC"],
  ];
  for (const r of params.controlledRegister) {
    rows.push([
      "NMRA_DISPENSE",
      r.saleSerial,
      r.drugName,
      String(r.quantity),
      `${r.doctorRegNo} / Rx:${r.prescriptionRef}`,
      r.scheduleClass,
      r.createdAt.toISOString(),
    ]);
  }
  for (const w of params.wastage) {
    rows.push([
      "NARCOTIC_WASTAGE",
      w.batchNo || w.id,
      w.drugName,
      String(w.quantity),
      `Witness: ${w.witnessName} (${w.witnessRegNo})`,
      w.reason,
      w.createdAt.toISOString(),
    ]);
  }
  rows.push([
    "GSP_SUMMARY",
    "COLD_CHAIN_&_AUDIT",
    "All Controlled & Cold-Chain",
    String(params.coldChainLogsCount),
    "System Integrity Check",
    params.auditChainIntact ? "SHA256_INTACT" : "FLAGGED",
    new Date().toISOString(),
  ]);
  return rows;
}

// Skill 064: Split-Bill Structuring Detector (multiple sales for same customer/cashier within 5 minutes)
export function detectSplitBillStructuring(sales: SaleRecord[]): {
  flaggedCount: number;
  incidents: { cashierName: string; windowMinutes: number; pairSerials: string[] }[];
} {
  const ordered = [...sales]
    .filter((s) => !s.voided)
    .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
  const incidents: { cashierName: string; windowMinutes: number; pairSerials: string[] }[] = [];

  for (let i = 1; i < ordered.length; i++) {
    const prev = ordered[i - 1];
    const curr = ordered[i];
    const diffMin = (curr.createdAt.getTime() - prev.createdAt.getTime()) / 60_000;
    const sameCashier = curr.soldBy === prev.soldBy;
    const highDiscountOrSameCustomer =
      curr.discount > 0 ||
      prev.discount > 0 ||
      (curr.customerName && curr.customerName === prev.customerName);
    if (sameCashier && diffMin <= 5 && highDiscountOrSameCustomer) {
      incidents.push({
        cashierName: curr.soldByName,
        windowMinutes: Math.max(0, Math.round(diffMin * 10) / 10),
        pairSerials: [prev.serial, curr.serial],
      });
    }
  }
  return { flaggedCount: incidents.length, incidents };
}

// Skill 067: After-Hours Terminal Activity Watcher (22:00 - 06:00 local time)
export function detectAfterHoursSales(
  sales: SaleRecord[],
  startNightHour = 22,
  endMorningHour = 6,
): SaleRecord[] {
  return sales.filter((s) => {
    const h = s.createdAt.getHours();
    return h >= startNightHour || h < endMorningHour;
  });
}

// Skill 070: Doctor-Shopping / Smurfing Controlled Narcotics Radar
export function detectControlledSmurfing(
  controlledRegister: ControlledRegisterRecord[],
  windowDays = 14,
): { patientIdNo: string; distinctPrescribers: number; dispenseCount: number; drugNames: string[] }[] {
  const cutoff = Date.now() - windowDays * 86_400_000;
  const byPatient = new Map<
    string,
    { docs: Set<string>; count: number; drugs: Set<string> }
  >();
  for (const r of controlledRegister) {
    if (!r?.createdAt || r.createdAt.getTime() < cutoff) continue;
    const pid = r.patientIdNo.trim().toUpperCase();
    if (!pid) continue;
    const cur = byPatient.get(pid) ?? { docs: new Set<string>(), count: 0, drugs: new Set<string>() };
    cur.docs.add(r.doctorRegNo.trim().toUpperCase());
    cur.count += 1;
    cur.drugs.add(r.drugName);
    byPatient.set(pid, cur);
  }
  return [...byPatient.entries()]
    .filter(([, v]) => v.docs.size >= 2 || v.count >= 3)
    .map(([patientIdNo, v]) => ({
      patientIdNo,
      distinctPrescribers: v.docs.size,
      dispenseCount: v.count,
      drugNames: [...v.drugs],
    }));
}

// Skill 071: Repeated Prescription Reference Detector
export function detectRepeatedRxReferences(
  controlledRegister: ControlledRegisterRecord[],
): { prescriptionRef: string; count: number; patientNames: string[] }[] {
  const byRef = new Map<string, Set<string>>();
  const counts = new Map<string, number>();
  for (const r of controlledRegister) {
    const ref = r.prescriptionRef.trim().toUpperCase();
    if (!ref) continue;
    counts.set(ref, (counts.get(ref) ?? 0) + 1);
    const set = byRef.get(ref) ?? new Set<string>();
    set.add(r.patientName);
    byRef.set(ref, set);
  }
  return [...counts.entries()]
    .filter(([, count]) => count >= 2)
    .map(([prescriptionRef, count]) => ({
      prescriptionRef,
      count,
      patientNames: [...(byRef.get(prescriptionRef) ?? [])],
    }));
}

// Skill 076: Cashier Cash-Variance Behavioral Profiler
export function profileCashierShiftVariances(shifts: ShiftRecord[]): {
  cashierUid: string;
  cashierName: string;
  shiftsClosed: number;
  netVarianceCents: number;
  shortagePattern: boolean;
}[] {
  const map = new Map<string, { name: string; closed: number; netVar: number; shortages: number }>();
  for (const sh of shifts) {
    if (typeof sh.varianceCents !== "number") continue;
    const cur = map.get(sh.cashierUid) ?? {
      name: sh.cashierName,
      closed: 0,
      netVar: 0,
      shortages: 0,
    };
    cur.closed += 1;
    cur.netVar += sh.varianceCents;
    if (sh.varianceCents <= -500) cur.shortages += 1;
    map.set(sh.cashierUid, cur);
  }
  return [...map.entries()].map(([uid, v]) => ({
    cashierUid: uid,
    cashierName: v.name,
    shiftsClosed: v.closed,
    netVarianceCents: v.netVar,
    shortagePattern: v.shortages >= 2 || v.netVar <= -1500,
  }));
}

// Skill 080: Weekly Executive Threat & Compliance Digest
export function buildWeeklyThreatDigest(params: {
  sales: SaleRecord[];
  returns: ReturnRecord[];
  shifts: ShiftRecord[];
  sessions: SessionRecord[];
  controlledRegister: ControlledRegisterRecord[];
  auditChainIntact: boolean;
}): {
  threatLevel: "LOW" | "ELEVATED" | "CRITICAL";
  afterHoursCount: number;
  splitBillCount: number;
  controlledSmurfingCount: number;
  impossibleTravelCount: number;
  repeatedRxCount: number;
  summaryLine: string;
} {
  const afterHours = detectAfterHoursSales(params.sales);
  const splitBills = detectSplitBillStructuring(params.sales);
  const smurfing = detectControlledSmurfing(params.controlledRegister);
  const travel = detectImpossibleTravelAnomaly(params.sessions);
  const repeatedRx = detectRepeatedRxReferences(params.controlledRegister);

  const severityScore =
    (params.auditChainIntact ? 0 : 100) +
    travel.anomalies.length * 35 +
    smurfing.length * 30 +
    splitBills.flaggedCount * 15 +
    repeatedRx.length * 25 +
    afterHours.length * 10;

  const threatLevel =
    severityScore >= 50 ? "CRITICAL" : severityScore >= 15 ? "ELEVATED" : "LOW";

  return {
    threatLevel,
    afterHoursCount: afterHours.length,
    splitBillCount: splitBills.flaggedCount,
    controlledSmurfingCount: smurfing.length,
    impossibleTravelCount: travel.anomalies.length,
    repeatedRxCount: repeatedRx.length,
    summaryLine:
      threatLevel === "LOW"
        ? "Zero-Trust Sentinel nominal: SHA-256 chain intact, no split-bill structuring, smurfing, or impossible-travel incidents."
        : `Security Review Advised (${threatLevel}): ${afterHours.length} after-hours tx, ${splitBills.flaggedCount} split-bill pattern(s), ${smurfing.length} S2/S3 smurfing check(s), ${travel.anomalies.length} concurrent terminal alert(s).`,
  };
}

// Skill 193: Digital Fridge Temperature Data-Logger CSV Auto-Ingestor
export function parseFridgeDataLoggerCsv(csvText: string): {
  unitName: string;
  tempCelsius: number;
  timestampIso: string;
  inRange: boolean;
}[] {
  const lines = csvText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  const out: { unitName: string; tempCelsius: number; timestampIso: string; inRange: boolean }[] = [];

  for (const line of lines) {
    if (/^(timestamp|date|unit|temp)/i.test(line)) continue;
    const cols = line.split(/[,\t;]+/).map((c) => c.trim());
    const tempCol = cols.find((c) => /^-?\d+(\.\d+)?$/.test(c));
    if (!tempCol) continue;
    const tempCelsius = Number(tempCol);
    if (!Number.isFinite(tempCelsius) || tempCelsius < -40 || tempCelsius > 60) continue;
    const timestampIso =
      cols.find((c) => /\d{4}-\d{2}-\d{2}/.test(c)) ?? new Date().toISOString();
    const unitName =
      cols.find((c) => c !== tempCol && !/\d{4}-\d{2}-\d{2}/.test(c) && c.length >= 2) ??
      "USB Fridge Logger #1";
    out.push({
      unitName,
      tempCelsius,
      timestampIso,
      inRange: tempCelsius >= 2 && tempCelsius <= 8,
    });
  }
  return out;
}

// Skill 199: QuickBooks / Xero ERP Accounting Bridge CSV Builder
export function buildAccountingBridgeCsvRows(params: {
  sales: SaleRecord[];
  pettyExpenseTotalCents: number;
  currency: string;
}): string[][] {
  const rows: string[][] = [
    ["JournalDate", "AccountCode", "AccountName", "Debit", "Credit", "Currency", "Memo"],
  ];
  let cashTotal = 0;
  let cardTotal = 0;
  let revenueNet = 0;
  let vatTotal = 0;
  let opdTotal = 0;

  for (const s of params.sales) {
    if (s.voided) continue;
    if (s.paymentMethod === "CASH") cashTotal += s.total;
    else cardTotal += s.total;
    vatTotal += s.vatCents ?? 0;
    opdTotal += s.opdFeeCents ?? 0;
    revenueNet += Math.max(0, s.total - (s.vatCents ?? 0) - (s.opdFeeCents ?? 0));
  }

  const today = new Date().toISOString().slice(0, 10);
  const fmt = (c: number) => (c / 100).toFixed(2);
  rows.push([today, "1000", "Pharmacy Cash Register", fmt(cashTotal), "0.00", params.currency, "Cash POS Receipts"]);
  rows.push([today, "1020", "Card & QR Clearing Bank", fmt(cardTotal), "0.00", params.currency, "Card/Digital/Insurance POS"]);
  rows.push([today, "4000", "Pharmacy Sales Revenue", "0.00", fmt(revenueNet), params.currency, "Net Dispensing Revenue"]);
  rows.push([today, "2100", "Output VAT Payable", "0.00", fmt(vatTotal), params.currency, "Statutory VAT Collected"]);
  rows.push([today, "2200", "OPD Doctor Fee Clearing", "0.00", fmt(opdTotal), params.currency, "Doctor Consultation Pool"]);
  rows.push([today, "6100", "Petty Cash Operating Expenses", fmt(params.pettyExpenseTotalCents), "0.00", params.currency, "Branch Petty Disbursements"]);
  return rows;
}

