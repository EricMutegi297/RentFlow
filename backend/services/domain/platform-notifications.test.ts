import assert from 'node:assert/strict';
import test from 'node:test';
import { DatabaseShape } from '../../models/store';
import { notifyPlatformAdmins } from './platform-notifications';

function database(): DatabaseShape {
  return {
    superAdmins: [
      { id: 'admin-1', name: 'Platform Admin', username: 'admin', email: 'admin@example.test', password: 'hash', role: 'super_admin', createdAt: '2026-01-01T00:00:00.000Z' },
      { id: 'admin-2', name: 'Second Admin', username: 'second', email: 'second@example.test', password: 'hash', role: 'super_admin', createdAt: '2026-01-01T00:00:00.000Z' }
    ],
    landlords: [],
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
    platformNotifications: [],
    waterMeterReadings: [],
    auditLogs: [],
    mpesaTransactions: [],
    cardPaymentTransactions: [],
    subscriptionPayments: [],
    subscriptionInvoices: []
  };
}

test('landlord signup notification is persisted and emailed to every super admin', async () => {
  const db = database();
  const recipients: string[] = [];
  const persistedStatuses: string[] = [];
  const notification = await notifyPlatformAdmins(db, {
    type: 'landlord-signup',
    landlord: { id: 'landlord-1', name: 'New Manager', email: 'manager@example.test', username: 'new-manager' }
  }, {
    persist: async (state) => {
      persistedStatuses.push(state.platformNotifications?.[0].emailStatus || '');
    },
    sendEmail: async ({ email }) => {
      recipients.push(email);
      return { delivered: true };
    },
    logError: () => assert.fail('Successful email delivery should not be logged.')
  });

  assert.equal(notification.title, 'New landlord/manager signup');
  assert.match(notification.message, /New Manager \(manager@example\.test\)/);
  assert.deepEqual(recipients, ['admin@example.test', 'second@example.test']);
  assert.deepEqual(persistedStatuses, ['pending', 'sent']);
  assert.equal(db.platformNotifications?.[0].emailStatus, 'sent');
});

test('property notification includes the property name and unit count and records partial email delivery', async () => {
  const db = database();
  const recipients: string[] = [];
  const notification = await notifyPlatformAdmins(db, {
    type: 'property-created',
    landlord: { id: 'landlord-1', name: 'New Manager', email: 'manager@example.test' },
    property: { id: 'property-1', name: 'Kilimani Court', unitCount: 64 }
  }, {
    persist: async () => undefined,
    sendEmail: async ({ email }) => {
      recipients.push(email);
      if (email === 'second@example.test') throw new Error('SMTP unavailable');
      return { delivered: true };
    },
    logError: (message) => assert.match(message, /second@example\.test/)
  });

  assert.match(notification.message, /Kilimani Court \(64 units\)/);
  assert.equal(notification.propertyName, 'Kilimani Court');
  assert.equal(notification.unitCount, 64);
  assert.deepEqual(recipients, ['admin@example.test', 'second@example.test']);
  assert.equal(notification.emailStatus, 'partial');
});

test('notification is retained and delivery failure is surfaced when no super-admin email is configured', async () => {
  const db = database();
  db.superAdmins = [];
  const errors: string[] = [];
  const notification = await notifyPlatformAdmins(db, {
    type: 'landlord-signup',
    landlord: { id: 'landlord-1', name: 'New Manager', email: 'manager@example.test' }
  }, {
    persist: async () => undefined,
    sendEmail: async () => assert.fail('No recipient should be emailed.'),
    logError: (message) => errors.push(message)
  });

  assert.equal(db.platformNotifications?.length, 1);
  assert.equal(notification.emailStatus, 'failed');
  assert.match(errors[0], /no super-admin email recipients/);
});
