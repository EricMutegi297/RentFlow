import { Router } from 'express';
import { z } from 'zod';
import crypto from 'crypto';
import { AuthenticatedRequest, clearLoginOtpChallenge, hashInvitationToken, hashPassword } from '../middleware/security';
import { createId, Tenant } from '../models/store';
import {
  ensureUnlocked,
  getWorkspaceContext,
  recordAudit,
  requirePropertyAccess,
  requireRole,
  sendWorkspace
} from '../services/domain/workspace';
import { email, nonEmpty, optionalMoney, validationMessage } from '../services/domain/validation';
import { sendTenantInvitation } from '../services/integrations/email';

const router = Router({ mergeParams: true });
const tenantSchema = z.object({
  propertyId: nonEmpty,
  unitId: nonEmpty,
  fullName: nonEmpty,
  firstName: nonEmpty.optional(),
  lastName: nonEmpty.optional(),
  username: z.string().trim().min(3).regex(/^[a-zA-Z0-9_.-]+$/).optional(),
  idNumber: z.string().trim().optional().default(''),
  phone: nonEmpty,
  email: z.union([email, z.literal('')]).optional().default(''),
  password: z.string().optional(),
  rentDueDate: z.coerce.number().int().min(1).max(28).transform(String).optional().default('5'),
  leaseStart: z.string().optional().default(() => new Date().toISOString().slice(0, 10)),
  leaseEnd: z.string().optional().default(''),
  monthlyRent: z.coerce.number().positive('Monthly rent must be greater than zero.'),
  depositAmount: optionalMoney.default(0),
  leaseDocumentUrl: z.union([z.string().url(), z.literal('')]).optional().default('')
}).superRefine((value, ctx) => {
  if (!value.firstName) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['firstName'], message: 'First name is required.' });
  if (!value.lastName) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['lastName'], message: 'Last name is required.' });
  if (!value.username) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['username'], message: 'Username is required.' });
});

function emailInUse(context: NonNullable<ReturnType<typeof getWorkspaceContext>>, value: string, exceptId?: string) {
  if (!value) return false;
  return [...context.db.landlords, ...context.db.coOwners, ...context.db.caretakers, ...context.db.tenants]
    .some((item) => item.id !== exceptId && item.email && item.email.toLowerCase() === value.toLowerCase());
}

function findUnit(context: NonNullable<ReturnType<typeof getWorkspaceContext>>, propertyId: string, unitId: string) {
  const property = context.db.properties.find((item) => item.id === propertyId && item.landlordId === context.landlord.id);
  return { property, unit: property?.units.find((item) => item.id === unitId) };
}

