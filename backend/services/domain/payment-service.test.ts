import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseShape } from '../../models/store';
import { createSubscriptionInvoice } from './finance';
import { applyMpesaCallbackResult, PaymentService } from './payment-service';

function database(): DatabaseShape {
  return {
    superAdmins: [],
    landlords: [],
    coOwners: [],
    properties: [],
    tenants: [{
      id: 'tenant_1',
      landlordId: 'landlord_1',
      propertyId: 'property_1',
      unitId: 'unit_1',
      fullName: 'Tenant',
      idNumber: '',
      phone: '0712345678',
      email: 'tenant@example.com',
      rentDueDate: '5',
      leaseStart: new Date().toISOString().slice(0, 10),
      leaseEnd: '',
      monthlyRent: 1000,
      balance: 1000,
      waterBalance: 0,
      createdByRole: 'landlord',
      createdAt: '2026-01-01T00:00:00.000Z',
      status: 'active'
    }],
    caretakers: [],
    payments: [],
    waterBills: [],
    garbageBills: [],
    maintenanceIssues: [],
    notices: [],
    waterMeterReadings: [],
    auditLogs: [],
    mpesaTransactions: [{
      id: 'mpesa_1',
      landlordId: 'landlord_1',
      tenantId: 'tenant_1',
      purpose: 'rent',
      amount: 1000,
      phone: '254712345678',
      initiatedById: 'tenant_1',
      initiatedByRole: 'tenant',
      initiatedByName: 'Tenant',
      checkoutRequestId: 'checkout_1',
      status: 'pending',
      createdAt: '2026-01-01T00:00:00.000Z'
    }],
    cardPaymentTransactions: [],
    subscriptionPayments: [],
    subscriptionInvoices: []
  };
}

test('concurrent duplicate M-Pesa callbacks allocate a payment only once in local mode', async () => {
  let state = database();
  const service = new PaymentService({
    read: () => structuredClone(state),
    write: (next) => { state = structuredClone(next); }
  }, () => false);

  const results = await Promise.all([
    service.completeMpesaTransaction('checkout_1', 'RECEIPT1', 'Success', true),
    service.completeMpesaTransaction('checkout_1', 'RECEIPT1', 'Success', true)
  ]);

  assert.equal(results.filter((result) => result.processed).length, 1);
  assert.equal(state.mpesaTransactions[0].status, 'completed');
  assert.equal(state.tenants[0].balance, 0);
  assert.equal(state.payments.length, 1);
  assert.equal(state.payments[0].checkoutRequestId, 'checkout_1');
});

test('a successful claimed M-Pesa subscription callback activates the landlord', () => {
  const db = database();
  const landlord = {
    id: 'landlord_1',
    name: 'Owner',
    email: 'owner@example.com',
    password: 'hash',
    role: 'landlord' as const,
    createdAt: '2026-01-01T00:00:00.000Z',
    trialEndsAt: '2026-01-02T00:00:00.000Z',
    subscriptionStatus: 'expired' as const,
    plan: 'free-trial' as const
  };
  db.landlords.push(landlord);
  const transaction = {
    id: 'subscription_mpesa_1',
    landlordId: landlord.id,
    purpose: 'subscription' as const,
    plan: 'monthly' as const,
    amount: 5,
    phone: '254712345678',
    initiatedById: landlord.id,
    initiatedByRole: 'landlord' as const,
    initiatedByName: landlord.name,
    checkoutRequestId: 'subscription_checkout_1',
    status: 'pending' as const,
    createdAt: '2026-01-01T00:00:00.000Z'
  };
  db.mpesaTransactions.push(transaction);
  const { payment, invoice } = createSubscriptionInvoice(db, {
    landlordId: landlord.id,
    plan: 'monthly',
    amount: 5,
    phone: transaction.phone,
    transactionId: transaction.id
  });

  applyMpesaCallbackResult(db, transaction, 'RECEIPT1', 'Success', true, '2026-01-01T00:05:00.000Z');

  assert.equal(landlord.subscriptionStatus, 'active');
  assert.equal(transaction.status, 'completed');
  assert.equal(payment.status, 'completed');
  assert.equal(invoice.status, 'paid');
});

