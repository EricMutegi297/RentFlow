import test from 'node:test';
import assert from 'node:assert/strict';
import { LandlordModel, LedgerEntryModel, PlatformNotificationModel } from './mongo-models';
import { mongoConnectionOptions } from './store';

test('production MongoDB connections require validated TLS', () => {
  assert.deepEqual(mongoConnectionOptions('production'), {
    tls: true,
    tlsAllowInvalidCertificates: false,
    tlsAllowInvalidHostnames: false
  });
  assert.deepEqual(mongoConnectionOptions('development'), {});
});

test('legacy landlords without card-payment configuration remain valid', async () => {
  const landlord = new LandlordModel({
    id: 'landlord_legacy',
    name: 'Legacy landlord',
    email: 'legacy@example.com',
    password: 'password-hash',
    role: 'landlord',
    createdAt: '2026-01-01T00:00:00.000Z',
    trialEndsAt: '2026-12-31T00:00:00.000Z',
    subscriptionStatus: 'trial',
    plan: 'free-trial'
  });

  await landlord.validate();
});

test('agreement ledger entries pass MongoDB schema validation', async () => {
  const entry = new LedgerEntryModel({
    id: 'ledger_agreement',
    landlordId: 'landlord_1',
    tenantId: 'tenant_1',
    type: 'charge',
    category: 'agreement',
    description: 'Tenancy agreement fee',
    debit: 1500,
    credit: 0,
    occurredAt: '2026-01-01T00:00:00.000Z',
    createdAt: '2026-01-01T00:00:00.000Z'
  });

  await entry.validate();
});

test('platform property notifications require property context and email status', async () => {
  const notification = new PlatformNotificationModel({
    id: 'platform-notification-1',
    type: 'property-created',
    title: 'New property added',
    message: 'New property added: Kilimani Court (64 units).',
    landlordId: 'landlord-1',
    landlordName: 'Manager',
    landlordEmail: 'manager@example.test',
    propertyId: 'property-1',
    propertyName: 'Kilimani Court',
    unitCount: 64,
    emailStatus: 'sent',
    createdAt: '2026-01-01T00:00:00.000Z'
  });

  await notification.validate();
});