router.post('/tenants', async (req: AuthenticatedRequest, res) => {
  const context = getWorkspaceContext(req, res);
  if (!context || !ensureUnlocked(context, res) || !requireRole(context, res, ['landlord', 'co_owner', 'caretaker'])) return;
  const parsed = tenantSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ message: validationMessage(parsed.error) });
    return;
  }
  if (!requirePropertyAccess(context, res, parsed.data.propertyId)) return;
  const { property, unit } = findUnit(context, parsed.data.propertyId, parsed.data.unitId);
  if (!property || !unit) {
    res.status(404).json({ message: 'Selected property or unit was not found.' });
    return;
  }
  if (unit.occupied || context.db.tenants.some((tenant) => tenant.unitId === unit.id && tenant.status !== 'vacated')) {
    res.status(409).json({ message: 'That unit is already occupied.' });
    return;
  }
  if (emailInUse(context, parsed.data.email)) {
    res.status(409).json({ message: 'That email is already used by another account.' });
    return;
  }
  if (!parsed.data.email) {
    res.status(400).json({ message: 'Tenant email is required so the password setup link can be delivered.' });
    return;
  }
  if (parsed.data.username && [...context.db.landlords, ...context.db.coOwners, ...context.db.caretakers, ...context.db.tenants].some((item) => item.username?.toLowerCase() === parsed.data.username!.toLowerCase())) {
    res.status(409).json({ message: 'That username is already used by another account.' });
    return;
  }
  const tenant: Tenant = {
    id: createId('tenant'),
    landlordId: context.landlord.id,
    propertyId: property.id,
    unitId: unit.id,
    fullName: parsed.data.fullName,
    firstName: parsed.data.firstName,
    lastName: parsed.data.lastName,
    username: parsed.data.username,
    idNumber: parsed.data.idNumber,
    phone: parsed.data.phone,
    email: parsed.data.email,
    password: undefined,
    role: 'tenant',
    rentDueDate: parsed.data.rentDueDate,
    leaseStart: new Date().toISOString().slice(0, 10),
    leaseEnd: parsed.data.leaseEnd,
    leaseDocumentUrl: parsed.data.leaseDocumentUrl,
    monthlyRent: parsed.data.monthlyRent,
    balance: parsed.data.monthlyRent,
    waterBalance: 0,
    waterFirstBillingExempt: true,
    garbageBalance: 0,
    depositAmount: parsed.data.depositAmount,
    depositBalance: parsed.data.depositAmount,
    agreementFeeAmount: Number(property.agreementFee || 0),
    agreementFeeBalance: Number(property.agreementFee || 0),
    agreementUploadDueAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString(),
    status: 'active',
    accountActive: true,
    profileComplete: false,
    createdByRole: context.actor.role,
    createdAt: new Date().toISOString()
  };
  const invitationToken = crypto.randomBytes(32).toString('hex');
  tenant.invitationTokenHash = hashInvitationToken(invitationToken);
  tenant.invitationExpiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
  unit.occupied = true;
  unit.tenantId = tenant.id;
  unit.monthlyRent = tenant.monthlyRent;
  context.db.tenants.push(tenant);
  if (tenant.agreementFeeBalance) {
    context.db.ledgerEntries ||= [];
    const now = new Date().toISOString();
    context.db.ledgerEntries.push({
      id: createId('ledger'),
      landlordId: context.landlord.id,
      tenantId: tenant.id,
      type: 'charge',
      category: 'agreement',
      description: 'One-time tenancy agreement fee',
      debit: tenant.agreementFeeBalance,
      credit: 0,
      occurredAt: now,
      createdAt: now
    });
  }
  recordAudit(context.db, context.actor, 'created', 'tenant', tenant.id, `${tenant.fullName} / ${property.name} ${unit.name}`);
  const delivery = await sendTenantInvitation({ email: tenant.email, name: tenant.fullName, token: invitationToken });
  sendWorkspace(res, context, delivery.delivered ? 'Tenant registered. A password setup link was sent by email.' : `Tenant registered. Use this local setup link: ${delivery.url}`, 201);
});

router.put('/tenants/:tenantId/profile', async (req: AuthenticatedRequest, res) => {
  const context = getWorkspaceContext(req, res);
  if (!context || !requireRole(context, res, ['tenant']) || context.actor.id !== req.params.tenantId) return;
  const parsed = z.object({
    idDocumentUrl: z.string().min(1, 'Attach a copy of your ID.'),
    nextOfKinFirstName: nonEmpty,
    nextOfKinLastName: nonEmpty,
    nextOfKinPhone: nonEmpty,
    nextOfKinIdNumber: nonEmpty,
    nextOfKinRelationship: z.enum(['Parent/Guardian', 'Child', 'Spouse'], {
      message: 'Select Parent/Guardian, Child, or Spouse.'
    })
  }).safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ message: validationMessage(parsed.error) });
    return;
  }
  const tenant = context.db.tenants.find((item) => item.id === context.actor.id);
  if (!tenant) {
    res.status(404).json({ message: 'Tenant account not found.' });
    return;
  }
  Object.assign(tenant, parsed.data, { profileComplete: true });
  context.actor.profileComplete = true;
  recordAudit(context.db, context.actor, 'completed', 'tenant-profile', tenant.id);
  sendWorkspace(res, context, 'Profile updated successfully.');
});

