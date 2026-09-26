import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import mongoose from 'mongoose';
import type { DatabaseShape } from '../models/store';
import { MongoDatabaseRepository } from '../models/mongo-database-repository';

const collectionKeys: (keyof DatabaseShape)[] = [
  'superAdmins',
  'landlords',
  'properties',
  'tenants',
  'caretakers',
  'payments',
  'waterBills',
  'garbageBills',
  'maintenanceIssues',
  'notices',
  'waterMeterReadings',
  'auditLogs',
  'mpesaTransactions',
  'subscriptionPayments',
  'subscriptionInvoices'
];

function isDatabaseShape(value: unknown): value is DatabaseShape {
  if (typeof value !== 'object' || value === null) return false;
  const input = value as Record<string, unknown>;

  return collectionKeys.every((key) =>
    Array.isArray(input[key]) &&
    (input[key] as unknown[]).every((document) =>
      typeof document === 'object' &&
      document !== null &&
      typeof (document as { id?: unknown }).id === 'string' &&
      (document as { id: string }).id.length > 0
    )
  );
}

async function main(): Promise<void> {
  const mongoUri = process.env.MONGODB_URI || process.env.MONGO_URI;
  if (!mongoUri) {
    throw new Error('Set MONGODB_URI or MONGO_URI before importing the JSON database.');
  }

  const sourcePath = path.resolve(process.argv[2] || path.join(__dirname, '../data/db.json'));
  if (!fs.existsSync(sourcePath)) {
    throw new Error(`JSON database file does not exist: ${sourcePath}`);
  }

  const parsed: unknown = JSON.parse(fs.readFileSync(sourcePath, 'utf8'));
  if (!isDatabaseShape(parsed)) {
    throw new Error(`JSON database has an invalid DatabaseShape: ${sourcePath}`);
  }

  await mongoose.connect(mongoUri);
  try {
    await new MongoDatabaseRepository().importDatabaseShape(parsed);
    const counts = collectionKeys.map((key) => `${key}=${(parsed[key] || []).length}`).join(', ');
    console.log(`Imported JSON records into MongoDB (${counts}). Existing documents without matching IDs were left untouched.`);
  } finally {
    await mongoose.disconnect();
  }
}

main().catch((error: unknown) => {
  console.error('JSON-to-MongoDB migration failed.', error);
  process.exitCode = 1;
});
