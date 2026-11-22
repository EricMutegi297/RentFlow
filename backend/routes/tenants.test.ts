import assert from 'node:assert/strict';
import express from 'express';
import test from 'node:test';
import { createAccessToken, requireAuth } from '../middleware/security';
import { DatabaseShape, readDb, writeDbAndWait } from '../models/store';
import tenantRoutes from './tenants';

function createTestDatabase(): DatabaseShape {
  const landlordId = 'landlord-import-test';
  return {
    superAdmins: [],
    landlords: [{
      id: landlordId,
      name: 'Test Landlord',
      username: 'test-landlord',
      email: 'landlord@example.test',
      password: 'not-used',
      role: 'landlord',
      createdAt: '2026-01-01T00:00:00.000Z',
      trialEndsAt: new Date(Date.now() + 60 * 24 * 60 * 60 * 1000).toISOString(),
      subscriptionStatus: 'active',
      plan: 'monthly',
      subscriptionEndsAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString(),
    }],
    coOwners: [],
    properties: [{
      id: 'property-assigned',
      landlordId,
      name: 'Assigned property',
      location: 'Nairobi',
      agreementFee: 2500,
      caretakerId: 'caretaker-import-test',
      createdAt: '2026-01-01T00:00:00.000Z',
      units: [
        { id: 'unit-available', name: 'Available', occupied: false, monthlyRent: 25000, waterRate: 0 },
        { id: 'unit-occupied', name: 'Occupied', occupied: true, tenantId: 'tenant-existing', monthlyRent: 25000, waterRate: 0 },
        { id: 'unit-duplicate-email', name: 'Duplicate email', occupied: false, monthlyRent: 25000, waterRate: 0 },
        { id: 'unit-duplicate-id', name: 'Duplicate ID', occupied: false, monthlyRent: 25000, waterRate: 0 },
      ],
    }, {
      id: 'property-unassigned',
      landlordId,
      name: 'Unassigned property',
      location: 'Nairobi',
      createdAt: '2026-01-01T00:00:00.000Z',
      units: [{ id: 'unit-unassigned', name: 'Unassigned unit', occupied: false, monthlyRent: 25000, waterRate: 0 }],
    }],
    tenants: [{
      id: 'tenant-existing',
      landlordId,
      propertyId: 'property-assigned',
      unitId: 'unit-occupied',
      fullName: 'Existing Tenant',
      idNumber: 'EXISTING-ID',
      phone: '0700000000',
      email: 'existing@example.test',
      role: 'tenant',
      rentDueDate: '5',
      leaseStart: '2026-01-01',
      leaseEnd: '',
      monthlyRent: 25000,
      balance: 0,
      waterBalance: 0,
      status: 'active',
      createdByRole: 'landlord',
      createdAt: '2026-01-01T00:00:00.000Z',
    }],
    caretakers: [{
      id: 'caretaker-import-test',
      landlordId,
      fullName: 'Test Caretaker',
      phone: '0712345678',
      email: 'caretaker@example.test',
      role: 'caretaker',
      propertyId: 'property-assigned',
      propertyIds: ['property-assigned'],
      createdAt: '2026-01-01T00:00:00.000Z',
    }],
    payments: [],
    ledgerEntries: [],
    tenantInvoices: [],
    waterBills: [],
    garbageBills: [],
    maintenanceIssues: [],
    notices: [],
    waterMeterReadings: [],
    auditLogs: [],
    mpesaTransactions: [],
    cardPaymentTransactions: [],
    subscriptionPayments: [],
    subscriptionInvoices: [],
  };
}

