import assert from 'node:assert/strict';
import test from 'node:test';
import { DatabaseShape, Landlord } from '../../models/store';
import { Actor, buildPlatformWorkspace, buildWorkspace, canAccessLockedWorkspace, canManageProperty, reconcilePropertyOccupancy } from './workspace';
import { calculateSubscriptionPricing } from './subscription-pricing';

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

test('workspace hides legacy ID data while exposing identity review status', () => {
  const db = database();
  db.tenants[0].idDocumentUrl = 'data:image/png;base64,private-id-image';
  db.tenants[0].identityVerificationStatus = 'pending_review';
  const landlordActor: Actor = {
    id: landlord.id,
    name: landlord.name,
    role: 'landlord',
    landlordId: landlord.id
  };

  const workspace = buildWorkspace(db, landlord, landlordActor);
  const visibleTenant = workspace.tenants.find((tenant) => tenant.id === 'tenant_shared');

  assert.ok(visibleTenant);
  assert.equal('idDocumentUrl' in visibleTenant, false);
  assert.equal(visibleTenant.identityVerificationStatus, 'pending_review');
});

test('workspace monthly subscription price reflects all properties and the multi-property discount', () => {
  const db = database();
  db.properties[0].units = Array.from({ length: 5 }, (_, index) => ({
    ...db.properties[0].units[0],
    id: `shared_unit_${index + 1}`,
    name: `Unit ${index + 1}`
  }));
  const landlordActor: Actor = {
    id: landlord.id,
    name: landlord.name,
    role: 'landlord',
    landlordId: landlord.id
  };
  const workspace = buildWorkspace(db, landlord, landlordActor);

  assert.equal(workspace.subscriptionPricing?.properties[0].tier, 'basic');
  assert.equal(workspace.subscriptionPricing?.discountAmount, 160);
  assert.equal(workspace.plans[0].amount, 1439);
});

test('platform workspace exposes each landlord tier and the discounted monthly amount', () => {
  const db = database();
  db.properties[0].units = Array.from({ length: 5 }, (_, index) => ({
    ...db.properties[0].units[0],
    id: `shared_unit_${index + 1}`,
    name: `Unit ${index + 1}`
  }));
  db.properties[1].units = Array.from({ length: 21 }, (_, index) => ({
    ...db.properties[1].units[0],
    id: `private_unit_${index + 1}`,
    name: `Unit ${index + 1}`
  }));

  const workspace = buildPlatformWorkspace(db, {
    id: 'admin_1',
    name: 'Platform Admin',
    role: 'super_admin',
    landlordId: 'platform'
  });

  assert.deepEqual(workspace.landlords[0].subscriptionPricing.properties.map(({ tier, monthlyAmount }) => [tier, monthlyAmount]), [
    ['basic', 1599],
    ['standard', 3999]
  ]);
  assert.equal(workspace.landlords[0].subscriptionPricing.discountPercent, 10);
  assert.equal(workspace.landlords[0].subscriptionPricing.total, 5038);
});

test('co-owner property management is limited to assigned properties', () => {
  assert.equal(canManageProperty(actor, 'property_shared'), true);
  assert.equal(canManageProperty(actor, 'property_private'), false);
});

