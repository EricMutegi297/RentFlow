import mongoose, { ClientSession, Model } from 'mongoose';
import {
  AuditLog,
  CardPaymentTransaction,
  DatabaseShape,
  GarbageBill,
  Landlord,
  MpesaTransaction,
  Payment,
  SubscriptionInvoice,
  SubscriptionPayment,
  Tenant,
  TenantInvoice,
  UserRole,
  WaterBill,
  createId,
  isMongoConnected,
  mergeCachedDbPatch,
  readDb,
  writeDb
} from '../../models/store';
import {
  AuditLogModel,
  CardPaymentTransactionModel,
  GarbageBillModel,
  LandlordModel,
  LedgerEntryModel,
  MpesaTransactionModel,
  PaymentModel,
  SubscriptionInvoiceModel,
  SubscriptionPaymentModel,
  TenantModel,
  TenantInvoiceModel,
  WaterBillModel
} from '../../models/mongo-models';
import { completeCardPaymentTransaction, completeMpesaTransaction, createCompletedPayment } from './finance';

type PaymentActor = {
  id: string;
  name: string;
  role: Exclude<UserRole, 'super_admin'>;
  landlordId: string;
};

type LocalStore = {
  read: () => DatabaseShape;
  write: (data: DatabaseShape) => void;
};

type PaymentPatch = Partial<DatabaseShape>;

export type PaymentServiceResult<T> = {
  value: T;
  patch: PaymentPatch;
  processed: boolean;
};

function auditRecord(actor: PaymentActor, action: string, entityType: string, entityId: string, details: string): AuditLog {
  return {
    id: createId('audit'),
    landlordId: actor.landlordId,
    actorId: actor.id,
    actorRole: actor.role,
    actorName: actor.name,
    action,
    entityType,
    entityId,
    details,
    createdAt: new Date().toISOString()
  };
}

function patchForPayment(db: DatabaseShape, payment: Payment, audit: AuditLog): PaymentPatch {
  const tenant = db.tenants.find((item) => item.id === payment.tenantId);
  return {
    tenants: tenant ? [tenant] : [],
    payments: [payment],
    waterBills: db.waterBills,
    garbageBills: db.garbageBills,
    tenantInvoices: db.tenantInvoices || [],
    ledgerEntries: db.ledgerEntries || [],
    auditLogs: [audit]
  };
}

async function saveById<T extends { id: string }>(model: Model<T>, document: T, session: ClientSession) {
  await model.updateOne(
    { id: document.id },
    { $set: document },
    { session, upsert: true, runValidators: true }
  ).exec();
}

async function mongoCreatePayment(
  input: Parameters<typeof createCompletedPayment>[1],
  actor: PaymentActor
): Promise<PaymentServiceResult<Payment>> {
  const session = await mongoose.startSession();
  let result: PaymentServiceResult<Payment> | undefined;
  try {
    await session.withTransaction(async () => {
      const tenant = await TenantModel.findOne(
        { id: input.tenantId, landlordId: input.landlordId },
        { _id: 0 }
      ).session(session).lean<Tenant>().exec();
      if (!tenant) throw new Error('Tenant was not found for this payment.');

      const waterBills = input.category === 'water'
        ? await WaterBillModel.find({ tenantId: input.tenantId, landlordId: input.landlordId, status: { $ne: 'paid' } }, { _id: 0 }).session(session).lean<WaterBill[]>().exec()
        : [];
      const garbageBills = input.category === 'garbage'
        ? await GarbageBillModel.find({ tenantId: input.tenantId, landlordId: input.landlordId, status: { $ne: 'paid' } }, { _id: 0 }).session(session).lean<GarbageBill[]>().exec()
        : [];
      const tenantInvoices = await TenantInvoiceModel.find(
        { tenantId: input.tenantId, landlordId: input.landlordId, status: { $ne: 'paid' } },
        { _id: 0 }
      ).session(session).lean().exec();
      const payments = await PaymentModel.find(
        { tenantId: input.tenantId, landlordId: input.landlordId, status: { $ne: 'failed' } },
        { _id: 0 }
      ).session(session).lean<Payment[]>().exec();
      const db = { tenants: [tenant], waterBills, garbageBills, payments, tenantInvoices } as unknown as DatabaseShape;
      const payment = createCompletedPayment(db, input);
      const audit = auditRecord(actor, 'recorded', 'payment', payment.id, `${payment.category} ${payment.amount}; ${payment.receiptNumber}`);

      await saveById(TenantModel, tenant, session);
      await Promise.all(waterBills.map((bill) => saveById(WaterBillModel, bill, session)));
      await Promise.all(garbageBills.map((bill) => saveById(GarbageBillModel, bill, session)));
      await PaymentModel.create([payment], { session });
      const ledgerEntries = db.ledgerEntries || [];
      await Promise.all(ledgerEntries.map((entry) => saveById(LedgerEntryModel, entry, session)));
      await Promise.all((db.tenantInvoices || []).map((invoice) => saveById(TenantInvoiceModel, invoice, session)));
      await AuditLogModel.create([audit], { session });
      result = {
        value: payment,
        patch: {
          tenants: [tenant],
          payments: [payment],
          ledgerEntries,
          tenantInvoices: db.tenantInvoices || [],
          waterBills,
          garbageBills,
          auditLogs: [audit]
        },
        processed: true
      };
    });
    if (!result) throw new Error('Payment transaction completed without a result.');
    return result;
  } finally {
    await session.endSession();
  }
}

