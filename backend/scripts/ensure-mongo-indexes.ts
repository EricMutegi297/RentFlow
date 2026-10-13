import 'dotenv/config';
import mongoose from 'mongoose';
import {
  AuditLogModel,
  CaretakerModel,
  CoOwnerModel,
  GarbageBillModel,
  LandlordModel,
  LedgerEntryModel,
  MaintenanceIssueModel,
  MpesaTransactionModel,
  NoticeModel,
  PaymentModel,
  PropertyModel,
  SubscriptionInvoiceModel,
  SubscriptionPaymentModel,
  SuperAdminModel,
  TenantModel,
  TenantInvoiceModel,
  WaterBillModel,
  WaterMeterReadingModel
} from '../models/mongo-models';

async function ensureIndexes() {
  const mongoUri = process.env.MONGODB_URI;
  if (!mongoUri?.trim()) {
    throw new Error('Set MONGODB_URI before provisioning MongoDB indexes.');
  }

  await mongoose.connect(mongoUri, { autoIndex: false });
  const models = [
    SuperAdminModel,
    LandlordModel,
    CoOwnerModel,
    PropertyModel,
    TenantModel,
    CaretakerModel,
    PaymentModel,
    LedgerEntryModel,
    TenantInvoiceModel,
    WaterBillModel,
    GarbageBillModel,
    MaintenanceIssueModel,
    NoticeModel,
    WaterMeterReadingModel,
    AuditLogModel,
    MpesaTransactionModel,
    SubscriptionPaymentModel,
    SubscriptionInvoiceModel
  ];

  for (const model of models) {
    await model.createIndexes();
    console.log(`Ensured schema indexes for ${model.collection.collectionName}.`);
  }
}

ensureIndexes()
  .catch((error: unknown) => {
    console.error('MongoDB index provisioning failed.', error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await mongoose.disconnect();
  });
