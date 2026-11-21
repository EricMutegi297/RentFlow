import test from 'node:test';
import assert from 'node:assert/strict';
import type { DatabaseShape } from '../../models/store';
import { generateAutomatedNotifications } from './notification-engine';

function database(): DatabaseShape {
  return {
    superAdmins: [], landlords: [], coOwners: [], properties: [], caretakers: [], payments: [], waterBills: [], garbageBills: [],
    waterMeterReadings: [], maintenanceIssues: [], notices: [], auditLogs: [], mpesaTransactions: [],
    subscriptionPayments: [], subscriptionInvoices: [], ledgerEntries: [], tenantInvoices: [],
    tenants: [{
      id: 'tenant-1', landlordId: 'landlord-1', propertyId: 'property-1', unitId: 'unit-1',
      fullName: 'Jane Tenant', idNumber: 'ID1', phone: '0712345678', email: 'jane@example.com',
      rentDueDate: '5', leaseStart: '2026-01-01', leaseEnd: '2026-10-26', monthlyRent: 35000,
      balance: 35000, waterBalance: 0, garbageBalance: 0, depositAmount: 0, depositBalance: 0,
      createdByRole: 'landlord', createdAt: '2026-01-01T00:00:00.000Z', status: 'active'
    }]
  };
}

test('notification engine creates due, overdue and lease reminders at the correct times', () => {
  const db = database();
  db.tenants[0].depositBalance = 2000;
  db.tenants[0].agreementFeeBalance = 1000;
  db.tenants[0].waterBalance = 300;
  db.tenants[0].garbageBalance = 400;
  const result = generateAutomatedNotifications(db, new Date('2026-09-28T08:00:00.000Z'));
  assert.equal(result.created.length, 1);
  assert.equal(result.created[0].notificationType, 'rent-due');
  assert.match(result.created[0].message, /38,700/);

  const overdueDb = database();
  const overdue = generateAutomatedNotifications(overdueDb, new Date('2026-09-08T08:00:00.000Z'));
  assert.equal(overdue.created[0].notificationType, 'rent-overdue');

  const leaseDb = database();
  const lease = generateAutomatedNotifications(leaseDb, new Date('2026-09-26T08:00:00.000Z'));
  assert.equal(lease.created.some((notice) => notice.notificationType === 'lease-expiry'), true);
});

test('notification engine is idempotent for the same event key', () => {
  const db = database();
  const now = new Date('2026-09-28T08:00:00.000Z');
  assert.equal(generateAutomatedNotifications(db, now).created.length, 1);
  const second = generateAutomatedNotifications(db, now);
  assert.equal(second.created.length, 0);
  assert.equal(second.skipped, 1);
});
