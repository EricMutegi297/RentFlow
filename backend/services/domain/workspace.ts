import { Response } from 'express';
import {
  AuditLog,
  Caretaker,
  CoOwner,
  DatabaseShape,
  DocumentAsset,
  Landlord,
  PropertyUnit,
  Tenant,
  UserRole,
  createId,
  readDb,
  writeDb
} from '../../models/store';
import { AuthClaims, AuthenticatedRequest } from '../../middleware/security';
import { getAccessMeta } from '../../utils/trial';
import { platformMpesaPaymentInfo } from '../integrations/mpesa';
import { getUnsettledRentMonths, reconcileMonthlyRentBalances } from './finance';
import { calculateSubscriptionPricing, SubscriptionPricing, subscriptionPlansFor } from './subscription-pricing';

export type WorkspaceRole = Exclude<UserRole, 'super_admin'>;
export type Actor = {
  id: string;
  name: string;
  role: WorkspaceRole;
  landlordId: string;
  propertyId?: string;
  propertyIds?: string[];
  profileComplete?: boolean;
};

export type WorkspaceContext = {
  db: DatabaseShape;
  landlord: Landlord;
  actor: Actor;
  access: ReturnType<typeof getAccessMeta>;
  subscriptionPricing: SubscriptionPricing;
};

export function sanitizeLandlord(landlord: Landlord, access = getAccessMeta(landlord)) {
  const {
    password: _password,
    passwordResetTokenHash: _passwordResetTokenHash,
    passwordResetExpiresAt: _passwordResetExpiresAt,
    loginOtpChallengeHash: _loginOtpChallengeHash,
    loginOtpHash: _loginOtpHash,
    loginOtpExpiresAt: _loginOtpExpiresAt,
    loginOtpAttempts: _loginOtpAttempts,
    loginOtpSentAt: _loginOtpSentAt,
    mpesaConfig,
    cardPaymentConfig,
    ...safeLandlord
  } = landlord;
  return {
    ...safeLandlord,
    mpesa: mpesaConfig
      ? {
          configured: true,
          enabled: mpesaConfig.enabled,
          shortcode: mpesaConfig.shortcode,
          tillNumber: mpesaConfig.tillNumber,
          callbackUrl: mpesaConfig.callbackUrl,
          environment: mpesaConfig.environment,
          transactionType: mpesaConfig.transactionType || 'CustomerPayBillOnline'
        }
      : { configured: false, enabled: false },
    cardPayments: cardPaymentConfig
      ? { configured: true, enabled: cardPaymentConfig.enabled, environment: cardPaymentConfig.environment }
      : { configured: false, enabled: false },
    access
  };
}

export function sanitizeCaretaker(caretaker: Caretaker) {
  const {
    password: _password,
    invitationTokenHash: _invitationTokenHash,
    invitationExpiresAt: _invitationExpiresAt,
    passwordResetTokenHash: _passwordResetTokenHash,
    passwordResetExpiresAt: _passwordResetExpiresAt,
    loginOtpChallengeHash: _loginOtpChallengeHash,
    loginOtpHash: _loginOtpHash,
    loginOtpExpiresAt: _loginOtpExpiresAt,
    loginOtpAttempts: _loginOtpAttempts,
    loginOtpSentAt: _loginOtpSentAt,
    ...safeCaretaker
  } = caretaker;
  return safeCaretaker;
}

export function sanitizeCoOwner(coOwner: CoOwner) {
  const {
    password: _password,
    invitationTokenHash: _invitationTokenHash,
    invitationExpiresAt: _invitationExpiresAt,
    passwordResetTokenHash: _passwordResetTokenHash,
    passwordResetExpiresAt: _passwordResetExpiresAt,
    loginOtpChallengeHash: _loginOtpChallengeHash,
    loginOtpHash: _loginOtpHash,
    loginOtpExpiresAt: _loginOtpExpiresAt,
    loginOtpAttempts: _loginOtpAttempts,
    loginOtpSentAt: _loginOtpSentAt,
    ...safeCoOwner
  } = coOwner;
  return safeCoOwner;
}

