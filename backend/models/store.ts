import fs from 'fs';
import path from 'path';
import { randomUUID } from 'crypto';
import mongoose from 'mongoose';
import { hashSync } from 'bcryptjs';
import { MongoDatabaseRepository } from './mongo-database-repository';

export type SubscriptionPlan = 'free-trial' | 'monthly' | 'quarterly' | 'yearly';
export type AccessStatus = 'trial' | 'active' | 'expired';
export type UserRole = 'super_admin' | 'landlord' | 'co_owner' | 'caretaker' | 'tenant';

export interface LoginOtpFields {
  loginOtpChallengeHash?: string;
  loginOtpHash?: string;
  loginOtpExpiresAt?: string;
  loginOtpAttempts?: number;
  loginOtpSentAt?: string;
}

export interface SuperAdmin extends LoginOtpFields {
  id: string;
  name: string;
  username: string;
  email: string;
  password: string;
  role: 'super_admin';
  createdAt: string;
  passwordResetTokenHash?: string;
  passwordResetExpiresAt?: string;
}

export interface Landlord extends LoginOtpFields {
  id: string;
  name: string;
  firstName?: string;
  lastName?: string;
  username?: string;
  email: string;
  password: string;
  role: 'landlord';
  accountStatus?: 'active' | 'deactivated' | 'archived';
  createdAt: string;
  trialEndsAt: string;
  subscriptionStatus: AccessStatus;
  plan: SubscriptionPlan;
  subscriptionEndsAt?: string;
  passwordResetTokenHash?: string;
  passwordResetExpiresAt?: string;
  mpesaConfig?: {
    shortcode: string;
    tillNumber?: string;
    consumerKeyEncrypted: string;
    consumerSecretEncrypted: string;
    passkeyEncrypted: string;
    callbackUrl: string;
    environment: 'sandbox' | 'production';
    transactionType: 'CustomerPayBillOnline' | 'CustomerBuyGoodsOnline';
    enabled: boolean;
    updatedAt: string;
  };
  cardPaymentConfig?: {
    secretKeyEncrypted: string;
    environment: 'sandbox' | 'production';
    enabled: boolean;
    updatedAt: string;
  };
}

export interface PropertyUnit {
  id: string;
  name: string;
  occupied: boolean;
  tenantId?: string;
  monthlyRent: number;
  waterRate: number;
  garbageFee?: number;
}

export type DocumentCategory =
  | 'tenant-id'
  | 'tenant-lease'
  | 'property-photo'
  | 'property-document'
  | 'maintenance-photo';

export type TenantIdentityReviewStatus = 'pending_review' | 'approved' | 'rejected';

export interface DocumentAsset {
  id: string;
  landlordId: string;
  entityType: 'tenant' | 'property' | 'maintenance';
  entityId: string;
  category: DocumentCategory;
  filename: string;
  mimeType: 'application/pdf' | 'image/jpeg' | 'image/png' | 'image/webp';
  sizeBytes: number;
  storageProvider: 'local' | 'cloudinary';
  storageKey: string;
  uploadedById: string;
  uploadedByRole: UserRole;
  uploadedAt: string;
  ocrStatus?: 'likely_id' | 'manual_review' | 'not_scanned';
  ocrConfidence?: number;
}

export interface CoOwner extends LoginOtpFields {
  id: string;
  landlordId: string;
  name: string;
  email: string;
  phone: string;
  username?: string;
  password?: string;
  role: 'co_owner';
  propertyIds: string[];
  createdAt: string;
  profileCompleted: boolean;
  invitationTokenHash?: string;
  invitationExpiresAt?: string;
  passwordResetTokenHash?: string;
  passwordResetExpiresAt?: string;
}

export interface Property {
  id: string;
  landlordId: string;
  name: string;
  location: string;
  coOwnerIds?: string[];
  caretakerId?: string;
  waterRate?: number;
  agreementFee?: number;
  garbageFee?: number;
  createdAt: string;
  units: PropertyUnit[];
  documents?: DocumentAsset[];
}

