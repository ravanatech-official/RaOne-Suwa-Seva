export type UserRole = "MANAGER" | "PHARMACIST";
export type PaymentMethod = "CASH" | "CARD" | "DIGITAL" | "INSURANCE";
export type ScheduleClass = "OTC" | "PRESCRIPTION" | "CONTROLLED_S2" | "NARCOTIC_S3";
export type PurchaseOrderStatus = "DRAFT" | "ORDERED" | "RECEIVED" | "CANCELLED";
export type ShiftStatus = "OPEN" | "CLOSED" | "APPROVED";
export type TransferStatus = "PENDING" | "COMPLETED" | "CANCELLED";
export type AiProposalType =
  | "PO_DRAFT"
  | "EXPIRY_RESCUE"
  | "BRANCH_TRANSFER"
  | "ANOMALY_ALERT"
  | "MORNING_BRIEFING";
export type AiProposalStatus = "PENDING" | "APPROVED" | "DISMISSED";
export type AiLanguage = "en" | "si" | "ta";

// Synchronized verbatim with firebase-blueprint.json & firestore.rules limits
export const FIELD_LIMITS = {
  idMax: 128,
  pfnoMax: 32,
  firstNameMax: 64,
  lastNameMax: 64,
  emailMax: 160,
  phoneMax: 40,
  supplierNameMax: 120,
  addressMax: 240,
  locationMax: 120,
  drugNameMax: 140,
  genericNameMax: 140,
  categoryMax: 64,
  barcodeMax: 64,
  formMax: 40,
  unitMax: 24,
  batchNoMax: 64,
  serialMax: 48,
  customerNameMax: 120,
  actionMax: 48,
  descriptionMax: 600,
  entityMax: 64,
  targetMax: 140,
  changesMax: 1800,
  companyNameMax: 80,
  appNameMax: 80,
  currencyMax: 8,
  branchNameMax: 120,
  hashMax: 64,
  webhookUrlMax: 240,
  pinHashMax: 128,
  regNoMax: 64,
  notesMax: 300,
  policyNoMax: 64,
  providerNameMax: 100,
  deviceLabelMax: 120,
  proposalTitleMax: 160,
  proposalSummaryMax: 800,
  payloadJsonMax: 3500,
} as const;

export const BOOTSTRAP_OWNERS = [
  "hello.ravanatech@gmail.com",
  "roshineef@gmail.com",
] as const;

export const DRUG_CATEGORIES = [
  "Analgesic",
  "Antibiotic",
  "Cardiovascular",
  "Diabetes & Endocrine",
  "Gastrointestinal",
  "Respiratory",
  "Psychiatric & Controlled",
  "Vitamins & Supplements",
  "Dermatology",
  "OTC & First Aid",
  "Other",
] as const;

export const DRUG_FORMS = [
  "Tablet",
  "Capsule",
  "Syrup",
  "Injection",
  "Inhaler",
  "Cream / Ointment",
  "Drops",
  "Powder / Sachet",
  "Device",
] as const;

export const SCHEDULE_CLASSES: { value: ScheduleClass; label: string }[] = [
  { value: "OTC", label: "OTC / General" },
  { value: "PRESCRIPTION", label: "Schedule I (Prescription)" },
  { value: "CONTROLLED_S2", label: "Schedule II (Controlled)" },
  { value: "NARCOTIC_S3", label: "Schedule III (Narcotic)" },
];

export const DEFAULT_SETTINGS: PharmacySettings = {
  companyName: "Ravana Tech",
  appName: "RaOne Suwa Seva",
  currency: "USD",
  branchName: "Global Flagship Pharmacy",
  lowStockThreshold: 10,
  expiryAlertDays: 30,
  idleTimeoutMinutes: 15,
  maxDiscountPct: 25,
  requireStepUpForSensitive: false,
  webhookUrl: "",
  loyaltyEarnRate: 1,
};

