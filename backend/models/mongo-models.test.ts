import test from 'node:test';
import assert from 'node:assert/strict';
import { LandlordModel } from './mongo-models';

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
