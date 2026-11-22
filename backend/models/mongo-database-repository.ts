import { Model, Types } from 'mongoose';
import type { DatabaseShape } from './store';
import {
  AuditLogModel,
  CardPaymentTransactionModel,
  CaretakerModel,
  CoOwnerModel,
  GarbageBillModel,
  LandlordModel,
  LedgerEntryModel,
  MaintenanceIssueModel,
  MpesaTransactionModel,
  NoticeModel,
  PaymentModel,
  PlatformNotificationModel,
  PropertyModel,
  SubscriptionInvoiceModel,
  SubscriptionPaymentModel,
  SuperAdminModel,
  TenantModel,
  TenantInvoiceModel,
  WaterBillModel,
  WaterMeterReadingModel
} from './mongo-models';

type IdentifiedDocument = { id: string };

async function backfillMissingIds<T>(collection: Model<T>): Promise<void> {
  const records = await collection.find(
    {},
    { _id: 1, id: 1 }
  ).lean<Array<T & { _id: Types.ObjectId; id?: string }>>().exec();
  const usedIds = new Set(records.map((record) => record.id).filter((id): id is string => Boolean(id)));
  const missingIdRecords = records.filter((record) => !record.id?.trim());

  for (const record of missingIdRecords) {
    const baseId = `legacy_${String(record._id)}`;
    let candidate = baseId;
    let suffix = 1;

    while (usedIds.has(candidate)) {
      candidate = `${baseId}_${suffix}`;
      suffix += 1;
    }

    const result = await collection.collection.updateOne(
      {
        _id: record._id,
        $or: [
          { id: { $exists: false } },
          { id: null },
          { id: '' }
        ]
      },
      { $set: { id: candidate } }
    );

    if (result.matchedCount > 0) {
      usedIds.add(candidate);
    }
  }
}

function deduplicateUsers<T extends { email?: string; username?: string; id?: string }>(
  documents: T[]
): T[] {
  const seenEmails = new Set<string>();
  const seenUsernames = new Set<string>();
  return documents.filter((document) => {
    const email = document.email?.trim().toLowerCase();
    const username = document.username?.trim().toLowerCase();
    if ((email && seenEmails.has(email)) || (username && seenUsernames.has(username))) {
      return false;
    }
    if (email) seenEmails.add(email);
    if (username) seenUsernames.add(username);
    return true;
  });
}

async function repairDuplicateUsers<T extends { email?: string; username?: string; id?: string }>(
  collection: Model<T>
): Promise<void> {
  const documents = await collection.find({}, { email: 1, username: 1, id: 1 }).sort({ _id: 1 }).lean<Array<T & { _id: unknown }>>().exec();
  const seenEmails = new Set<string>();
  const seenUsernames = new Set<string>();
  const duplicateIds: unknown[] = [];

  for (const document of documents) {
    const email = document.email?.trim().toLowerCase();
    const username = document.username?.trim().toLowerCase();
    const duplicate = Boolean(email && seenEmails.has(email)) || Boolean(username && seenUsernames.has(username));
    if (duplicate) {
      duplicateIds.push(document._id);
      continue;
    }
    if (email) seenEmails.add(email);
    if (username) seenUsernames.add(username);
  }

  if (duplicateIds.length > 0) {
    await collection.deleteMany({ _id: { $in: duplicateIds } });
  }
}

async function readCollection<T>(collection: Model<T>): Promise<T[]> {
  const documents = await collection.find({}, { __v: 0 }).lean<Array<T & { _id?: { toString(): string } | string }>>().exec();
  return documents.map((document) => {
    const normalized = { ...document } as T & { id?: string; _id?: { toString(): string } | string };
    if (!normalized.id && normalized._id) {
      normalized.id = typeof normalized._id === 'string' ? normalized._id : normalized._id.toString();
    }
    delete normalized._id;
    return normalized as T;
  });
}

async function upsertCollection<T extends IdentifiedDocument>(
  collection: Model<T>,
  documents: readonly T[]
): Promise<void> {
  const batchSize = 100;
  for (let offset = 0; offset < documents.length; offset += batchSize) {
    const batch = documents.slice(offset, offset + batchSize);
    await Promise.all(batch.map((document) =>
      collection.replaceOne(
        { id: document.id },
        document,
        { upsert: true, runValidators: true }
      ).exec()
    ));
  }
}

async function removeMissingDocuments<T extends IdentifiedDocument>(
  collection: Model<T>,
  documents: readonly T[]
): Promise<void> {
  if (documents.length === 0) {
    await collection.deleteMany({});
    return;
  }

  await collection.deleteMany({ id: { $nin: documents.map(({ id }) => id) } });
}