test('caretaker tenant import persists valid rows and reports occupied, duplicate, and unassigned rows', async () => {
  const originalDb = readDb();
  const originalNodeEnv = process.env.NODE_ENV;
  const app = express();
  app.use(express.json());
  app.use(requireAuth);
  app.use('/landlords/:landlordId', tenantRoutes);
  const server = app.listen(0);

  try {
    process.env.NODE_ENV = 'test';
    await writeDbAndWait(createTestDatabase());
    await new Promise<void>((resolve) => server.once('listening', resolve));
    const address = server.address();
    assert.ok(address && typeof address !== 'string');
    const url = `http://127.0.0.1:${address.port}/landlords/landlord-import-test/tenants/import`;
    const unauthorized = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ rows: [] }),
    });
    assert.equal(unauthorized.status, 401);

    const token = createAccessToken({
      sub: 'caretaker-import-test',
      role: 'caretaker',
      landlordId: 'landlord-import-test',
    });
    const tenantUrl = `http://127.0.0.1:${address.port}/landlords/landlord-import-test/tenants`;
    const missingLeaseEndResponse = await fetch(tenantUrl, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        propertyId: 'property-assigned',
        unitId: 'unit-available',
        fullName: 'Lease Check',
        firstName: 'Lease',
        lastName: 'Check',
        username: 'leasecheck',
        idNumber: 'LEASE-CHECK-ID',
        phone: '0711111111',
        email: 'lease-check@example.test',
        leaseStart: '2026-11-15',
        monthlyRent: '25000',
      }),
    });
    assert.equal(missingLeaseEndResponse.status, 400);
    const missingLeaseEnd = await missingLeaseEndResponse.json() as { message: string };
    assert.match(missingLeaseEnd.message, /Lease end date is required/);

    const invalidLeaseRangeResponse = await fetch(tenantUrl, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        propertyId: 'property-assigned',
        unitId: 'unit-available',
        fullName: 'Lease Check',
        firstName: 'Lease',
        lastName: 'Check',
        username: 'leasecheck',
        idNumber: 'LEASE-CHECK-ID',
        phone: '0711111111',
        email: 'lease-check@example.test',
        leaseStart: '2026-11-15',
        leaseEnd: '2026-11-15',
        monthlyRent: '25000',
      }),
    });
    assert.equal(invalidLeaseRangeResponse.status, 400);
    const invalidLeaseEnd = await invalidLeaseRangeResponse.json() as { message: string };
    assert.match(invalidLeaseEnd.message, /Lease end date must be after the lease start date/);

    const response = await fetch(url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        rows: [
          { propertyId: 'property-assigned', unitId: 'unit-available', firstName: 'Jane', lastName: 'Doe', username: 'janedoe', idNumber: 'NEW-ID', phone: '0711111111', email: 'jane@example.test', monthlyRent: '25000', depositAmount: '10000', leaseStart: '2026-11-15', leaseEnd: '2027-11-14' },
          { propertyId: 'property-assigned', unitId: 'unit-occupied', firstName: 'Occupied', lastName: 'Tenant', username: 'occupied', idNumber: 'OCCUPIED-ID', phone: '0722222222', email: 'occupied@example.test', monthlyRent: '25000' },
          { propertyId: 'property-assigned', unitId: 'unit-duplicate-email', firstName: 'Duplicate', lastName: 'Email', username: 'duplicate-email', idNumber: 'DUPLICATE-EMAIL-ID', phone: '0733333333', email: 'existing@example.test', monthlyRent: '25000', leaseEnd: '2027-11-14' },
          { propertyId: 'property-assigned', unitId: 'unit-duplicate-id', firstName: 'Duplicate', lastName: 'ID', username: 'duplicate-id', idNumber: 'EXISTING-ID', phone: '0744444444', email: 'duplicate-id@example.test', monthlyRent: '25000', leaseEnd: '2027-11-14' },
          { propertyId: 'property-unassigned', unitId: 'unit-unassigned', firstName: 'Outside', lastName: 'Scope', username: 'outside-scope', idNumber: 'OUTSIDE-ID', phone: '0755555555', email: 'outside@example.test', monthlyRent: '25000' },
        ],
      }),
    });
    assert.equal(response.status, 200);
    const payload = await response.json() as {
      importedCount: number;
      failedCount: number;
      results: Array<{ status: string; message: string; invitationUrl?: string }>;
    };
    assert.equal(payload.importedCount, 1);
    assert.equal(payload.failedCount, 4);
    assert.deepEqual(payload.results.map((result) => result.status), ['imported', 'failed', 'failed', 'failed', 'failed']);
    assert.match(payload.results[0].invitationUrl || '', /inviteType=tenant/);
    assert.match(payload.results[1].message, /already occupied/);
    assert.match(payload.results[2].message, /email is already used/);
    assert.match(payload.results[3].message, /ID number is already registered/);
    assert.match(payload.results[4].message, /assigned properties/);

    const persistedDb = readDb();
    assert.ok(persistedDb.tenants.some((tenant) => tenant.email === 'jane@example.test'));
    assert.equal(persistedDb.properties.find((property) => property.id === 'property-assigned')?.units.find((unit) => unit.id === 'unit-available')?.occupied, true);
    const invoice = persistedDb.tenantInvoices?.find((item) => item.tenantId === persistedDb.tenants.find((tenant) => tenant.email === 'jane@example.test')?.id);
    assert.ok(invoice);
    assert.equal(invoice?.dueDate, '2026-11-15');
    assert.equal(invoice?.lines.find((line) => line.category === 'rent')?.amount, 13333.33);
    assert.equal(invoice?.lines.find((line) => line.category === 'deposit')?.amount, 10000);
    assert.equal(invoice?.lines.find((line) => line.category === 'agreement')?.amount, 2500);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await writeDbAndWait(originalDb);
    if (originalNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = originalNodeEnv;
  }
});