async function mongoSaveMpesaTransaction(
  transaction: MpesaTransaction,
  actor: PaymentActor
): Promise<PaymentServiceResult<MpesaTransaction>> {
  const audit = auditRecord(actor, 'initiated', 'mpesa-payment', transaction.id, `${transaction.purpose} ${transaction.amount}`);
  const session = await mongoose.startSession();
  try {
    await session.withTransaction(async () => {
      await MpesaTransactionModel.create([transaction], { session });
      await AuditLogModel.create([audit], { session });
    });
  } finally {
    await session.endSession();
  }
  return { value: transaction, patch: { mpesaTransactions: [transaction], auditLogs: [audit] }, processed: true };
}

type CompletionResult = {
  transaction?: MpesaTransaction;
  payments: Payment[];
};

export function applyMpesaCallbackResult(
  db: DatabaseShape,
  transaction: MpesaTransaction,
  receiptNumber: string,
  resultDescription: string,
  succeeded: boolean,
  completedAt: string
) {
  if (succeeded) {
    completeMpesaTransaction(db, transaction, receiptNumber);
  } else {
    transaction.status = 'failed';
    transaction.completedAt = completedAt;
  }
  transaction.resultDescription = resultDescription;
}

function hasConfirmedSubscriptionReceipt(
  payment: SubscriptionPayment,
  transaction: MpesaTransaction | null | undefined
): transaction is MpesaTransaction & { receiptNumber: string } {
  return Boolean(
    transaction
    && transaction.status === 'completed'
    && transaction.purpose === 'subscription'
    && transaction.plan === payment.plan
    && transaction.amount === payment.amount
    && transaction.receiptNumber
    && !transaction.receiptNumber.startsWith('MPESA-')
  );
}

type ReconciliationResult = {
  reconciled: boolean;
  patch: PaymentPatch;
};