export interface Tenant extends LoginOtpFields {
  id: string;
  landlordId: string;
  propertyId: string;
  unitId: string;
  fullName: string;
  firstName?: string;
  lastName?: string;
  idNumber: string;
  phone: string;
  email: string;
  username?: string;
  password?: string;
  role?: 'tenant';
  rentDueDate: string;
  leaseStart: string;
  leaseEnd: string;
  monthlyRent: number;
  balance: number;
  waterBalance: number;
  waterFirstBillingExempt?: boolean;
  garbageBalance?: number;
  depositAmount?: number;
  depositBalance?: number;
  agreementFeeAmount?: number;
  agreementFeeBalance?: number;
  agreementUploadDueAt?: string;
  agreementDocumentId?: string;
  leaseDocumentUrl?: string;
  documents?: DocumentAsset[];
  status?: 'active' | 'vacated';
  accountActive?: boolean;
  profileComplete?: boolean;
  idDocumentUrl?: string;
  identityVerificationStatus?: TenantIdentityReviewStatus;
  identityVerificationDocumentId?: string;
  identityReviewedById?: string;
  identityReviewedAt?: string;
  nextOfKinFirstName?: string;
  nextOfKinLastName?: string;
  nextOfKinPhone?: string;
  nextOfKinIdNumber?: string;
  nextOfKinRelationship?: string;
  invitationTokenHash?: string;
  invitationExpiresAt?: string;
  passwordResetTokenHash?: string;
  passwordResetExpiresAt?: string;
  vacatedAt?: string;
  createdByRole: UserRole;
  createdAt: string;
}

export interface Caretaker extends LoginOtpFields {
  id: string;
  landlordId: string;
  propertyId?: string;
  propertyIds?: string[];
  firstName?: string;
  lastName?: string;
  fullName: string;
  phone: string;
  email: string;
  username?: string;
  password?: string;
  invitationTokenHash?: string;
  invitationExpiresAt?: string;
  passwordResetTokenHash?: string;
  passwordResetExpiresAt?: string;
  profileCompleted?: boolean;
  role: 'caretaker';
  createdAt: string;
}

export interface Payment {
  id: string;
  landlordId: string;
  tenantId: string;
  invoiceId?: string;
  amount: number;
  method: string;
  reference: string;
  receiptNumber: string;
  category: 'rent' | 'water' | 'garbage' | 'deposit' | 'agreement';
  status?: 'pending' | 'completed' | 'failed';
  provider?: 'manual' | 'mpesa' | 'card';
  phone?: string;
  checkoutRequestId?: string;
  paidByTenantId?: string;
  paidByTenantName?: string;
  updatedByRole: UserRole;
  updatedByName: string;
  createdAt: string;
}

export type LedgerCategory = 'rent' | 'water' | 'garbage' | 'deposit' | 'agreement' | 'adjustment' | 'penalty' | 'credit';

export interface LedgerEntry {
  id: string;
  landlordId: string;
  tenantId: string;
  invoiceId?: string;
  paymentId?: string;
  type: 'charge' | 'payment' | 'credit' | 'adjustment' | 'refund';
  category: LedgerCategory;
  description: string;
  debit: number;
  credit: number;
  balanceAfter?: number;
  reference?: string;
  occurredAt: string;
  createdAt: string;
}

export interface TenantInvoiceLine {
  category: LedgerCategory;
  description: string;
  amount: number;
}

export interface TenantInvoice {
  id: string;
  landlordId: string;
  tenantId: string;
  propertyId: string;
  unitId: string;
  number: string;
  month: string;
  lines: TenantInvoiceLine[];
  total: number;
  amountPaid?: number;
  balanceDue?: number;
  dueDate: string;
  status: 'issued' | 'partially-paid' | 'paid' | 'void';
  createdAt: string;
  paidAt?: string;
}

export interface WaterBill {
  id: string;
  landlordId: string;
  tenantId: string;
  propertyId: string;
  unitId: string;
  month: string;
  amount: number;
  status: 'pending' | 'paid';
  amountPaid?: number;
  previousReading?: number;
  currentReading?: number;
  consumption?: number;
  rate?: number;
  meterReadingId?: string;
  updatedByRole: UserRole;
  updatedByName: string;
  createdAt: string;
}

export interface MaintenanceIssue {
  id: string;
  landlordId: string;
  propertyId: string;
  title: string;
  description?: string;
  status: 'open' | 'in-progress' | 'resolved';
  priority?: 'low' | 'medium' | 'high' | 'urgent';
  assignedCaretakerId?: string;
  tenantId?: string;
  comments?: MaintenanceComment[];
  documents?: DocumentAsset[];
  createdByRole: UserRole;
  createdByName: string;
  createdAt: string;
}

export interface Notice {
  id: string;
  landlordId: string;
  propertyId?: string;
  title: string;
  message: string;
  audience: 'tenants';
  targetTenantIds?: string[];
  delivery?: NoticeDelivery[];
  readByTenantIds?: string[];
  eventKey?: string;
  notificationType?: 'manual' | 'rent-due' | 'rent-overdue' | 'lease-expiry';
  channels?: Array<'in-app' | 'email' | 'sms' | 'whatsapp'>;
  deliveryStatus?: Record<string, 'pending' | 'delivered' | 'skipped' | 'failed'>;
  createdByRole: UserRole;
  createdByName: string;
  createdAt: string;
}

