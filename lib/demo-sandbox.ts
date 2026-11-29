import {
  computeCreateChanges,
  computeDeleteChanges,
  computeFieldChanges,
  FieldChange,
  serializeChanges,
} from "./audit-diff";
import {
  computeAuditEntryHashSync,
  GENESIS_AUDIT_HASH,
} from "./crypto-audit";
import { allocateFEFO } from "./fefo";
import { DEFAULT_MAIN_BRANCH_ID, type PosSaleInput } from "./firestore-service";
import { fromCents } from "./money";
import type { GeneratedProposalDraft } from "./agent-engine";
import { anonymizePatientPiiSummary } from "./security-forensics";
import {
  AiProposalRecord,
  AuditEventRecord,
  BranchRecord,
  ColdChainLogRecord,
  ControlledRegisterRecord,
  DebtorRecord,
  DEFAULT_SETTINGS,
  DeliveryDispatchRecord,
  DeliveryStatus,
  DrugRecord,
  FIELD_LIMITS,
  LoyaltyCustomerRecord,
  NarcoticWastageRecord,
  PatientFamilyRecord,
  PettyExpenseRecord,
  PharmacySettings,
  PurchaseOrderRecord,
  PurchaseOrderStatus,
  ReturnRecord,
  SaleItemRecord,
  SaleRecord,
  ScheduleClass,
  SessionRecord,
  ShiftRecord,
  StockBatchRecord,
  StockTransferRecord,
  SupplierRecord,
  UserProfile,
  UserRole,
} from "./pharmacy-types";

export const DEMO_ACTOR = {
  uid: "demo_manager_001",
  name: "Demo Manager",
};

export const DEMO_PROFILE: UserProfile = {
  uid: DEMO_ACTOR.uid,
  pfno: "DEMO-1001",
  firstName: "Demo",
  lastName: "Manager",
  email: "demo-sandbox@ravanatech.local",
  role: "MANAGER",
  phone: "+94 11 000 0000",
  active: true,
  totpEnabled: false,
  createdAt: new Date("2026-01-01T08:00:00Z"),
  updatedAt: new Date("2026-01-01T08:00:00Z"),
};

export interface DemoSandboxState {
  settings: PharmacySettings;
  suppliers: SupplierRecord[];
  drugs: DrugRecord[];
  stocks: StockBatchRecord[];
  sales: SaleRecord[];
  saleItemsById: Record<string, SaleItemRecord[]>;
  debtors: DebtorRecord[];
  auditEvents: AuditEventRecord[];
  staff: UserProfile[];
  branches: BranchRecord[];
  stockTransfers: StockTransferRecord[];
  purchaseOrders: PurchaseOrderRecord[];
  controlledRegister: ControlledRegisterRecord[];
  returns: ReturnRecord[];
  shifts: ShiftRecord[];
  loyaltyCustomers: LoyaltyCustomerRecord[];
  sessions: SessionRecord[];
  aiProposals: AiProposalRecord[];
  coldChainLogs: ColdChainLogRecord[];
  pettyExpenses: PettyExpenseRecord[];
  narcoticWastage: NarcoticWastageRecord[];
  patientFamilies: PatientFamilyRecord[];
  deliveries: DeliveryDispatchRecord[];
}

function clamp(str: string | undefined, max: number): string {
  return (str ?? "").trim().slice(0, max);
}

function demoId(prefix: string): string {
  const rand =
    typeof crypto !== "undefined" && "randomUUID" in crypto
      ? crypto.randomUUID().replace(/-/g, "").slice(0, 10)
      : Math.random().toString(36).slice(2, 10);
  return `demo_${prefix}_${Date.now().toString(36)}_${rand}`;
}

function makeDemoSerial(prefix = "DEMO"): string {
  const t = Date.now().toString(36).toUpperCase();
  const r = Math.random().toString(36).slice(2, 6).toUpperCase();
  return `${prefix}-${t}-${r}`.slice(0, FIELD_LIMITS.serialMax);
}

function daysFromNow(days: number): Date {
  return new Date(Date.now() + days * 86_400_000);
}

function hoursAgo(hours: number): Date {
  return new Date(Date.now() - hours * 3_600_000);
}

const fmtCents = (v: unknown) =>
  typeof v === "number" && Number.isFinite(v) ? fromCents(v).toFixed(2) : "—";

const DRUG_FIELDS = [
  "name",
  "genericName",
  "category",
  "barcode",
  "form",
  "unit",
  "price",
  "reorderLevel",
  "isControlled",
  "scheduleClass",
] as const;

const SUPPLIER_FIELDS = ["name", "phone", "email", "location", "address"] as const;
const STAFF_FIELDS = ["pfno", "firstName", "lastName", "role", "phone", "active"] as const;
const SETTINGS_FIELDS = [
  "companyName",
  "appName",
  "currency",
  "branchName",
  "lowStockThreshold",
  "expiryAlertDays",
  "idleTimeoutMinutes",
  "maxDiscountPct",
  "requireStepUpForSensitive",
  "webhookUrl",
  "loyaltyEarnRate",
] as const;

function makeAudit(
  existingNewestFirst: AuditEventRecord[],
  action: string,
  description: string,
  meta?: {
    entity?: string;
    target?: string;
    changes?: FieldChange[];
    createdAt?: Date;
    userId?: string;
    userName?: string;
  },
): AuditEventRecord {
  const cleanAction = clamp(action, FIELD_LIMITS.actionMax);
  const cleanDesc = clamp(description, FIELD_LIMITS.descriptionMax);
  const entity = meta?.entity ? clamp(meta.entity, FIELD_LIMITS.entityMax) : undefined;
  const target = meta?.target ? clamp(meta.target, FIELD_LIMITS.targetMax) : undefined;
  const changes = meta?.changes ? serializeChanges(meta.changes) : undefined;
  const userId = meta?.userId || DEMO_ACTOR.uid;
  const userName = meta?.userName || DEMO_ACTOR.name;
  const prevHash =
    existingNewestFirst.find((e) => Boolean(e.entryHash))?.entryHash ??
    GENESIS_AUDIT_HASH;
  const entryHash = computeAuditEntryHashSync(prevHash, {
    userId,
    action: cleanAction,
    description: cleanDesc,
    entity,
    target,
    changes,
  });

  const latestPrevMs = existingNewestFirst[0]?.createdAt.getTime() ?? 0;
  return {
    id: demoId("evt"),
    userId,
    userName,
    action: cleanAction,
    description: cleanDesc,
    entity,
    target,
    changes,
    prevHash,
    entryHash,
    createdAt: meta?.createdAt ?? new Date(Math.max(Date.now(), latestPrevMs + 1)),
  };
}

