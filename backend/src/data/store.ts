import fs from 'fs';
import path from 'path';
import { randomUUID } from 'crypto';
import mongoose, { Schema } from 'mongoose';
import { hashSync } from 'bcryptjs';

export type SubscriptionPlan = 'free-trial' | 'monthly' | 'quarterly' | 'yearly';
export type AccessStatus = 'trial' | 'active' | 'expired';
export type UserRole = 'super_admin' | 'landlord' | 'caretaker' | 'tenant';

export interface SuperAdmin {
  id: string;
  name: string;
  username: string;
  email: string;
  password: string;
  role: 'super_admin';
  createdAt: string;
}

export interface Landlord {
  id: string;
  name: string;
  firstName?: string;
  lastName?: string;
  username?: string;
  email: string;
  password: string;
  role: 'landlord';
  createdAt: string;
  trialEndsAt: string;
  subscriptionStatus: AccessStatus;
  plan: SubscriptionPlan;
  subscriptionEndsAt?: string;
  passwordResetTokenHash?: string;
  passwordResetExpiresAt?: string;
  mpesaConfig?: {
    shortcode: string;
    consumerKeyEncrypted: string;
    consumerSecretEncrypted: string;
    passkeyEncrypted: string;
    callbackUrl: string;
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

export interface Property {
  id: string;
  landlordId: string;
  name: string;
  location: string;
  caretakerId?: string;
  waterRate?: number;
  garbageFee?: number;
  createdAt: string;
  units: PropertyUnit[];
}

export interface Tenant {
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
  leaseDocumentUrl?: string;
  status?: 'active' | 'vacated';
  accountActive?: boolean;
  profileComplete?: boolean;
  idDocumentUrl?: string;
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

export interface Caretaker {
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
  amount: number;
  method: string;
  reference: string;
  receiptNumber: string;
  category: 'rent' | 'water' | 'garbage' | 'deposit';
  status?: 'pending' | 'completed' | 'failed';
  provider?: 'manual' | 'mpesa';
  phone?: string;
  checkoutRequestId?: string;
  paidByTenantId?: string;
  paidByTenantName?: string;
  updatedByRole: UserRole;
  updatedByName: string;
  createdAt: string;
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
  purpose: 'rent' | 'water' | 'garbage' | 'deposit' | 'arrears' | 'subscription';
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
  properties: Property[];
  tenants: Tenant[];
  caretakers: Caretaker[];
  payments: Payment[];
  waterBills: WaterBill[];
  garbageBills: GarbageBill[];
  maintenanceIssues: MaintenanceIssue[];
  notices: Notice[];
  waterMeterReadings: WaterMeterReading[];
  auditLogs: AuditLog[];
  mpesaTransactions: MpesaTransaction[];
  subscriptionPayments: SubscriptionPayment[];
  subscriptionInvoices: SubscriptionInvoice[];
}

const dataDirectory = path.resolve(__dirname, '../../data');
const dbFilePath = path.join(dataDirectory, 'db.json');

type PersistedState = {
  key: string;
  payload: DatabaseShape;
};

const defaultDb: DatabaseShape = {
  superAdmins: [],
  landlords: [],
  properties: [],
  tenants: [],
  caretakers: [],
  payments: [],
  waterBills: [],
  garbageBills: [],
  maintenanceIssues: [],
  notices: [],
  waterMeterReadings: [],
  auditLogs: [],
  mpesaTransactions: [],
  subscriptionPayments: [],
  subscriptionInvoices: []
};

const persistedStateSchema = new Schema<PersistedState>(
  {
    key: { type: String, required: true, unique: true },
    payload: { type: Schema.Types.Mixed, required: true }
  },
  {
    collection: 'app_state',
    timestamps: true
  }
);

const PersistedStateModel =
  mongoose.models.PersistedState ||
  mongoose.model<PersistedState>('PersistedState', persistedStateSchema);

const mongoMirrorModels = {
  landlords: mongoose.models.RentflowLandlord || mongoose.model('RentflowLandlord', new Schema({}, { strict: false, collection: 'landlords' })),
  properties: mongoose.models.RentflowProperty || mongoose.model('RentflowProperty', new Schema({}, { strict: false, collection: 'properties' })),
  tenants: mongoose.models.RentflowTenant || mongoose.model('RentflowTenant', new Schema({}, { strict: false, collection: 'tenants' })),
  caretakers: mongoose.models.RentflowCaretaker || mongoose.model('RentflowCaretaker', new Schema({}, { strict: false, collection: 'caretakers' })),
  payments: mongoose.models.RentflowPayment || mongoose.model('RentflowPayment', new Schema({}, { strict: false, collection: 'payments' })),
  waterBills: mongoose.models.RentflowWaterBill || mongoose.model('RentflowWaterBill', new Schema({}, { strict: false, collection: 'waterBills' })),
  garbageBills: mongoose.models.RentflowGarbageBill || mongoose.model('RentflowGarbageBill', new Schema({}, { strict: false, collection: 'garbageBills' })),
  maintenanceIssues: mongoose.models.RentflowMaintenanceIssue || mongoose.model('RentflowMaintenanceIssue', new Schema({}, { strict: false, collection: 'maintenanceIssues' })),
  notices: mongoose.models.RentflowNotice || mongoose.model('RentflowNotice', new Schema({}, { strict: false, collection: 'notices' })),
  waterMeterReadings: mongoose.models.RentflowWaterMeterReading || mongoose.model('RentflowWaterMeterReading', new Schema({}, { strict: false, collection: 'waterMeterReadings' })),
  auditLogs: mongoose.models.RentflowAuditLog || mongoose.model('RentflowAuditLog', new Schema({}, { strict: false, collection: 'auditLogs' })),
  mpesaTransactions: mongoose.models.RentflowMpesaTransaction || mongoose.model('RentflowMpesaTransaction', new Schema({}, { strict: false, collection: 'mpesaTransactions' })),
  subscriptionPayments: mongoose.models.RentflowSubscriptionPayment || mongoose.model('RentflowSubscriptionPayment', new Schema({}, { strict: false, collection: 'subscriptionPayments' })),
  subscriptionInvoices: mongoose.models.RentflowSubscriptionInvoice || mongoose.model('RentflowSubscriptionInvoice', new Schema({}, { strict: false, collection: 'subscriptionInvoices' }))
};

let cachedDb: DatabaseShape | null = null;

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
      name: process.env.SUPER_ADMIN_NAME?.trim() || 'RentFlow Administrator',
      username: process.env.SUPER_ADMIN_USERNAME?.trim() || adminEmail.split('@')[0],
      email: adminEmail,
      password: isPasswordHash(adminPassword) ? adminPassword : hashSync(adminPassword, 12),
      role: 'super_admin',
      createdAt: new Date().toISOString()
    });
    changed = true;
  }
  const users = [...data.superAdmins, ...data.landlords, ...data.caretakers, ...data.tenants];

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

