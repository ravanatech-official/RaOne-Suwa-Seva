import { allocateFEFO } from "./fefo";
import {
  AuditEventRecord,
  DebtorRecord,
  DEFAULT_SETTINGS,
  DrugRecord,
  FIELD_LIMITS,
  PaymentMethod,
  PharmacySettings,
  SaleItemRecord,
  SaleRecord,
  StockBatchRecord,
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

function makeDemoSerial(): string {
  const t = Date.now().toString(36).toUpperCase();
  const r = Math.random().toString(36).slice(2, 6).toUpperCase();
  return `DEMO-${t}-${r}`.slice(0, FIELD_LIMITS.serialMax);
}

function daysFromNow(days: number): Date {
  return new Date(Date.now() + days * 86_400_000);
}

function hoursAgo(hours: number): Date {
  return new Date(Date.now() - hours * 3_600_000);
}

export function createInitialDemoState(): DemoSandboxState {
  const now = new Date();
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
      createdBy: DEMO_ACTOR.uid,
      createdAt: daysFromNow(-12),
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

  const auditEvents: AuditEventRecord[] = [
    {
      id: "demo_evt_03",
      userId: DEMO_ACTOR.uid,
      userName: DEMO_ACTOR.name,
      action: "SALE",
      description: "Completed sale DEMO-TX-1042 (2 item lines)",
      createdAt: hoursAgo(2),
    },
    {
      id: "demo_evt_02",
      userId: "demo_pharm_002",
      userName: "Nadeesha Silva",
      action: "SALE",
      description: "Completed sale DEMO-TX-1041 (1 item lines)",
      createdAt: daysFromNow(-1),
    },
    {
      id: "demo_evt_01",
      userId: DEMO_ACTOR.uid,
      userName: DEMO_ACTOR.name,
      action: "SYSTEM_SANDBOX",
      description: "Initialized isolated Demo Sandbox session (production DB untouched)",
      createdAt: now,
    },
  ];

  return {
    settings: {
      ...DEFAULT_SETTINGS,
      branchName: "Demo Sandbox Pharmacy",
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
    auditEvents,
    staff,
  };
}

function addAudit(
  state: DemoSandboxState,
  action: string,
  description: string,
): AuditEventRecord {
  return {
    id: demoId("evt"),
    userId: DEMO_ACTOR.uid,
    userName: DEMO_ACTOR.name,
    action: clamp(action, FIELD_LIMITS.actionMax),
    description: clamp(description, FIELD_LIMITS.descriptionMax),
    createdAt: new Date(),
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
  },
): DemoSandboxState {
  const now = new Date();
  const cleanName = clamp(input.name, FIELD_LIMITS.drugNameMax);
  const price = Math.max(0, Math.round(input.priceCents));
  const reorderLevel = Math.max(0, Math.round(input.reorderLevel));

  if (input.id) {
    const drugs = state.drugs.map((d) =>
      d.id === input.id
        ? {
            ...d,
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
            price,
            reorderLevel,
            updatedAt: now,
          }
        : d,
    );
    return {
      ...state,
      drugs,
      auditEvents: [
        addAudit(state, "DRUG_UPDATE", `Updated drug ${cleanName}`),
        ...state.auditEvents,
      ],
    };
  }

  const nextDrug: DrugRecord = {
    id: demoId("drug"),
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
    price,
    reorderLevel,
    createdBy: DEMO_ACTOR.uid,
    createdAt: now,
    updatedAt: now,
  };

  return {
    ...state,
    drugs: [...state.drugs, nextDrug].sort((a, b) => a.name.localeCompare(b.name)),
    auditEvents: [
      addAudit(state, "DRUG_ADD", `Added drug ${cleanName} to demo catalog`),
      ...state.auditEvents,
    ],
  };
}

export function demoRemoveDrug(
  state: DemoSandboxState,
  drugId: string,
  drugName: string,
): DemoSandboxState {
  return {
    ...state,
    drugs: state.drugs.filter((d) => d.id !== drugId),
    auditEvents: [
      addAudit(state, "DRUG_DELETE", `Deleted drug ${drugName}`),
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
  const cleanName = clamp(input.name, FIELD_LIMITS.supplierNameMax);
  const cleanPhone = clamp(input.phone, FIELD_LIMITS.phoneMax);

  if (input.id) {
    const suppliers = state.suppliers.map((s) =>
      s.id === input.id
        ? {
            ...s,
            name: cleanName,
            phone: cleanPhone,
            email: input.email?.trim() ? clamp(input.email, FIELD_LIMITS.emailMax) : undefined,
            address: input.address?.trim()
              ? clamp(input.address, FIELD_LIMITS.addressMax)
              : undefined,
            location: input.location?.trim()
              ? clamp(input.location, FIELD_LIMITS.locationMax)
              : undefined,
            updatedAt: now,
          }
        : s,
    );
    return {
      ...state,
      suppliers,
      auditEvents: [
        addAudit(state, "SUPPLIER_UPDATE", `Updated supplier ${cleanName}`),
        ...state.auditEvents,
      ],
    };
  }

  const next: SupplierRecord = {
    id: demoId("sup"),
    name: cleanName,
    phone: cleanPhone,
    email: input.email?.trim() ? clamp(input.email, FIELD_LIMITS.emailMax) : undefined,
    address: input.address?.trim() ? clamp(input.address, FIELD_LIMITS.addressMax) : undefined,
    location: input.location?.trim()
      ? clamp(input.location, FIELD_LIMITS.locationMax)
      : undefined,
    createdBy: DEMO_ACTOR.uid,
    createdAt: now,
    updatedAt: now,
  };

  return {
    ...state,
    suppliers: [...state.suppliers, next].sort((a, b) => a.name.localeCompare(b.name)),
    auditEvents: [
      addAudit(state, "SUPPLIER_ADD", `Added supplier ${cleanName}`),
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
      addAudit(state, "SUPPLIER_DELETE", `Deleted supplier ${supplier.name}`),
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
    quantity: number;
    buyingPriceCents: number;
    sellingPriceCents: number;
    expiryDate: Date;
    syncDrugPrice: boolean;
  },
): DemoSandboxState {
  const now = new Date();
  const qty = Math.round(input.quantity);
  const sellingPrice = Math.max(1, Math.round(input.sellingPriceCents));
  const nextBatch: StockBatchRecord = {
    id: demoId("stk"),
    drugId: input.drug.id,
    drugName: clamp(input.drug.name, FIELD_LIMITS.drugNameMax),
    supplierId: input.supplier.id,
    supplierName: clamp(input.supplier.name, FIELD_LIMITS.supplierNameMax),
    batchNo: input.batchNo?.trim() ? clamp(input.batchNo, FIELD_LIMITS.batchNoMax) : undefined,
    quantity: qty,
    remaining: qty,
    buyingPrice: Math.max(0, Math.round(input.buyingPriceCents)),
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
      addAudit(
        state,
        "STOCK_ADD",
        `Received ${qty} ${input.drug.unit} of ${input.drug.name} from ${input.supplier.name}`,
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
  return {
    ...state,
    stocks: state.stocks.map((b) =>
      b.id === stock.id ? { ...b, quarantined: !b.quarantined, updatedAt: now } : b,
    ),
    auditEvents: [
      addAudit(
        state,
        "STOCK_QUARANTINE",
        `${!stock.quarantined ? "Quarantined" : "Released"} batch ${stock.batchNo || stock.id} of ${stock.drugName}`,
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
      addAudit(
        state,
        "STOCK_DELETE",
        `Deleted batch ${stock.batchNo || stock.id} of ${stock.drugName}`,
      ),
      ...state.auditEvents,
    ],
  };
}

export function demoCompletePosSale(
  state: DemoSandboxState,
  input: {
    items: { drugId: string; qty: number }[];
    paidCents: number;
    discountCents: number;
    paymentMethod: PaymentMethod;
    customerName?: string;
    recordShortfallAsDebtor?: {
      name: string;
      phone: string;
      dueDate?: Date | null;
    };
  },
): { nextState: DemoSandboxState; sale: SaleRecord } {
  const merged = new Map<string, number>();
  for (const item of input.items) {
    merged.set(item.drugId, (merged.get(item.drugId) ?? 0) + item.qty);
  }

  const nowMs = Date.now();
  const nextStocks = state.stocks.map((b) => ({ ...b }));
  const receiptItems: SaleItemRecord[] = [];
  let total = 0;

  for (const [drugId, qty] of merged.entries()) {
    const drug = state.drugs.find((d) => d.id === drugId);
    if (!drug) throw new Error("A drug in your cart no longer exists.");
    if (drug.price <= 0) throw new Error(`${drug.name} has no selling price set.`);

    const liveBatches = nextStocks.filter(
      (b) =>
        b.drugId === drugId &&
        !b.quarantined &&
        b.remaining > 0 &&
        b.expiryDate.getTime() > nowMs,
    );
    const allocations = allocateFEFO(liveBatches, qty);
    for (const alloc of allocations) {
      const target = nextStocks.find((b) => b.id === alloc.id)!;
      target.remaining -= alloc.take;
      target.updatedAt = new Date(nowMs);
    }

    total += drug.price * qty;
    receiptItems.push({
      id: demoId("si"),
      drugId: drug.id,
      drugName: drug.name,
      quantity: qty,
      price: drug.price,
      unit: drug.unit,
    });
  }

  if (input.discountCents > total) {
    throw new Error("Discount cannot exceed the sale total.");
  }

  const saleId = demoId("sale");
  const serial = makeDemoSerial();
  const balance = input.paidCents + input.discountCents - total;

  const sale: SaleRecord = {
    id: saleId,
    serial,
    total,
    paid: input.paidCents,
    discount: input.discountCents,
    balance,
    paymentMethod: input.paymentMethod,
    customerName: input.customerName?.trim() || undefined,
    itemCount: receiptItems.length,
    soldBy: DEMO_ACTOR.uid,
    soldByName: DEMO_ACTOR.name,
    createdAt: new Date(nowMs),
    items: receiptItems,
  };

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
      auditEvents: [
        addAudit(state, "SALE", `Completed demo sale ${serial} (${receiptItems.length} item lines)`),
        ...state.auditEvents,
      ],
    },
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
      addAudit(state, "DEBTOR_ADD", `Recorded credit sale for ${input.name}`),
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
  const now = new Date();

  return {
    ...state,
    debtors: state.debtors.map((d) =>
      d.id === debtorId
        ? { ...d, deposit: nextDeposit, settled: nextDeposit >= d.amountOwed, updatedAt: now }
        : d,
    ),
    auditEvents: [
      addAudit(state, "DEBTOR_REPAY", `Recorded repayment for ${target.name}`),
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
  return {
    ...state,
    staff: state.staff.map((m) =>
      m.uid === targetUid
        ? {
            ...m,
            pfno: clamp(updates.pfno, FIELD_LIMITS.pfnoMax),
            firstName: clamp(updates.firstName, FIELD_LIMITS.firstNameMax),
            lastName: clamp(updates.lastName, FIELD_LIMITS.lastNameMax),
            role: updates.role,
            phone: updates.phone?.trim()
              ? clamp(updates.phone, FIELD_LIMITS.phoneMax)
              : undefined,
            active: updates.active,
            updatedAt: now,
          }
        : m,
    ),
    auditEvents: [
      addAudit(
        state,
        "STAFF_UPDATE",
        `Updated staff ${updates.firstName} ${updates.lastName} (${updates.role}, ${updates.active ? "Active" : "Disabled"})`,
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
  };
  return {
    ...state,
    settings: cleaned,
    auditEvents: [
      addAudit(
        state,
        "SETTINGS_UPDATE",
        `Updated demo settings (${cleaned.currency}, ${cleaned.branchName})`,
      ),
      ...state.auditEvents,
    ],
  };
}