export function sanitizeTenant(tenant: Tenant) {
  const {
    password: _password,
    invitationTokenHash: _invitationTokenHash,
    invitationExpiresAt: _invitationExpiresAt,
    passwordResetTokenHash: _passwordResetTokenHash,
    passwordResetExpiresAt: _passwordResetExpiresAt,
    loginOtpChallengeHash: _loginOtpChallengeHash,
    loginOtpHash: _loginOtpHash,
    loginOtpExpiresAt: _loginOtpExpiresAt,
    loginOtpAttempts: _loginOtpAttempts,
    loginOtpSentAt: _loginOtpSentAt,
    idDocumentUrl: _idDocumentUrl,
    ...safeTenant
  } = tenant;
  return { ...safeTenant, documents: sanitizeDocuments(tenant.documents) };
}

export function tenantHasCurrentAgreement(tenant: Tenant) {
  if (tenant.agreementDocumentId) {
    return Boolean(tenant.documents?.some((document) =>
      document.id === tenant.agreementDocumentId && document.category === 'tenant-lease'
    ));
  }
  return Boolean(tenant.leaseDocumentUrl);
}

export function tenantAgreementUploadIsRequired(tenant: Tenant, now = Date.now()) {
  const dueAt = tenant.agreementUploadDueAt ? new Date(tenant.agreementUploadDueAt).getTime() : Number.NaN;
  return Number.isFinite(dueAt) && now >= dueAt && !tenantHasCurrentAgreement(tenant);
}

function sanitizeDocuments(documents?: DocumentAsset[]) {
  return documents?.map(({ storageKey: _storageKey, storageProvider: _storageProvider, ...document }) => document);
}

export function getCaretakerPropertyIds(caretaker: Caretaker) {
  const ids = Array.isArray(caretaker.propertyIds) ? caretaker.propertyIds.filter(Boolean) : [];
  if (caretaker.propertyId && !ids.includes(caretaker.propertyId)) ids.unshift(caretaker.propertyId);
  return [...new Set(ids)];
}

export function setCaretakerPropertyIds(caretaker: Caretaker, propertyIds: string[]) {
  const ids = [...new Set(propertyIds.filter(Boolean))];
  caretaker.propertyIds = ids;
  caretaker.propertyId = ids[0];
}

export function normalizeUnit(unit: Partial<PropertyUnit> & { id: string; name: string }): PropertyUnit {
  return {
    id: unit.id,
    name: unit.name,
    occupied: Boolean(unit.occupied),
    tenantId: unit.tenantId,
    monthlyRent: Number(unit.monthlyRent || 0),
    waterRate: Number(unit.waterRate || 500),
    garbageFee: Number(unit.garbageFee || 0)
  };
}

export function reconcilePropertyOccupancy(db: DatabaseShape, landlordId: string) {
  let changed = false;
  for (const property of db.properties) {
    if (property.landlordId !== landlordId) continue;
    for (const unit of property.units) {
      const activeTenants = db.tenants.filter((tenant) =>
        tenant.landlordId === landlordId
        && tenant.propertyId === property.id
        && tenant.unitId === unit.id
        && tenant.status !== 'vacated'
      );
      const assignedTenant = activeTenants.find((tenant) => tenant.id === unit.tenantId) || activeTenants[0];
      const occupied = Boolean(assignedTenant);
      if (unit.occupied !== occupied || unit.tenantId !== assignedTenant?.id) {
        unit.occupied = occupied;
        if (assignedTenant) unit.tenantId = assignedTenant.id;
        else delete unit.tenantId;
        changed = true;
      }
    }
  }
  return changed;
}

export function parseUnitsInput(units?: string[] | string): PropertyUnit[] {
  const entries = Array.isArray(units)
    ? units
    : String(units || '').split(',').map((item) => item.trim()).filter(Boolean);

  return entries.flatMap((entry) => {
    const [name, rent, waterRate, garbageFee] = entry.split(':').map((item) => item.trim());
    if (!name) return [];
    return [{
      id: createId('unit'),
      name,
      occupied: false,
      monthlyRent: Number(rent || 0),
      waterRate: Number(waterRate || 500),
      garbageFee: Number(garbageFee || 0)
    }];
  });
}

