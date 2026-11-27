export type UserRole = "MANAGER" | "PHARMACIST";
export type PaymentMethod = "CASH" | "CARD" | "DIGITAL";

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

export const DEFAULT_SETTINGS: PharmacySettings = {
  companyName: "Ravana Tech",
  appName: "RaOne Suwa Seva",
  currency: "USD",
  branchName: "Global Flagship Pharmacy",
  lowStockThreshold: 10,
  expiryAlertDays: 30,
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
  createdAt: Date;
}

export interface PharmacySettings {
  companyName: string;
  appName: string;
  currency: string;
  branchName: string;
  lowStockThreshold: number;
  expiryAlertDays: number;
}
