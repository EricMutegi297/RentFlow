import { Router } from 'express';
import { z } from 'zod';
import crypto from 'crypto';
import { AuthenticatedRequest, clearLoginOtpChallenge, hashInvitationToken, hashPassword } from '../middleware/security';
import { createId, Tenant, writeDb, writeDbAndWait } from '../models/store';
import {
  buildWorkspace,
  canManageProperty,
  ensureUnlocked,
  getWorkspaceContext,
  recordAudit,
  requirePropertyAccess,
  requireRole,
  sendWorkspace
} from '../services/domain/workspace';
import { email, nonEmpty, optionalMoney, validationMessage } from '../services/domain/validation';
import { sendTenantInvitation } from '../services/integrations/email';
import { calculateRentChargeForMonth, createTenantInvoice } from '../services/domain/finance';

const router = Router({ mergeParams: true });

function isValidDateOnly(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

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
  leaseStart: z.string().refine(isValidDateOnly, 'Lease start must be a valid date in YYYY-MM-DD format.').optional().default(() => new Date().toISOString().slice(0, 10)),
  leaseEnd: z.preprocess(
    (value) => value === undefined ? '' : value,
    z.string().trim().min(1, 'Lease end date is required.')
      .refine(isValidDateOnly, 'Lease end must be a valid date in YYYY-MM-DD format.')
  ),
  monthlyRent: z.coerce.number().positive('Monthly rent must be greater than zero.'),
  depositAmount: optionalMoney.default(0),
  leaseDocumentUrl: z.union([z.string().url(), z.literal('')]).optional().default('')
}).superRefine((value, ctx) => {
  if (!value.firstName) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['firstName'], message: 'First name is required.' });
  if (!value.lastName) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['lastName'], message: 'Last name is required.' });
  if (!value.username) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['username'], message: 'Username is required.' });
  if (isValidDateOnly(value.leaseStart) && isValidDateOnly(value.leaseEnd) && value.leaseEnd <= value.leaseStart) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['leaseEnd'], message: 'Lease end date must be after the lease start date.' });
  }
});

function emailInUse(context: NonNullable<ReturnType<typeof getWorkspaceContext>>, value: string, exceptId?: string) {
  if (!value) return false;
  return [...context.db.superAdmins, ...context.db.landlords, ...context.db.coOwners, ...context.db.caretakers, ...context.db.tenants]
    .some((item) => item.id !== exceptId && item.email && item.email.toLowerCase() === value.toLowerCase());
}

function findUnit(context: NonNullable<ReturnType<typeof getWorkspaceContext>>, propertyId: string, unitId: string) {
  const property = context.db.properties.find((item) => item.id === propertyId && item.landlordId === context.landlord.id);
  return { property, unit: property?.units.find((item) => item.id === unitId) };
}

function usernameInUse(context: NonNullable<ReturnType<typeof getWorkspaceContext>>, value: string) {
  return [...context.db.superAdmins, ...context.db.landlords, ...context.db.coOwners, ...context.db.caretakers, ...context.db.tenants]
    .some((item) => item.username?.toLowerCase() === value.toLowerCase());
}

function createTenantRecord(
  context: NonNullable<ReturnType<typeof getWorkspaceContext>>,
  data: z.infer<typeof tenantSchema>,
  property: NonNullable<ReturnType<typeof findUnit>['property']>,
  unit: NonNullable<ReturnType<typeof findUnit>['unit']>
) {
  const tenant: Tenant = {
    id: createId('tenant'),
    landlordId: context.landlord.id,
    propertyId: property.id,
    unitId: unit.id,
    fullName: data.fullName,
    firstName: data.firstName,
    lastName: data.lastName,
    username: data.username,
    idNumber: data.idNumber,
    phone: data.phone,
    email: data.email,
    password: undefined,
    role: 'tenant',
    rentDueDate: data.rentDueDate,
    leaseStart: data.leaseStart,
    leaseEnd: data.leaseEnd,
    leaseDocumentUrl: data.leaseDocumentUrl,
    monthlyRent: data.monthlyRent,
    balance: 0,
    waterBalance: 0,
    waterFirstBillingExempt: true,
    garbageBalance: 0,
    depositAmount: data.depositAmount,
    depositBalance: data.depositAmount,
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
  tenant.balance = calculateRentChargeForMonth(tenant, tenant.leaseStart.slice(0, 7));
  unit.occupied = true;
  unit.tenantId = tenant.id;
  unit.monthlyRent = tenant.monthlyRent;
  context.db.tenants.push(tenant);
  createTenantInvoice(context.db, {
    landlordId: context.landlord.id,
    tenantId: tenant.id,
    month: tenant.leaseStart.slice(0, 7),
    dueDate: tenant.leaseStart,
    updatedByRole: context.actor.role,
    updatedByName: context.actor.name
  });
  recordAudit(context.db, context.actor, 'created', 'tenant', tenant.id, `${tenant.fullName} / ${property.name} ${unit.name}`);
  return { tenant, invitationToken };
}

function recordValue(row: Record<string, unknown>, ...keys: string[]) {
  for (const key of keys) {
    const value = row[key];
    if (typeof value === 'string' && value.trim()) return value.trim();
    if (typeof value === 'number') return String(value);
  }
  return '';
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
  if (parsed.data.username && usernameInUse(context, parsed.data.username)) {
    res.status(409).json({ message: 'That username is already used by another account.' });
    return;
  }
  const { tenant, invitationToken } = createTenantRecord(context, parsed.data, property, unit);
  const delivery = await sendTenantInvitation({ email: tenant.email, name: tenant.fullName, token: invitationToken });
  sendWorkspace(res, context, delivery.delivered ? 'Tenant registered. A password setup link was sent by email.' : `Tenant registered. Use this local setup link: ${delivery.url}`, 201);
});