function resolveActor(db: DatabaseShape, claims: AuthClaims): Actor | null {
  if (claims.role === 'landlord') {
    const landlord = db.landlords.find((item) => item.id === claims.sub && item.id === claims.landlordId);
    return landlord ? { id: landlord.id, name: landlord.name, role: 'landlord', landlordId: landlord.id } : null;
  }

  if (claims.role === 'caretaker') {
    const caretaker = db.caretakers.find((item) => item.id === claims.sub && item.landlordId === claims.landlordId);
    if (!caretaker) return null;
    const propertyIds = getCaretakerPropertyIds(caretaker);
    return {
      id: caretaker.id,
      name: caretaker.fullName,
      role: 'caretaker',
      landlordId: caretaker.landlordId,
      propertyId: propertyIds[0],
      propertyIds
    };
  }

  if (claims.role === 'co_owner') {
    const coOwner = db.coOwners.find((item) => item.id === claims.sub && item.landlordId === claims.landlordId);
    if (!coOwner) return null;
    const propertyIds = coOwner.propertyIds.filter((id) => db.properties.some((property) => property.id === id && property.landlordId === coOwner.landlordId && property.coOwnerIds?.includes(coOwner.id)));
    if (propertyIds.length === 0) return null;
    return { id: coOwner.id, name: coOwner.name, role: 'co_owner', landlordId: coOwner.landlordId, propertyId: propertyIds[0], propertyIds };
  }

  const tenant = db.tenants.find((item) => item.id === claims.sub && item.landlordId === claims.landlordId && item.status !== 'vacated');
  return tenant ? {
    id: tenant.id,
    name: tenant.fullName,
    role: 'tenant',
    landlordId: tenant.landlordId,
    propertyId: tenant.propertyId,
    propertyIds: [tenant.propertyId]
    , profileComplete: tenant.profileComplete === true
  } : null;
}

export function getWorkspaceContext(req: AuthenticatedRequest, res: Response): WorkspaceContext | null {
  if (!req.auth) {
    res.status(401).json({ message: 'Sign in to continue.' });
    return null;
  }

  const db = readDb();
  const landlord = db.landlords.find((item) => item.id === req.auth?.landlordId);
  const actor = resolveActor(db, req.auth);

  if (!landlord || !actor) {
    res.status(401).json({ message: 'This account is no longer available.' });
    return null;
  }
  if (landlord.accountStatus === 'deactivated' || landlord.accountStatus === 'archived') {
    res.status(401).json({ message: 'This landlord workspace is deactivated. Contact Nyumbara support.' });
    return null;
  }

  if (req.params.landlordId && req.params.landlordId !== landlord.id) {
    res.status(403).json({ message: 'You cannot access another landlord workspace.' });
    return null;
  }

  const subscriptionPricing = calculateSubscriptionPricing(db.properties.filter((property) => property.landlordId === landlord.id));
  const access = getAccessMeta(landlord, subscriptionPricing.total === 0);
  const rentBalancesChanged = reconcileMonthlyRentBalances(db, landlord.id);
  const occupancyChanged = reconcilePropertyOccupancy(db, landlord.id);
  if (landlord.subscriptionStatus !== access.status || rentBalancesChanged || occupancyChanged) {
    landlord.subscriptionStatus = access.status;
    writeDb(db);
  }

  return { db, landlord, actor, access, subscriptionPricing };
}

export function requireRole(context: WorkspaceContext, res: Response, roles: UserRole[]) {
  if (!roles.includes(context.actor.role)) {
    res.status(403).json({ message: 'You do not have permission to perform this action.' });
    return false;
  }
  return true;
}

export function ensureUnlocked(context: WorkspaceContext, res: Response) {
  if (!isWorkspaceLocked(context.access)) return true;
  res.status(403).json({ message: context.access.prompt, access: context.access });
  return false;
}

export function isWorkspaceLocked(access: WorkspaceContext['access']) {
  return access.locked || access.status === 'expired';
}