export interface NoticeDelivery {
  tenantId: string;
  status: 'pending' | 'delivered' | 'read';
  deliveredAt?: string;
  readAt?: string;
}

export interface PlatformNotification {
  id: string;
  type: 'landlord-signup' | 'property-created';
  title: string;
  message: string;
  landlordId: string;
  landlordName: string;
  landlordEmail: string;
  propertyId?: string;
  propertyName?: string;
  unitCount?: number;
  emailStatus: 'pending' | 'sent' | 'partial' | 'failed' | 'skipped';
  createdAt: string;
}

export interface GarbageBill {
  id: string;
  landlordId: string;
  tenantId: string;
  propertyId: string;
  unitId: string;
  month: string;
  amount: number;
  amountPaid?: number;
  status: 'pending' | 'paid';
  updatedByRole: UserRole;
  updatedByName: string;
  createdAt: string;
}

export interface WaterMeterReading {
  id: string;
  landlordId: string;
  tenantId: string;
  propertyId: string;
  unitId: string;
  month: string;
  previousReading: number;
  currentReading: number;
  consumption: number;
  rate: number;
  amount: number;
  recordedByRole: UserRole;
  recordedByName: string;
  createdAt: string;
}

export interface MaintenanceComment {
  id: string;
  authorId: string;
  authorRole: UserRole;
  authorName: string;
  message: string;
  createdAt: string;
}

export interface AuditLog {
  id: string;
  landlordId: string;
  actorId: string;
  actorRole: UserRole;
  actorName: string;
  action: string;
  entityType: string;
  entityId: string;
  details?: string;
  createdAt: string;
}

export interface MpesaTransaction {
  id: string;
  landlordId: string;
  tenantId?: string;
  paidByTenantId?: string;
  paidByTenantName?: string;
  purpose: 'rent' | 'water' | 'garbage' | 'deposit' | 'agreement' | 'arrears' | 'subscription';
  plan?: SubscriptionPlan;
  amount: number;
  phone: string;
  initiatedById: string;
  initiatedByRole: Exclude<UserRole, 'super_admin'>;
  initiatedByName: string;
  merchantRequestId?: string;
  checkoutRequestId?: string;
  receiptNumber?: string;
  status: 'pending' | 'completed' | 'failed' | 'simulated';
  resultDescription?: string;
  createdAt: string;
  completedAt?: string;
}

export interface CardPaymentTransaction {
  id: string;
  landlordId: string;
  tenantId: string;
  paidByTenantId?: string;
  paidByTenantName?: string;
  purpose: 'rent' | 'water' | 'garbage' | 'deposit' | 'agreement' | 'arrears';
  amount: number;
  txRef: string;
  providerTransactionId?: string;
  status: 'pending' | 'completed' | 'failed';
  initiatedById: string;
  initiatedByRole: Exclude<UserRole, 'super_admin'>;
  initiatedByName: string;
  resultDescription?: string;
  createdAt: string;
  completedAt?: string;
}

export interface SubscriptionPayment {
  id: string;
  landlordId: string;
  plan: Exclude<SubscriptionPlan, 'free-trial'>;
  amount: number;
  phone: string;
  provider: 'mpesa';
  status: 'pending' | 'completed' | 'failed' | 'simulated';
  transactionId: string;
  invoiceId: string;
  createdAt: string;
}

export interface SubscriptionInvoice {
  id: string;
  landlordId: string;
  paymentId: string;
  plan: Exclude<SubscriptionPlan, 'free-trial'>;
  amount: number;
  currency: 'KES';
  status: 'issued' | 'paid' | 'failed' | 'void';
  createdAt: string;
  paidAt?: string;
  receiptNumber?: string;
}

export interface DatabaseShape {
  superAdmins: SuperAdmin[];
  landlords: Landlord[];
  coOwners: CoOwner[];
  properties: Property[];
  tenants: Tenant[];
  caretakers: Caretaker[];
  payments: Payment[];
  ledgerEntries?: LedgerEntry[];
  tenantInvoices?: TenantInvoice[];
  waterBills: WaterBill[];
  garbageBills: GarbageBill[];
  maintenanceIssues: MaintenanceIssue[];
  notices: Notice[];
  platformNotifications?: PlatformNotification[];
  waterMeterReadings: WaterMeterReading[];
  auditLogs: AuditLog[];
  mpesaTransactions: MpesaTransaction[];
  cardPaymentTransactions?: CardPaymentTransaction[];
  subscriptionPayments: SubscriptionPayment[];
  subscriptionInvoices: SubscriptionInvoice[];
}