router.post('/tenants/import', async (req: AuthenticatedRequest, res) => {
  const context = getWorkspaceContext(req, res);
  if (!context || !ensureUnlocked(context, res) || !requireRole(context, res, ['landlord', 'caretaker'])) return;
  const parsedBatch = z.object({
    rows: z.array(z.unknown()).min(1, 'Select a CSV file with at least one tenant row.').max(100, 'Import at most 100 tenants at a time.')
  }).safeParse(req.body);
  if (!parsedBatch.success) {
    res.status(400).json({ message: validationMessage(parsedBatch.error) });
    return;
  }

  type ImportResult = {
    rowNumber: number;
    tenantName?: string;
    status: 'imported' | 'failed';
    message: string;
    invitationUrl?: string;
  };
  const results: ImportResult[] = [];
  const invitations: Array<{ resultIndex: number; tenant: Tenant; token: string }> = [];
  const landlordProperties = context.db.properties.filter((property) => property.landlordId === context.landlord.id);

  for (const [index, rawRow] of parsedBatch.data.rows.entries()) {
    if (!rawRow || typeof rawRow !== 'object' || Array.isArray(rawRow)) {
      results.push({ rowNumber: index + 2, status: 'failed', message: 'Row must contain CSV columns and values.' });
      continue;
    }
    const row = rawRow as Record<string, unknown>;
    const rowNumber = typeof row._rowNumber === 'number' ? row._rowNumber : index + 2;
    const propertyId = recordValue(row, 'propertyId');
    const propertyName = recordValue(row, 'propertyName', 'property');
    const matchingProperties = propertyId
      ? landlordProperties.filter((item) => item.id === propertyId)
      : landlordProperties.filter((item) => item.name.toLowerCase() === propertyName.toLowerCase());
    if (matchingProperties.length !== 1) {
      results.push({
        rowNumber,
        status: 'failed',
        message: matchingProperties.length === 0
          ? 'Property was not found. Use a valid propertyId or exact property name.'
          : 'Property name is ambiguous. Use propertyId from the CSV template.'
      });
      continue;
    }
    const property = matchingProperties[0];
    if (!canManageProperty(context.actor, property.id)) {
      results.push({ rowNumber, status: 'failed', message: 'You can only import tenants into your assigned properties.' });
      continue;
    }

    const unitId = recordValue(row, 'unitId');
    const unitName = recordValue(row, 'unitName', 'unit');
    const matchingUnits = unitId
      ? property.units.filter((item) => item.id === unitId)
      : property.units.filter((item) => item.name.toLowerCase() === unitName.toLowerCase());
    if (matchingUnits.length !== 1) {
      results.push({
        rowNumber,
        status: 'failed',
        message: matchingUnits.length === 0
          ? 'Unit was not found. Use a valid unitId or exact unit name.'
          : 'Unit name is ambiguous. Use unitId from the CSV template.'
      });
      continue;
    }
    const unit = matchingUnits[0];
    if (unit.occupied || context.db.tenants.some((tenant) => tenant.unitId === unit.id && tenant.status !== 'vacated')) {
      results.push({ rowNumber, status: 'failed', message: 'That unit is already occupied.' });
      continue;
    }

    const firstName = recordValue(row, 'firstName');
    const lastName = recordValue(row, 'lastName');
    const tenantData = tenantSchema.safeParse({
      ...row,
      propertyId: property.id,
      unitId: unit.id,
      firstName,
      lastName,
      fullName: recordValue(row, 'fullName') || `${firstName} ${lastName}`.trim(),
      rentDueDate: recordValue(row, 'rentDueDate') || '5',
      leaseStart: recordValue(row, 'leaseStart') || new Date().toISOString().slice(0, 10)
    });
    if (!tenantData.success) {
      results.push({ rowNumber, status: 'failed', tenantName: `${firstName} ${lastName}`.trim() || undefined, message: validationMessage(tenantData.error) });
      continue;
    }
    const data = tenantData.data;
    if (!data.email) {
      results.push({ rowNumber, status: 'failed', tenantName: data.fullName, message: 'Tenant email is required for password setup.' });
      continue;
    }
    if (!data.idNumber) {
      results.push({ rowNumber, status: 'failed', tenantName: data.fullName, message: 'Tenant ID number is required for import.' });
      continue;
    }
    if (emailInUse(context, data.email)) {
      results.push({ rowNumber, status: 'failed', tenantName: data.fullName, message: 'That email is already used by another account.' });
      continue;
    }
    if (usernameInUse(context, data.username || '')) {
      results.push({ rowNumber, status: 'failed', tenantName: data.fullName, message: 'That username is already used by another account.' });
      continue;
    }
    if (context.db.tenants.some((tenant) => tenant.landlordId === context.landlord.id && tenant.idNumber.toLowerCase() === data.idNumber.toLowerCase())) {
      results.push({ rowNumber, status: 'failed', tenantName: data.fullName, message: 'That tenant ID number is already registered for this landlord.' });
      continue;
    }

    const { tenant, invitationToken } = createTenantRecord(context, data, property, unit);
    results.push({ rowNumber, tenantName: tenant.fullName, status: 'imported', message: 'Tenant added; sending password setup invitation.' });
    invitations.push({ resultIndex: results.length - 1, tenant, token: invitationToken });
  }

  const importedCount = invitations.length;
  const failedCount = results.length - importedCount;
  if (importedCount > 0) await writeDbAndWait(context.db);
  for (let index = 0; index < invitations.length; index += 10) {
    await Promise.all(invitations.slice(index, index + 10).map(async ({ resultIndex, tenant, token }) => {
      try {
        const delivery = await sendTenantInvitation({ email: tenant.email, name: tenant.fullName, token });
        results[resultIndex] = {
          ...results[resultIndex],
          message: delivery.delivered ? 'Tenant added and password setup invitation emailed.' : 'Tenant added; invitation email is not configured.',
          ...(delivery.delivered ? {} : { invitationUrl: delivery.url })
        };
      } catch (error) {
        results[resultIndex] = {
          ...results[resultIndex],
          message: `Tenant added, but invitation email failed: ${error instanceof Error ? error.message : 'Email delivery failed.'}`
        };
      }
    }));
  }
  const message = importedCount
    ? `Imported ${importedCount} tenant${importedCount === 1 ? '' : 's'}. ${failedCount} row${failedCount === 1 ? '' : 's'} skipped.`
    : 'No tenants were imported. Review the row errors and try again.';
  res.json({ message, importedCount, failedCount, results, workspace: buildWorkspace(context.db, context.landlord, context.actor) });
});

