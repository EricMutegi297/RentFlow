import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseShape, Payment } from '../../models/store';
import { calculateRentChargeForMonth, calculateWaterCharge, completeCardPaymentTransaction, completeMpesaTransaction, createCompletedPayment, createSubscriptionInvoice, createTenantInvoice, getUnsettledRentMonths, reconcileMonthlyRentBalances } from './finance';

function database(): DatabaseShape {
  return {
    superAdmins: [],
    landlords: [], coOwners: [], properties: [], caretakers: [], payments: [], waterBills: [], garbageBills: [],
    waterMeterReadings: [], maintenanceIssues: [], notices: [], auditLogs: [], mpesaTransactions: [], subscriptionPayments: [], subscriptionInvoices: [],
    tenants: [{
      id: 'tenant_1', landlordId: 'landlord_1', propertyId: 'property_1', unitId: 'unit_1', fullName: 'Tenant',
      idNumber: '', phone: '0712345678', email: 'tenant@example.com', rentDueDate: '1', leaseStart: `${new Date().toISOString().slice(0, 7)}-01`,
      leaseEnd: '', monthlyRent: 20000, balance: 20000, waterBalance: 1500, garbageBalance: 500,
      createdByRole: 'landlord', createdAt: '2026-01-01T00:00:00.000Z', status: 'active'
    }]
  };
}

test('water charges use consumption multiplied by the configured rate', () => {
  assert.deepEqual(calculateWaterCharge(120.5, 127, 80), { consumption: 6.5, amount: 520 });
  assert.throws(() => calculateWaterCharge(130, 120, 80));
});

test('rent payment reduces only the rent balance', () => {
  const db = database();
  createCompletedPayment(db, {
    landlordId: 'landlord_1', tenantId: 'tenant_1', amount: 5000, category: 'rent', method: 'Cash', reference: 'CASH-1',
    provider: 'manual', updatedByRole: 'landlord', updatedByName: 'Owner'
  });
  assert.equal(db.tenants[0].balance, 15000);
  assert.equal(db.tenants[0].waterBalance, 1500);
  assert.equal(db.tenants[0].garbageBalance, 500);
  assert.equal(db.payments[0].category, 'rent');
  assert.equal(db.ledgerEntries?.[0].credit, 5000);
});

test('agreement fees are included in invoices and agreement payments reduce their balance', () => {
  const db = database();
  db.tenants[0].leaseStart = '2026-10-01';
  db.tenants[0].agreementFeeBalance = 2500;
  const invoice = createTenantInvoice(db, {
    landlordId: 'landlord_1',
    tenantId: 'tenant_1',
    month: '2026-10',
    dueDate: '2026-10-05'
  });

  assert.equal(invoice.total, 22500);
  assert.equal(invoice.lines.find((line) => line.category === 'agreement')?.amount, 2500);
  assert.equal(db.ledgerEntries?.filter((entry) => entry.category === 'agreement').length, 1);

  createCompletedPayment(db, {
    landlordId: 'landlord_1', tenantId: 'tenant_1', amount: 1000, category: 'agreement',
    method: 'Cash', reference: 'CASH-AGREEMENT', provider: 'manual', updatedByRole: 'landlord', updatedByName: 'Owner'
  });
  assert.equal(db.tenants[0].agreementFeeBalance, 1500);
});