export function createInitialDemoState(): DemoSandboxState {
  const sup1: SupplierRecord = {
    id: "demo_sup_medcore",
    name: "MedCore Global Pharma Distributors",
    phone: "+1-415-555-0182",
    email: "orders@medcoreglobal.example",
    location: "San Francisco / Global Hub",
    createdBy: DEMO_ACTOR.uid,
    createdAt: daysFromNow(-45),
    updatedAt: daysFromNow(-45),
  };
  const sup2: SupplierRecord = {
    id: "demo_sup_ceylon",
    name: "Ceylon LifeSciences Logistics",
    phone: "+94-11-255-0140",
    email: "supply@ceylonlifesciences.example",
    location: "Colombo",
    createdBy: DEMO_ACTOR.uid,
    createdAt: daysFromNow(-30),
    updatedAt: daysFromNow(-30),
  };

  const branches: BranchRecord[] = [
    {
      id: DEFAULT_MAIN_BRANCH_ID,
      code: "MAIN-01",
      name: "Demo Sandbox Flagship",
      city: "Colombo 03",
      phone: "+94 11 255 0100",
      active: true,
      createdBy: DEMO_ACTOR.uid,
      createdAt: daysFromNow(-60),
      updatedAt: daysFromNow(-60),
    },
    {
      id: "demo_branch_kandy",
      code: "KDY-02",
      name: "Kandy City Dispensary",
      city: "Kandy",
      phone: "+94 81 222 0450",
      active: true,
      createdBy: DEMO_ACTOR.uid,
      createdAt: daysFromNow(-30),
      updatedAt: daysFromNow(-30),
    },
  ];

  const drugs: DrugRecord[] = [
    {
      id: "demo_drug_01",
      name: "Paracetamol 500mg",
      genericName: "Acetaminophen",
      category: "Analgesic",
      barcode: "890100100001",
      form: "Tablet",
      unit: "tabs",
      price: 150,
      reorderLevel: 50,
      isControlled: false,
      scheduleClass: "OTC",
      createdBy: DEMO_ACTOR.uid,
      createdAt: daysFromNow(-30),
      updatedAt: daysFromNow(-10),
    },
    {
      id: "demo_drug_02",
      name: "Amoxicillin 500mg",
      genericName: "Amoxicillin Trihydrate",
      category: "Antibiotic",
      barcode: "890100100002",
      form: "Capsule",
      unit: "caps",
      price: 420,
      reorderLevel: 30,
      isControlled: false,
      scheduleClass: "PRESCRIPTION",
      createdBy: DEMO_ACTOR.uid,
      createdAt: daysFromNow(-30),
      updatedAt: daysFromNow(-10),
    },
    {
      id: "demo_drug_03",
      name: "Omeprazole 20mg",
      genericName: "Omeprazole DR",
      category: "Gastrointestinal",
      barcode: "890100100003",
      form: "Capsule",
      unit: "caps",
      price: 380,
      reorderLevel: 25,
      isControlled: false,
      scheduleClass: "PRESCRIPTION",
      createdBy: DEMO_ACTOR.uid,
      createdAt: daysFromNow(-25),
      updatedAt: daysFromNow(-8),
    },
    {
      id: "demo_drug_04",
      name: "Atorvastatin 20mg",
      genericName: "Atorvastatin Calcium",
      category: "Cardiovascular",
      barcode: "890100100004",
      form: "Tablet",
      unit: "tabs",
      price: 650,
      reorderLevel: 20,
      isControlled: false,
      scheduleClass: "PRESCRIPTION",
      createdBy: DEMO_ACTOR.uid,
      createdAt: daysFromNow(-20),
      updatedAt: daysFromNow(-6),
    },
    {
      id: "demo_drug_05",
      name: "Metformin 500mg XR",
      genericName: "Metformin HCl",
      category: "Diabetes & Endocrine",
      barcode: "890100100005",
      form: "Tablet",
      unit: "tabs",
      price: 290,
      reorderLevel: 40,
      isControlled: false,
      scheduleClass: "PRESCRIPTION",
      createdBy: DEMO_ACTOR.uid,
      createdAt: daysFromNow(-18),
      updatedAt: daysFromNow(-5),
    },
    {
      id: "demo_drug_06",
      name: "Salbutamol Inhaler 100mcg",
      genericName: "Albuterol Sulfate",
      category: "Respiratory",
      barcode: "890100100006",
      form: "Inhaler",
      unit: "pcs",
      price: 1250,
      reorderLevel: 10,
      isControlled: false,
      scheduleClass: "PRESCRIPTION",
      createdBy: DEMO_ACTOR.uid,
      createdAt: daysFromNow(-15),
      updatedAt: daysFromNow(-4),
    },
    {
      id: "demo_drug_07",
      name: "Azithromycin 250mg",
      genericName: "Azithromycin Dihydrate",
      category: "Antibiotic",
      barcode: "890100100007",
      form: "Tablet",
      unit: "tabs",
      price: 540,
      reorderLevel: 15,
      isControlled: false,
      scheduleClass: "PRESCRIPTION",
      createdBy: DEMO_ACTOR.uid,
      createdAt: daysFromNow(-12),
      updatedAt: daysFromNow(-2),
    },
    {
      id: "demo_drug_08",
      name: "Diazepam 5mg (Schedule II)",
      genericName: "Diazepam",
      category: "Psychiatric & Controlled",
      barcode: "890100100008",
      form: "Tablet",
      unit: "tabs",
      price: 890,
      reorderLevel: 20,
      isControlled: true,
      scheduleClass: "CONTROLLED_S2",
      createdBy: DEMO_ACTOR.uid,
      createdAt: daysFromNow(-10),
      updatedAt: daysFromNow(-2),
    },
  ];

  const stocks: StockBatchRecord[] = [
    {
      id: "demo_stk_01a",
      drugId: "demo_drug_01",
      drugName: "Paracetamol 500mg",
      supplierId: sup1.id,
      supplierName: sup1.name,
      batchNo: "PCM-FEFO-1",
      branchId: DEFAULT_MAIN_BRANCH_ID,
      quantity: 120,
      remaining: 80,
      buyingPrice: 95,
      sellingPrice: 150,
      expiryDate: daysFromNow(25),
      quarantined: false,
      createdBy: DEMO_ACTOR.uid,
      createdAt: daysFromNow(-40),
      updatedAt: daysFromNow(-2),
    },
    {
      id: "demo_stk_01b",
      drugId: "demo_drug_01",
      drugName: "Paracetamol 500mg",
      supplierId: sup1.id,
      supplierName: sup1.name,
      batchNo: "PCM-NEW-2",
      branchId: DEFAULT_MAIN_BRANCH_ID,
      quantity: 400,
      remaining: 400,
      buyingPrice: 98,
      sellingPrice: 150,
      expiryDate: daysFromNow(365),
      quarantined: false,
      createdBy: DEMO_ACTOR.uid,
      createdAt: daysFromNow(-10),
      updatedAt: daysFromNow(-10),
    },
    {
      id: "demo_stk_02",
      drugId: "demo_drug_02",
      drugName: "Amoxicillin 500mg",
      supplierId: sup1.id,
      supplierName: sup1.name,
      batchNo: "AMX-2026A",
      branchId: DEFAULT_MAIN_BRANCH_ID,
      quantity: 200,
      remaining: 180,
      buyingPrice: 270,
      sellingPrice: 420,
      expiryDate: daysFromNow(180),
      quarantined: false,
      createdBy: DEMO_ACTOR.uid,
      createdAt: daysFromNow(-20),
      updatedAt: daysFromNow(-1),
    },
    {
      id: "demo_stk_03",
      drugId: "demo_drug_03",
      drugName: "Omeprazole 20mg",
      supplierId: sup2.id,
      supplierName: sup2.name,
      batchNo: "OMP-SOON",
      branchId: DEFAULT_MAIN_BRANCH_ID,
      quantity: 120,
      remaining: 120,
      buyingPrice: 245,
      sellingPrice: 380,
      expiryDate: daysFromNow(14),
      quarantined: false,
      createdBy: DEMO_ACTOR.uid,
      createdAt: daysFromNow(-35),
      updatedAt: daysFromNow(-5),
    },
    {
      id: "demo_stk_04",
      drugId: "demo_drug_04",
      drugName: "Atorvastatin 20mg",
      supplierId: sup1.id,
      supplierName: sup1.name,
      batchNo: "ATV-290D",
      branchId: DEFAULT_MAIN_BRANCH_ID,
      quantity: 100,
      remaining: 90,
      buyingPrice: 420,
      sellingPrice: 650,
      expiryDate: daysFromNow(290),
      quarantined: false,
      createdBy: DEMO_ACTOR.uid,
      createdAt: daysFromNow(-14),
      updatedAt: daysFromNow(-3),
    },
    {
      id: "demo_stk_05",
      drugId: "demo_drug_05",
      drugName: "Metformin 500mg XR",
      supplierId: sup2.id,
      supplierName: sup2.name,
      batchNo: "MET-LOW8",
      branchId: DEFAULT_MAIN_BRANCH_ID,
      quantity: 50,
      remaining: 8,
      buyingPrice: 190,
      sellingPrice: 290,
      expiryDate: daysFromNow(220),
      quarantined: false,
      createdBy: DEMO_ACTOR.uid,
      createdAt: daysFromNow(-15),
      updatedAt: daysFromNow(-1),
    },
    {
      id: "demo_stk_06",
      drugId: "demo_drug_06",
      drugName: "Salbutamol Inhaler 100mcg",
      supplierId: sup1.id,
      supplierName: sup1.name,
      batchNo: "SLB-INH4",
      branchId: DEFAULT_MAIN_BRANCH_ID,
      quantity: 24,
      remaining: 24,
      buyingPrice: 810,
      sellingPrice: 1250,
      expiryDate: daysFromNow(420),
      quarantined: false,
      createdBy: DEMO_ACTOR.uid,
      createdAt: daysFromNow(-8),
      updatedAt: daysFromNow(-8),
    },
    {
      id: "demo_stk_08",
      drugId: "demo_drug_08",
      drugName: "Diazepam 5mg (Schedule II)",
      supplierId: sup2.id,
      supplierName: sup2.name,
      batchNo: "DZP-CTRL-01",
      branchId: DEFAULT_MAIN_BRANCH_ID,
      quantity: 40,
      remaining: 40,
      buyingPrice: 550,
      sellingPrice: 890,
      expiryDate: daysFromNow(310),
      quarantined: false,
      createdBy: DEMO_ACTOR.uid,
      createdAt: daysFromNow(-7),
      updatedAt: daysFromNow(-7),
    },
  ];

  const sale1Items: SaleItemRecord[] = [
    {
      id: "demo_si_01",
      drugId: "demo_drug_01",
      drugName: "Paracetamol 500mg",
      quantity: 10,
      price: 150,
      unit: "tabs",
    },
    {
      id: "demo_si_02",
      drugId: "demo_drug_02",
      drugName: "Amoxicillin 500mg",
      quantity: 6,
      price: 420,
      unit: "caps",
    },
  ];

  const sale2Items: SaleItemRecord[] = [
    {
      id: "demo_si_03",
      drugId: "demo_drug_06",
      drugName: "Salbutamol Inhaler 100mcg",
      quantity: 1,
      price: 1250,
      unit: "pcs",
    },
  ];

  const sales: SaleRecord[] = [
    {
      id: "demo_sale_01",
      serial: "DEMO-TX-1042",
      total: 4020,
      paid: 4500,
      discount: 0,
      balance: 480,
      paymentMethod: "CASH",
      customerName: "Kasun Wijesinghe",
      branchId: DEFAULT_MAIN_BRANCH_ID,
      loyaltyPhone: "+94774128890",
      loyaltyPointsEarned: 40,
      itemCount: 2,
      soldBy: DEMO_ACTOR.uid,
      soldByName: DEMO_ACTOR.name,
      createdAt: hoursAgo(2),
      items: sale1Items,
    },
    {
      id: "demo_sale_02",
      serial: "DEMO-TX-1041",
      total: 1250,
      paid: 1250,
      discount: 0,
      balance: 0,
      paymentMethod: "CARD",
      customerName: "Dilani Jayawardena",
      branchId: DEFAULT_MAIN_BRANCH_ID,
      itemCount: 1,
      soldBy: "demo_pharm_002",
      soldByName: "Nadeesha Silva",
      createdAt: daysFromNow(-1),
      items: sale2Items,
    },
  ];

  const debtors: DebtorRecord[] = [
    {
      id: "demo_deb_01",
      name: "Nimal Perera",
      phone: "+94 77 412 8890",
      drugId: "demo_drug_04",
      drugName: "Atorvastatin 20mg",
      quantity: 10,
      amountOwed: 6500,
      deposit: 2500,
      settled: false,
      dueDate: daysFromNow(7),
      createdBy: DEMO_ACTOR.uid,
      createdAt: daysFromNow(-2),
      updatedAt: daysFromNow(-1),
    },
    {
      id: "demo_deb_02",
      name: "Kamala Fernando",
      phone: "+94 71 902 3311",
      drugId: "demo_drug_01",
      drugName: "Paracetamol 500mg",
      quantity: 20,
      amountOwed: 3000,
      deposit: 3000,
      settled: true,
      dueDate: daysFromNow(-1),
      createdBy: DEMO_ACTOR.uid,
      createdAt: daysFromNow(-6),
      updatedAt: daysFromNow(-2),
    },
  ];

  const staff: UserProfile[] = [
    DEMO_PROFILE,
    {
      uid: "demo_pharm_002",
      pfno: "DEMO-2004",
      firstName: "Nadeesha",
      lastName: "Silva",
      email: "nadeesha.demo@ravanatech.local",
      role: "PHARMACIST",
      phone: "+94 77 200 1122",
      active: true,
      createdAt: daysFromNow(-20),
      updatedAt: daysFromNow(-3),
    },
    {
      uid: "demo_pharm_003",
      pfno: "DEMO-2009",
      firstName: "Tharindu",
      lastName: "Bandara",
      email: "tharindu.demo@ravanatech.local",
      role: "PHARMACIST",
      active: false,
      createdAt: daysFromNow(-2),
      updatedAt: daysFromNow(-2),
    },
  ];

  const purchaseOrders: PurchaseOrderRecord[] = [
    {
      id: "demo_po_01",
      poNumber: "PO-DEMO-8801",
      supplierId: sup2.id,
      supplierName: sup2.name,
      status: "ORDERED",
      itemsCount: 1,
      totalCostCents: 35000,
      itemsSummary: JSON.stringify([
        {
          drugId: "demo_drug_07",
          drugName: "Azithromycin 250mg",
          unit: "tabs",
          orderedQty: 100,
          unitCostCents: 350,
        },
      ]),
      notes: "Urgent restock for out-of-stock antibiotic",
      createdBy: DEMO_ACTOR.uid,
      createdByName: DEMO_ACTOR.name,
      createdAt: hoursAgo(6),
      updatedAt: hoursAgo(5),
    },
  ];

  const shifts: ShiftRecord[] = [
    {
      id: "demo_shift_01",
      branchId: DEFAULT_MAIN_BRANCH_ID,
      cashierUid: DEMO_ACTOR.uid,
      cashierName: DEMO_ACTOR.name,
      openingFloatCents: 5000,
      expectedCashCents: 9020,
      status: "OPEN",
      notes: "Morning Dispensary Counter 1",
      openedAt: hoursAgo(4),
    },
  ];

  const loyaltyCustomers: LoyaltyCustomerRecord[] = [
    {
      id: "demo_cust_kasun",
      phone: "+94774128890",
      name: "Kasun Wijesinghe",
      points: 185,
      lifetimeSpendCents: 18500,
      visits: 6,
      createdBy: DEMO_ACTOR.uid,
      createdAt: daysFromNow(-20),
      updatedAt: hoursAgo(2),
    },
  ];

  const sessions: SessionRecord[] = [
    {
      id: "demo_sess_01",
      uid: DEMO_ACTOR.uid,
      userName: DEMO_ACTOR.name,
      email: DEMO_PROFILE.email,
      role: "MANAGER",
      deviceLabel: "Counter 1 · Chrome Desktop POS",
      branchName: "Demo Sandbox Flagship",
      revoked: false,
      lastActiveAt: new Date(),
      createdAt: hoursAgo(4),
    },
    {
      id: "demo_sess_02",
      uid: "demo_pharm_002",
      userName: "Nadeesha Silva",
      email: "nadeesha.demo@ravanatech.local",
      role: "PHARMACIST",
      deviceLabel: "Dispensary Tablet · Safari PWA",
      branchName: "Demo Sandbox Flagship",
      revoked: false,
      lastActiveAt: hoursAgo(1),
      createdAt: hoursAgo(5),
    },
  ];

  const evt1 = makeAudit(
    [],
    "SYSTEM_SANDBOX",
    "Initialized isolated Demo Sandbox session (production DB untouched)",
    { entity: "System", target: "Demo Sandbox", createdAt: daysFromNow(-2) },
  );
  const evt2 = makeAudit(
    [evt1],
    "DRUG_UPDATE",
    "Updated drug Paracetamol 500mg",
    {
      entity: "Drug",
      target: "Paracetamol 500mg",
      changes: [
        { field: "price", before: "1.40", after: "1.50" },
        { field: "reorderLevel", before: "40", after: "50" },
      ],
      createdAt: daysFromNow(-1),
      userId: "demo_pharm_002",
      userName: "Nadeesha Silva",
    },
  );
  const evt3 = makeAudit(
    [evt2, evt1],
    "SALE",
    "Completed sale DEMO-TX-1042 (2 item lines · total 40.20)",
    {
      entity: "Sale",
      target: "DEMO-TX-1042",
      changes: [
        { field: "total", before: "0.00", after: "40.20" },
        { field: "paymentMethod", before: "—", after: "CASH" },
      ],
      createdAt: hoursAgo(2),
    },
  );

  return {
    settings: {
      ...DEFAULT_SETTINGS,
      branchName: "Demo Sandbox Flagship",
    },
    suppliers: [sup1, sup2],
    drugs,
    stocks,
    sales,
    saleItemsById: {
      demo_sale_01: sale1Items,
      demo_sale_02: sale2Items,
    },
    debtors,
    auditEvents: [evt3, evt2, evt1],
    staff,
    branches,
    stockTransfers: [],
    purchaseOrders,
    controlledRegister: [],
    returns: [],
    shifts,
    loyaltyCustomers,
    sessions,
    aiProposals: [
      {
        id: "demo_aip_01",
        proposalKey: "po_demo_sup_ceylon_demo_drug_05",
        type: "PO_DRAFT",
        severity: "CRITICAL",
        title: "Smart Restock Draft PO · Ceylon LifeSciences Logistics",
        summary:
          "Metformin 500mg XR is below safety reorder threshold (8 tabs remaining vs 40 reorder level). Forecast recommends ordering 112 tabs.",
        recommendedAction: "Approve to create Draft Purchase Order",
        payloadJson: JSON.stringify({
          supplierId: sup2.id,
          supplierName: sup2.name,
          totalCostCents: 112 * 190,
          items: [
            {
              drugId: "demo_drug_05",
              drugName: "Metformin 500mg XR",
              unit: "tabs",
              orderedQty: 112,
              unitCostCents: 190,
            },
          ],
        }),
        status: "PENDING",
        createdBy: DEMO_ACTOR.uid,
        createdByName: "Autonomous Agent",
        createdAt: hoursAgo(1),
        updatedAt: hoursAgo(1),
      },
      {
        id: "demo_aip_02",
        proposalKey: "transfer_demo_stk_03_demo_branch_kandy",
        type: "BRANCH_TRANSFER",
        severity: "CRITICAL",
        title: "Transfer Expiring Omeprazole 20mg (14d left)",
        summary:
          "Batch OMP-SOON has 120 caps expiring in 14 day(s). Rebalance 60 caps to Kandy City Dispensary to prevent expiry write-off.",
        recommendedAction: "Approve transfer of 60 caps to KDY-02",
        payloadJson: JSON.stringify({
          fromBranchId: DEFAULT_MAIN_BRANCH_ID,
          toBranchId: "demo_branch_kandy",
          toBranchName: "Kandy City Dispensary",
          drugId: "demo_drug_03",
          drugName: "Omeprazole 20mg",
          quantity: 60,
          daysLeft: 14,
        }),
        status: "PENDING",
        createdBy: DEMO_ACTOR.uid,
        createdByName: "Autonomous Agent",
        createdAt: hoursAgo(1),
        updatedAt: hoursAgo(1),
      },
    ],
    coldChainLogs: [
      {
        id: "demo_cc_01",
        unitName: "Main Vaccine & Insulin Fridge A",
        tempCelsius: 4.8,
        inRange: true,
        excursionBatchesFlagged: 0,
        notes: "Morning GSP shift verification",
        recordedBy: DEMO_ACTOR.uid,
        recordedByName: DEMO_ACTOR.name,
        createdAt: hoursAgo(3),
      },
    ],
    pettyExpenses: [
      {
        id: "demo_exp_01",
        category: "Logistics & Cold Pack",
        description: "Dry ice & thermal courier pouches",
        amountCents: 1450,
        voucherRef: "PCV-2026-01",
        branchId: DEFAULT_MAIN_BRANCH_ID,
        recordedBy: DEMO_ACTOR.uid,
        recordedByName: DEMO_ACTOR.name,
        createdAt: hoursAgo(5),
      },
    ],
    narcoticWastage: [],
    patientFamilies: [
      {
        id: "demo_fam_01",
        householdName: "Wijesinghe Family",
        primaryPhone: "+94774128890",
        membersSummary: "Kasun (44), Anoma (41), Kavindu (8)",
        sharedAllergies: "Penicillin",
        chronicConditions: "Type-2 Diabetes, Dyslipidemia",
        adherenceScore: 94,
        createdBy: DEMO_ACTOR.uid,
        createdAt: daysFromNow(-12),
        updatedAt: hoursAgo(4),
      },
    ],
    deliveries: [
      {
        id: "demo_del_01",
        saleSerial: "DEMO-TX-1042",
        patientName: "Kasun Wijesinghe",
        patientPhone: "+94774128890",
        address: "42 Galle Road, Colombo 03",
        riderName: "Ruwan Express",
        otpCode: "482910",
        status: "DISPATCHED",
        notes: "Call upon arrival",
        createdBy: DEMO_ACTOR.uid,
        createdAt: hoursAgo(1),
        updatedAt: hoursAgo(1),
      },
    ],
  };
}