test('property occupancy follows active tenants and clears stale tenant assignments', () => {
  const db = database();
  const staleUnit = db.properties[0].units[0];
  staleUnit.occupied = true;
  staleUnit.tenantId = 'tenant_missing';
  db.tenants = db.tenants.filter((tenant) => tenant.id !== 'tenant_shared');
  db.properties.push({
    id: 'property_other',
    landlordId: 'landlord_2',
    name: 'Other property',
    location: 'Nairobi',
    createdAt: '2026-01-01T00:00:00.000Z',
    units: [{ id: 'unit_other', name: 'Unit 1', occupied: true, tenantId: 'tenant_missing', monthlyRent: 1000, waterRate: 500 }]
  });

  assert.equal(reconcilePropertyOccupancy(db, landlord.id), true);
  assert.equal(staleUnit.occupied, false);
  assert.equal(staleUnit.tenantId, undefined);
  assert.equal(db.properties[1].units[0].occupied, true);
  assert.equal(db.properties[1].units[0].tenantId, 'tenant_private');
  assert.equal(db.properties[2].units[0].occupied, true);
  assert.equal(db.properties[2].units[0].tenantId, 'tenant_missing');
  assert.equal(reconcilePropertyOccupancy(db, landlord.id), false);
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

test('workspace arrears include rent, deposit, agreement, water, and garbage balances', () => {
  const db = database();
  const tenant = db.tenants[0];
  const now = new Date();
  tenant.leaseStart = `${now.toISOString().slice(0, 7)}-01`;
  tenant.rentDueDate = '1';
  tenant.depositBalance = 50;
  tenant.agreementFeeBalance = 10;
  tenant.waterBalance = 30;
  tenant.garbageBalance = 40;
  db.tenants = [tenant];
  db.payments = [];
  const landlordActor: Actor = {
    id: landlord.id,
    name: landlord.name,
    role: 'landlord',
    landlordId: landlord.id
  };

  const workspace = buildWorkspace(db, landlord, landlordActor);

  assert.ok('rentOutstanding' in workspace.summary);
  if (!('rentOutstanding' in workspace.summary)) return;
  assert.equal(workspace.summary.rentOutstanding, 1000);
  assert.equal(workspace.summary.arrears, 1130);
});

test('expired workspace actors can only access subscription renewal, not other routes', () => {
  const context = {
    db: database(),
    landlord: { ...landlord, id: 'landlord/one' },
    actor,
    access: { status: 'expired' as const, locked: true, daysLeft: 0, prompt: 'Subscription expired.' },
    subscriptionPricing: calculateSubscriptionPricing([])
  };

  assert.equal(canAccessLockedWorkspace(context, 'POST', '/landlords/landlord%2Fone/subscribe'), true);
  assert.equal(canAccessLockedWorkspace(context, 'GET', '/landlords/landlord%2Fone/subscribe'), false);
  assert.equal(canAccessLockedWorkspace(context, 'POST', '/landlords/landlord%2Fone/properties'), false);

  const inconsistentAccessContext = {
    ...context,
    access: { ...context.access, locked: false }
  };
  assert.equal(canAccessLockedWorkspace(inconsistentAccessContext, 'GET', '/landlords/landlord%2Fone/workspace'), false);
  assert.equal(canAccessLockedWorkspace(inconsistentAccessContext, 'POST', '/landlords/landlord%2Fone/subscribe'), true);
});

test('expired tenant workspace cannot initiate subscription renewal', () => {
  const context = {
    db: database(),
    landlord,
    actor: { ...actor, id: 'tenant_1', role: 'tenant' as const },
    access: { status: 'expired' as const, locked: true, daysLeft: 0, prompt: 'Subscription expired.' },
    subscriptionPricing: calculateSubscriptionPricing([])
  };

  assert.equal(canAccessLockedWorkspace(context, 'POST', '/landlords/landlord_1/subscribe'), false);
});

test('expired workspaces hide operational data but provide renewal to owners and managers', () => {
  const db = database();
  db.properties.forEach((property) => {
    property.units = Array.from({ length: 5 }, (_, index) => ({
      ...property.units[0],
      id: `${property.id}_unit_${index + 1}`,
      name: `Unit ${index + 1}`
    }));
  });
  const expiredLandlord = {
    ...landlord,
    username: 'owner_account',
    trialEndsAt: '2020-01-01T00:00:00.000Z',
    subscriptionEndsAt: '2020-01-01T00:00:00.000Z',
    subscriptionStatus: 'expired' as const
  };
  const landlordActor: Actor = {
    id: expiredLandlord.id,
    name: expiredLandlord.name,
    role: 'landlord',
    landlordId: expiredLandlord.id
  };
  const caretakerActor: Actor = {
    id: 'caretaker_shared',
    name: 'Shared Caretaker',
    role: 'caretaker',
    landlordId: landlord.id,
    propertyId: 'property_shared',
    propertyIds: ['property_shared']
  };
  const tenantActor: Actor = {
    id: 'tenant_shared',
    name: 'Tenant',
    role: 'tenant',
    landlordId: landlord.id,
    propertyId: 'property_shared',
    propertyIds: ['property_shared']
  };
  const landlordWorkspace = buildWorkspace(db, expiredLandlord, landlordActor);
  const caretakerWorkspace = buildWorkspace(db, expiredLandlord, caretakerActor);
  const coOwnerWorkspace = buildWorkspace(db, expiredLandlord, actor);
  const tenantWorkspace = buildWorkspace(db, expiredLandlord, tenantActor);

  for (const workspace of [landlordWorkspace, caretakerWorkspace, coOwnerWorkspace, tenantWorkspace]) {
    assert.equal(workspace.access.locked, true);
    assert.deepEqual(workspace.properties, []);
    assert.deepEqual(workspace.tenants, []);
    assert.deepEqual(workspace.payments, []);
    assert.equal(workspace.summary.properties, 0);
  }
  assert.equal(landlordWorkspace.subscriptionPayment?.accountNumber, 'owner_account');
  assert.equal(caretakerWorkspace.subscriptionPayment?.accountNumber, 'owner_account');
  assert.equal(coOwnerWorkspace.subscriptionPayment?.accountNumber, 'owner_account');
  assert.equal(tenantWorkspace.subscriptionPayment, undefined);
});

test('expired landlord access remains active when every property is in the free tier', () => {
  const expiredLandlord = {
    ...landlord,
    trialEndsAt: '2020-01-01T00:00:00.000Z',
    subscriptionEndsAt: '2020-01-01T00:00:00.000Z',
    subscriptionStatus: 'expired' as const
  };
  const landlordActor: Actor = {
    id: expiredLandlord.id,
    name: expiredLandlord.name,
    role: 'landlord',
    landlordId: expiredLandlord.id
  };

  const workspace = buildWorkspace(database(), expiredLandlord, landlordActor);

  assert.equal(workspace.access.status, 'active');
  assert.equal(workspace.access.locked, false);
  assert.equal(workspace.subscriptionPricing?.total, 0);
});

test('subscription renewal metadata totals completed rent collected last month only', () => {
  const db = database();
  const previousMonthDate = new Date();
  previousMonthDate.setMonth(previousMonthDate.getMonth() - 1);
  const previousMonth = previousMonthDate.toISOString().slice(0, 7);
  const createdAt = `${previousMonth}-15T12:00:00.000Z`;
  const payment = (id: string, category: 'rent' | 'water' | 'deposit', amount: number, status?: 'pending' | 'completed') => ({
    id,
    landlordId: landlord.id,
    tenantId: 'tenant_shared',
    amount,
    method: 'M-Pesa',
    reference: id,
    receiptNumber: id,
    category,
    status,
    updatedByRole: 'landlord' as const,
    updatedByName: landlord.name,
    createdAt
  });
  db.payments.push(
    payment('rent-completed', 'rent', 1200),
    payment('rent-completed-explicit', 'rent', 800, 'completed'),
    payment('rent-pending', 'rent', 500, 'pending'),
    payment('water-completed', 'water', 300, 'completed'),
    payment('deposit-completed', 'deposit', 400, 'completed')
  );

  const workspace = buildWorkspace(db, landlord, actor);

  assert.equal(workspace.subscriptionPayment?.lastMonthRentCollected, 2000);
});

test('platform workspace returns recent notifications with property name and unit count', () => {
  const db = database();
  db.platformNotifications = [{
    id: 'platform-notification-1',
    type: 'property-created',
    title: 'New property added',
    message: 'New property added: Kilimani Court (64 units) by Primary Owner (primary@example.com).',
    landlordId: landlord.id,
    landlordName: landlord.name,
    landlordEmail: landlord.email,
    propertyId: 'property_new',
    propertyName: 'Kilimani Court',
    unitCount: 64,
    emailStatus: 'sent',
    createdAt: '2026-01-03T00:00:00.000Z'
  }];
  const platformWorkspace = buildPlatformWorkspace(db, {
    id: 'admin-1',
    name: 'Platform Admin',
    role: 'super_admin',
    landlordId: 'platform'
  });

  assert.equal(platformWorkspace.notifications.length, 1);
  assert.equal(platformWorkspace.notifications[0].propertyName, 'Kilimani Court');
  assert.equal(platformWorkspace.notifications[0].unitCount, 64);
  assert.match(platformWorkspace.notifications[0].message, /Kilimani Court \(64 units\)/);
});

test('landlord workspace restores safe M-Pesa settings without exposing encrypted credentials', () => {
  const db = database();
  const configuredLandlord: Landlord = {
    ...landlord,
    mpesaConfig: {
      shortcode: '123456',
      tillNumber: '1886214',
      consumerKeyEncrypted: 'encrypted-consumer-key',
      consumerSecretEncrypted: 'encrypted-consumer-secret',
      passkeyEncrypted: 'encrypted-passkey',
      callbackUrl: 'https://api.example.test/api/mpesa/callback',
      environment: 'production',
      transactionType: 'CustomerBuyGoodsOnline',
      enabled: true,
      updatedAt: '2026-01-03T00:00:00.000Z'
    }
  };
  db.landlords[0] = configuredLandlord;
  const workspace = buildWorkspace(db, configuredLandlord, {
    id: configuredLandlord.id,
    name: configuredLandlord.name,
    role: 'landlord',
    landlordId: configuredLandlord.id
  });

  assert.equal(workspace.landlord.mpesa?.shortcode, '123456');
  assert.equal(workspace.landlord.mpesa?.tillNumber, '1886214');
  assert.equal(workspace.landlord.mpesa?.callbackUrl, 'https://api.example.test/api/mpesa/callback');
  assert.equal(workspace.landlord.mpesa?.configured, true);
  const serializedWorkspace = JSON.stringify(workspace);
  assert.equal(serializedWorkspace.includes('encrypted-consumer-key'), false);
  assert.equal(serializedWorkspace.includes('encrypted-consumer-secret'), false);
  assert.equal(serializedWorkspace.includes('encrypted-passkey'), false);
});