test('tenant invoices total monthly charges and add ledger debits', () => {
  const db = database();
  db.tenants[0].leaseStart = '2026-10-01';
  db.waterBills.push({
    id: 'water_1', landlordId: 'landlord_1', tenantId: 'tenant_1', propertyId: 'property_1', unitId: 'unit_1',
    month: '2026-10', amount: 1500, status: 'pending', updatedByRole: 'landlord', updatedByName: 'Owner',
    createdAt: '2026-10-01T00:00:00.000Z'
  });
  db.garbageBills.push({
    id: 'garbage_1', landlordId: 'landlord_1', tenantId: 'tenant_1', propertyId: 'property_1', unitId: 'unit_1',
    month: '2026-10', amount: 500, status: 'pending', updatedByRole: 'landlord', updatedByName: 'Owner',
    createdAt: '2026-10-01T00:00:00.000Z'
  });
  const invoice = createTenantInvoice(db, {
    landlordId: 'landlord_1',
    tenantId: 'tenant_1',
    month: '2026-10',
    dueDate: '2026-10-05'
  });

  test('payments transition linked invoices from partial to paid', () => {
    const db = database();
    db.tenants[0].leaseStart = '2026-10-01';
    const invoice = createTenantInvoice(db, {
      landlordId: 'landlord_1',
      tenantId: 'tenant_1',
      month: '2026-10',
      dueDate: '2026-10-05'
    });
    createCompletedPayment(db, {
      landlordId: 'landlord_1', tenantId: 'tenant_1', amount: 10000, category: 'rent',
      method: 'Cash', reference: 'CASH-2', provider: 'manual', updatedByRole: 'landlord', updatedByName: 'Owner'
    });
    assert.equal(invoice.status, 'partially-paid');
    assert.equal(invoice.amountPaid, 10000);
    createCompletedPayment(db, {
      landlordId: 'landlord_1', tenantId: 'tenant_1', amount: 12000, category: 'rent',
      method: 'Cash', reference: 'CASH-3', provider: 'manual', updatedByRole: 'landlord', updatedByName: 'Owner'
    });
    assert.equal(invoice.status, 'paid');
    assert.equal(invoice.balanceDue, 0);
    assert.equal(invoice.amountPaid, invoice.total);
  });
  assert.equal(invoice.total, 22000);
  assert.equal(invoice.lines.length, 3);
  assert.equal(db.ledgerEntries?.filter((entry) => entry.invoiceId === invoice.id).length, 1);
  assert.equal(db.tenantInvoices?.[0].status, 'issued');
  assert.equal(db.tenants[0].balance, 20000);
});

test('creating an invoice does not modify the reconciled rent balance', () => {
  const db = database();
  createTenantInvoice(db, {
    landlordId: 'landlord_1',
    tenantId: 'tenant_1',
    month: '2026-01',
    dueDate: '2026-01-05'
  });
  assert.equal(db.tenants[0].balance, 20000);
});

test('monthly rent arrears list every unpaid month and subtract completed rent payments oldest-first', () => {
  const db = database();
  const tenant = db.tenants[0];
  tenant.leaseStart = '2026-09-10';
  tenant.monthlyRent = 1000;
  const payments: Payment[] = [{
    id: 'payment_1', landlordId: tenant.landlordId, tenantId: tenant.id, amount: 1500,
    method: 'Cash', reference: 'CASH-1', receiptNumber: 'R-1', category: 'rent',
    status: 'completed', provider: 'manual', updatedByRole: 'tenant', updatedByName: tenant.fullName,
    createdAt: '2026-10-10T00:00:00.000Z'
  }];
  db.payments = payments;
  const now = new Date('2026-11-21T12:00:00.000Z');

  assert.deepEqual(getUnsettledRentMonths(tenant, payments, now), [
    { month: '2026-10', amount: 200 },
    { month: '2026-11', amount: 1000 }
  ]);
  assert.equal(reconcileMonthlyRentBalances(db, tenant.landlordId, now), true);
  assert.equal(tenant.balance, 1200);
});

test('move-in rent is prorated by actual remaining calendar days and later months use full rent', () => {
  const tenant = database().tenants[0];
  tenant.monthlyRent = 10000;
  tenant.leaseStart = '2026-11-15';

  assert.equal(calculateRentChargeForMonth(tenant, '2026-11'), 5333.33);
  tenant.leaseStart = '2026-10-15';
  assert.equal(calculateRentChargeForMonth(tenant, '2026-10'), 5483.87);
  tenant.leaseStart = '2026-11-15';
  assert.equal(calculateRentChargeForMonth(tenant, '2026-12'), 10000);
  assert.deepEqual(getUnsettledRentMonths(tenant, [], new Date('2026-11-21T12:00:00.000Z')), [
    { month: '2026-11', amount: 5333.33 }
  ]);
});