async function mongoReconcileCompletedSubscription(landlordId: string): Promise<ReconciliationResult> {
  const session = await mongoose.startSession();
  let result: ReconciliationResult = { reconciled: false, patch: {} };
  try {
    await session.withTransaction(async () => {
      result = { reconciled: false, patch: {} };
      const pendingPayments = await SubscriptionPaymentModel.find(
        { landlordId, status: 'pending' },
        { _id: 0 }
      ).sort({ createdAt: -1 }).session(session).lean<SubscriptionPayment[]>().exec();

      for (const payment of pendingPayments) {
        const transaction = await MpesaTransactionModel.findOne(
          { id: payment.transactionId, landlordId, status: 'completed' },
          { _id: 0 }
        ).session(session).lean<MpesaTransaction>().exec();
        if (!hasConfirmedSubscriptionReceipt(payment, transaction)) continue;

        const claimed = await SubscriptionPaymentModel.updateOne(
          { id: payment.id, status: 'pending' },
          { $set: { status: 'completed' } },
          { session }
        ).exec();
        if (claimed.modifiedCount !== 1) continue;

        const [landlord, invoice] = await Promise.all([
          LandlordModel.findOne({ id: landlordId }, { _id: 0 }).session(session).lean<Landlord>().exec(),
          SubscriptionInvoiceModel.findOne({ id: payment.invoiceId, landlordId }, { _id: 0 }).session(session).lean<SubscriptionInvoice>().exec()
        ]);
        if (!landlord || !invoice) {
          throw new Error('The confirmed subscription payment is missing its landlord or invoice.');
        }

        const db = {
          superAdmins: [],
          landlords: [landlord],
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
          waterMeterReadings: [],
          auditLogs: [],
          mpesaTransactions: [transaction],
          subscriptionPayments: [payment],
          subscriptionInvoices: [invoice]
        } satisfies DatabaseShape;
        const retryableTransaction = { ...transaction, status: 'pending' as const };
        applyMpesaCallbackResult(
          db,
          retryableTransaction,
          transaction.receiptNumber,
          transaction.resultDescription || 'Confirmed M-Pesa subscription payment recovered.',
          true,
          transaction.completedAt || new Date().toISOString()
        );

        await Promise.all([
          saveById(LandlordModel, landlord, session),
          saveById(SubscriptionPaymentModel, payment, session),
          saveById(SubscriptionInvoiceModel, invoice, session)
        ]);
        result = {
          reconciled: true,
          patch: { landlords: [landlord], subscriptionPayments: [payment], subscriptionInvoices: [invoice] }
        };
        break;
      }
    });
    return result;
  } finally {
    await session.endSession();
  }
}

async function mongoCompleteMpesa(
  checkoutRequestId: string,
  receiptNumber: string,
  resultDescription: string,
  succeeded: boolean
): Promise<PaymentServiceResult<CompletionResult>> {
  const session = await mongoose.startSession();
  let result: PaymentServiceResult<CompletionResult> | undefined;
  try {
    await session.withTransaction(async () => {
      const transaction = await MpesaTransactionModel.findOne({ checkoutRequestId }, { _id: 0 }).session(session).lean<MpesaTransaction>().exec();
      if (!transaction || transaction.status === 'completed' || transaction.status === 'failed') {
        result = { value: { transaction: transaction || undefined, payments: [] }, patch: {}, processed: false };
        return;
      }

      const completedAt = new Date().toISOString();
      const nextStatus = succeeded ? 'completed' : 'failed';
      const claimed = await MpesaTransactionModel.updateOne(
        { id: transaction.id, status: transaction.status },
        { $set: {
          status: nextStatus,
          resultDescription,
          ...(succeeded ? { receiptNumber, completedAt } : { completedAt })
        } },
        { session }
      ).exec();
      if (claimed.modifiedCount !== 1) {
        result = { value: { transaction, payments: [] }, patch: {}, processed: false };
        return;
      }

      const tenant = transaction.tenantId
        ? await TenantModel.findOne({ id: transaction.tenantId, landlordId: transaction.landlordId }, { _id: 0 }).session(session).lean<Tenant>().exec()
        : null;
      const [waterBills, garbageBills, landlord, subscriptionPayment, tenantInvoices, payments] = await Promise.all([
        tenant ? WaterBillModel.find({ tenantId: tenant.id, landlordId: transaction.landlordId }, { _id: 0 }).session(session).lean<WaterBill[]>().exec() : [],
        tenant ? GarbageBillModel.find({ tenantId: tenant.id, landlordId: transaction.landlordId }, { _id: 0 }).session(session).lean<GarbageBill[]>().exec() : [],
        transaction.purpose === 'subscription' ? LandlordModel.findOne({ id: transaction.landlordId }, { _id: 0 }).session(session).lean<Landlord>().exec() : null,
        SubscriptionPaymentModel.findOne({ transactionId: transaction.id }, { _id: 0 }).session(session).lean<SubscriptionPayment>().exec(),
        transaction.tenantId ? TenantInvoiceModel.find({ tenantId: transaction.tenantId, landlordId: transaction.landlordId, status: { $ne: 'paid' } }, { _id: 0 }).session(session).lean<TenantInvoice[]>().exec() : [],
        transaction.tenantId ? PaymentModel.find({ tenantId: transaction.tenantId, landlordId: transaction.landlordId, status: { $ne: 'failed' } }, { _id: 0 }).session(session).lean<Payment[]>().exec() : []
      ]);
      const subscriptionInvoice = subscriptionPayment
        ? await SubscriptionInvoiceModel.findOne({ id: subscriptionPayment.invoiceId }, { _id: 0 }).session(session).lean<SubscriptionInvoice>().exec()
        : null;
      const previousPaymentIds = new Set(payments.map((payment) => payment.id));
      const db = {
        tenants: tenant ? [tenant] : [],
        waterBills,
        garbageBills,
        payments,
        landlords: landlord ? [landlord] : [],
        subscriptionPayments: subscriptionPayment ? [subscriptionPayment] : [],
        subscriptionInvoices: subscriptionInvoice ? [subscriptionInvoice] : []
        ,tenantInvoices
      } as unknown as DatabaseShape;

      applyMpesaCallbackResult(db, transaction, receiptNumber, resultDescription, succeeded, completedAt);
      const newPayments = db.payments.filter((payment) => !previousPaymentIds.has(payment.id));

      if (!succeeded) {
        if (subscriptionPayment) subscriptionPayment.status = 'failed';
        if (subscriptionInvoice) subscriptionInvoice.status = 'failed';
      }

      if (tenant) await saveById(TenantModel, tenant, session);
      await Promise.all(waterBills.map((bill) => saveById(WaterBillModel, bill, session)));
      await Promise.all(garbageBills.map((bill) => saveById(GarbageBillModel, bill, session)));
      await Promise.all(newPayments.map((payment) => PaymentModel.create([payment], { session })));
      const ledgerEntries = db.ledgerEntries || [];
      await Promise.all(ledgerEntries.map((entry) => saveById(LedgerEntryModel, entry, session)));
      if (landlord) await saveById(LandlordModel, landlord, session);
      if (subscriptionPayment) await saveById(SubscriptionPaymentModel, subscriptionPayment, session);
      if (subscriptionInvoice) await saveById(SubscriptionInvoiceModel, subscriptionInvoice, session);
      await Promise.all((db.tenantInvoices || []).map((invoice) => saveById(TenantInvoiceModel, invoice, session)));

      result = {
        value: { transaction, payments: newPayments },
        patch: {
          mpesaTransactions: [transaction],
          ...(tenant ? { tenants: [tenant] } : {}),
          payments: newPayments,
          ledgerEntries,
          waterBills,
          garbageBills,
          ...(landlord ? { landlords: [landlord] } : {}),
          ...(subscriptionPayment ? { subscriptionPayments: [subscriptionPayment] } : {}),
          ...(subscriptionInvoice ? { subscriptionInvoices: [subscriptionInvoice] } : {})
          ,tenantInvoices: db.tenantInvoices || []
        },
        processed: true
      };
    });
    if (!result) throw new Error('M-Pesa transaction completed without a result.');
    return result;
  } finally {
    await session.endSession();
  }
}