router.put('/tenants/:tenantId/profile', async (req: AuthenticatedRequest, res) => {
  const context = getWorkspaceContext(req, res);
  if (!context || !requireRole(context, res, ['tenant']) || context.actor.id !== req.params.tenantId) return;
  const parsed = z.object({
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
  const uploadedIdentityDocument = tenant.documents?.some((document) =>
    document.id === tenant.identityVerificationDocumentId && document.category === 'tenant-id'
  );
  if (!uploadedIdentityDocument) {
    res.status(400).json({ message: 'Upload a clear image of your national ID card before completing your profile.' });
    return;
  }
  delete tenant.idDocumentUrl;
  tenant.identityVerificationStatus ||= 'pending_review';
  Object.assign(tenant, parsed.data, { profileComplete: true });
  context.actor.profileComplete = true;
  recordAudit(context.db, context.actor, 'completed', 'tenant-profile', tenant.id);
  sendWorkspace(res, context, 'Profile updated successfully.');
});

router.patch('/tenants/:tenantId/identity-review', (req: AuthenticatedRequest, res) => {
  const context = getWorkspaceContext(req, res);
  if (!context || !ensureUnlocked(context, res) || !requireRole(context, res, ['landlord', 'co_owner', 'caretaker'])) return;
  const parsed = z.object({ status: z.enum(['approved', 'rejected']) }).safeParse(req.body);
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
  const hasCurrentIdentityDocument = tenant.documents?.some((document) =>
    document.id === tenant.identityVerificationDocumentId && document.category === 'tenant-id'
  );
  if (!hasCurrentIdentityDocument || tenant.identityVerificationStatus !== 'pending_review') {
    res.status(409).json({ message: 'There is no pending ID document to review.' });
    return;
  }

  tenant.identityVerificationStatus = parsed.data.status;
  tenant.identityReviewedById = context.actor.id;
  tenant.identityReviewedAt = new Date().toISOString();
  if (parsed.data.status === 'rejected') tenant.profileComplete = false;
  recordAudit(
    context.db,
    context.actor,
    parsed.data.status === 'approved' ? 'verified' : 'rejected',
    'tenant-identity',
    tenant.id
  );
  sendWorkspace(
    res,
    context,
    parsed.data.status === 'approved'
      ? 'Tenant ID approved.'
      : 'Tenant ID rejected. The tenant must submit a clearer image.'
  );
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