test('move-in invoice includes prorated rent, deposit and agreement once without re-debiting carried balances', () => {
  const db = database();
  const tenant = db.tenants[0];
  tenant.monthlyRent = 10000;
  tenant.leaseStart = '2026-11-15';
  tenant.depositBalance = 10000;
  tenant.agreementFeeBalance = 2500;

  const moveInInvoice = createTenantInvoice(db, {
    landlordId: tenant.landlordId,
    tenantId: tenant.id,
    month: '2026-11',
    dueDate: tenant.leaseStart
  });
  assert.equal(moveInInvoice.total, 17833.33);
  assert.deepEqual(moveInInvoice.lines.map((line) => line.category), ['rent', 'deposit', 'agreement']);
  assert.equal(db.ledgerEntries?.length, 3);

  const followingInvoice = createTenantInvoice(db, {
    landlordId: tenant.landlordId,
    tenantId: tenant.id,
    month: '2026-12',
    dueDate: '2026-12-05'
  });
  assert.equal(followingInvoice.total, 10000);
  assert.equal(followingInvoice.lines.some((line) => line.category === 'deposit' || line.category === 'agreement'), false);
  assert.equal(db.ledgerEntries?.filter((entry) => entry.category === 'deposit' || entry.category === 'agreement').length, 2);
});

test('monthly invoice bills configured garbage once and keeps water tied to posted meter bills', () => {
  const db = database();
  const tenant = db.tenants[0];
  tenant.monthlyRent = 10000;
  tenant.leaseStart = '2026-11-15';
  tenant.garbageBalance = 0;
  db.properties.push({
    id: tenant.propertyId,
    landlordId: tenant.landlordId,
    name: 'Property',
    location: 'Nairobi',
    garbageFee: 300,
    createdAt: '2026-01-01T00:00:00.000Z',
    units: []
  });

  const moveInInvoice = createTenantInvoice(db, {
    landlordId: tenant.landlordId,
    tenantId: tenant.id,
    month: '2026-11',
    dueDate: tenant.leaseStart
  });
  assert.equal(moveInInvoice.lines.some((line) => line.category === 'garbage'), false);

  const followingInvoice = createTenantInvoice(db, {
    landlordId: tenant.landlordId,
    tenantId: tenant.id,
    month: '2026-12',
    dueDate: '2026-12-05'
  });
  assert.equal(followingInvoice.lines.find((line) => line.category === 'garbage')?.amount, 300);
  assert.equal(tenant.garbageBalance, 300);
  assert.equal(db.garbageBills.filter((bill) => bill.month === '2026-12').length, 1);
  assert.equal(db.ledgerEntries?.filter((entry) => entry.category === 'garbage').length, 1);
});

test('monthly rent for the current month is not due before its configured due day', () => {
  const db = database();
  const tenant = db.tenants[0];
  tenant.leaseStart = '2026-10-10';
  tenant.monthlyRent = 1000;
  tenant.rentDueDate = '25';

  assert.deepEqual(getUnsettledRentMonths(tenant, [], new Date('2026-11-21T12:00:00.000Z')), [
    { month: '2026-10', amount: 709.68 }
  ]);
});

test('rent payments update only the matching category on a multi-charge invoice', () => {
  const db = database();
  const tenant = db.tenants[0];
  tenant.leaseStart = '2026-10-01';
  const invoice = createTenantInvoice(db, {
    landlordId: tenant.landlordId,
    tenantId: tenant.id,
    month: '2026-10',
    dueDate: '2026-10-05'
  });
  invoice.lines.push({ category: 'water', description: 'Water - 2026-10', amount: 1500 });
  invoice.total += 1500;
  invoice.balanceDue = invoice.total;

  createCompletedPayment(db, {
    landlordId: tenant.landlordId, tenantId: tenant.id, amount: 20000, category: 'rent',
    method: 'Cash', reference: 'RENT-ONLY', provider: 'manual', updatedByRole: 'landlord', updatedByName: 'Owner'
  });

  assert.equal(invoice.amountPaid, 20000);
  assert.equal(invoice.balanceDue, 1500);
  assert.equal(invoice.status, 'partially-paid');
});