async function mongoSaveCardPayment(
  transaction: CardPaymentTransaction,
  actor: PaymentActor
): Promise<PaymentServiceResult<CardPaymentTransaction>> {
  const audit = auditRecord(actor, 'initiated', 'card-payment', transaction.id, `${transaction.purpose} ${transaction.amount}`);
  const session = await mongoose.startSession();
  try {
    await session.withTransaction(async () => {
      await CardPaymentTransactionModel.create([transaction], { session });
      await AuditLogModel.create([audit], { session });
    });
  } finally {
    await session.endSession();
  }
  return {
    value: transaction,
    patch: { cardPaymentTransactions: [transaction], auditLogs: [audit] },
    processed: true
  };
}

type CardCompletionResult = {
  transaction?: CardPaymentTransaction;
  payments: Payment[];
};

async function mongoCompleteCardPayment(
  txRef: string,
  providerTransactionId: string,
  succeeded: boolean,
  resultDescription: string
): Promise<PaymentServiceResult<CardCompletionResult>> {
  const session = await mongoose.startSession();
  let result: PaymentServiceResult<CardCompletionResult> | undefined;
  try {
    await session.withTransaction(async () => {
      const transaction = await CardPaymentTransactionModel.findOne({ txRef }, { _id: 0 })
        .session(session).lean<CardPaymentTransaction>().exec();
      if (!transaction || transaction.status !== 'pending') {
        result = { value: { transaction: transaction || undefined, payments: [] }, patch: {}, processed: false };
        return;
      }
      const completedAt = new Date().toISOString();
      const nextStatus = succeeded ? 'completed' : 'failed';
      const claimed = await CardPaymentTransactionModel.updateOne(
        { id: transaction.id, status: 'pending' },
        { $set: {
          status: nextStatus,
          resultDescription,
          providerTransactionId,
          completedAt
        } },
        { session }
      ).exec();
      if (claimed.modifiedCount !== 1) {
        result = { value: { transaction, payments: [] }, patch: {}, processed: false };
        return;
      }

      transaction.providerTransactionId = providerTransactionId;
      transaction.resultDescription = resultDescription;
      const [tenant, waterBills, garbageBills, tenantInvoices, payments] = await Promise.all([
        TenantModel.findOne({ id: transaction.tenantId, landlordId: transaction.landlordId }, { _id: 0 }).session(session).lean<Tenant>().exec(),
        WaterBillModel.find({ tenantId: transaction.tenantId, landlordId: transaction.landlordId, status: { $ne: 'paid' } }, { _id: 0 }).session(session).lean<WaterBill[]>().exec(),
        GarbageBillModel.find({ tenantId: transaction.tenantId, landlordId: transaction.landlordId, status: { $ne: 'paid' } }, { _id: 0 }).session(session).lean<GarbageBill[]>().exec(),
        TenantInvoiceModel.find({ tenantId: transaction.tenantId, landlordId: transaction.landlordId, status: { $ne: 'paid' } }, { _id: 0 }).session(session).lean().exec(),
        PaymentModel.find({ tenantId: transaction.tenantId, landlordId: transaction.landlordId, status: { $ne: 'failed' } }, { _id: 0 }).session(session).lean<Payment[]>().exec()
      ]);
      if (!tenant) throw new Error('Card payment transaction has no valid tenant.');

      const previousPaymentIds = new Set(payments.map((payment) => payment.id));
      const db = {
        tenants: [tenant],
        waterBills,
        garbageBills,
        tenantInvoices,
        payments,
        ledgerEntries: []
      } as unknown as DatabaseShape;
      if (succeeded) {
        completeCardPaymentTransaction(db, transaction, providerTransactionId);
        transaction.completedAt = completedAt;
      } else {
        transaction.status = 'failed';
        transaction.completedAt = completedAt;
      }
      const newPayments = db.payments.filter((payment) => !previousPaymentIds.has(payment.id));
      const ledgerEntries = db.ledgerEntries || [];
      const auditActor: PaymentActor = {
        id: transaction.initiatedById,
        name: transaction.initiatedByName,
        role: transaction.initiatedByRole,
        landlordId: transaction.landlordId
      };
      const audit = auditRecord(
        auditActor,
        succeeded ? 'completed' : 'failed',
        'card-payment',
        transaction.id,
        `${transaction.purpose} ${transaction.amount}; ${resultDescription}`
      );

      await saveById(TenantModel, tenant, session);
      await Promise.all(waterBills.map((bill) => saveById(WaterBillModel, bill, session)));
      await Promise.all(garbageBills.map((bill) => saveById(GarbageBillModel, bill, session)));
      await Promise.all(newPayments.map((payment) => PaymentModel.create([payment], { session })));
      await Promise.all(ledgerEntries.map((entry) => saveById(LedgerEntryModel, entry, session)));
      await Promise.all((db.tenantInvoices || []).map((invoice) => saveById(TenantInvoiceModel, invoice, session)));
      await AuditLogModel.create([audit], { session });

      result = {
        value: { transaction, payments: newPayments },
        patch: {
          cardPaymentTransactions: [transaction],
          tenants: [tenant],
          payments: newPayments,
          ledgerEntries,
          waterBills,
          garbageBills,
          tenantInvoices: db.tenantInvoices || [],
          auditLogs: [audit]
        },
        processed: true
      };
    });
    if (!result) throw new Error('Card payment verification completed without a result.');
    return result;
  } finally {
    await session.endSession();
  }
}