router.post('/tenants/:tenantId/transfer', (req: AuthenticatedRequest, res) => {
  const context = getWorkspaceContext(req, res);
  if (!context || !ensureUnlocked(context, res) || !requireRole(context, res, ['landlord', 'co_owner'])) return;
  const parsed = z.object({ propertyId: nonEmpty, unitId: nonEmpty }).safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ message: validationMessage(parsed.error) });
    return;
  }
  const tenant = context.db.tenants.find((item) => item.id === req.params.tenantId && item.landlordId === context.landlord.id);
  if (!tenant) {
    res.status(404).json({ message: 'Tenant not found.' });
    return;
  }
  if (!requirePropertyAccess(context, res, tenant.propertyId)) return;
  if (!requirePropertyAccess(context, res, parsed.data.propertyId)) return;
  const destination = findUnit(context, parsed.data.propertyId, parsed.data.unitId);
  if (!destination.property || !destination.unit) {
    res.status(404).json({ message: 'Destination property or unit was not found.' });
    return;
  }
  if (destination.unit.occupied || context.db.tenants.some((item) => item.id !== tenant.id && item.unitId === destination.unit!.id && item.status !== 'vacated')) {
    res.status(409).json({ message: 'The destination unit is already occupied.' });
    return;
  }
  const previous = findUnit(context, tenant.propertyId, tenant.unitId).unit;
  if (previous) {
    previous.occupied = false;
    previous.tenantId = undefined;
  }
  destination.unit.occupied = true;
  destination.unit.tenantId = tenant.id;
  tenant.propertyId = destination.property.id;
  tenant.unitId = destination.unit.id;
  tenant.monthlyRent = destination.unit.monthlyRent;
  tenant.agreementFeeAmount = Number(destination.property.agreementFee || 0);
  tenant.agreementFeeBalance = Number(tenant.agreementFeeBalance || 0) + tenant.agreementFeeAmount;
  tenant.agreementUploadDueAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
  tenant.agreementDocumentId = undefined;
  tenant.leaseDocumentUrl = undefined;
  if (tenant.agreementFeeAmount > 0) {
    context.db.ledgerEntries ||= [];
    const now = new Date().toISOString();
    context.db.ledgerEntries.push({
      id: createId('ledger'),
      landlordId: context.landlord.id,
      tenantId: tenant.id,
      type: 'charge',
      category: 'agreement',
      description: 'One-time tenancy agreement fee',
      debit: tenant.agreementFeeAmount,
      credit: 0,
      occurredAt: now,
      createdAt: now
    });
  }
  recordAudit(context.db, context.actor, 'transferred', 'tenant', tenant.id, `${tenant.fullName} to ${destination.property.name} / ${destination.unit.name}`);
  sendWorkspace(res, context, 'Tenant transferred successfully. Access is now limited to the new property.');
});

router.post('/tenants/:tenantId/account', (req: AuthenticatedRequest, res) => {
  const context = getWorkspaceContext(req, res);
  if (!context || !ensureUnlocked(context, res) || !requireRole(context, res, ['landlord', 'co_owner'])) return;
  const parsed = z.object({ active: z.boolean() }).safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ message: validationMessage(parsed.error) });
    return;
  }
  const tenant = context.db.tenants.find((item) => item.id === req.params.tenantId && item.landlordId === context.landlord.id);
  if (!tenant) {
    res.status(404).json({ message: 'Tenant not found.' });
    return;
  }
  if (!requirePropertyAccess(context, res, tenant.propertyId)) return;
  if (!parsed.data.active) clearLoginOtpChallenge(tenant);
  tenant.accountActive = parsed.data.active;
  recordAudit(context.db, context.actor, parsed.data.active ? 'activated' : 'deactivated', 'tenant-account', tenant.id, tenant.fullName);
  sendWorkspace(res, context, parsed.data.active ? 'Tenant account activated.' : 'Tenant account deactivated.');
});