export function demoLogActivity(
  state: DemoSandboxState,
  input: {
    action: string;
    description: string;
    entity?: string;
    target?: string;
    changes?: FieldChange[];
  },
): DemoSandboxState {
  return {
    ...state,
    auditEvents: [
      makeAudit(state.auditEvents, input.action, input.description, {
        entity: input.entity,
        target: input.target,
        changes: input.changes,
      }),
      ...state.auditEvents,
    ],
  };
}

export function demoSaveDrug(
  state: DemoSandboxState,
  input: {
    id?: string;
    name: string;
    genericName?: string;
    category?: string;
    barcode?: string;
    form: string;
    unit: string;
    priceCents: number;
    reorderLevel: number;
    isControlled?: boolean;
    scheduleClass?: ScheduleClass;
  },
): DemoSandboxState {
  const now = new Date();
  const cleanName = clamp(input.name, FIELD_LIMITS.drugNameMax);
  const sc: ScheduleClass =
    input.scheduleClass || (input.isControlled ? "CONTROLLED_S2" : "OTC");
  const ctrl = Boolean(
    input.isControlled || sc === "CONTROLLED_S2" || sc === "NARCOTIC_S3",
  );
  const nextFields = {
    name: cleanName,
    genericName: input.genericName?.trim()
      ? clamp(input.genericName, FIELD_LIMITS.genericNameMax)
      : undefined,
    category: input.category?.trim()
      ? clamp(input.category, FIELD_LIMITS.categoryMax)
      : undefined,
    barcode: input.barcode?.trim()
      ? clamp(input.barcode, FIELD_LIMITS.barcodeMax)
      : undefined,
    form: clamp(input.form, FIELD_LIMITS.formMax),
    unit: clamp(input.unit, FIELD_LIMITS.unitMax),
    price: Math.max(0, Math.round(input.priceCents)),
    reorderLevel: Math.max(0, Math.round(input.reorderLevel)),
    isControlled: ctrl,
    scheduleClass: sc,
  };

  if (input.id) {
    const existing = state.drugs.find((d) => d.id === input.id);
    const changes = computeFieldChanges(
      (existing ?? {}) as unknown as Record<string, unknown>,
      nextFields as unknown as Record<string, unknown>,
      DRUG_FIELDS,
      { price: fmtCents },
    );
    const drugs = state.drugs.map((d) =>
      d.id === input.id ? { ...d, ...nextFields, updatedAt: now } : d,
    );
    return {
      ...state,
      drugs,
      auditEvents: [
        makeAudit(state.auditEvents, "DRUG_UPDATE", `Updated drug ${cleanName}`, {
          entity: "Drug",
          target: cleanName,
          changes,
        }),
        ...state.auditEvents,
      ],
    };
  }

  const nextDrug: DrugRecord = {
    id: demoId("drug"),
    ...nextFields,
    createdBy: DEMO_ACTOR.uid,
    createdAt: now,
    updatedAt: now,
  };

  return {
    ...state,
    drugs: [...state.drugs, nextDrug].sort((a, b) => a.name.localeCompare(b.name)),
    auditEvents: [
      makeAudit(
        state.auditEvents,
        "DRUG_ADD",
        `Added drug ${cleanName} to demo catalog`,
        {
          entity: "Drug",
          target: cleanName,
          changes: computeCreateChanges(
            nextFields as unknown as Record<string, unknown>,
            DRUG_FIELDS,
            { price: fmtCents },
          ),
        },
      ),
      ...state.auditEvents,
    ],
  };
}

export function demoRemoveDrug(
  state: DemoSandboxState,
  drugId: string,
  drugName: string,
): DemoSandboxState {
  const existing = state.drugs.find((d) => d.id === drugId);
  return {
    ...state,
    drugs: state.drugs.filter((d) => d.id !== drugId),
    auditEvents: [
      makeAudit(state.auditEvents, "DRUG_DELETE", `Deleted drug ${drugName}`, {
        entity: "Drug",
        target: drugName,
        changes: computeDeleteChanges(
          (existing ?? { name: drugName }) as unknown as Record<string, unknown>,
          DRUG_FIELDS,
          { price: fmtCents },
        ),
      }),
      ...state.auditEvents,
    ],
  };
}

export function demoSaveSupplier(
  state: DemoSandboxState,
  input: {
    id?: string;
    name: string;
    phone: string;
    email?: string;
    address?: string;
    location?: string;
  },
): DemoSandboxState {
  const now = new Date();
  const nextFields = {
    name: clamp(input.name, FIELD_LIMITS.supplierNameMax),
    phone: clamp(input.phone, FIELD_LIMITS.phoneMax),
    email: input.email?.trim() ? clamp(input.email, FIELD_LIMITS.emailMax) : undefined,
    address: input.address?.trim() ? clamp(input.address, FIELD_LIMITS.addressMax) : undefined,
    location: input.location?.trim() ? clamp(input.location, FIELD_LIMITS.locationMax) : undefined,
  };

  if (input.id) {
    const existing = state.suppliers.find((s) => s.id === input.id);
    const changes = computeFieldChanges(
      (existing ?? {}) as unknown as Record<string, unknown>,
      nextFields as unknown as Record<string, unknown>,
      SUPPLIER_FIELDS,
    );
    const suppliers = state.suppliers.map((s) =>
      s.id === input.id ? { ...s, ...nextFields, updatedAt: now } : s,
    );
    return {
      ...state,
      suppliers,
      auditEvents: [
        makeAudit(
          state.auditEvents,
          "SUPPLIER_UPDATE",
          `Updated supplier ${nextFields.name}`,
          { entity: "Supplier", target: nextFields.name, changes },
        ),
        ...state.auditEvents,
      ],
    };
  }

  const next: SupplierRecord = {
    id: demoId("sup"),
    ...nextFields,
    createdBy: DEMO_ACTOR.uid,
    createdAt: now,
    updatedAt: now,
  };

  return {
    ...state,
    suppliers: [...state.suppliers, next].sort((a, b) => a.name.localeCompare(b.name)),
    auditEvents: [
      makeAudit(
        state.auditEvents,
        "SUPPLIER_ADD",
        `Added supplier ${nextFields.name}`,
        {
          entity: "Supplier",
          target: nextFields.name,
          changes: computeCreateChanges(
            nextFields as unknown as Record<string, unknown>,
            SUPPLIER_FIELDS,
          ),
        },
      ),
      ...state.auditEvents,
    ],
  };
}

