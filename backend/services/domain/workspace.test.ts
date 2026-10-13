import assert from 'node:assert/strict';
import test from 'node:test';
import { DatabaseShape, Landlord } from '../../models/store';
import { Actor, buildWorkspace, canManageProperty } from './workspace';

const landlord: Landlord = {
  id: 'landlord_1',
  name: 'Primary Owner',
  email: 'primary@example.com',
  password: 'hashed',
  loginOtpChallengeHash: 'private-challenge',
  loginOtpHash: 'private-code-hash',
  role: 'landlord',
  createdAt: '2026-01-01T00:00:00.000Z',
  trialEndsAt: '2027-01-01T00:00:00.000Z',
  subscriptionStatus: 'active',
  plan: 'monthly'
};

function database(): DatabaseShape {
  const coOwnerId = 'co-owner_1';
  const tenant = (id: string, propertyId: string, unitId: string) => ({
    id,
    landlordId: landlord.id,
    propertyId,
    unitId,
    fullName: id,
    idNumber: '',
    phone: '0712345678',
    email: `${id}@example.com`,
    rentDueDate: '5',
    leaseStart: '2026-01-01',
    leaseEnd: '',
    monthlyRent: 1000,
    balance: 1000,
    waterBalance: 0,
    createdByRole: 'landlord' as const,
    createdAt: '2026-01-01T00:00:00.000Z',
    status: 'active' as const
  });
  return {
    superAdmins: [],
    landlords: [landlord],
    properties: [
      {
        id: 'property_shared',
        landlordId: landlord.id,
        name: 'Shared property',
        location: 'Nairobi',
        coOwnerIds: [coOwnerId],
        createdAt: '2026-01-01T00:00:00.000Z',
        units: [{ id: 'unit_shared', name: 'Unit 1', occupied: false, monthlyRent: 0, waterRate: 500 }]
      },
      {
        id: 'property_private',
        landlordId: landlord.id,
        name: 'Private property',
        location: 'Nairobi',
        createdAt: '2026-01-01T00:00:00.000Z',
        units: [{ id: 'unit_private', name: 'Unit 1', occupied: false, monthlyRent: 0, waterRate: 500 }]
      }
    ],
    tenants: [
      tenant('tenant_shared', 'property_shared', 'unit_shared'),
      tenant('tenant_private', 'property_private', 'unit_private')
    ],
    caretakers: [{
      id: 'caretaker_shared',
      landlordId: landlord.id,
      fullName: 'Shared Caretaker',
      phone: '0700000000',
      email: 'caretaker@example.com',
      role: 'caretaker',
      createdAt: '2026-01-01T00:00:00.000Z',
      propertyId: 'property_shared',
      propertyIds: ['property_shared', 'property_private']
    }],
    coOwners: [{
      id: coOwnerId,
      landlordId: landlord.id,
      name: 'Shared Owner',
      email: 'shared@example.com',
      phone: '0712345678',
      role: 'co_owner',
      propertyIds: ['property_shared'],
      createdAt: '2026-01-01T00:00:00.000Z',
      profileCompleted: true,
      password: 'secret-hash',
      loginOtpChallengeHash: 'private-co-owner-challenge',
      loginOtpHash: 'private-co-owner-code-hash'
    }],
    payments: [
      { id: 'payment_shared', landlordId: landlord.id, tenantId: 'tenant_shared', amount: 250, method: 'Cash', reference: 'S1', receiptNumber: 'R1', category: 'rent' as const, updatedByRole: 'landlord' as const, updatedByName: 'Owner', createdAt: '2026-01-02T00:00:00.000Z' },
      { id: 'payment_private', landlordId: landlord.id, tenantId: 'tenant_private', amount: 500, method: 'Cash', reference: 'P1', receiptNumber: 'R2', category: 'rent' as const, updatedByRole: 'landlord' as const, updatedByName: 'Owner', createdAt: '2026-01-02T00:00:00.000Z' }
    ],
    ledgerEntries: [],
    tenantInvoices: [],
    waterBills: [],
    garbageBills: [],
    maintenanceIssues: [],
    notices: [
      { id: 'notice_shared', landlordId: landlord.id, propertyId: 'property_shared', title: 'Shared notice', message: 'Visible', audience: 'tenants', createdByRole: 'landlord', createdByName: 'Owner', createdAt: '2026-01-02T00:00:00.000Z' },
      { id: 'notice_private', landlordId: landlord.id, propertyId: 'property_private', title: 'Private notice', message: 'Hidden', audience: 'tenants', createdByRole: 'landlord', createdByName: 'Owner', createdAt: '2026-01-02T00:00:00.000Z' },
      { id: 'notice_global', landlordId: landlord.id, title: 'Global notice', message: 'Hidden', audience: 'tenants', createdByRole: 'landlord', createdByName: 'Owner', createdAt: '2026-01-02T00:00:00.000Z' }
    ],
    waterMeterReadings: [],
    auditLogs: [],
    mpesaTransactions: [],
    subscriptionPayments: [],
    subscriptionInvoices: []
  };
}

const actor: Actor = {
  id: 'co-owner_1',
  name: 'Shared Owner',
  role: 'co_owner',
  landlordId: landlord.id,
  propertyId: 'property_shared',
  propertyIds: ['property_shared']
};

test('co-owner property management is limited to assigned properties', () => {
  assert.equal(canManageProperty(actor, 'property_shared'), true);
  assert.equal(canManageProperty(actor, 'property_private'), false);
});

test('co-owner workspace excludes properties outside the co-ownership assignment', () => {
  const workspace = buildWorkspace(database(), landlord, actor);
  assert.deepEqual(workspace.properties.map((property) => property.id), ['property_shared']);
  assert.equal(workspace.summary.properties, 1);
  assert.deepEqual(workspace.tenants.map((tenant) => tenant.id), ['tenant_shared']);
  assert.deepEqual(workspace.payments.map((payment) => payment.id), ['payment_shared']);
  assert.deepEqual(workspace.notices.map((notice) => notice.id), ['notice_shared']);
  assert.deepEqual(workspace.caretakers[0].propertyIds, ['property_shared']);
  assert.equal('password' in (workspace.properties[0].coOwners?.[0] || {}), false);
  assert.equal('loginOtpHash' in workspace.landlord, false);
  assert.equal('loginOtpHash' in (workspace.properties[0].coOwners?.[0] || {}), false);
});
