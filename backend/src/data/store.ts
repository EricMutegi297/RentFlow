import fs from 'fs';
import path from 'path';
import { randomUUID } from 'crypto';
import mongoose, { Schema } from 'mongoose';

export type SubscriptionPlan = 'free-trial' | 'monthly' | 'quarterly' | 'yearly';
export type AccessStatus = 'trial' | 'active' | 'expired';
export type UserRole = 'landlord' | 'caretaker' | 'tenant';

export interface Landlord {
  id: string;
  name: string;
  email: string;
  password: string;
  role: 'landlord';
  createdAt: string;
  trialEndsAt: string;
  subscriptionStatus: AccessStatus;
  plan: SubscriptionPlan;
  subscriptionEndsAt?: string;
}

export interface PropertyUnit {
  id: string;
  name: string;
  occupied: boolean;
  tenantId?: string;
  monthlyRent: number;
  waterRate: number;
}

export interface Property {
  id: string;
  landlordId: string;
  name: string;
  location: string;
  caretakerId?: string;
  createdAt: string;
  units: PropertyUnit[];
}

export interface Tenant {
  id: string;
  landlordId: string;
  propertyId: string;
  unitId: string;
  fullName: string;
  idNumber: string;
  phone: string;
  email: string;
  password?: string;
  role?: 'tenant';
  rentDueDate: string;
  leaseStart: string;
  leaseEnd: string;
  monthlyRent: number;
  balance: number;
  waterBalance: number;
  createdByRole: UserRole;
  createdAt: string;
}

export interface Caretaker {
  id: string;
  landlordId: string;
  propertyId?: string;
  propertyIds?: string[];
  fullName: string;
  phone: string;
  email: string;
  password?: string;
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
  category: 'rent' | 'water';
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
  updatedByRole: UserRole;
  updatedByName: string;
  createdAt: string;
}

export interface MaintenanceIssue {
  id: string;
  landlordId: string;
  propertyId: string;
  title: string;
  status: 'open' | 'in-progress' | 'resolved';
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
  createdByRole: UserRole;
  createdByName: string;
  createdAt: string;
}

export interface DatabaseShape {
  landlords: Landlord[];
  properties: Property[];
  tenants: Tenant[];
  caretakers: Caretaker[];
  payments: Payment[];
  waterBills: WaterBill[];
  maintenanceIssues: MaintenanceIssue[];
  notices: Notice[];
}

const dataDirectory = path.resolve(__dirname, '../../data');
const dbFilePath = path.join(dataDirectory, 'db.json');

type PersistedState = {
  key: string;
  payload: DatabaseShape;
};

const defaultDb: DatabaseShape = {
  landlords: [],
  properties: [],
  tenants: [],
  caretakers: [],
  payments: [],
  waterBills: [],
  maintenanceIssues: [],
  notices: []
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
  maintenanceIssues: mongoose.models.RentflowMaintenanceIssue || mongoose.model('RentflowMaintenanceIssue', new Schema({}, { strict: false, collection: 'maintenanceIssues' })),
  notices: mongoose.models.RentflowNotice || mongoose.model('RentflowNotice', new Schema({}, { strict: false, collection: 'notices' }))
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

    await persistToMongo(cachedDb);
    fs.writeFileSync(dbFilePath, JSON.stringify(cachedDb, null, 2), 'utf-8');
    console.log(`MongoDB connected: ${mongoUri}`);
  } catch (error) {
    cachedDb = readFileDb();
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

export function createId(prefix: string) {
  return `${prefix}_${randomUUID().replace(/-/g, '').slice(0, 10)}`;
}

export function createReceiptNumber() {
  return `RF-${Date.now()}`;
}