export function demoRemoveSupplier(
  state: DemoSandboxState,
  supplier: SupplierRecord,
  activeBatchCount: number,
): DemoSandboxState {
  if (activeBatchCount > 0) {
    throw new Error("Cannot delete a supplier that has stock batches on record.");
  }
  return {
    ...state,
    suppliers: state.suppliers.filter((s) => s.id !== supplier.id),
    auditEvents: [
      makeAudit(
        state.auditEvents,
        "SUPPLIER_DELETE",
        `Deleted supplier ${supplier.name}`,
        {
          entity: "Supplier",
          target: supplier.name,
          changes: computeDeleteChanges(
            supplier as unknown as Record<string, unknown>,
            SUPPLIER_FIELDS,
          ),
        },
      ),
      ...state.auditEvents,
    ],
  };
}

export function demoReceiveStockBatch(
  state: DemoSandboxState,
  input: {
    drug: DrugRecord;
    supplier: SupplierRecord;
    batchNo?: string;
    branchId?: string;
    quantity: number;
    buyingPriceCents: number;
    sellingPriceCents: number;
    expiryDate: Date;
    syncDrugPrice: boolean;
  },
): DemoSandboxState {
  const now = new Date();
  const qty = Math.round(input.quantity);
  const buyingPrice = Math.max(0, Math.round(input.buyingPriceCents));
  const sellingPrice = Math.max(1, Math.round(input.sellingPriceCents));
  const nextBatch: StockBatchRecord = {
    id: demoId("stk"),
    drugId: input.drug.id,
    drugName: clamp(input.drug.name, FIELD_LIMITS.drugNameMax),
    supplierId: input.supplier.id,
    supplierName: clamp(input.supplier.name, FIELD_LIMITS.supplierNameMax),
    batchNo: input.batchNo?.trim() ? clamp(input.batchNo, FIELD_LIMITS.batchNoMax) : undefined,
    branchId:
      input.branchId && input.branchId !== "ALL"
        ? input.branchId
        : DEFAULT_MAIN_BRANCH_ID,
    quantity: qty,
    remaining: qty,
    buyingPrice,
    sellingPrice,
    expiryDate: input.expiryDate,
    quarantined: false,
    createdBy: DEMO_ACTOR.uid,
    createdAt: now,
    updatedAt: now,
  };

  const drugs = input.syncDrugPrice
    ? state.drugs.map((d) =>
        d.id === input.drug.id ? { ...d, price: sellingPrice, updatedAt: now } : d,
      )
    : state.drugs;

  return {
    ...state,
    drugs,
    stocks: [...state.stocks, nextBatch].sort(
      (a, b) => a.expiryDate.getTime() - b.expiryDate.getTime(),
    ),
    auditEvents: [
      makeAudit(
        state.auditEvents,
        "STOCK_ADD",
        `Received ${qty} ${input.drug.unit} of ${input.drug.name} from ${input.supplier.name}`,
        {
          entity: "StockBatch",
          target: input.drug.name,
          changes: [
            { field: "quantity", before: "0", after: `${qty} ${input.drug.unit}` },
            { field: "buyingPrice", before: "—", after: fmtCents(buyingPrice) },
            { field: "sellingPrice", before: fmtCents(input.drug.price), after: fmtCents(sellingPrice) },
            { field: "expiryDate", before: "—", after: input.expiryDate.toISOString().slice(0, 10) },
          ],
        },
      ),
      ...state.auditEvents,
    ],
  };
}

export function demoToggleStockQuarantine(
  state: DemoSandboxState,
  stock: StockBatchRecord,
): DemoSandboxState {
  const now = new Date();
  const nextQuarantined = !stock.quarantined;
  return {
    ...state,
    stocks: state.stocks.map((b) =>
      b.id === stock.id ? { ...b, quarantined: nextQuarantined, updatedAt: now } : b,
    ),
    auditEvents: [
      makeAudit(
        state.auditEvents,
        "STOCK_QUARANTINE",
        `${nextQuarantined ? "Quarantined" : "Released"} batch ${stock.batchNo || stock.id} of ${stock.drugName}`,
        {
          entity: "StockBatch",
          target: `${stock.drugName} (${stock.batchNo || stock.id})`,
          changes: [
            {
              field: "quarantined",
              before: String(stock.quarantined),
              after: String(nextQuarantined),
            },
          ],
        },
      ),
      ...state.auditEvents,
    ],
  };
}

export function demoRemoveStockBatch(
  state: DemoSandboxState,
  stock: StockBatchRecord,
): DemoSandboxState {
  return {
    ...state,
    stocks: state.stocks.filter((b) => b.id !== stock.id),
    auditEvents: [
      makeAudit(
        state.auditEvents,
        "STOCK_DELETE",
        `Deleted batch ${stock.batchNo || stock.id} of ${stock.drugName}`,
        {
          entity: "StockBatch",
          target: `${stock.drugName} (${stock.batchNo || stock.id})`,
          changes: [
            { field: "remaining", before: String(stock.remaining), after: "(deleted)" },
            { field: "expiryDate", before: stock.expiryDate.toISOString().slice(0, 10), after: "(deleted)" },
          ],
        },
      ),
      ...state.auditEvents,
    ],
  };
}

export function demoCompletePosSale(
  state: DemoSandboxState,
  input: PosSaleInput,
): { nextState: DemoSandboxState; sale: SaleRecord } {
  const merged = new Map<string, number>();
  for (const item of input.items) {
    merged.set(item.drugId, (merged.get(item.drugId) ?? 0) + item.qty);
  }

  const cleanBranchId =
    input.branchId && input.branchId !== "ALL" ? input.branchId : undefined;
  const nowMs = Date.now();
  const nextStocks = state.stocks.map((b) => ({ ...b }));
  const receiptItems: SaleItemRecord[] = [];
  const stockDiffs: FieldChange[] = [];
  const controlledItems: { drug: DrugRecord; qty: number }[] = [];
  let total = 0;
  let cogsCents = 0;
  const opdFee = Math.max(0, Math.round(input.opdFeeCents ?? 0));

  for (const [drugId, qty] of merged.entries()) {
    const drug = state.drugs.find((d) => d.id === drugId);
    if (!drug) throw new Error("A drug in your cart no longer exists.");
    if (drug.price <= 0) throw new Error(`${drug.name} has no selling price set.`);

    const liveBatches = nextStocks.filter((b) => {
      if (b.drugId !== drugId || b.quarantined || b.remaining <= 0) return false;
      if (b.expiryDate.getTime() <= nowMs) return false;
      if (cleanBranchId && (b.branchId || DEFAULT_MAIN_BRANCH_ID) !== cleanBranchId) {
        return false;
      }
      return true;
    });
    const allocations = allocateFEFO(liveBatches, qty);
    for (const alloc of allocations) {
      const target = nextStocks.find((b) => b.id === alloc.id)!;
      const beforeRem = target.remaining;
      target.remaining -= alloc.take;
      target.updatedAt = new Date(nowMs);
      cogsCents += target.buyingPrice * alloc.take;
      stockDiffs.push({
        field: `${drug.name} stock`,
        before: String(beforeRem),
        after: String(target.remaining),
      });
    }

    if (
      drug.isControlled ||
      drug.scheduleClass === "CONTROLLED_S2" ||
      drug.scheduleClass === "NARCOTIC_S3"
    ) {
      controlledItems.push({ drug, qty });
    }

    const firstLot = liveBatches[0];
    const unitSelling =
      firstLot?.mrpCents && firstLot.mrpCents > 0 ? firstLot.mrpCents : drug.price;
    total += unitSelling * qty;
    receiptItems.push({
      id: demoId("si"),
      drugId: drug.id,
      drugName: drug.name,
      quantity: qty,
      price: unitSelling,
      unit: drug.unit,
    });
  }

  total += opdFee;

  if (input.discountCents > total) {
    throw new Error("Discount cannot exceed the sale total.");
  }
  if (controlledItems.length > 0 && !input.controlledCompliance) {
    throw new Error("Controlled / Schedule II-III compliance details are required before dispensing.");
  }

  const saleId = demoId("sale");
  const serial = makeDemoSerial();
  const balance = input.paidCents + input.discountCents - total;
  const cleanPhone = clamp(input.loyaltyPhone, FIELD_LIMITS.phoneMax);
  const netSpend = Math.max(0, total - input.discountCents);
  const earnRate = Math.max(0, Math.round(input.loyaltyEarnRate ?? 1));
  const redeemed = Math.max(0, Math.round(input.loyaltyPointsRedeemed ?? 0));
  const earned = cleanPhone ? Math.floor(netSpend / 100) * earnRate : 0;

  const sale: SaleRecord = {
    id: saleId,
    serial,
    total,
    paid: input.paidCents,
    discount: input.discountCents,
    balance,
    paymentMethod: input.paymentMethod,
    customerName: input.customerName?.trim() || undefined,
    branchId: cleanBranchId,
    loyaltyPhone: cleanPhone || undefined,
    loyaltyPointsEarned: cleanPhone ? earned : undefined,
    loyaltyPointsRedeemed: redeemed > 0 ? redeemed : undefined,
    insuranceProvider: input.insuranceProvider?.trim() || undefined,
    insurancePolicyNo: input.insurancePolicyNo?.trim() || undefined,
    insuranceClaimCents: input.insuranceClaimCents || undefined,
    idempotencyKey: input.idempotencyKey,
    splitTendersJson: input.splitTendersJson,
    opdFeeCents: opdFee > 0 ? opdFee : undefined,
    vatCents: input.vatCents,
    cogsCents,
    mdrFeeCents: input.mdrFeeCents,
    hmacSignature: input.hmacSignature,
    itemCount: receiptItems.length,
    soldBy: DEMO_ACTOR.uid,
    soldByName: DEMO_ACTOR.name,
    createdAt: new Date(nowMs),
    items: receiptItems,
  };

  let nextControlled = state.controlledRegister;
  if (controlledItems.length > 0 && input.controlledCompliance) {
    const newEntries: ControlledRegisterRecord[] = controlledItems.map((c) => ({
      id: demoId("ctrl"),
      saleSerial: serial,
      drugId: c.drug.id,
      drugName: c.drug.name,
      scheduleClass: c.drug.scheduleClass || "CONTROLLED_S2",
      quantity: c.qty,
      unit: c.drug.unit,
      patientName: clamp(input.controlledCompliance!.patientName, FIELD_LIMITS.customerNameMax),
      patientIdNo: clamp(input.controlledCompliance!.patientIdNo, FIELD_LIMITS.regNoMax),
      doctorRegNo: clamp(input.controlledCompliance!.doctorRegNo, FIELD_LIMITS.regNoMax),
      prescriptionRef: clamp(input.controlledCompliance!.prescriptionRef, FIELD_LIMITS.regNoMax),
      dispensedBy: DEMO_ACTOR.uid,
      dispensedByName: DEMO_ACTOR.name,
      createdAt: new Date(nowMs),
    }));
    nextControlled = [...newEntries, ...nextControlled];
  }

  let nextLoyalty = state.loyaltyCustomers;
  if (cleanPhone) {
    const found = nextLoyalty.find((c) => c.phone === cleanPhone);
    if (found) {
      nextLoyalty = nextLoyalty.map((c) =>
        c.phone === cleanPhone
          ? {
              ...c,
              name: clamp(input.customerName || c.name, FIELD_LIMITS.customerNameMax),
              points: Math.max(0, c.points - redeemed + earned),
              lifetimeSpendCents: c.lifetimeSpendCents + netSpend,
              visits: c.visits + 1,
              updatedAt: new Date(nowMs),
            }
          : c,
      );
    } else {
      nextLoyalty = [
        {
          id: demoId("cust"),
          phone: cleanPhone,
          name: clamp(input.customerName || "Loyalty Member", FIELD_LIMITS.customerNameMax),
          points: Math.max(0, earned - redeemed),
          lifetimeSpendCents: netSpend,
          visits: 1,
          createdBy: DEMO_ACTOR.uid,
          createdAt: new Date(nowMs),
          updatedAt: new Date(nowMs),
        },
        ...nextLoyalty,
      ];
    }
  }

  let nextDebtors = state.debtors;
  if (balance < 0 && input.recordShortfallAsDebtor && receiptItems[0]) {
    const first = receiptItems[0];
    const owed = total - input.discountCents;
    const deposit = Math.min(input.paidCents, owed);
    nextDebtors = [
      {
        id: demoId("deb"),
        name: clamp(input.recordShortfallAsDebtor.name, FIELD_LIMITS.customerNameMax),
        phone: clamp(input.recordShortfallAsDebtor.phone, FIELD_LIMITS.phoneMax),
        drugId: first.drugId,
        drugName:
          receiptItems.length > 1
            ? clamp(`${first.drugName} +${receiptItems.length - 1} more`, FIELD_LIMITS.drugNameMax)
            : first.drugName,
        quantity: receiptItems.reduce((s, r) => s + r.quantity, 0),
        amountOwed: owed,
        deposit,
        settled: deposit >= owed,
        dueDate: input.recordShortfallAsDebtor.dueDate ?? null,
        createdBy: DEMO_ACTOR.uid,
        createdAt: new Date(nowMs),
        updatedAt: new Date(nowMs),
      },
      ...nextDebtors,
    ];
  }

  return {
    sale,
    nextState: {
      ...state,
      stocks: nextStocks,
      sales: [sale, ...state.sales],
      saleItemsById: {
        ...state.saleItemsById,
        [saleId]: receiptItems,
      },
      debtors: nextDebtors,
      controlledRegister: nextControlled,
      loyaltyCustomers: nextLoyalty,
      auditEvents: [
        makeAudit(
          state.auditEvents,
          controlledItems.length > 0 ? "CONTROLLED_DISPENSE" : "SALE",
          `Completed demo sale ${serial} (${receiptItems.length} item lines · total ${fmtCents(total)})`,
          {
            entity: "Sale",
            target: serial,
            changes: [
              { field: "total", before: "0.00", after: fmtCents(total) },
              { field: "paymentMethod", before: "—", after: input.paymentMethod },
              ...stockDiffs.slice(0, 6),
            ],
          },
        ),
        ...state.auditEvents,
      ],
    },
  };
}