const dataDirectory = path.resolve(__dirname, '../data');
const dbFilePath = path.join(dataDirectory, 'db.json');

const defaultDb: DatabaseShape = {
  superAdmins: [],
  landlords: [],
  coOwners: [],
  properties: [],
  tenants: [],
  caretakers: [],
  payments: [],
  ledgerEntries: [],
  tenantInvoices: [],
  waterBills: [],
  garbageBills: [],
  maintenanceIssues: [],
  notices: [],
  platformNotifications: [],
  waterMeterReadings: [],
  auditLogs: [],
  mpesaTransactions: [],
  cardPaymentTransactions: [],
  subscriptionPayments: [],
  subscriptionInvoices: []
};

let cachedDb: DatabaseShape | null = null;
const mongoRepository = new MongoDatabaseRepository();

function ensureStore() {
  if (!fs.existsSync(dataDirectory)) {
    fs.mkdirSync(dataDirectory, { recursive: true });
  }

  if (!fs.existsSync(dbFilePath)) {
    fs.writeFileSync(dbFilePath, JSON.stringify(defaultDb, null, 2), 'utf-8');
  }
}

function cloneDb(data: DatabaseShape): DatabaseShape {
  return JSON.parse(JSON.stringify({ ...defaultDb, ...data })) as DatabaseShape;
}

function isPasswordHash(value: string | undefined) {
  return Boolean(value?.startsWith('$2a$') || value?.startsWith('$2b$') || value?.startsWith('$2y$'));
}

function migrateSensitiveData(data: DatabaseShape) {
  let changed = false;
  const adminEmail = process.env.SUPER_ADMIN_EMAIL?.trim().toLowerCase();
  const adminPassword = process.env.SUPER_ADMIN_PASSWORD;
  if (data.superAdmins.length === 0 && adminEmail && adminPassword) {
    data.superAdmins.push({
      id: 'super-admin-primary',
      name: process.env.SUPER_ADMIN_NAME?.trim() || 'Nyumbara Administrator',
      username: process.env.SUPER_ADMIN_USERNAME?.trim() || adminEmail.split('@')[0],
      email: adminEmail,
      password: isPasswordHash(adminPassword) ? adminPassword : hashSync(adminPassword, 12),
      role: 'super_admin',
      createdAt: new Date().toISOString()
    });
    changed = true;
  }
  const users = [...data.superAdmins, ...data.landlords, ...data.coOwners, ...data.caretakers, ...data.tenants];

  users.forEach((user) => {
    if (user.password && !isPasswordHash(user.password)) {
      user.password = hashSync(user.password, 12);
      changed = true;
    }
    if (!user.username) {
      const base = user.email.split('@')[0].replace(/[^a-z0-9._-]/gi, '').toLowerCase() || user.id;
      const used = users.some((candidate) => candidate !== user && candidate.username === base);
      user.username = used ? `${base}-${user.id.slice(-6)}` : base;
      changed = true;
    }
  });

  data.tenants.forEach((tenant) => {
    if (!tenant.status) {
      tenant.status = 'active';
      changed = true;
    }
    tenant.depositAmount = Number(tenant.depositAmount || 0);
    tenant.depositBalance = Number(tenant.depositBalance ?? tenant.depositAmount ?? 0);
    tenant.garbageBalance = Number(tenant.garbageBalance || 0);
  });

  data.properties.forEach((property) => {
    const firstUnit = property.units[0];
    const waterRate = Number(property.waterRate ?? firstUnit?.waterRate ?? 500);
    const garbageFee = Number(property.garbageFee ?? firstUnit?.garbageFee ?? 0);
    if (property.waterRate !== waterRate || property.garbageFee !== garbageFee) changed = true;
    property.waterRate = waterRate;
    property.garbageFee = garbageFee;
    property.units.forEach((unit) => {
      if (unit.waterRate !== waterRate || unit.garbageFee !== garbageFee) changed = true;
      unit.waterRate = waterRate;
      unit.garbageFee = garbageFee;
    });
  });

  data.payments.forEach((payment) => {
    payment.status ||= 'completed';
    payment.provider ||= 'manual';
  });

  data.maintenanceIssues.forEach((issue) => {
    issue.priority ||= 'medium';
    issue.comments ||= [];
  });

  data.notices.forEach((notice) => {
    notice.readByTenantIds ||= [];
    notice.targetTenantIds ||= [];
    notice.delivery ||= [];
    const deliveries = new Map(notice.delivery.map((item) => [item.tenantId, item]));
    (notice.targetTenantIds || []).forEach((tenantId) => {
      if (!deliveries.has(tenantId)) deliveries.set(tenantId, { tenantId, status: 'pending' });
    });
    notice.delivery = [...deliveries.values()];
  });

  return changed;
}