export class MongoDatabaseRepository {
  async loadDatabaseShape(): Promise<DatabaseShape> {
    await Promise.all([
      backfillMissingIds(SuperAdminModel),
      backfillMissingIds(LandlordModel),
      backfillMissingIds(CoOwnerModel),
      backfillMissingIds(PropertyModel),
      backfillMissingIds(TenantModel),
      backfillMissingIds(CaretakerModel),
      backfillMissingIds(PaymentModel),
      backfillMissingIds(LedgerEntryModel),
      backfillMissingIds(TenantInvoiceModel),
      backfillMissingIds(WaterBillModel),
      backfillMissingIds(GarbageBillModel),
      backfillMissingIds(MaintenanceIssueModel),
      backfillMissingIds(NoticeModel),
      backfillMissingIds(PlatformNotificationModel),
      backfillMissingIds(WaterMeterReadingModel),
      backfillMissingIds(AuditLogModel),
      backfillMissingIds(MpesaTransactionModel),
      backfillMissingIds(CardPaymentTransactionModel),
      backfillMissingIds(SubscriptionPaymentModel),
      backfillMissingIds(SubscriptionInvoiceModel)
    ]);

    await repairDuplicateUsers(LandlordModel);
    await repairDuplicateUsers(CoOwnerModel);
    await repairDuplicateUsers(CaretakerModel);
    await repairDuplicateUsers(TenantModel);
    await repairDuplicateUsers(SuperAdminModel);

    const [
      superAdmins,
      landlords,
      coOwners,
      properties,
      tenants,
      caretakers,
      payments,
      ledgerEntries,
      tenantInvoices,
      waterBills,
      garbageBills,
      maintenanceIssues,
      notices,
      platformNotifications,
      waterMeterReadings,
      auditLogs,
      mpesaTransactions,
      cardPaymentTransactions,
      subscriptionPayments,
      subscriptionInvoices
    ] = await Promise.all([
      readCollection(SuperAdminModel),
      readCollection(LandlordModel),
      readCollection(CoOwnerModel),
      readCollection(PropertyModel),
      readCollection(TenantModel),
      readCollection(CaretakerModel),
      readCollection(PaymentModel),
      readCollection(LedgerEntryModel),
      readCollection(TenantInvoiceModel),
      readCollection(WaterBillModel),
      readCollection(GarbageBillModel),
      readCollection(MaintenanceIssueModel),
      readCollection(NoticeModel),
      readCollection(PlatformNotificationModel),
      readCollection(WaterMeterReadingModel),
      readCollection(AuditLogModel),
      readCollection(MpesaTransactionModel),
      readCollection(CardPaymentTransactionModel),
      readCollection(SubscriptionPaymentModel),
      readCollection(SubscriptionInvoiceModel)
    ]);

    return {
      superAdmins,
      landlords,
      coOwners,
      properties,
      tenants,
      caretakers,
      payments,
      ledgerEntries,
      tenantInvoices,
      waterBills,
      garbageBills,
      maintenanceIssues,
      notices,
      platformNotifications,
      waterMeterReadings,
      auditLogs,
      mpesaTransactions,
      cardPaymentTransactions,
      subscriptionPayments,
      subscriptionInvoices
    };
  }

  async saveDatabaseShape(data: DatabaseShape): Promise<void> {
    await this.importDatabaseShape(data);
    await Promise.all([
      removeMissingDocuments(SuperAdminModel, data.superAdmins),
      removeMissingDocuments(LandlordModel, data.landlords),
      removeMissingDocuments(CoOwnerModel, data.coOwners),
      removeMissingDocuments(PropertyModel, data.properties),
      removeMissingDocuments(TenantModel, data.tenants),
      removeMissingDocuments(CaretakerModel, data.caretakers),
      removeMissingDocuments(PaymentModel, data.payments),
      removeMissingDocuments(LedgerEntryModel, data.ledgerEntries || []),
      removeMissingDocuments(TenantInvoiceModel, data.tenantInvoices || []),
      removeMissingDocuments(WaterBillModel, data.waterBills),
      removeMissingDocuments(GarbageBillModel, data.garbageBills),
      removeMissingDocuments(MaintenanceIssueModel, data.maintenanceIssues),
      removeMissingDocuments(NoticeModel, data.notices),
      removeMissingDocuments(PlatformNotificationModel, data.platformNotifications || []),
      removeMissingDocuments(WaterMeterReadingModel, data.waterMeterReadings),
      removeMissingDocuments(AuditLogModel, data.auditLogs),
      removeMissingDocuments(MpesaTransactionModel, data.mpesaTransactions),
      removeMissingDocuments(CardPaymentTransactionModel, data.cardPaymentTransactions || []),
      removeMissingDocuments(SubscriptionPaymentModel, data.subscriptionPayments),
      removeMissingDocuments(SubscriptionInvoiceModel, data.subscriptionInvoices)
    ]);
  }

  async importDatabaseShape(data: DatabaseShape): Promise<void> {
    data.superAdmins = deduplicateUsers(data.superAdmins);
    data.landlords = deduplicateUsers(data.landlords);
    data.coOwners = deduplicateUsers(data.coOwners);
    data.caretakers = deduplicateUsers(data.caretakers);
    data.tenants = deduplicateUsers(data.tenants);

    await Promise.all([
      upsertCollection(SuperAdminModel, data.superAdmins),
      upsertCollection(LandlordModel, data.landlords),
      upsertCollection(CoOwnerModel, data.coOwners),
      upsertCollection(PropertyModel, data.properties),
      upsertCollection(TenantModel, data.tenants),
      upsertCollection(CaretakerModel, data.caretakers),
      upsertCollection(PaymentModel, data.payments),
      upsertCollection(LedgerEntryModel, data.ledgerEntries || []),
      upsertCollection(TenantInvoiceModel, data.tenantInvoices || []),
      upsertCollection(WaterBillModel, data.waterBills),
      upsertCollection(GarbageBillModel, data.garbageBills),
      upsertCollection(MaintenanceIssueModel, data.maintenanceIssues),
      upsertCollection(NoticeModel, data.notices),
      upsertCollection(PlatformNotificationModel, data.platformNotifications || []),
      upsertCollection(WaterMeterReadingModel, data.waterMeterReadings),
      upsertCollection(AuditLogModel, data.auditLogs),
      upsertCollection(MpesaTransactionModel, data.mpesaTransactions),
      upsertCollection(CardPaymentTransactionModel, data.cardPaymentTransactions || []),
      upsertCollection(SubscriptionPaymentModel, data.subscriptionPayments),
      upsertCollection(SubscriptionInvoiceModel, data.subscriptionInvoices)
    ]);
  }
}