export function demoProcessSaleReturn(
  state: DemoSandboxState,
  input: {
    sale: SaleRecord;
    drugId: string;
    drugName: string;
    quantity: number;
    refundCents: number;
    restocked: boolean;
    reason: string;
  },
): DemoSandboxState {
  const now = new Date();
  const creditNoteNo = makeDemoSerial("CN");
  const nextStocks = state.stocks.map((s) => ({ ...s }));
  let actuallyRestocked = false;

  if (input.restocked) {
    let rem = Math.round(input.quantity);
    const matching = nextStocks
      .filter((s) => s.drugId === input.drugId && s.remaining < s.quantity && !s.quarantined)
      .sort((a, b) => b.expiryDate.getTime() - a.expiryDate.getTime());
    for (const s of matching) {
      if (rem <= 0) break;
      const add = Math.min(rem, s.quantity - s.remaining);
      if (add > 0) {
        s.remaining += add;
        s.updatedAt = now;
        rem -= add;
        actuallyRestocked = true;
      }
    }
  }

  const nextReturn: ReturnRecord = {
    id: demoId("ret"),
    creditNoteNo,
    saleId: input.sale.id,
    saleSerial: input.sale.serial,
    drugId: input.drugId,
    drugName: input.drugName,
    quantity: Math.max(1, Math.round(input.quantity)),
    refundCents: Math.max(0, Math.round(input.refundCents)),
    restocked: actuallyRestocked,
    reason: clamp(input.reason, FIELD_LIMITS.notesMax),
    processedBy: DEMO_ACTOR.uid,
    processedByName: DEMO_ACTOR.name,
    createdAt: now,
  };

  return {
    ...state,
    stocks: nextStocks,
    returns: [nextReturn, ...state.returns],
    auditEvents: [
      makeAudit(
        state.auditEvents,
        "SALE_RETURN",
        `Issued credit note ${creditNoteNo} for sale ${input.sale.serial} (${input.drugName} x${input.quantity} · refund ${fmtCents(input.refundCents)})`,
        {
          entity: "Return",
          target: creditNoteNo,
          changes: [
            { field: "refundCents", before: "0.00", after: fmtCents(input.refundCents) },
            { field: "restocked", before: "false", after: String(actuallyRestocked) },
          ],
        },
      ),
      ...state.auditEvents,
    ],
  };
}

export function demoCreatePurchaseOrder(
  state: DemoSandboxState,
  input: {
    supplier: SupplierRecord;
    items: { drug: DrugRecord; orderedQty: number; unitCostCents: number }[];
    notes?: string;
    markOrdered?: boolean;
  },
): DemoSandboxState {
  const now = new Date();
  const poNumber = makeDemoSerial("PO");
  const totalCostCents = input.items.reduce(
    (s, it) => s + Math.max(1, Math.round(it.orderedQty)) * Math.max(0, Math.round(it.unitCostCents)),
    0,
  );
  const status: PurchaseOrderStatus = input.markOrdered ? "ORDERED" : "DRAFT";
  const nextPo: PurchaseOrderRecord = {
    id: demoId("po"),
    poNumber,
    supplierId: input.supplier.id,
    supplierName: input.supplier.name,
    status,
    itemsCount: input.items.length,
    totalCostCents,
    itemsSummary: JSON.stringify(
      input.items.map((it) => ({
        drugId: it.drug.id,
        drugName: it.drug.name,
        unit: it.drug.unit,
        orderedQty: Math.max(1, Math.round(it.orderedQty)),
        unitCostCents: Math.max(0, Math.round(it.unitCostCents)),
      })),
    ),
    notes: input.notes?.trim(),
    createdBy: DEMO_ACTOR.uid,
    createdByName: DEMO_ACTOR.name,
    createdAt: now,
    updatedAt: now,
  };

  return {
    ...state,
    purchaseOrders: [nextPo, ...state.purchaseOrders],
    auditEvents: [
      makeAudit(
        state.auditEvents,
        "PO_CREATE",
        `Created Purchase Order ${poNumber} for ${input.supplier.name}`,
        { entity: "PurchaseOrder", target: poNumber },
      ),
      ...state.auditEvents,
    ],
  };
}

export function demoUpdatePurchaseOrderStatus(
  state: DemoSandboxState,
  po: PurchaseOrderRecord,
  status: PurchaseOrderStatus,
): DemoSandboxState {
  const now = new Date();
  return {
    ...state,
    purchaseOrders: state.purchaseOrders.map((p) =>
      p.id === po.id ? { ...p, status, updatedAt: now } : p,
    ),
    auditEvents: [
      makeAudit(
        state.auditEvents,
        "PO_STATUS",
        `Updated PO ${po.poNumber} status to ${status}`,
        {
          entity: "PurchaseOrder",
          target: po.poNumber,
          changes: [{ field: "status", before: po.status, after: status }],
        },
      ),
      ...state.auditEvents,
    ],
  };
}

export function demoReceivePurchaseOrderGrn(
  state: DemoSandboxState,
  po: PurchaseOrderRecord,
  grnLines: {
    drug: DrugRecord;
    supplier: SupplierRecord;
    batchNo?: string;
    branchId?: string;
    quantity: number;
    buyingPriceCents: number;
    sellingPriceCents: number;
    expiryDate: Date;
  }[],
): DemoSandboxState {
  const now = new Date();
  const createdBatches: StockBatchRecord[] = grnLines.map((line) => {
    const qty = Math.max(1, Math.round(line.quantity));
    return {
      id: demoId("stk"),
      drugId: line.drug.id,
      drugName: line.drug.name,
      supplierId: line.supplier.id,
      supplierName: line.supplier.name,
      batchNo: line.batchNo?.trim(),
      branchId:
        line.branchId && line.branchId !== "ALL"
          ? line.branchId
          : DEFAULT_MAIN_BRANCH_ID,
      quantity: qty,
      remaining: qty,
      buyingPrice: Math.max(0, Math.round(line.buyingPriceCents)),
      sellingPrice: Math.max(1, Math.round(line.sellingPriceCents)),
      expiryDate: line.expiryDate,
      quarantined: false,
      createdBy: DEMO_ACTOR.uid,
      createdAt: now,
      updatedAt: now,
    };
  });

  return {
    ...state,
    stocks: [...state.stocks, ...createdBatches].sort(
      (a, b) => a.expiryDate.getTime() - b.expiryDate.getTime(),
    ),
    purchaseOrders: state.purchaseOrders.map((p) =>
      p.id === po.id ? { ...p, status: "RECEIVED", updatedAt: now } : p,
    ),
    auditEvents: [
      makeAudit(
        state.auditEvents,
        "PO_GRN_RECEIVE",
        `Received GRN for PO ${po.poNumber} (${createdBatches.length} batches stocked)`,
        { entity: "PurchaseOrder", target: po.poNumber },
      ),
      ...state.auditEvents,
    ],
  };
}

export function demoSaveBranch(
  state: DemoSandboxState,
  input: {
    id?: string;
    code: string;
    name: string;
    city?: string;
    phone?: string;
    active: boolean;
  },
): DemoSandboxState {
  const now = new Date();
  const cleanCode = clamp(input.code, FIELD_LIMITS.pfnoMax).toUpperCase();
  const cleanName = clamp(input.name, FIELD_LIMITS.branchNameMax);
  if (input.id) {
    return {
      ...state,
      branches: state.branches.map((b) =>
        b.id === input.id
          ? {
              ...b,
              code: cleanCode,
              name: cleanName,
              city: input.city?.trim(),
              phone: input.phone?.trim(),
              active: input.active,
              updatedAt: now,
            }
          : b,
      ),
      auditEvents: [
        makeAudit(state.auditEvents, "BRANCH_UPDATE", `Updated branch ${cleanName}`, {
          entity: "Branch",
          target: cleanName,
        }),
        ...state.auditEvents,
      ],
    };
  }
  const nextBranch: BranchRecord = {
    id: demoId("branch"),
    code: cleanCode,
    name: cleanName,
    city: input.city?.trim(),
    phone: input.phone?.trim(),
    active: input.active,
    createdBy: DEMO_ACTOR.uid,
    createdAt: now,
    updatedAt: now,
  };
  return {
    ...state,
    branches: [...state.branches, nextBranch],
    auditEvents: [
      makeAudit(state.auditEvents, "BRANCH_ADD", `Added branch ${cleanName} (${cleanCode})`, {
        entity: "Branch",
        target: cleanName,
      }),
      ...state.auditEvents,
    ],
  };
}