export interface UserProfile {
  uid: string;
  pfno: string;
  firstName: string;
  lastName: string;
  email: string;
  role: UserRole;
  phone?: string;
  active: boolean;
  totpEnabled?: boolean;
  pinHash?: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface SupplierRecord {
  id: string;
  name: string;
  phone: string;
  email?: string;
  address?: string;
  location?: string;
  createdBy: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface DrugRecord {
  id: string;
  name: string;
  genericName?: string;
  category?: string;
  barcode?: string;
  form: string;
  unit: string;
  price: number; // integer cents
  reorderLevel: number;
  isControlled?: boolean;
  scheduleClass?: ScheduleClass;
  createdBy: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface StockBatchRecord {
  id: string;
  drugId: string;
  drugName: string;
  supplierId: string;
  supplierName: string;
  batchNo?: string;
  branchId?: string;
  quantity: number;
  remaining: number;
  buyingPrice: number; // integer cents
  sellingPrice: number; // integer cents
  expiryDate: Date;
  quarantined: boolean;
  createdBy: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface DrugWithLiveStock extends DrugRecord {
  available: number;
  expiredQty: number;
  quarantinedQty: number;
  nearestExpiry: Date | null;
}

export interface SaleItemRecord {
  id: string;
  drugId: string;
  drugName: string;
  quantity: number;
  price: number; // integer cents
  unit: string;
}

export interface SaleRecord {
  id: string;
  serial: string;
  total: number;
  paid: number;
  discount: number;
  balance: number;
  paymentMethod: PaymentMethod;
  customerName?: string;
  branchId?: string;
  loyaltyPhone?: string;
  loyaltyPointsEarned?: number;
  loyaltyPointsRedeemed?: number;
  insuranceProvider?: string;
  insurancePolicyNo?: string;
  insuranceClaimCents?: number;
  itemCount: number;
  soldBy: string;
  soldByName: string;
  createdAt: Date;
  items?: SaleItemRecord[];
}

export interface DebtorRecord {
  id: string;
  name: string;
  phone: string;
  drugId: string;
  drugName: string;
  quantity: number;
  amountOwed: number;
  deposit: number;
  settled: boolean;
  dueDate?: Date | null;
  createdBy: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface AuditEventRecord {
  id: string;
  userId: string;
  userName: string;
  action: string;
  description: string;
  entity?: string;
  target?: string;
  changes?: string;
  prevHash?: string;
  entryHash?: string;
  createdAt: Date;
}

export interface PharmacySettings {
  companyName: string;
  appName: string;
  currency: string;
  branchName: string;
  lowStockThreshold: number;
  expiryAlertDays: number;
  idleTimeoutMinutes?: number;
  maxDiscountPct?: number;
  requireStepUpForSensitive?: boolean;
  webhookUrl?: string;
  loyaltyEarnRate?: number;
}

export interface BranchRecord {
  id: string;
  code: string;
  name: string;
  city?: string;
  phone?: string;
  active: boolean;
  createdBy: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface StockTransferRecord {
  id: string;
  fromBranchId: string;
  fromBranchName: string;
  toBranchId: string;
  toBranchName: string;
  drugId: string;
  drugName: string;
  quantity: number;
  status: TransferStatus;
  notes?: string;
  createdBy: string;
  createdByName: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface PurchaseOrderItem {
  drugId: string;
  drugName: string;
  unit: string;
  orderedQty: number;
  unitCostCents: number;
}

export interface PurchaseOrderRecord {
  id: string;
  poNumber: string;
  supplierId: string;
  supplierName: string;
  status: PurchaseOrderStatus;
  itemsCount: number;
  totalCostCents: number;
  itemsSummary: string;
  notes?: string;
  createdBy: string;
  createdByName: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface ControlledRegisterRecord {
  id: string;
  saleSerial: string;
  drugId: string;
  drugName: string;
  scheduleClass: ScheduleClass;
  quantity: number;
  unit: string;
  patientName: string;
  patientIdNo: string;
  doctorRegNo: string;
  prescriptionRef: string;
  dispensedBy: string;
  dispensedByName: string;
  createdAt: Date;
}

export interface ReturnRecord {
  id: string;
  creditNoteNo: string;
  saleId: string;
  saleSerial: string;
  drugId: string;
  drugName: string;
  quantity: number;
  refundCents: number;
  restocked: boolean;
  reason: string;
  processedBy: string;
  processedByName: string;
  createdAt: Date;
}

export interface ShiftRecord {
  id: string;
  branchId?: string;
  cashierUid: string;
  cashierName: string;
  openingFloatCents: number;
  expectedCashCents: number;
  actualCashCents?: number;
  varianceCents?: number;
  status: ShiftStatus;
  notes?: string;
  managerApprovedBy?: string;
  openedAt: Date;
  closedAt?: Date | null;
}

export interface LoyaltyCustomerRecord {
  id: string;
  phone: string;
  name: string;
  points: number;
  lifetimeSpendCents: number;
  visits: number;
  createdBy: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface SessionRecord {
  id: string;
  uid: string;
  userName: string;
  email: string;
  role: UserRole;
  deviceLabel: string;
  branchName: string;
  revoked: boolean;
  lastActiveAt: Date;
  createdAt: Date;
}

export interface AiProposalRecord {
  id: string;
  proposalKey: string;
  type: AiProposalType;
  severity: "INFO" | "WARNING" | "CRITICAL";
  title: string;
  summary: string;
  recommendedAction: string;
  payloadJson: string;
  status: AiProposalStatus;
  createdBy: string;
  createdByName: string;
  reviewedByName?: string;
  createdAt: Date;
  updatedAt: Date;
}