test('garbage payment reduces only the optional garbage balance', () => {
  const db = database();
  createCompletedPayment(db, {
    landlordId: 'landlord_1', tenantId: 'tenant_1', amount: 300, category: 'garbage', method: 'M-Pesa', reference: 'MPESA-1',
    provider: 'mpesa', updatedByRole: 'tenant', updatedByName: 'Tenant'
  });

  test('verified card arrears payments allocate across balances and create card receipts', () => {
    const db = database();
    db.tenants[0].depositBalance = 1000;
    db.tenants[0].agreementFeeBalance = 500;
    const transaction = {
      id: 'card_1',
      landlordId: 'landlord_1',
      tenantId: 'tenant_1',
      paidByTenantId: 'tenant_1',
      paidByTenantName: 'Tenant',
      purpose: 'arrears' as const,
      amount: 21500,
      txRef: 'NYU-test',
      status: 'pending' as const,
      initiatedById: 'tenant_1',
      initiatedByRole: 'tenant' as const,
      initiatedByName: 'Tenant',
      createdAt: '2026-01-01T00:00:00.000Z'
    };
    db.cardPaymentTransactions = [transaction];

    completeCardPaymentTransaction(db, transaction, 'flutterwave-123');

    assert.equal(transaction.status, 'completed');
    assert.equal(db.tenants[0].balance, 0);
    assert.equal(db.tenants[0].depositBalance, 0);
    assert.equal(db.tenants[0].agreementFeeBalance, 0);
    assert.deepEqual(db.payments.map((payment) => payment.category), ['rent', 'deposit', 'agreement']);
    assert.ok(db.payments.every((payment) => payment.provider === 'card' && payment.reference === 'flutterwave-123'));
  });

  test('subscription payment stays pending until the provider callback', () => {
    const db = database();
    db.landlords.push({
      id: 'landlord_1', name: 'Owner', email: 'owner@example.com', password: 'hash', role: 'landlord',
      createdAt: '2026-01-01T00:00:00.000Z', trialEndsAt: '2026-12-31T00:00:00.000Z',
      subscriptionStatus: 'trial', plan: 'free-trial'
    });
    const transaction = {
      id: 'mpesa_1', landlordId: 'landlord_1', purpose: 'subscription' as const, plan: 'monthly' as const,
      amount: 1500, phone: '254712345678', initiatedById: 'landlord_1', initiatedByRole: 'landlord' as const,
      initiatedByName: 'Owner', checkoutRequestId: 'checkout_1', status: 'pending' as const,
      createdAt: '2026-01-01T00:00:00.000Z'
    };
    db.mpesaTransactions.push(transaction);
    const { payment, invoice } = createSubscriptionInvoice(db, {
      landlordId: 'landlord_1', plan: 'monthly', amount: 1500, phone: transaction.phone, transactionId: transaction.id
    });
    assert.equal(db.landlords[0].subscriptionStatus, 'trial');
    assert.equal(payment.status, 'pending');
    assert.equal(invoice.status, 'issued');
    completeMpesaTransaction(db, transaction, 'QWERTY1');
    assert.equal(db.landlords[0].subscriptionStatus, 'active');
    assert.equal(payment.status, 'completed');
    assert.equal(invoice.status, 'paid');
  });
  assert.equal(db.tenants[0].garbageBalance, 200);
  assert.equal(db.tenants[0].balance, 20000);
  assert.equal(db.tenants[0].waterBalance, 1500);
});