export function demoCreateStockTransfer(
  state: DemoSandboxState,
  input: {
    fromBranch: BranchRecord;
    toBranch: BranchRecord;
    drug: DrugRecord;
    quantity: number;
    notes?: string;
  },
): DemoSandboxState {
  if (input.fromBranch.id === input.toBranch.id) {
    throw new Error("Source and destination branches must be different.");
  }
  const now = new Date();
  const next: StockTransferRecord = {
    id: demoId("stn"),
    fromBranchId: input.fromBranch.id,
    fromBranchName: input.fromBranch.name,
    toBranchId: input.toBranch.id,
    toBranchName: input.toBranch.name,
    drugId: input.drug.id,
    drugName: input.drug.name,
    quantity: Math.max(1, Math.round(input.quantity)),
    status: "PENDING",
    notes: input.notes?.trim(),
    createdBy: DEMO_ACTOR.uid,
    createdByName: DEMO_ACTOR.name,
    createdAt: now,
    updatedAt: now,
  };
  return {
    ...state,
    stockTransfers: [next, ...state.stockTransfers],
    auditEvents: [
      makeAudit(
        state.auditEvents,
        "STN_CREATE",
        `Requested transfer of ${next.quantity} ${next.drugName} (${next.fromBranchName} -> ${next.toBranchName})`,
        { entity: "StockTransfer", target: next.drugName },
      ),
      ...state.auditEvents,
    ],
  };
}

export function demoCompleteStockTransfer(
  state: DemoSandboxState,
  transfer: StockTransferRecord,
  action: "COMPLETED" | "CANCELLED",
): DemoSandboxState {
  const now = new Date();
  if (action === "CANCELLED") {
    return {
      ...state,
      stockTransfers: state.stockTransfers.map((t) =>
        t.id === transfer.id ? { ...t, status: "CANCELLED", updatedAt: now } : t,
      ),
      auditEvents: [
        makeAudit(state.auditEvents, "STN_CANCEL", `Cancelled transfer of ${transfer.drugName}`, {
          entity: "StockTransfer",
          target: transfer.drugName,
        }),
        ...state.auditEvents,
      ],
    };
  }

  const nowMs = Date.now();
  const nextStocks = state.stocks.map((s) => ({ ...s }));
  const candidates = nextStocks
    .filter(
      (s) =>
        s.drugId === transfer.drugId &&
        !s.quarantined &&
        s.remaining > 0 &&
        s.expiryDate.getTime() > nowMs &&
        (s.branchId || DEFAULT_MAIN_BRANCH_ID) === transfer.fromBranchId,
    )
    .sort((a, b) => a.expiryDate.getTime() - b.expiryDate.getTime());

  const allocations = allocateFEFO(candidates, transfer.quantity);
  const transferredBatches: StockBatchRecord[] = [];
  for (const alloc of allocations) {
    const src = candidates.find((c) => c.id === alloc.id)!;
    src.remaining -= alloc.take;
    src.updatedAt = now;
    transferredBatches.push({
      id: demoId("stk"),
      drugId: src.drugId,
      drugName: src.drugName,
      supplierId: src.supplierId,
      supplierName: src.supplierName,
      batchNo: src.batchNo,
      branchId: transfer.toBranchId,
      quantity: alloc.take,
      remaining: alloc.take,
      buyingPrice: src.buyingPrice,
      sellingPrice: src.sellingPrice,
      expiryDate: src.expiryDate,
      quarantined: false,
      createdBy: DEMO_ACTOR.uid,
      createdAt: now,
      updatedAt: now,
    });
  }

  return {
    ...state,
    stocks: [...nextStocks, ...transferredBatches].sort(
      (a, b) => a.expiryDate.getTime() - b.expiryDate.getTime(),
    ),
    stockTransfers: state.stockTransfers.map((t) =>
      t.id === transfer.id ? { ...t, status: "COMPLETED", updatedAt: now } : t,
    ),
    auditEvents: [
      makeAudit(
        state.auditEvents,
        "STN_COMPLETE",
        `Completed transfer of ${transfer.quantity} ${transfer.drugName} to ${transfer.toBranchName}`,
        { entity: "StockTransfer", target: transfer.drugName },
      ),
      ...state.auditEvents,
    ],
  };
}

export function demoOpenCashierShift(
  state: DemoSandboxState,
  openingFloatCents: number,
  branchId?: string,
  notes?: string,
): DemoSandboxState {
  const cleanFloat = Math.max(0, Math.round(openingFloatCents));
  const nextShift: ShiftRecord = {
    id: demoId("shift"),
    branchId: branchId && branchId !== "ALL" ? branchId : DEFAULT_MAIN_BRANCH_ID,
    cashierUid: DEMO_ACTOR.uid,
    cashierName: DEMO_ACTOR.name,
    openingFloatCents: cleanFloat,
    expectedCashCents: cleanFloat,
    status: "OPEN",
    notes: notes?.trim(),
    openedAt: new Date(),
  };
  return {
    ...state,
    shifts: [nextShift, ...state.shifts],
    auditEvents: [
      makeAudit(
        state.auditEvents,
        "SHIFT_OPEN",
        `Opened cashier shift with float ${fmtCents(cleanFloat)}`,
        { entity: "Shift", target: DEMO_ACTOR.name },
      ),
      ...state.auditEvents,
    ],
  };
}

export function demoCloseCashierShift(
  state: DemoSandboxState,
  shift: ShiftRecord,
  expectedCashCents: number,
  actualCashCents: number,
  notes?: string,
): DemoSandboxState {
  const exp = Math.max(0, Math.round(expectedCashCents));
  const act = Math.max(0, Math.round(actualCashCents));
  const variance = act - exp;
  return {
    ...state,
    shifts: state.shifts.map((s) =>
      s.id === shift.id
        ? {
            ...s,
            expectedCashCents: exp,
            actualCashCents: act,
            varianceCents: variance,
            status: "CLOSED",
            notes: notes?.trim() || s.notes,
            closedAt: new Date(),
          }
        : s,
    ),
    auditEvents: [
      makeAudit(
        state.auditEvents,
        "SHIFT_CLOSE",
        `Closed shift (expected ${fmtCents(exp)}, counted ${fmtCents(act)}, variance ${fmtCents(variance)})`,
        { entity: "Shift", target: shift.cashierName },
      ),
      ...state.auditEvents,
    ],
  };
}

export function demoApproveCashierShift(
  state: DemoSandboxState,
  shift: ShiftRecord,
): DemoSandboxState {
  return {
    ...state,
    shifts: state.shifts.map((s) =>
      s.id === shift.id
        ? { ...s, status: "APPROVED", managerApprovedBy: DEMO_ACTOR.name }
        : s,
    ),
    auditEvents: [
      makeAudit(
        state.auditEvents,
        "SHIFT_APPROVE",
        `Approved shift reconciliation for ${shift.cashierName}`,
        { entity: "Shift", target: shift.cashierName },
      ),
      ...state.auditEvents,
    ],
  };
}

export function demoRevokeSession(
  state: DemoSandboxState,
  sessionId: string,
  targetUserName: string,
): DemoSandboxState {
  return {
    ...state,
    sessions: state.sessions.map((s) =>
      s.id === sessionId ? { ...s, revoked: true } : s,
    ),
    auditEvents: [
      makeAudit(
        state.auditEvents,
        "SESSION_REVOKE",
        `Remotely revoked session for ${targetUserName}`,
        { entity: "Session", target: targetUserName },
      ),
      ...state.auditEvents,
    ],
  };
}

export function demoCreateCreditDebtor(
  state: DemoSandboxState,
  input: {
    name: string;
    phone: string;
    drugId: string;
    quantity: number;
    depositCents: number;
    dueDate?: Date | null;
  },
): DemoSandboxState {
  const drug = state.drugs.find((d) => d.id === input.drugId);
  if (!drug) throw new Error("Selected drug not found.");
  if (drug.price <= 0) throw new Error("That drug has no selling price set.");

  const nowMs = Date.now();
  const nextStocks = state.stocks.map((b) => ({ ...b }));
  const liveBatches = nextStocks.filter(
    (b) =>
      b.drugId === input.drugId &&
      !b.quarantined &&
      b.remaining > 0 &&
      b.expiryDate.getTime() > nowMs,
  );
  const allocations = allocateFEFO(liveBatches, input.quantity);
  for (const alloc of allocations) {
    const target = nextStocks.find((b) => b.id === alloc.id)!;
    target.remaining -= alloc.take;
    target.updatedAt = new Date(nowMs);
  }

  const amountOwed = drug.price * input.quantity;
  const deposit = Math.min(Math.max(0, input.depositCents), amountOwed);
  const nextDebtor: DebtorRecord = {
    id: demoId("deb"),
    name: clamp(input.name, FIELD_LIMITS.customerNameMax),
    phone: clamp(input.phone, FIELD_LIMITS.phoneMax),
    drugId: input.drugId,
    drugName: clamp(drug.name, FIELD_LIMITS.drugNameMax),
    quantity: input.quantity,
    amountOwed,
    deposit,
    settled: deposit >= amountOwed,
    dueDate: input.dueDate ?? null,
    createdBy: DEMO_ACTOR.uid,
    createdAt: new Date(nowMs),
    updatedAt: new Date(nowMs),
  };

  return {
    ...state,
    stocks: nextStocks,
    debtors: [nextDebtor, ...state.debtors],
    auditEvents: [
      makeAudit(
        state.auditEvents,
        "DEBTOR_ADD",
        `Recorded credit sale for ${input.name} (${drug.name} x${input.quantity})`,
        {
          entity: "Debtor",
          target: input.name,
          changes: [
            { field: "drugName", before: "—", after: `${drug.name} x${input.quantity}` },
            { field: "amountOwed", before: "0.00", after: fmtCents(amountOwed) },
            { field: "deposit", before: "0.00", after: fmtCents(deposit) },
          ],
        },
      ),
      ...state.auditEvents,
    ],
  };
}

export function demoRecordDebtorRepayment(
  state: DemoSandboxState,
  debtorId: string,
  amountCents: number,
): DemoSandboxState {
  const target = state.debtors.find((d) => d.id === debtorId);
  if (!target) throw new Error("Debtor record not found.");
  if (target.settled) throw new Error("This account is already settled.");

  const nextDeposit = Math.min(target.amountOwed, target.deposit + Math.max(1, amountCents));
  const nextSettled = nextDeposit >= target.amountOwed;
  const now = new Date();

  const changes: FieldChange[] = [
    { field: "deposit", before: fmtCents(target.deposit), after: fmtCents(nextDeposit) },
  ];
  if (target.settled !== nextSettled) {
    changes.push({
      field: "settled",
      before: String(target.settled),
      after: String(nextSettled),
    });
  }

  return {
    ...state,
    debtors: state.debtors.map((d) =>
      d.id === debtorId
        ? { ...d, deposit: nextDeposit, settled: nextSettled, updatedAt: now }
        : d,
    ),
    auditEvents: [
      makeAudit(state.auditEvents, "DEBTOR_REPAY", `Recorded repayment for ${target.name}`, {
        entity: "Debtor",
        target: target.name,
        changes,
      }),
      ...state.auditEvents,
    ],
  };
}