export function canAccessLockedWorkspace(context: WorkspaceContext, method: string, path: string) {
  if (!isWorkspaceLocked(context.access)) return true;
  return method === 'POST'
    && path === `/landlords/${encodeURIComponent(context.landlord.id)}/subscribe`
    && ['landlord', 'co_owner', 'caretaker'].includes(context.actor.role);
}

export function canManageProperty(actor: Actor, propertyId: string) {
  return actor.role === 'landlord'
    || ((actor.role === 'caretaker' || actor.role === 'co_owner') && actor.propertyIds?.includes(propertyId));
}

export function requirePropertyAccess(context: WorkspaceContext, res: Response, propertyId: string, allowTenant = false) {
  const permitted = canManageProperty(context.actor, propertyId)
    || (allowTenant && context.actor.role === 'tenant' && context.actor.propertyId === propertyId);

  if (!permitted) {
    res.status(403).json({ message: 'You can only manage records for your assigned property.' });
    return false;
  }
  return true;
}

export function recordAudit(
  db: DatabaseShape,
  actor: Actor,
  action: string,
  entityType: string,
  entityId: string,
  details?: string
) {
  const event: AuditLog = {
    id: createId('audit'),
    landlordId: actor.landlordId,
    actorId: actor.id,
    actorRole: actor.role,
    actorName: actor.name,
    action,
    entityType,
    entityId,
    details,
    createdAt: new Date().toISOString()
  };
  db.auditLogs.push(event);
  return event;
}