test('a later access check repairs a completed M-Pesa callback that missed activation', async () => {
  let state = database();
  const landlord = {
    id: 'landlord_1',
    name: 'Owner',
    email: 'owner@example.com',
    password: 'hash',
    role: 'landlord' as const,
    createdAt: '2026-01-01T00:00:00.000Z',
    trialEndsAt: '2026-01-02T00:00:00.000Z',
    subscriptionStatus: 'expired' as const,
    plan: 'free-trial' as const
  };
  state.landlords.push(landlord);
  const transaction = {
    id: 'subscription_mpesa_2',
    landlordId: landlord.id,
    purpose: 'subscription' as const,
    plan: 'monthly' as const,
    amount: 5,
    phone: '254712345678',
    initiatedById: landlord.id,
    initiatedByRole: 'landlord' as const,
    initiatedByName: landlord.name,
    checkoutRequestId: 'subscription_checkout_2',
    status: 'completed' as const,
    receiptNumber: 'RCP123',
    resultDescription: 'Success',
    completedAt: '2026-01-01T00:05:00.000Z',
    createdAt: '2026-01-01T00:00:00.000Z'
  };
  state.mpesaTransactions.push(transaction);
  createSubscriptionInvoice(state, {
    landlordId: landlord.id,
    plan: 'monthly',
    amount: 5,
    phone: transaction.phone,
    transactionId: transaction.id
  });
  const service = new PaymentService({
    read: () => structuredClone(state),
    write: (next) => { state = structuredClone(next); }
  }, () => false);

  assert.equal(await service.reconcileCompletedSubscription(landlord.id), true);
  assert.equal(await service.reconcileCompletedSubscription(landlord.id), false);
  assert.equal(state.landlords[0].subscriptionStatus, 'active');
  assert.equal(state.subscriptionPayments[0].status, 'completed');
  assert.equal(state.subscriptionInvoices[0].status, 'paid');
});

test('a completed callback without a provider receipt cannot restore subscription access', async () => {
  let state = database();
  const landlord = {
    id: 'landlord_1',
    name: 'Owner',
    email: 'owner@example.com',
    password: 'hash',
    role: 'landlord' as const,
    createdAt: '2026-01-01T00:00:00.000Z',
    trialEndsAt: '2026-01-02T00:00:00.000Z',
    subscriptionStatus: 'expired' as const,
    plan: 'free-trial' as const
  };
  state.landlords.push(landlord);
  const transaction = {
    id: 'subscription_mpesa_3',
    landlordId: landlord.id,
    purpose: 'subscription' as const,
    plan: 'monthly' as const,
    amount: 5,
    phone: '254712345678',
    initiatedById: landlord.id,
    initiatedByRole: 'landlord' as const,
    initiatedByName: landlord.name,
    checkoutRequestId: 'subscription_checkout_3',
    status: 'completed' as const,
    receiptNumber: 'MPESA-1735689600000',
    createdAt: '2026-01-01T00:00:00.000Z'
  };
  state.mpesaTransactions.push(transaction);
  createSubscriptionInvoice(state, {
    landlordId: landlord.id,
    plan: 'monthly',
    amount: 5,
    phone: transaction.phone,
    transactionId: transaction.id
  });
  const service = new PaymentService({
    read: () => structuredClone(state),
    write: (next) => { state = structuredClone(next); }
  }, () => false);

  assert.equal(await service.reconcileCompletedSubscription(landlord.id), false);
  assert.equal(state.landlords[0].subscriptionStatus, 'expired');
  assert.equal(state.subscriptionPayments[0].status, 'pending');
});

test('concurrent duplicate card verification credits the tenant only once', async () => {
  let state = database();
  state.cardPaymentTransactions = [{
    id: 'card_1',
    landlordId: 'landlord_1',
    tenantId: 'tenant_1',
    paidByTenantId: 'tenant_1',
    purpose: 'rent',
    amount: 1000,
    txRef: 'NYU-card-1',
    status: 'pending',
    initiatedById: 'tenant_1',
    initiatedByRole: 'tenant',
    initiatedByName: 'Tenant',
    createdAt: '2026-01-01T00:00:00.000Z'
  }];
  const service = new PaymentService({
    read: () => structuredClone(state),
    write: (next) => { state = structuredClone(next); }
  }, () => false);

  const results = await Promise.all([
    service.completeCardPaymentTransaction('NYU-card-1', 'flutterwave-1', true, 'verified'),
    service.completeCardPaymentTransaction('NYU-card-1', 'flutterwave-1', true, 'verified')
  ]);

  assert.equal(results.filter((result) => result.processed).length, 1);
  assert.equal(state.cardPaymentTransactions?.[0].status, 'completed');
  assert.equal(state.tenants[0].balance, 0);
  assert.equal(state.payments.length, 1);
  assert.equal(state.payments[0].provider, 'card');
});

test('failed card verification leaves tenant balances and payment history unchanged', async () => {
  let state = database();
  state.cardPaymentTransactions = [{
    id: 'card_failed',
    landlordId: 'landlord_1',
    tenantId: 'tenant_1',
    paidByTenantId: 'tenant_1',
    purpose: 'rent',
    amount: 1000,
    txRef: 'NYU-card-failed',
    status: 'pending',
    initiatedById: 'tenant_1',
    initiatedByRole: 'tenant',
    initiatedByName: 'Tenant',
    createdAt: '2026-01-01T00:00:00.000Z'
  }];
  const service = new PaymentService({
    read: () => structuredClone(state),
    write: (next) => { state = structuredClone(next); }
  }, () => false);

  const result = await service.completeCardPaymentTransaction(
    'NYU-card-failed',
    'flutterwave-failed',
    false,
    'Payment declined'
  );

  assert.equal(result.value.transaction?.status, 'failed');
  assert.equal(state.tenants[0].balance, 1000);
  assert.equal(state.payments.length, 0);
});