export function demoUpdateStaffMember(
  state: DemoSandboxState,
  targetUid: string,
  updates: {
    pfno: string;
    firstName: string;
    lastName: string;
    role: UserRole;
    phone?: string;
    active: boolean;
  },
): DemoSandboxState {
  const now = new Date();
  const existing = state.staff.find((m) => m.uid === targetUid);
  const nextFields = {
    pfno: clamp(updates.pfno, FIELD_LIMITS.pfnoMax),
    firstName: clamp(updates.firstName, FIELD_LIMITS.firstNameMax),
    lastName: clamp(updates.lastName, FIELD_LIMITS.lastNameMax),
    role: updates.role,
    phone: updates.phone?.trim() ? clamp(updates.phone, FIELD_LIMITS.phoneMax) : undefined,
    active: updates.active,
  };

  const changes = computeFieldChanges(
    (existing ?? {}) as unknown as Record<string, unknown>,
    nextFields as unknown as Record<string, unknown>,
    STAFF_FIELDS,
  );
  const fullName = `${nextFields.firstName} ${nextFields.lastName}`;

  return {
    ...state,
    staff: state.staff.map((m) =>
      m.uid === targetUid ? { ...m, ...nextFields, updatedAt: now } : m,
    ),
    auditEvents: [
      makeAudit(
        state.auditEvents,
        "STAFF_UPDATE",
        `Updated staff ${fullName} (${nextFields.role}, ${nextFields.active ? "Active" : "Disabled"})`,
        { entity: "Staff", target: fullName, changes },
      ),
      ...state.auditEvents,
    ],
  };
}

export function demoSavePharmacySettings(
  state: DemoSandboxState,
  next: PharmacySettings,
): DemoSandboxState {
  const cleaned: PharmacySettings = {
    companyName: clamp(next.companyName, FIELD_LIMITS.companyNameMax),
    appName: clamp(next.appName, FIELD_LIMITS.appNameMax),
    currency: clamp(next.currency, FIELD_LIMITS.currencyMax),
    branchName: clamp(next.branchName, FIELD_LIMITS.branchNameMax),
    lowStockThreshold: Math.max(1, Math.min(10000, Math.round(next.lowStockThreshold))),
    expiryAlertDays: Math.max(1, Math.min(365, Math.round(next.expiryAlertDays))),
    idleTimeoutMinutes: Math.max(
      1,
      Math.min(480, Math.round(next.idleTimeoutMinutes ?? DEFAULT_SETTINGS.idleTimeoutMinutes!)),
    ),
    maxDiscountPct: Math.max(
      0,
      Math.min(100, Math.round(next.maxDiscountPct ?? DEFAULT_SETTINGS.maxDiscountPct!)),
    ),
    requireStepUpForSensitive: Boolean(next.requireStepUpForSensitive),
    webhookUrl: clamp(next.webhookUrl, FIELD_LIMITS.webhookUrlMax),
    loyaltyEarnRate: Math.max(
      0,
      Math.min(100, Math.round(next.loyaltyEarnRate ?? DEFAULT_SETTINGS.loyaltyEarnRate!)),
    ),
    minMarginFloorPct: Math.max(
      0,
      Math.min(100, Number(next.minMarginFloorPct ?? DEFAULT_SETTINGS.minMarginFloorPct!)),
    ),
    safeDropThresholdCents: Math.max(
      0,
      Math.round(next.safeDropThresholdCents ?? DEFAULT_SETTINGS.safeDropThresholdCents!),
    ),
    enableAutoBlurPrivacy: Boolean(
      next.enableAutoBlurPrivacy ?? DEFAULT_SETTINGS.enableAutoBlurPrivacy,
    ),
    dailyReadBudgetLimit: Math.max(
      1000,
      Math.round(next.dailyReadBudgetLimit ?? DEFAULT_SETTINGS.dailyReadBudgetLimit!),
    ),
    vatRatePct: Math.max(0, Math.min(100, Number(next.vatRatePct ?? 0))),
    mdrRatePct: Math.max(0, Math.min(50, Number(next.mdrRatePct ?? 2.5))),
    canaryFlags: clamp(next.canaryFlags ?? DEFAULT_SETTINGS.canaryFlags, 300),
    whitelistedTerminals: clamp(next.whitelistedTerminals ?? "", 300),
    closedThroughMonth: clamp(next.closedThroughMonth ?? "", 16),
  };

  const changes = computeFieldChanges(
    state.settings as unknown as Record<string, unknown>,
    cleaned as unknown as Record<string, unknown>,
    SETTINGS_FIELDS,
  );

  return {
    ...state,
    settings: cleaned,
    auditEvents: [
      makeAudit(
        state.auditEvents,
        "SETTINGS_UPDATE",
        `Updated demo settings (${cleaned.currency}, ${cleaned.branchName})`,
        { entity: "Settings", target: "Global Configuration", changes },
      ),
      ...state.auditEvents,
    ],
  };
}

export function demoImportDrugsBulk(
  state: DemoSandboxState,
  rows: {
    name: string;
    genericName?: string;
    category?: string;
    barcode?: string;
    form: string;
    unit: string;
    priceCents: number;
    reorderLevel: number;
    isControlled?: boolean;
    scheduleClass?: ScheduleClass;
  }[],
): DemoSandboxState {
  const now = new Date();
  const created: DrugRecord[] = rows.map((r) => {
    const sc: ScheduleClass = r.scheduleClass || (r.isControlled ? "CONTROLLED_S2" : "OTC");
    const ctrl = Boolean(r.isControlled || sc === "CONTROLLED_S2" || sc === "NARCOTIC_S3");
    return {
      id: demoId("drug"),
      name: clamp(r.name, FIELD_LIMITS.drugNameMax),
      genericName: r.genericName?.trim() ? clamp(r.genericName, FIELD_LIMITS.genericNameMax) : undefined,
      category: r.category?.trim() ? clamp(r.category, FIELD_LIMITS.categoryMax) : undefined,
      barcode: r.barcode?.trim() ? clamp(r.barcode, FIELD_LIMITS.barcodeMax) : undefined,
      form: clamp(r.form, FIELD_LIMITS.formMax),
      unit: clamp(r.unit, FIELD_LIMITS.unitMax),
      price: Math.max(0, Math.round(r.priceCents)),
      reorderLevel: Math.max(0, Math.round(r.reorderLevel)),
      isControlled: ctrl,
      scheduleClass: sc,
      createdBy: DEMO_ACTOR.uid,
      createdAt: now,
      updatedAt: now,
    };
  });

  return {
    ...state,
    drugs: [...state.drugs, ...created].sort((a, b) => a.name.localeCompare(b.name)),
    auditEvents: [
      makeAudit(
        state.auditEvents,
        "CSV_IMPORT_DRUGS",
        `Bulk imported ${created.length} medicine(s) via CSV`,
        {
          entity: "CSV",
          target: `${created.length} Drugs`,
          changes: [
            {
              field: "importedDrugs",
              before: "0",
              after: created.slice(0, 6).map((d) => d.name).join(", ") + (created.length > 6 ? ` (+${created.length - 6} more)` : ""),
            },
          ],
        },
      ),
      ...state.auditEvents,
    ],
  };
}

export function demoImportSuppliersBulk(
  state: DemoSandboxState,
  rows: {
    name: string;
    phone: string;
    email?: string;
    location?: string;
    address?: string;
  }[],
): DemoSandboxState {
  const now = new Date();
  const created: SupplierRecord[] = rows.map((r) => ({
    id: demoId("sup"),
    name: clamp(r.name, FIELD_LIMITS.supplierNameMax),
    phone: clamp(r.phone, FIELD_LIMITS.phoneMax),
    email: r.email?.trim() ? clamp(r.email, FIELD_LIMITS.emailMax) : undefined,
    location: r.location?.trim() ? clamp(r.location, FIELD_LIMITS.locationMax) : undefined,
    address: r.address?.trim() ? clamp(r.address, FIELD_LIMITS.addressMax) : undefined,
    createdBy: DEMO_ACTOR.uid,
    createdAt: now,
    updatedAt: now,
  }));

  return {
    ...state,
    suppliers: [...state.suppliers, ...created].sort((a, b) => a.name.localeCompare(b.name)),
    auditEvents: [
      makeAudit(
        state.auditEvents,
        "CSV_IMPORT_SUPPLIERS",
        `Bulk imported ${created.length} supplier(s) via CSV`,
        {
          entity: "CSV",
          target: `${created.length} Suppliers`,
          changes: [
            {
              field: "importedSuppliers",
              before: "0",
              after: created.slice(0, 6).map((s) => s.name).join(", ") + (created.length > 6 ? ` (+${created.length - 6} more)` : ""),
            },
          ],
        },
      ),
      ...state.auditEvents,
    ],
  };
}

export function demoImportStocksBulk(
  state: DemoSandboxState,
  rows: {
    drug: DrugRecord;
    supplier: SupplierRecord;
    batchNo?: string;
    quantity: number;
    buyingPriceCents: number;
    sellingPriceCents: number;
    expiryDate: Date;
  }[],
): DemoSandboxState {
  const now = new Date();
  const created: StockBatchRecord[] = rows.map((r) => {
    const qty = Math.round(r.quantity);
    return {
      id: demoId("stk"),
      drugId: r.drug.id,
      drugName: clamp(r.drug.name, FIELD_LIMITS.drugNameMax),
      supplierId: r.supplier.id,
      supplierName: clamp(r.supplier.name, FIELD_LIMITS.supplierNameMax),
      batchNo: r.batchNo?.trim() ? clamp(r.batchNo, FIELD_LIMITS.batchNoMax) : undefined,
      branchId: DEFAULT_MAIN_BRANCH_ID,
      quantity: qty,
      remaining: qty,
      buyingPrice: Math.max(0, Math.round(r.buyingPriceCents)),
      sellingPrice: Math.max(1, Math.round(r.sellingPriceCents)),
      expiryDate: r.expiryDate,
      quarantined: false,
      createdBy: DEMO_ACTOR.uid,
      createdAt: now,
      updatedAt: now,
    };
  });

  return {
    ...state,
    stocks: [...state.stocks, ...created].sort(
      (a, b) => a.expiryDate.getTime() - b.expiryDate.getTime(),
    ),
    auditEvents: [
      makeAudit(
        state.auditEvents,
        "CSV_IMPORT_STOCKS",
        `Bulk imported ${created.length} stock batch(es) via CSV`,
        {
          entity: "CSV",
          target: `${created.length} Stock Batches`,
          changes: [
            {
              field: "importedBatches",
              before: "0",
              after: created.slice(0, 5).map((s) => `${s.drugName} (${s.quantity})`).join(", ") + (created.length > 5 ? ` (+${created.length - 5} more)` : ""),
            },
          ],
        },
      ),
      ...state.auditEvents,
    ],
  };
}

