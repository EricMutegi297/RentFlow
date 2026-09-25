import { Model } from 'mongoose';
import type { DatabaseShape } from './store';
import {
  AuditLogModel,
  CaretakerModel,
  GarbageBillModel,
  LandlordModel,
  MaintenanceIssueModel,
  MpesaTransactionModel,
  NoticeModel,
  PaymentModel,
  PropertyModel,
  SubscriptionInvoiceModel,
  SubscriptionPaymentModel,
  SuperAdminModel,
  TenantModel,
  WaterBillModel,
  WaterMeterReadingModel
} from './mongo-models';

type IdentifiedDocument = { id: string };

async function readCollection<T>(collection: Model<T>): Promise<T[]> {
  return collection.find({}, { _id: 0, __v: 0 }).lean<T[]>().exec();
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
    const [
      superAdmins,
      landlords,
      properties,
      tenants,
      caretakers,
      payments,
      waterBills,
      garbageBills,
      maintenanceIssues,
      notices,
      waterMeterReadings,
      auditLogs,
      mpesaTransactions,
      subscriptionPayments,
      subscriptionInvoices
    ] = await Promise.all([
      readCollection(SuperAdminModel),
      readCollection(LandlordModel),
      readCollection(PropertyModel),
      readCollection(TenantModel),
      readCollection(CaretakerModel),
      readCollection(PaymentModel),
      readCollection(WaterBillModel),
      readCollection(GarbageBillModel),
      readCollection(MaintenanceIssueModel),
      readCollection(NoticeModel),
      readCollection(WaterMeterReadingModel),
      readCollection(AuditLogModel),
      readCollection(MpesaTransactionModel),
      readCollection(SubscriptionPaymentModel),
      readCollection(SubscriptionInvoiceModel)
    ]);

    return {
      superAdmins,
      landlords,
      properties,
      tenants,
      caretakers,
      payments,
      waterBills,
      garbageBills,
      maintenanceIssues,
      notices,
      waterMeterReadings,
      auditLogs,
      mpesaTransactions,
      subscriptionPayments,
      subscriptionInvoices
    };
  }

  async saveDatabaseShape(data: DatabaseShape): Promise<void> {
    await this.importDatabaseShape(data);
    await Promise.all([
      removeMissingDocuments(SuperAdminModel, data.superAdmins),
      removeMissingDocuments(LandlordModel, data.landlords),
      removeMissingDocuments(PropertyModel, data.properties),
      removeMissingDocuments(TenantModel, data.tenants),
      removeMissingDocuments(CaretakerModel, data.caretakers),
      removeMissingDocuments(PaymentModel, data.payments),
      removeMissingDocuments(WaterBillModel, data.waterBills),
      removeMissingDocuments(GarbageBillModel, data.garbageBills),
      removeMissingDocuments(MaintenanceIssueModel, data.maintenanceIssues),
      removeMissingDocuments(NoticeModel, data.notices),
      removeMissingDocuments(WaterMeterReadingModel, data.waterMeterReadings),
      removeMissingDocuments(AuditLogModel, data.auditLogs),
      removeMissingDocuments(MpesaTransactionModel, data.mpesaTransactions),
      removeMissingDocuments(SubscriptionPaymentModel, data.subscriptionPayments),
      removeMissingDocuments(SubscriptionInvoiceModel, data.subscriptionInvoices)
    ]);
  }

  async importDatabaseShape(data: DatabaseShape): Promise<void> {
    await Promise.all([
      upsertCollection(SuperAdminModel, data.superAdmins),
      upsertCollection(LandlordModel, data.landlords),
      upsertCollection(PropertyModel, data.properties),
      upsertCollection(TenantModel, data.tenants),
      upsertCollection(CaretakerModel, data.caretakers),
      upsertCollection(PaymentModel, data.payments),
      upsertCollection(WaterBillModel, data.waterBills),
      upsertCollection(GarbageBillModel, data.garbageBills),
      upsertCollection(MaintenanceIssueModel, data.maintenanceIssues),
      upsertCollection(NoticeModel, data.notices),
      upsertCollection(WaterMeterReadingModel, data.waterMeterReadings),
      upsertCollection(AuditLogModel, data.auditLogs),
      upsertCollection(MpesaTransactionModel, data.mpesaTransactions),
      upsertCollection(SubscriptionPaymentModel, data.subscriptionPayments),
      upsertCollection(SubscriptionInvoiceModel, data.subscriptionInvoices)
    ]);
  }
}