export class PaymentService {
  private queue: Promise<void> = Promise.resolve();

  constructor(
    private readonly localStore: LocalStore = { read: readDb, write: writeDb },
    private readonly mongoIsConnected: () => boolean = isMongoConnected
  ) {}

  private async serializeLocal<T>(operation: () => T | Promise<T>): Promise<T> {
    const result = this.queue.then(operation, operation);
    this.queue = result.then(() => undefined, () => undefined);
    return result;
  }

  async createPayment(
    input: Parameters<typeof createCompletedPayment>[1],
    actor: PaymentActor
  ): Promise<PaymentServiceResult<Payment>> {
    if (this.mongoIsConnected()) {
      const result = await mongoCreatePayment(input, actor);
      mergeCachedDbPatch(result.patch);
      return result;
    }
    return this.serializeLocal(() => {
      const db = this.localStore.read();
      const payment = createCompletedPayment(db, input);
      const audit = auditRecord(actor, 'recorded', 'payment', payment.id, `${payment.category} ${payment.amount}; ${payment.receiptNumber}`);
      db.auditLogs.push(audit);
      const patch = patchForPayment(db, payment, audit);
      this.localStore.write(db);
      return { value: payment, patch, processed: true };
    });
  }

  async saveMpesaTransaction(
    transaction: MpesaTransaction,
    actor: PaymentActor
  ): Promise<PaymentServiceResult<MpesaTransaction>> {
    if (this.mongoIsConnected()) {
      const result = await mongoSaveMpesaTransaction(transaction, actor);
      mergeCachedDbPatch(result.patch);
      return result;
    }
    return this.serializeLocal(() => {
      const db = this.localStore.read();
      if (db.mpesaTransactions.some((item) => item.checkoutRequestId === transaction.checkoutRequestId)) {
        throw new Error('An M-Pesa transaction already exists for this checkout request.');
      }
      const audit = auditRecord(actor, 'initiated', 'mpesa-payment', transaction.id, `${transaction.purpose} ${transaction.amount}`);
      db.mpesaTransactions.push(transaction);
      db.auditLogs.push(audit);
      const patch = { mpesaTransactions: [transaction], auditLogs: [audit] };
      this.localStore.write(db);
      return { value: transaction, patch, processed: true };
    });
  }