export function buildWorkspace(db: DatabaseShape, landlord: Landlord, actor: Actor) {
  const subscriptionPricing = calculateSubscriptionPricing(db.properties.filter((property) => property.landlordId === landlord.id));
  const access = getAccessMeta(landlord, subscriptionPricing.total === 0);
  const tenantScope = actor.role === 'tenant'
    ? db.tenants.find((tenant) => tenant.id === actor.id && tenant.landlordId === landlord.id)
    : undefined;
  const caretakerPropertyIds = actor.role === 'caretaker' ? actor.propertyIds || [] : [];
  const coOwnerPropertyIds = actor.role === 'co_owner' ? actor.propertyIds || [] : [];
  const landlordProperties = db.properties
    .filter((property) => property.landlordId === landlord.id)
    .map((property) => ({
      ...property,
      coOwners: (property.coOwnerIds || [])
        .map((id) => db.coOwners.find((coOwner) => coOwner.id === id && coOwner.landlordId === landlord.id))
        .filter((coOwner): coOwner is CoOwner => Boolean(coOwner))
        .map(sanitizeCoOwner),
      units: property.units.map((unit) => normalizeUnit(unit)),
      documents: sanitizeDocuments(property.documents)
    }));
  const properties = actor.role === 'caretaker'
    ? landlordProperties.filter((property) => caretakerPropertyIds.includes(property.id))
    : actor.role === 'co_owner'
      ? landlordProperties.filter((property) => coOwnerPropertyIds.includes(property.id))
    : actor.role === 'tenant' && tenantScope
      ? landlordProperties.filter((property) => property.id === tenantScope.propertyId).map((property) => ({
          ...property,
          units: property.units.filter((unit) => unit.id === tenantScope.unitId)
        }))
      : landlordProperties;
  const propertyIds = properties.map((property) => property.id);
  const tenants = db.tenants
    .filter((tenant) => tenant.landlordId === landlord.id && propertyIds.includes(tenant.propertyId))
    .filter((tenant) => actor.role !== 'tenant' || tenant.id === actor.id)
    .map((tenant) => ({
      ...tenant,
      status: tenant.status || 'active' as const,
      waterBalance: Number(tenant.waterBalance || 0),
      garbageBalance: Number(tenant.garbageBalance || 0),
      depositAmount: Number(tenant.depositAmount || 0),
      depositBalance: Number(tenant.depositBalance ?? tenant.depositAmount ?? 0),
      documents: sanitizeDocuments(tenant.documents)
    }));
  const tenantIds = tenants.map((tenant) => tenant.id);
  const payments = db.payments
    .filter((payment) => payment.landlordId === landlord.id && tenantIds.includes(payment.tenantId))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const waterBills = db.waterBills
    .filter((bill) => bill.landlordId === landlord.id && tenantIds.includes(bill.tenantId))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const garbageBills = db.garbageBills
    .filter((bill) => bill.landlordId === landlord.id && tenantIds.includes(bill.tenantId))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const waterMeterReadings = db.waterMeterReadings
    .filter((reading) => reading.landlordId === landlord.id && tenantIds.includes(reading.tenantId))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const maintenanceIssues = db.maintenanceIssues
    .filter((issue) => issue.landlordId === landlord.id && propertyIds.includes(issue.propertyId))
    .filter((issue) => actor.role !== 'tenant' || !issue.tenantId || issue.tenantId === actor.id)
    .map((issue) => ({ ...issue, documents: sanitizeDocuments(issue.documents) }))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const notices = db.notices
    .filter((notice) => notice.landlordId === landlord.id
      && (actor.role === 'co_owner'
        ? Boolean(notice.propertyId && propertyIds.includes(notice.propertyId))
        : (!notice.propertyId || propertyIds.includes(notice.propertyId)))
      && (actor.role !== 'tenant' || !notice.targetTenantIds?.length || notice.targetTenantIds.includes(actor.id)))
    .map((notice) => ({
      ...notice,
      read: actor.role === 'tenant' ? Boolean(notice.readByTenantIds?.includes(actor.id)) : undefined
    }))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const scopedCaretakers = db.caretakers.filter((caretaker) => {
    if (caretaker.landlordId !== landlord.id) return false;
    if (actor.role === 'landlord') return true;
    if (actor.role === 'caretaker') return caretaker.id === actor.id;
    return getCaretakerPropertyIds(caretaker).some((id) => propertyIds.includes(id));
  });
  const caretakers = scopedCaretakers.map((caretaker) => {
    if (actor.role !== 'co_owner') return caretaker;
    const scopedPropertyIds = getCaretakerPropertyIds(caretaker).filter((id) => propertyIds.includes(id));
    return { ...caretaker, propertyId: scopedPropertyIds[0], propertyIds: scopedPropertyIds };
  });
  const completedPayments = payments.filter((payment) => (payment.status || 'completed') === 'completed');
  const totalUnits = properties.reduce((sum, property) => sum + property.units.length, 0);
  const occupiedUnits = properties.reduce((sum, property) => sum + property.units.filter((unit) => unit.occupied).length, 0);
  const currentMonth = new Date().toISOString().slice(0, 7);
  const previousMonthDate = new Date();
  previousMonthDate.setMonth(previousMonthDate.getMonth() - 1);
  const previousMonth = previousMonthDate.toISOString().slice(0, 7);

  const workspace = {
    currentUser: actor.role === 'tenant' && tenantScope
      ? {
        ...actor,
        agreementUploadDueAt: tenantScope.agreementUploadDueAt,
        agreementUploaded: tenantHasCurrentAgreement(tenantScope),
        agreementUploadRequired: tenantAgreementUploadIsRequired(tenantScope),
        identityVerificationStatus: tenantScope.identityVerificationStatus
      }
      : actor,
    landlord: sanitizeLandlord(landlord, access),
    subscriptionPricing: actor.role === 'tenant' ? undefined : subscriptionPricing,
    access,
    summary: {
      properties: properties.length,
      units: totalUnits,
      occupiedUnits,
      occupancyRate: totalUnits ? Math.round((occupiedUnits / totalUnits) * 100) : 0,
      tenants: tenants.filter((tenant) => tenant.status !== 'vacated').length,
      caretakers: caretakers.length,
      totalIncome: completedPayments.reduce((sum, payment) => sum + payment.amount, 0),
      monthlyCollection: completedPayments.filter((payment) => payment.createdAt.startsWith(currentMonth)).reduce((sum, payment) => sum + payment.amount, 0),
      arrears: tenants.filter((tenant) => tenant.status !== 'vacated').reduce((sum, tenant) =>
        sum + Math.max(0, Number(tenant.balance || 0))
          + Math.max(0, Number(tenant.depositBalance || 0))
          + Math.max(0, Number(tenant.agreementFeeBalance || 0))
          + Math.max(0, Number(tenant.waterBalance || 0))
          + Math.max(0, Number(tenant.garbageBalance || 0)), 0),
      rentOutstanding: tenants.filter((tenant) => tenant.status !== 'vacated').reduce((sum, tenant) => sum + Math.max(Number(tenant.balance || 0), 0), 0),
      waterOutstanding: tenants.filter((tenant) => tenant.status !== 'vacated').reduce((sum, tenant) => sum + Math.max(tenant.waterBalance || 0, 0), 0),
      garbageOutstanding: tenants.filter((tenant) => tenant.status !== 'vacated').reduce((sum, tenant) => sum + Math.max(tenant.garbageBalance || 0, 0), 0),
      openMaintenance: maintenanceIssues.filter((issue) => issue.status !== 'resolved').length,
      depositsHeld: tenants.filter((tenant) => tenant.status !== 'vacated').reduce((sum, tenant) => sum + Number(tenant.depositBalance || 0), 0)
    },
    properties,
    tenants: tenants.map((tenant) => ({
      ...sanitizeTenant(tenant as Tenant),
      unsettledRentMonths: getUnsettledRentMonths(tenant as Tenant, payments)
    })),
    caretakers: caretakers.map(sanitizeCaretaker),
    payments,
    ledgerEntries: (db.ledgerEntries || []).filter((entry) => entry.landlordId === landlord.id && tenantIds.includes(entry.tenantId)).sort((a, b) => b.occurredAt.localeCompare(a.occurredAt)),
    tenantInvoices: (db.tenantInvoices || []).filter((invoice) => invoice.landlordId === landlord.id && tenantIds.includes(invoice.tenantId)).sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
    waterBills,
    garbageBills,
    waterMeterReadings,
    maintenanceIssues,
    notices,
    auditLogs: actor.role === 'landlord'
      ? db.auditLogs.filter((event) => event.landlordId === landlord.id).sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 100)
      : [],
    subscriptionPayments: actor.role === 'landlord'
      ? db.subscriptionPayments.filter((payment) => payment.landlordId === landlord.id).sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      : [],
    plans: subscriptionPlansFor(subscriptionPricing),
    paymentMethods: {
      mpesa: Boolean(landlord.mpesaConfig?.enabled || process.env.MPESA_MODE === 'simulation'),
      card: Boolean(landlord.cardPaymentConfig?.enabled)
    },
    paymentProvider: {
      mode: process.env.MPESA_MODE || 'simulation',
      configured: Boolean(process.env.MPESA_CONSUMER_KEY && process.env.MPESA_CONSUMER_SECRET && process.env.MPESA_PASSKEY),
      currency: 'KES'
    },
    ...(['landlord', 'co_owner', 'caretaker'].includes(actor.role) ? {
      subscriptionPayment: {
        accountNumber: landlord.username || landlord.id,
        ...platformMpesaPaymentInfo(),
        lastMonthRentCollected: completedPayments
          .filter((payment) => payment.category === 'rent' && payment.createdAt.startsWith(previousMonth))
          .reduce((sum, payment) => sum + payment.amount, 0)
      }
    } : {})
  };

  if (!isWorkspaceLocked(access)) return workspace;

  return {
    ...workspace,
    summary: {
      properties: 0,
      units: 0,
      occupiedUnits: 0,
      occupancyRate: 0,
      tenants: 0,
      caretakers: 0,
      totalIncome: 0,
      monthlyCollection: 0,
      arrears: 0,
      waterOutstanding: 0,
      garbageOutstanding: 0,
      openMaintenance: 0,
      depositsHeld: 0
    },
    properties: [],
    tenants: [],
    caretakers: [],
    payments: [],
    ledgerEntries: [],
    tenantInvoices: [],
    waterBills: [],
    garbageBills: [],
    waterMeterReadings: [],
    maintenanceIssues: [],
    notices: [],
    auditLogs: [],
    subscriptionPayments: []
  };
}

