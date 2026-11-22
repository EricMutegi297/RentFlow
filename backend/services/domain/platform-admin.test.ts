import assert from 'node:assert/strict';
import test from 'node:test';
import { DatabaseShape, Landlord } from '../../models/store';
import { deletePlatformLandlord, setPlatformLandlordStatus, updatePlatformLandlord } from './platform-admin';

function landlord(id: string, email: string, username: string): Landlord {
  return {
    id,
    name: id,
    email,
    username,
    password: 'hashed',
    role: 'landlord',
    createdAt: '2026-01-01T00:00:00.000Z',
    trialEndsAt: '2026-02-01T00:00:00.000Z',
    subscriptionStatus: 'active',
    plan: 'monthly'
  };
}

function database(): DatabaseShape {
  return {
    superAdmins: [],
    landlords: [landlord('landlord_1', 'owner@example.com', 'owner')],
    coOwners: [],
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
}

test('platform admin can update landlord details while normalizing login identifiers', () => {
  const db = database();
  const result = updatePlatformLandlord(db, 'landlord_1', {
    name: 'Updated Owner',
    email: 'OWNER@EXAMPLE.COM',
    username: 'Owner.Login'
  });

  assert.equal('error' in result, false);
  if ('error' in result) return;
  assert.equal(result.landlord.name, 'Updated Owner');
  assert.equal(result.landlord.email, 'owner@example.com');
  assert.equal(result.landlord.username, 'owner.login');
  assert.equal(result.loginIdentifierChanged, true);
});

test('platform admin rejects duplicate landlord email or username without changing the account', () => {
  const db = database();
  db.landlords.push(landlord('landlord_2', 'other@example.com', 'other'));

  const duplicateEmail = updatePlatformLandlord(db, 'landlord_1', {
    name: 'Changed',
    email: 'other@example.com',
    username: 'owner'
  });
  const duplicateUsername = updatePlatformLandlord(db, 'landlord_1', {
    name: 'Changed',
    email: 'owner@example.com',
    username: 'other'
  });

  assert.deepEqual(duplicateEmail, { error: 'email-in-use' });
  assert.deepEqual(duplicateUsername, { error: 'username-in-use' });
  assert.equal(db.landlords[0].name, 'landlord_1');
});

test('archiving and restoring a landlord retains account and workspace records', () => {
  const db = database();
  db.properties.push({
    id: 'property_1',
    landlordId: 'landlord_1',
    name: 'Home',
    location: 'Nairobi',
    createdAt: '2026-01-01T00:00:00.000Z',
    units: []
  });

  assert.equal(setPlatformLandlordStatus(db, 'landlord_1', 'archived')?.accountStatus, 'archived');
  assert.equal(setPlatformLandlordStatus(db, 'landlord_1', 'active')?.accountStatus, 'active');
  assert.equal(db.landlords.length, 1);
  assert.equal(db.properties.length, 1);
});

test('permanent deletion is limited to archived or deactivated landlords', () => {
  const db = database();

  assert.deepEqual(deletePlatformLandlord(db, 'landlord_1', 'owner'), { error: 'not-deletable' });
  assert.equal(db.landlords.length, 1);

  db.landlords[0].accountStatus = 'deactivated';
  assert.deepEqual(deletePlatformLandlord(db, 'landlord_1', 'wrong-username'), { error: 'username-mismatch' });
  assert.deepEqual(deletePlatformLandlord(db, 'missing', 'owner'), { error: 'not-found' });
  assert.equal(db.landlords.length, 1);
});

test('permanent deletion removes landlord workspace data and returns uploaded document assets', () => {
  const db = database();
  db.landlords[0].accountStatus = 'archived';
  db.landlords.push(landlord('landlord_2', 'other@example.com', 'other'));
  const document = {
    id: 'doc_tenant_1',
    landlordId: 'landlord_1',
    entityType: 'tenant' as const,
    entityId: 'tenant_1',
    category: 'tenant-id' as const,
    filename: 'identity.pdf',
    mimeType: 'application/pdf' as const,
    sizeBytes: 10,
    storageProvider: 'local' as const,
    storageKey: 'doc_tenant1',
    uploadedById: 'landlord_1',
    uploadedByRole: 'landlord' as const,
    uploadedAt: '2026-01-01T00:00:00.000Z'
  };
  db.coOwners.push({
    id: 'co-owner_1', landlordId: 'landlord_1', name: 'Co-owner', email: 'co@example.com', phone: '0700000000',
    role: 'co_owner', propertyIds: ['property_1'], createdAt: '2026-01-01T00:00:00.000Z', profileCompleted: true
  });
  db.properties.push({
    id: 'property_1', landlordId: 'landlord_1', name: 'Home', location: 'Nairobi',
    createdAt: '2026-01-01T00:00:00.000Z', units: [], documents: [{ ...document, entityType: 'property', entityId: 'property_1', category: 'property-document', id: 'doc_property_1' }]
  });
  db.tenants.push({
    id: 'tenant_1', landlordId: 'landlord_1', propertyId: 'property_1', unitId: 'unit_1', fullName: 'Tenant',
    idNumber: '12345678', phone: '0712345678', email: 'tenant@example.com', rentDueDate: '2026-01-01',
    leaseStart: '2026-01-01', leaseEnd: '2026-12-31', monthlyRent: 10000, balance: 0, waterBalance: 0,
    documents: [document], createdByRole: 'landlord', createdAt: '2026-01-01T00:00:00.000Z'
  });
  db.caretakers.push({
    id: 'caretaker_1', landlordId: 'landlord_1', fullName: 'Caretaker', phone: '0711111111',
    email: 'caretaker@example.com', role: 'caretaker', createdAt: '2026-01-01T00:00:00.000Z'
  });
  db.payments.push({
    id: 'payment_1', landlordId: 'landlord_1', tenantId: 'tenant_1', amount: 10000, method: 'cash',
    reference: 'PAY-1', receiptNumber: 'RF-1', category: 'rent', updatedByRole: 'landlord',
    updatedByName: 'Owner', createdAt: '2026-01-01T00:00:00.000Z'
  });
  db.ledgerEntries = [{
    id: 'ledger_1', landlordId: 'landlord_1', tenantId: 'tenant_1', type: 'charge', category: 'rent',
    description: 'Rent', debit: 10000, credit: 0, occurredAt: '2026-01-01T00:00:00.000Z', createdAt: '2026-01-01T00:00:00.000Z'
  }];
  db.tenantInvoices = [{
    id: 'invoice_1', landlordId: 'landlord_1', tenantId: 'tenant_1', propertyId: 'property_1', unitId: 'unit_1',
    number: 'INV-1', month: '2026-01', lines: [], total: 10000, dueDate: '2026-01-01', status: 'issued',
    createdAt: '2026-01-01T00:00:00.000Z'
  }];
  db.waterBills.push({
    id: 'water_1', landlordId: 'landlord_1', tenantId: 'tenant_1', propertyId: 'property_1', unitId: 'unit_1',
    month: '2026-01', amount: 100, status: 'pending', updatedByRole: 'landlord', updatedByName: 'Owner',
    createdAt: '2026-01-01T00:00:00.000Z'
  });
  db.garbageBills.push({
    id: 'garbage_1', landlordId: 'landlord_1', tenantId: 'tenant_1', propertyId: 'property_1', unitId: 'unit_1',
    month: '2026-01', amount: 100, status: 'pending', updatedByRole: 'landlord', updatedByName: 'Owner',
    createdAt: '2026-01-01T00:00:00.000Z'
  });
  db.maintenanceIssues.push({
    id: 'maintenance_1', landlordId: 'landlord_1', propertyId: 'property_1', title: 'Repair',
    status: 'open', documents: [{ ...document, entityType: 'maintenance', entityId: 'maintenance_1', category: 'maintenance-photo', id: 'doc_maintenance_1' }],
    createdByRole: 'landlord', createdByName: 'Owner', createdAt: '2026-01-01T00:00:00.000Z'
  });
  db.notices.push({
    id: 'notice_1', landlordId: 'landlord_1', propertyId: 'property_1', title: 'Notice', message: 'Hello',
    audience: 'tenants', createdByRole: 'landlord', createdByName: 'Owner', createdAt: '2026-01-01T00:00:00.000Z'
  });
  db.waterMeterReadings.push({
    id: 'reading_1', landlordId: 'landlord_1', tenantId: 'tenant_1', propertyId: 'property_1', unitId: 'unit_1',
    month: '2026-01', previousReading: 1, currentReading: 2, consumption: 1, rate: 100, amount: 100,
    recordedByRole: 'landlord', recordedByName: 'Owner', createdAt: '2026-01-01T00:00:00.000Z'
  });
  db.auditLogs.push({
    id: 'audit_1', landlordId: 'landlord_1', actorId: 'landlord_1', actorRole: 'landlord', actorName: 'Owner',
    action: 'created', entityType: 'property', entityId: 'property_1', createdAt: '2026-01-01T00:00:00.000Z'
  });
  db.mpesaTransactions.push({
    id: 'mpesa_1', landlordId: 'landlord_1', purpose: 'rent', amount: 10000, phone: '0712345678',
    initiatedById: 'landlord_1', initiatedByRole: 'landlord', initiatedByName: 'Owner', status: 'completed',
    createdAt: '2026-01-01T00:00:00.000Z'
  });
  db.cardPaymentTransactions = [{
    id: 'card_1', landlordId: 'landlord_1', tenantId: 'tenant_1', purpose: 'rent', amount: 10000, txRef: 'TX-1',
    status: 'completed', initiatedById: 'landlord_1', initiatedByRole: 'landlord', initiatedByName: 'Owner',
    createdAt: '2026-01-01T00:00:00.000Z'
  }];
  db.subscriptionPayments.push({
    id: 'subscription-payment_1', landlordId: 'landlord_1', plan: 'monthly', amount: 1000, phone: '0712345678',
    provider: 'mpesa', status: 'completed', transactionId: 'mpesa_1', invoiceId: 'subscription-invoice_1',
    createdAt: '2026-01-01T00:00:00.000Z'
  });
  db.subscriptionInvoices.push({
    id: 'subscription-invoice_1', landlordId: 'landlord_1', paymentId: 'subscription-payment_1', plan: 'monthly',
    amount: 1000, currency: 'KES', status: 'paid', createdAt: '2026-01-01T00:00:00.000Z'
  });

  const result = deletePlatformLandlord(db, 'landlord_1', ' OWNER ');

  assert.equal('error' in result, false);
  if ('error' in result) return;
  assert.equal(result.documents.length, 3);
  assert.deepEqual(db.landlords.map((item) => item.id), ['landlord_2']);
  assert.equal(db.coOwners.length, 0);
  assert.equal(db.properties.length, 0);
  assert.equal(db.tenants.length, 0);
  assert.equal(db.caretakers.length, 0);
  assert.equal(db.payments.length, 0);
  assert.equal(db.ledgerEntries?.length, 0);
  assert.equal(db.tenantInvoices?.length, 0);
  assert.equal(db.waterBills.length, 0);
  assert.equal(db.garbageBills.length, 0);
  assert.equal(db.maintenanceIssues.length, 0);
  assert.equal(db.notices.length, 0);
  assert.equal(db.waterMeterReadings.length, 0);
  assert.equal(db.auditLogs.length, 0);
  assert.equal(db.mpesaTransactions.length, 0);
  assert.equal(db.cardPaymentTransactions?.length, 0);
  assert.equal(db.subscriptionPayments.length, 0);
  assert.equal(db.subscriptionInvoices.length, 0);
});