  async saveCardPaymentTransaction(
    transaction: CardPaymentTransaction,
    actor: PaymentActor
  ): Promise<PaymentServiceResult<CardPaymentTransaction>> {
    if (this.mongoIsConnected()) {
      const result = await mongoSaveCardPayment(transaction, actor);
      mergeCachedDbPatch(result.patch);
      return result;
    }
    return this.serializeLocal(() => {
      const db = this.localStore.read();
      db.cardPaymentTransactions ||= [];
      if (db.cardPaymentTransactions.some((item) => item.txRef === transaction.txRef)) {
        throw new Error('A card payment already exists for this transaction reference.');
      }
      const audit = auditRecord(actor, 'initiated', 'card-payment', transaction.id, `${transaction.purpose} ${transaction.amount}`);
      db.cardPaymentTransactions.push(transaction);
      db.auditLogs.push(audit);
      const patch = { cardPaymentTransactions: [transaction], auditLogs: [audit] };
      this.localStore.write(db);
      return { value: transaction, patch, processed: true };
    });
  }

  async completeCardPaymentTransaction(
    txRef: string,
    providerTransactionId: string,
    succeeded: boolean,
    resultDescription: string
  ): Promise<PaymentServiceResult<CardCompletionResult>> {
    if (this.mongoIsConnected()) {
      const result = await mongoCompleteCardPayment(txRef, providerTransactionId, succeeded, resultDescription);
      if (result.processed) mergeCachedDbPatch(result.patch);
      return result;
    }
    return this.serializeLocal(() => {
      const db = this.localStore.read();
      db.cardPaymentTransactions ||= [];
      const transaction = db.cardPaymentTransactions.find((item) => item.txRef === txRef);
      if (!transaction || transaction.status !== 'pending') {
        return { value: { transaction, payments: [] }, patch: {}, processed: false };
      }
      transaction.providerTransactionId = providerTransactionId;
      transaction.resultDescription = resultDescription;
      if (succeeded) {
        completeCardPaymentTransaction(db, transaction, providerTransactionId);
      } else {
        transaction.status = 'failed';
        transaction.completedAt = new Date().toISOString();
      }
      const audit = auditRecord(
        {
          id: transaction.initiatedById,
          name: transaction.initiatedByName,
          role: transaction.initiatedByRole,
          landlordId: transaction.landlordId
        },
        succeeded ? 'completed' : 'failed',
        'card-payment',
        transaction.id,
        `${transaction.purpose} ${transaction.amount}; ${resultDescription}`
      );
      db.auditLogs.push(audit);
      this.localStore.write(db);
      return {
        value: { transaction, payments: db.payments.filter((item) => item.reference === providerTransactionId) },
        patch: {
          cardPaymentTransactions: [transaction],
          tenants: db.tenants.filter((item) => item.id === transaction.tenantId),
          payments: db.payments.filter((item) => item.reference === providerTransactionId),
          ledgerEntries: (db.ledgerEntries || []).filter((item) => item.tenantId === transaction.tenantId),
          waterBills: db.waterBills.filter((item) => item.tenantId === transaction.tenantId),
          garbageBills: db.garbageBills.filter((item) => item.tenantId === transaction.tenantId),
          tenantInvoices: (db.tenantInvoices || []).filter((item) => item.tenantId === transaction.tenantId),
          auditLogs: [audit]
        },
        processed: true
      };
    });
  }