export function demoSaveAiProposals(
  state: DemoSandboxState,
  drafts: GeneratedProposalDraft[],
): { nextState: DemoSandboxState; createdCount: number } {
  const pendingKeys = new Set(
    state.aiProposals
      .filter((p) => p.status === "PENDING")
      .map((p) => p.proposalKey),
  );
  const toCreate = drafts.filter((d) => !pendingKeys.has(d.proposalKey)).slice(0, 20);
  if (toCreate.length === 0) {
    return { nextState: state, createdCount: 0 };
  }
  const now = new Date();
  const created: AiProposalRecord[] = toCreate.map((d) => ({
    id: demoId("aip"),
    proposalKey: clamp(d.proposalKey, FIELD_LIMITS.idMax),
    type: d.type,
    severity: d.severity,
    title: clamp(d.title, FIELD_LIMITS.proposalTitleMax),
    summary: clamp(d.summary, FIELD_LIMITS.proposalSummaryMax),
    recommendedAction: clamp(d.recommendedAction, 200),
    payloadJson: clamp(d.payloadJson, FIELD_LIMITS.payloadJsonMax),
    status: "PENDING",
    createdBy: DEMO_ACTOR.uid,
    createdByName: "Autonomous Agent",
    createdAt: now,
    updatedAt: now,
  }));

  return {
    createdCount: created.length,
    nextState: {
      ...state,
      aiProposals: [...created, ...state.aiProposals],
      auditEvents: [
        makeAudit(
          state.auditEvents,
          "AI_AGENT_SCAN",
          `Autonomous Pharmacy Agent generated ${created.length} new approval proposal(s)`,
          {
            entity: "AiProposal",
            target: `${created.length} Proposal(s)`,
            changes: [
              {
                field: "proposalsCreated",
                before: "0",
                after: created.map((c) => c.type).slice(0, 5).join(", "),
              },
            ],
          },
        ),
        ...state.auditEvents,
      ],
    },
  };
}

export function demoReviewAiProposal(
  state: DemoSandboxState,
  proposal: AiProposalRecord,
  nextStatus: "APPROVED" | "DISMISSED",
): DemoSandboxState {
  const now = new Date();
  return {
    ...state,
    aiProposals: state.aiProposals.map((p) =>
      p.id === proposal.id
        ? { ...p, status: nextStatus, reviewedByName: DEMO_ACTOR.name, updatedAt: now }
        : p,
    ),
    auditEvents: [
      makeAudit(
        state.auditEvents,
        nextStatus === "APPROVED" ? "AI_AGENT_APPROVE" : "AI_AGENT_DISMISS",
        `${nextStatus === "APPROVED" ? "Approved" : "Dismissed"} Autonomous Agent proposal: ${proposal.title}`,
        {
          entity: "AiProposal",
          target: proposal.title,
          changes: [
            { field: "status", before: proposal.status, after: nextStatus },
            { field: "type", before: "—", after: proposal.type },
          ],
        },
      ),
      ...state.auditEvents,
    ],
  };
}

export function demoLogColdChainReading(
  state: DemoSandboxState,
  input: {
    unitName: string;
    tempCelsius: number;
    excursionBatchIds: string[];
    notes?: string;
  },
): DemoSandboxState {
  const now = new Date();
  const inRange = input.tempCelsius >= 2 && input.tempCelsius <= 8;
  const exSet = new Set(input.excursionBatchIds);
  const log: ColdChainLogRecord = {
    id: demoId("cc"),
    unitName: clamp(input.unitName, 80),
    tempCelsius: Number(input.tempCelsius.toFixed(1)),
    inRange,
    excursionBatchesFlagged: input.excursionBatchIds.length,
    notes: input.notes?.trim() || undefined,
    recordedBy: DEMO_ACTOR.uid,
    recordedByName: DEMO_ACTOR.name,
    createdAt: now,
  };

  return {
    ...state,
    stocks: inRange
      ? state.stocks
      : state.stocks.map((b) =>
          exSet.has(b.id)
            ? { ...b, quarantined: true, lastTempC: log.tempCelsius, lastTempAt: now, updatedAt: now }
            : b,
        ),
    coldChainLogs: [log, ...state.coldChainLogs],
    auditEvents: [
      makeAudit(
        state.auditEvents,
        inRange ? "COLD_CHAIN_LOG" : "COLD_CHAIN_EXCURSION",
        `${log.unitName} logged at ${log.tempCelsius.toFixed(1)}°C (${inRange ? "2-8°C OK" : `EXCURSION: quarantined ${input.excursionBatchIds.length} batch(es)`})`,
        { entity: "ColdChain", target: log.unitName },
      ),
      ...state.auditEvents,
    ],
  };
}

export function demoRecordPettyExpense(
  state: DemoSandboxState,
  input: {
    category: string;
    description: string;
    amountCents: number;
    voucherRef?: string;
    branchId?: string;
  },
): DemoSandboxState {
  const exp: PettyExpenseRecord = {
    id: demoId("exp"),
    category: clamp(input.category, 64),
    description: clamp(input.description, 300),
    amountCents: Math.max(1, Math.round(input.amountCents)),
    voucherRef: input.voucherRef?.trim() || undefined,
    branchId: input.branchId && input.branchId !== "ALL" ? input.branchId : undefined,
    recordedBy: DEMO_ACTOR.uid,
    recordedByName: DEMO_ACTOR.name,
    createdAt: new Date(),
  };
  return {
    ...state,
    pettyExpenses: [exp, ...state.pettyExpenses],
    auditEvents: [
      makeAudit(
        state.auditEvents,
        "PETTY_EXPENSE",
        `Recorded ${exp.category} expense of ${fmtCents(exp.amountCents)}: ${exp.description}`,
        { entity: "PettyExpense", target: exp.category },
      ),
      ...state.auditEvents,
    ],
  };
}

export function demoRecordNarcoticWastage(
  state: DemoSandboxState,
  input: {
    drugId: string;
    drugName: string;
    batchNo?: string;
    quantity: number;
    reason: string;
    witnessName: string;
    witnessRegNo: string;
  },
): DemoSandboxState {
  const rec: NarcoticWastageRecord = {
    id: demoId("nw"),
    drugId: input.drugId,
    drugName: input.drugName,
    batchNo: input.batchNo?.trim() || undefined,
    quantity: Math.max(1, Math.round(input.quantity)),
    reason: clamp(input.reason, 300),
    witnessName: clamp(input.witnessName, 120),
    witnessRegNo: clamp(input.witnessRegNo, 64),
    recordedBy: DEMO_ACTOR.uid,
    recordedByName: DEMO_ACTOR.name,
    createdAt: new Date(),
  };
  return {
    ...state,
    narcoticWastage: [rec, ...state.narcoticWastage],
    auditEvents: [
      makeAudit(
        state.auditEvents,
        "NARCOTIC_WASTAGE",
        `Logged dual-witness wastage of ${rec.quantity} ${rec.drugName} (Witness: ${rec.witnessName})`,
        { entity: "NarcoticWastage", target: rec.drugName },
      ),
      ...state.auditEvents,
    ],
  };
}

export function demoSavePatientFamily(
  state: DemoSandboxState,
  input: {
    id?: string;
    householdName: string;
    primaryPhone: string;
    membersSummary: string;
    sharedAllergies?: string;
    chronicConditions?: string;
    adherenceScore?: number;
  },
): DemoSandboxState {
  const now = new Date();
  const id = input.id || demoId("fam");
  const existing = state.patientFamilies.find((f) => f.id === id);
  const nextRec: PatientFamilyRecord = {
    id,
    householdName: clamp(input.householdName, 120),
    primaryPhone: clamp(input.primaryPhone, 40),
    membersSummary: clamp(input.membersSummary, 400),
    sharedAllergies: input.sharedAllergies?.trim() || undefined,
    chronicConditions: input.chronicConditions?.trim() || undefined,
    adherenceScore:
      typeof input.adherenceScore === "number"
        ? Math.max(0, Math.min(100, Math.round(input.adherenceScore)))
        : existing?.adherenceScore ?? 92,
    createdBy: existing?.createdBy ?? DEMO_ACTOR.uid,
    createdAt: existing?.createdAt ?? now,
    updatedAt: now,
  };
  return {
    ...state,
    patientFamilies: existing
      ? state.patientFamilies.map((f) => (f.id === id ? nextRec : f))
      : [nextRec, ...state.patientFamilies],
    auditEvents: [
      makeAudit(
        state.auditEvents,
        "PATIENT_FAMILY_SAVE",
        `Saved family clinical graph for ${nextRec.householdName}`,
        { entity: "PatientFamily", target: nextRec.householdName },
      ),
      ...state.auditEvents,
    ],
  };
}

export function demoCreateDeliveryDispatch(
  state: DemoSandboxState,
  input: {
    saleSerial: string;
    patientName: string;
    patientPhone: string;
    address: string;
    riderName: string;
    notes?: string;
  },
): DemoSandboxState {
  const now = new Date();
  const rec: DeliveryDispatchRecord = {
    id: demoId("del"),
    saleSerial: clamp(input.saleSerial, 48),
    patientName: clamp(input.patientName, 120),
    patientPhone: clamp(input.patientPhone, 40),
    address: clamp(input.address, 240),
    riderName: clamp(input.riderName, 120),
    otpCode: String(Math.floor(100000 + Math.random() * 900000)),
    status: "DISPATCHED",
    notes: input.notes?.trim() || undefined,
    createdBy: DEMO_ACTOR.uid,
    createdAt: now,
    updatedAt: now,
  };
  return {
    ...state,
    deliveries: [rec, ...state.deliveries],
    auditEvents: [
      makeAudit(
        state.auditEvents,
        "DELIVERY_DISPATCH",
        `Dispatched ${rec.saleSerial} via ${rec.riderName} (OTP issued)`,
        { entity: "Delivery", target: rec.saleSerial },
      ),
      ...state.auditEvents,
    ],
  };
}

export function demoUpdateDeliveryDispatchStatus(
  state: DemoSandboxState,
  deliveryId: string,
  status: DeliveryStatus,
): DemoSandboxState {
  const now = new Date();
  const target = state.deliveries.find((d) => d.id === deliveryId);
  return {
    ...state,
    deliveries: state.deliveries.map((d) =>
      d.id === deliveryId ? { ...d, status, updatedAt: now } : d,
    ),
    auditEvents: [
      makeAudit(
        state.auditEvents,
        "DELIVERY_UPDATE",
        `Marked delivery ${target?.saleSerial || deliveryId} as ${status}`,
        { entity: "Delivery", target: target?.saleSerial || deliveryId },
      ),
      ...state.auditEvents,
    ],
  };
}

export function demoRecordNoSaleDrawerOpen(
  state: DemoSandboxState,
  reason: string,
): DemoSandboxState {
  const openShift = state.shifts.find((s) => s.status === "OPEN");
  return {
    ...state,
    shifts: openShift
      ? state.shifts.map((s) =>
          s.id === openShift.id ? { ...s, noSaleOpens: (s.noSaleOpens ?? 0) + 1 } : s,
        )
      : state.shifts,
    auditEvents: [
      makeAudit(
        state.auditEvents,
        "NO_SALE_DRAWER",
        `No-Sale Cash Drawer opened by ${DEMO_ACTOR.name}: ${reason || "Manual Drawer Check"}`,
        { entity: "Shift", target: openShift?.id || "POS Counter" },
      ),
      ...state.auditEvents,
    ],
  };
}

export function demoAnonymizeDebtorPii(
  state: DemoSandboxState,
  debtorId: string,
): DemoSandboxState {
  const target = state.debtors.find((d) => d.id === debtorId);
  if (!target) return state;
  const token = anonymizePatientPiiSummary(`${debtorId}:${target.name}`);
  return {
    ...state,
    debtors: state.debtors.map((d) =>
      d.id === debtorId ? { ...d, name: token, phone: "ERASED", updatedAt: new Date() } : d,
    ),
    auditEvents: [
      makeAudit(
        state.auditEvents,
        "PII_ERASURE",
        `Anonymized PII for settled debtor record ${debtorId} per privacy request`,
        { entity: "Privacy", target: token },
      ),
      ...state.auditEvents,
    ],
  };
}