async function persistMirrorCollections(data: DatabaseShape) {
  if (mongoose.connection.readyState !== 1) {
    return;
  }

  for (const [key, model] of Object.entries(mongoMirrorModels) as Array<[keyof DatabaseShape, mongoose.Model<any>]>) {
    await model.deleteMany({});
    const records = (data[key] || []) as unknown as Record<string, unknown>[];

    if (records.length > 0) {
      await model.insertMany(records, { ordered: false });
    }
  }
}

async function readFromMirrorCollections(): Promise<DatabaseShape | null> {
  if (mongoose.connection.readyState !== 1) {
    return null;
  }

  const db = cloneDb(defaultDb);
  let hasData = false;

  for (const [key, model] of Object.entries(mongoMirrorModels) as Array<[keyof DatabaseShape, mongoose.Model<any>]>) {
    const records = await model.find({}, { _id: 0, __v: 0 }).lean();
    db[key] = records as never;

    if (records.length > 0) {
      hasData = true;
    }
  }

  return hasData ? db : null;
}

async function persistToMongo(data: DatabaseShape) {
  if (mongoose.connection.readyState !== 1) {
    return;
  }

  const cloned = cloneDb(data);

  await PersistedStateModel.updateOne(
    { key: 'primary' },
    { $set: { payload: cloned } },
    { upsert: true }
  );

  await persistMirrorCollections(cloned);
}

export async function initializeStore() {
  ensureStore();

  const mongoUri = process.env.MONGODB_URI || process.env.MONGO_URI || 'mongodb://localhost:27017/Rentflow';

  try {
    if (mongoose.connection.readyState === 0) {
      await mongoose.connect(mongoUri);
    }

    const record = await PersistedStateModel.findOne({ key: 'primary' }).lean();

    if (record?.payload) {
      cachedDb = cloneDb(record.payload as DatabaseShape);
    } else {
      const mirroredData = await readFromMirrorCollections();
      cachedDb = mirroredData || readFileDb();
    }

    migrateSensitiveData(cachedDb);

    await persistToMongo(cachedDb);
    fs.writeFileSync(dbFilePath, JSON.stringify(cachedDb, null, 2), 'utf-8');
    console.log(`MongoDB connected: ${mongoUri}`);
  } catch (error) {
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

export function writeDb(data: DatabaseShape) {
  const normalized = cloneDb(data);
  cachedDb = normalized;
  ensureStore();
  fs.writeFileSync(dbFilePath, JSON.stringify(normalized, null, 2), 'utf-8');
  void persistToMongo(normalized);
}

export async function writeDbAndWait(data: DatabaseShape) {
  const normalized = cloneDb(data);
  cachedDb = normalized;
  ensureStore();
  fs.writeFileSync(dbFilePath, JSON.stringify(normalized, null, 2), 'utf-8');
  await persistToMongo(normalized);
}

export function createId(prefix: string) {
  return `${prefix}_${randomUUID().replace(/-/g, '').slice(0, 10)}`;
}

export function createReceiptNumber() {
  return `RF-${Date.now()}`;
}
