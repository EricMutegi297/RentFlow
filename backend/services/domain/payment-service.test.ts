import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseShape } from '../../models/store';
import { PaymentService } from './payment-service';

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
      leaseStart: '2026-01-01',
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