function readFileDb(): DatabaseShape {
  ensureStore();

  try {
    const raw = fs.readFileSync(dbFilePath, 'utf-8');
    return cloneDb(JSON.parse(raw) as DatabaseShape);
  } catch {
    return cloneDb(defaultDb);
  }
}

async function persistToMongo(data: DatabaseShape) {
  if (mongoose.connection.readyState !== 1) {
    return;
  }

  await mongoRepository.saveDatabaseShape(cloneDb(data));
}

export function mongoConnectionOptions(environment = process.env.NODE_ENV) {
  return environment === 'production'
    ? { tls: true, tlsAllowInvalidCertificates: false, tlsAllowInvalidHostnames: false }
    : {};
}

export async function initializeStore() {
  ensureStore();

  const mongoUri = process.env.MONGODB_URI || process.env.MONGO_URI || 'mongodb://localhost:27017/Rentflow';

  try {
    if (mongoose.connection.readyState === 0) {
      await mongoose.connect(mongoUri, mongoConnectionOptions());
    }

    const mongoData = await mongoRepository.loadDatabaseShape();
    const hasMongoData = Object.values(mongoData).some((collection) => collection.length > 0);
    cachedDb = cloneDb(hasMongoData ? mongoData : readFileDb());

    migrateSensitiveData(cachedDb);

    await persistToMongo(cachedDb);
    if (process.env.NODE_ENV !== 'production') {
      fs.writeFileSync(dbFilePath, JSON.stringify(cachedDb, null, 2), 'utf-8');
    }
    console.log('MongoDB connected.');
  } catch (error) {
    if (process.env.NODE_ENV === 'production') {
      throw new Error(`MongoDB is required in production and could not be initialized: ${error instanceof Error ? error.message : String(error)}`);
    }
    cachedDb = readFileDb();
    if (migrateSensitiveData(cachedDb)) {
      fs.writeFileSync(dbFilePath, JSON.stringify(cachedDb, null, 2), 'utf-8');
    }
    console.warn('MongoDB connection failed, using local JSON fallback.', error);
  }
}

export function readDb(): DatabaseShape {
  if (!cachedDb) {
    cachedDb = readFileDb();
  }

  return cloneDb(cachedDb);
}

export function isMongoConnected() {
  return mongoose.connection.readyState === 1;
}

export function mergeDbPatch(target: DatabaseShape, patch: Partial<DatabaseShape>) {
  (Object.keys(patch) as Array<keyof DatabaseShape>).forEach((key) => {
    const updates = patch[key];
    if (!updates) return;
    const collection = target[key] as Array<{ id: string }>;
    const byId = new Map(collection.map((item) => [item.id, item]));
    (updates as Array<{ id: string }>).forEach((item) => byId.set(item.id, item));
    (target[key] as Array<{ id: string }>) = [...byId.values()];
  });
}

export function mergeCachedDbPatch(patch: Partial<DatabaseShape>) {
  if (!cachedDb) cachedDb = readFileDb();
  mergeDbPatch(cachedDb, patch);
}

export function writeDb(data: DatabaseShape) {
  const normalized = cloneDb(data);
  cachedDb = normalized;
  if (process.env.NODE_ENV !== 'production') {
    ensureStore();
    fs.writeFileSync(dbFilePath, JSON.stringify(normalized, null, 2), 'utf-8');
  }
  void persistToMongo(normalized).catch((error: unknown) => {
    console.error('Failed to persist database collections to MongoDB.', error);
  });
}

export async function writeDbAndWait(data: DatabaseShape) {
  const normalized = cloneDb(data);
  cachedDb = normalized;
  if (process.env.NODE_ENV !== 'production') {
    ensureStore();
    fs.writeFileSync(dbFilePath, JSON.stringify(normalized, null, 2), 'utf-8');
  }
  await persistToMongo(normalized);
}

export function createId(prefix: string) {
  return `${prefix}_${randomUUID().replace(/-/g, '').slice(0, 10)}`;
}

export function createReceiptNumber() {
  return `RF-${Date.now()}`;
}