export function buildPlatformWorkspace(db: DatabaseShape, actor: { id: string; name: string; role: 'super_admin'; landlordId: 'platform' }) {
      const activeLandlords = db.landlords.filter((landlord) => landlord.accountStatus !== 'deactivated' && landlord.accountStatus !== 'archived');
      const activeTenants = db.tenants.filter((tenant) => tenant.status !== 'vacated');
      const completedPayments = db.payments.filter((payment) => (payment.status || 'completed') === 'completed');
      const units = db.properties.reduce((sum, property) => sum + property.units.length, 0);
      const occupiedUnits = db.properties.reduce((sum, property) => sum + property.units.filter((unit) => unit.occupied).length, 0);
      const monthlyExpectedIncome = db.landlords.reduce((sum, landlord) => {
        if (landlord.subscriptionStatus === 'trial' || landlord.plan === 'free-trial') return sum;
        const properties = db.properties.filter((property) => property.landlordId === landlord.id);
        const pricing = calculateSubscriptionPricing(properties);
        return sum + (pricing.total || 0);
      }, 0);
      return {
        currentUser: actor,
        platform: {
          name: 'Nyumbara Platform',
          access: { status: 'active' as const, locked: false, daysLeft: 0, prompt: 'Platform administration' }
        },
        summary: {
          landlords: db.landlords.length,
          activeLandlords: activeLandlords.length,
          tenants: activeTenants.length,
          properties: db.properties.length,
          units,
          occupiedUnits,
          vacantUnits: Math.max(0, units - occupiedUnits),
          occupancyRate: units ? Math.round((occupiedUnits / units) * 100) : 0,
          collections: completedPayments.reduce((sum, payment) => sum + payment.amount, 0),
          subscriptions: db.subscriptionPayments.filter((payment) => payment.status === 'completed').reduce((sum, payment) => sum + payment.amount, 0),
          monthlyExpectedIncome,
          openMaintenance: db.maintenanceIssues.filter((issue) => issue.status !== 'resolved').length
        },
        landlords: db.landlords.map((landlord) => {
          const properties = db.properties.filter((property) => property.landlordId === landlord.id);
          const pricing = calculateSubscriptionPricing(properties);
          return {
            id: landlord.id,
            name: landlord.name,
            email: landlord.email,
            username: landlord.username,
            plan: landlord.plan,
            subscriptionStatus: landlord.subscriptionStatus,
            accountStatus: landlord.accountStatus || 'active',
            createdAt: landlord.createdAt,
            properties: properties.length,
            tenants: activeTenants.filter((tenant) => tenant.landlordId === landlord.id).length,
            units: properties.reduce((sum, property) => sum + property.units.length, 0),
            subscriptionPricing: {
              properties: pricing.properties,
              subtotal: pricing.subtotal,
              discountPercent: pricing.discountPercent,
              discountAmount: pricing.discountAmount,
              total: pricing.total,
              requiresEnterpriseQuote: pricing.requiresEnterpriseQuote
            }
          };
        }),
        subscriptionPayments: db.subscriptionPayments.map((payment) => ({
          id: payment.id,
          landlordId: payment.landlordId,
          plan: payment.plan,
          amount: payment.amount,
          status: payment.status,
          createdAt: payment.createdAt
        })),
        notifications: (db.platformNotifications || []).slice().sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 50).map((notification) => ({
          id: notification.id,
          type: notification.type,
          title: notification.title,
          message: notification.message,
          landlordName: notification.landlordName,
          landlordEmail: notification.landlordEmail,
          propertyName: notification.propertyName,
          unitCount: notification.unitCount,
          emailStatus: notification.emailStatus,
          createdAt: notification.createdAt
        })),
        recentActivity: db.auditLogs.slice().sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 20).map((event) => ({
          id: event.id,
          actorName: event.actorName,
          actorRole: event.actorRole,
          action: event.action,
          entityType: event.entityType,
          details: event.details,
          createdAt: event.createdAt
        }))
      };
}

export function sendWorkspace(res: Response, context: WorkspaceContext, message: string, status = 200, persist = true) {
  if (persist) writeDb(context.db);
  res.status(status).json({ message, workspace: buildWorkspace(context.db, context.landlord, context.actor) });
}

export function sendCurrentWorkspace(req: AuthenticatedRequest, res: Response) {
  const context = getWorkspaceContext(req, res);
  if (!context) return;
  res.json(buildWorkspace(context.db, context.landlord, context.actor));
}
