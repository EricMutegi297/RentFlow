import assert from 'node:assert/strict';
import test from 'node:test';
import { DatabaseShape, Landlord } from '../../models/store';
import { setPlatformLandlordStatus, updatePlatformLandlord } from './platform-admin';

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