  async completeMpesaTransaction(
    checkoutRequestId: string,
    receiptNumber: string,
    resultDescription: string,
    succeeded: boolean
  ): Promise<PaymentServiceResult<CompletionResult>> {
    if (this.mongoIsConnected()) {
      const result = await mongoCompleteMpesa(checkoutRequestId, receiptNumber, resultDescription, succeeded);
      if (result.processed) mergeCachedDbPatch(result.patch);
      return result;
    }
    return this.serializeLocal(() => {
      const db = this.localStore.read();
      const transaction = db.mpesaTransactions.find((item) => item.checkoutRequestId === checkoutRequestId);
      if (!transaction || transaction.status === 'completed' || transaction.status === 'failed') {
        return { value: { transaction, payments: [] }, patch: {}, processed: false };
      }
      const previousPaymentIds = new Set(db.payments.map((payment) => payment.id));
      applyMpesaCallbackResult(db, transaction, receiptNumber, resultDescription, succeeded, new Date().toISOString());
      if (!succeeded) {
        const subscription = db.subscriptionPayments.find((item) => item.transactionId === transaction.id);
        if (subscription) {
          subscription.status = 'failed';
          const invoice = db.subscriptionInvoices.find((item) => item.id === subscription.invoiceId);
          if (invoice) invoice.status = 'failed';
        }
      }
      const newPayments = db.payments.filter((payment) => !previousPaymentIds.has(payment.id));
      const tenant = transaction.tenantId ? db.tenants.find((item) => item.id === transaction.tenantId) : undefined;
      const patch: PaymentPatch = {
        mpesaTransactions: [transaction],
        payments: newPayments,
        ...(tenant ? { tenants: [tenant] } : {}),
        waterBills: db.waterBills.filter((bill) => bill.tenantId === transaction.tenantId),
        garbageBills: db.garbageBills.filter((bill) => bill.tenantId === transaction.tenantId)
      };
      this.localStore.write(db);
      return { value: { transaction, payments: newPayments }, patch, processed: true };
    });
  }

  async reconcileCompletedSubscription(landlordId: string) {
    if (this.mongoIsConnected()) {
      const result = await mongoReconcileCompletedSubscription(landlordId);
      if (result.reconciled) mergeCachedDbPatch(result.patch);
      return result.reconciled;
    }

    return this.serializeLocal(() => {
      const db = this.localStore.read();
      const pendingPayments = db.subscriptionPayments
        .filter((payment) => payment.landlordId === landlordId && payment.status === 'pending')
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt));

      for (const payment of pendingPayments) {
        const transaction = db.mpesaTransactions.find((item) => item.id === payment.transactionId);
        if (!hasConfirmedSubscriptionReceipt(payment, transaction)) continue;
        if (!db.landlords.some((landlord) => landlord.id === landlordId)) {
          throw new Error('The confirmed subscription payment is missing its landlord.');
        }
        if (!db.subscriptionInvoices.some((invoice) => invoice.id === payment.invoiceId && invoice.landlordId === landlordId)) {
          throw new Error('The confirmed subscription payment is missing its invoice.');
        }

        applyMpesaCallbackResult(
          db,
          { ...transaction, status: 'pending' },
          transaction.receiptNumber,
          transaction.resultDescription || 'Confirmed M-Pesa subscription payment recovered.',
          true,
          transaction.completedAt || new Date().toISOString()
        );
        this.localStore.write(db);
        return true;
      }
      return false;
    });
  }
}

export const paymentService = new PaymentService();