router.put('/tenants/:tenantId', async (req: AuthenticatedRequest, res) => {
  const context = getWorkspaceContext(req, res);
  if (!context || !ensureUnlocked(context, res) || !requireRole(context, res, ['landlord', 'co_owner', 'caretaker'])) return;
  const tenant = context.db.tenants.find((item) => item.id === req.params.tenantId && item.landlordId === context.landlord.id);
  if (!tenant) {
    res.status(404).json({ message: 'Tenant not found.' });
    return;
  }
  if (!requirePropertyAccess(context, res, tenant.propertyId)) return;
  const parsed = tenantSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ message: validationMessage(parsed.error) });
    return;
  }
  if (!requirePropertyAccess(context, res, parsed.data.propertyId)) return;
  if (emailInUse(context, parsed.data.email, tenant.id)) {
    res.status(409).json({ message: 'That email is already used by another account.' });
    return;
  }
  const { property, unit } = findUnit(context, parsed.data.propertyId, parsed.data.unitId);
  if (!property || !unit) {
    res.status(404).json({ message: 'Selected property or unit was not found.' });
    return;
  }
  const isMoving = tenant.unitId !== unit.id;
  if (isMoving && (unit.occupied || context.db.tenants.some((item) => item.id !== tenant.id && item.unitId === unit.id && item.status !== 'vacated'))) {
    res.status(409).json({ message: 'The destination unit is already occupied.' });
    return;
  }
  if (isMoving) {
    const previous = findUnit(context, tenant.propertyId, tenant.unitId).unit;
    if (previous) {
      previous.occupied = false;
      previous.tenantId = undefined;
    }
    unit.occupied = true;
    unit.tenantId = tenant.id;
    tenant.agreementFeeAmount = Number(property.agreementFee || 0);
    tenant.agreementFeeBalance = Number(tenant.agreementFeeBalance || 0) + tenant.agreementFeeAmount;
    tenant.agreementUploadDueAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
    tenant.agreementDocumentId = undefined;
    tenant.leaseDocumentUrl = undefined;
    if (tenant.agreementFeeAmount > 0) {
      context.db.ledgerEntries ||= [];
      const now = new Date().toISOString();
      context.db.ledgerEntries.push({
        id: createId('ledger'),
        landlordId: context.landlord.id,
        tenantId: tenant.id,
        type: 'charge',
        category: 'agreement',
        description: 'One-time tenancy agreement fee',
        debit: tenant.agreementFeeAmount,
        credit: 0,
        occurredAt: now,
        createdAt: now
      });
    }
  }
  if (tenant.email.toLowerCase() !== parsed.data.email.toLowerCase() || Boolean(parsed.data.password)) clearLoginOtpChallenge(tenant);
  const previousDeposit = Number(tenant.depositAmount || 0);
  Object.assign(tenant, {
    propertyId: property.id,
    unitId: unit.id,
    fullName: parsed.data.fullName,
    idNumber: parsed.data.idNumber,
    phone: parsed.data.phone,
    email: parsed.data.email,
    rentDueDate: parsed.data.rentDueDate,
    leaseStart: parsed.data.leaseStart,
    leaseEnd: parsed.data.leaseEnd,
    leaseDocumentUrl: parsed.data.leaseDocumentUrl,
    monthlyRent: parsed.data.monthlyRent,
    depositAmount: parsed.data.depositAmount,
    depositBalance: Number(tenant.depositBalance || 0) + (parsed.data.depositAmount - previousDeposit)
  });
  unit.monthlyRent = tenant.monthlyRent;
  if (parsed.data.password) {
    if (parsed.data.password.length < 8) {
      res.status(400).json({ message: 'New password must contain at least 8 characters.' });
      return;
    }
    tenant.password = await hashPassword(parsed.data.password);
  }
  recordAudit(context.db, context.actor, isMoving ? 'moved' : 'updated', 'tenant', tenant.id, tenant.fullName);
  sendWorkspace(res, context, isMoving ? 'Tenant moved and lease updated.' : 'Tenant updated successfully.');
});

router.post('/tenants/:tenantId/vacate', (req: AuthenticatedRequest, res) => {
  const context = getWorkspaceContext(req, res);
  if (!context || !ensureUnlocked(context, res) || !requireRole(context, res, ['landlord', 'co_owner', 'caretaker'])) return;
  const tenant = context.db.tenants.find((item) => item.id === req.params.tenantId && item.landlordId === context.landlord.id);
  if (!tenant) {
    res.status(404).json({ message: 'Tenant not found.' });
    return;
  }
  if (!requirePropertyAccess(context, res, tenant.propertyId)) return;
  if (tenant.status === 'vacated') {
    res.status(409).json({ message: 'This tenant has already moved out.' });
    return;
  }
  const refund = Math.max(0, Number(req.body.depositRefund || 0));
  if (refund > Number(tenant.depositBalance || 0)) {
    res.status(400).json({ message: 'Deposit refund cannot exceed the deposit balance.' });
    return;
  }
  const unit = findUnit(context, tenant.propertyId, tenant.unitId).unit;
  if (unit) {
    unit.occupied = false;
    unit.tenantId = undefined;
  }
  tenant.status = 'vacated';
  tenant.vacatedAt = new Date().toISOString();
  tenant.depositBalance = Number(tenant.depositBalance || 0) - refund;
  recordAudit(context.db, context.actor, 'vacated', 'tenant', tenant.id, `${tenant.fullName}; deposit refund KES ${refund}`);
  sendWorkspace(res, context, 'Move-out completed and the unit is now vacant.');
});

export default router;
