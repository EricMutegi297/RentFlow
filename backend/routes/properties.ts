import { Response, Router } from 'express';
import { z } from 'zod';
import crypto from 'crypto';
import { AuthenticatedRequest } from '../middleware/security';
import { CoOwner, createId } from '../models/store';
import { hashInvitationToken } from '../middleware/security';
import { sendCoOwnerInvitation } from '../services/integrations/email';
import { notifyPlatformAdmins } from '../services/domain/platform-notifications';
import {
  ensureUnlocked,
  getCaretakerPropertyIds,
  getWorkspaceContext,
  parseUnitsInput,
  recordAudit,
  requirePropertyAccess,
  requireRole,
  sendWorkspace,
  setCaretakerPropertyIds
} from '../services/domain/workspace';
import { nonEmpty, optionalMoney, validationMessage } from '../services/domain/validation';

const router = Router({ mergeParams: true });
export const propertySchema = z.object({
  name: nonEmpty,
  location: nonEmpty,
  waterRate: optionalMoney.default(500),
  agreementFee: optionalMoney.default(0),
  garbageFee: optionalMoney.default(0),
  units: z.union([z.string(), z.array(z.string())]).optional(),
  unitsCount: z.coerce.number().int().min(1, 'Enter at least one unit.').optional(),
  unitCount: z.coerce.number().int().min(1, 'Enter at least one unit.').optional()
}).transform((value) => {
  const legacyUnitCount = typeof value.units === 'string' && /^\d+$/.test(value.units.trim())
    ? Number(value.units.trim())
    : undefined;
  return {
    ...value,
    unitsCount: value.unitsCount ?? value.unitCount ?? legacyUnitCount
  };
}).refine((value) => value.unitsCount !== undefined, {
  message: 'Enter the number of units.'
});
const unitSchema = z.object({
  name: nonEmpty,
  monthlyRent: optionalMoney.default(0)
});
const bulkUnitChargeSchema = z.object({
  unitIds: z.array(z.string().min(1)).min(1, 'Select at least one unit.'),
  monthlyRent: optionalMoney
}).refine((value) => value.monthlyRent !== undefined, 'Provide a monthly rent to update.');

router.post('/properties', async (req: AuthenticatedRequest, res) => {
  const context = getWorkspaceContext(req, res);
  if (!context || !ensureUnlocked(context, res) || !requireRole(context, res, ['landlord'])) return;
  const parsed = propertySchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ message: validationMessage(parsed.error) });
    return;
  }

  const property = {
    id: createId('property'),
    landlordId: context.landlord.id,
    name: parsed.data.name,
    location: parsed.data.location,
    coOwnerIds: [],
    waterRate: parsed.data.waterRate,
    agreementFee: parsed.data.agreementFee,
    garbageFee: parsed.data.garbageFee,
    createdAt: new Date().toISOString(),
    units: parsed.data.unitsCount
      ? Array.from({ length: parsed.data.unitsCount }, (_, index) => ({
        id: createId('unit'),
        name: `Unit ${index + 1}`,
        occupied: false,
        monthlyRent: 0,
        waterRate: parsed.data.waterRate,
        garbageFee: parsed.data.garbageFee
      }))
      : parseUnitsInput(parsed.data.units).map((unit) => ({
        ...unit,
        waterRate: parsed.data.waterRate,
        garbageFee: parsed.data.garbageFee
      }))
  };
  context.db.properties.push(property);
  recordAudit(context.db, context.actor, 'created', 'property', property.id, property.name);
  await notifyPlatformAdmins(context.db, {
    type: 'property-created',
    landlord: { id: context.landlord.id, name: context.landlord.name, email: context.landlord.email },
    property: { id: property.id, name: property.name, unitCount: property.units.length }
  });
  sendWorkspace(res, context, 'Property created successfully.', 201);
});

router.put('/properties/:propertyId', (req: AuthenticatedRequest, res) => {
  const context = getWorkspaceContext(req, res);
  if (!context || !ensureUnlocked(context, res) || !requireRole(context, res, ['landlord', 'co_owner'])) return;
  if (!requirePropertyAccess(context, res, String(req.params.propertyId))) return;
  const parsed = z.object({
    name: nonEmpty,
    location: nonEmpty,
    waterRate: optionalMoney,
    agreementFee: optionalMoney,
    garbageFee: optionalMoney
  }).strict().safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ message: validationMessage(parsed.error) });
    return;
  }
  const property = context.db.properties.find((item) => item.id === req.params.propertyId && item.landlordId === context.landlord.id);
  if (!property) {
    res.status(404).json({ message: 'Property not found.' });
    return;
  }
  property.name = parsed.data.name;
  property.location = parsed.data.location;
  if (parsed.data.waterRate !== undefined) property.waterRate = parsed.data.waterRate;
  if (parsed.data.agreementFee !== undefined) property.agreementFee = parsed.data.agreementFee;
  if (parsed.data.garbageFee !== undefined) property.garbageFee = parsed.data.garbageFee;
  property.units.forEach((unit) => {
    if (parsed.data.waterRate !== undefined) unit.waterRate = parsed.data.waterRate;
    if (parsed.data.garbageFee !== undefined) unit.garbageFee = parsed.data.garbageFee;
  });
  recordAudit(context.db, context.actor, 'updated', 'property', property.id, property.name);
  sendWorkspace(res, context, 'Property updated successfully.');
});

router.post('/properties/:propertyId/co-owners', async (req: AuthenticatedRequest, res) => {
  const context = getWorkspaceContext(req, res);
  if (!context || !ensureUnlocked(context, res) || !requireRole(context, res, ['landlord', 'co_owner'])) return;
  if (!requirePropertyAccess(context, res, String(req.params.propertyId))) return;
  const parsed = z.object({
    name: nonEmpty,
    email: z.string().trim().email('Enter a valid email address.').transform((value) => value.toLowerCase()),
    phone: nonEmpty
  }).safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ message: validationMessage(parsed.error) });
    return;
  }
  const property = context.db.properties.find((item) => item.id === req.params.propertyId && item.landlordId === context.landlord.id);
  if (!property) {
    res.status(404).json({ message: 'Property not found.' });
    return;
  }
  if ((property.coOwnerIds || []).length >= 20) {
    res.status(400).json({ message: 'A property can have up to 20 co-owners.' });
    return;
  }

  const existingCoOwner = context.db.coOwners.find((item) => item.email.toLowerCase() === parsed.data.email);
  const otherAccountUsesEmail = [
    ...context.db.superAdmins,
    ...context.db.landlords,
    ...context.db.caretakers,
    ...context.db.tenants
  ].some((item) => item.email.toLowerCase() === parsed.data.email);
  if (otherAccountUsesEmail || (existingCoOwner && existingCoOwner.landlordId !== context.landlord.id)) {
    res.status(409).json({ message: 'That email is already used by another account.' });
    return;
  }

  if (existingCoOwner) {
    if (existingCoOwner.propertyIds.includes(property.id)) {
      res.status(409).json({ message: 'This co-owner already has access to this property.' });
      return;
    }
    existingCoOwner.propertyIds.push(property.id);
    property.coOwnerIds = [...new Set([...(property.coOwnerIds || []), existingCoOwner.id])];
    recordAudit(context.db, context.actor, 'added-co-owner', 'property', property.id, existingCoOwner.name);
    sendWorkspace(res, context, `${existingCoOwner.name} was added as a co-owner.`);
    return;
  }

  const token = crypto.randomBytes(32).toString('hex');
  const coOwner: CoOwner = {
    id: createId('co-owner'),
    landlordId: context.landlord.id,
    name: parsed.data.name,
    email: parsed.data.email,
    phone: parsed.data.phone,
    role: 'co_owner',
    propertyIds: [property.id],
    createdAt: new Date().toISOString(),
    profileCompleted: false,
    invitationTokenHash: hashInvitationToken(token),
    invitationExpiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString()
  };
  context.db.coOwners.push(coOwner);
  property.coOwnerIds = [...new Set([...(property.coOwnerIds || []), coOwner.id])];
  try {
    const delivery = await sendCoOwnerInvitation({ email: coOwner.email, name: coOwner.name, token });
    recordAudit(context.db, context.actor, 'invited-co-owner', 'property', property.id, coOwner.email);
    const message = delivery.delivered
      ? 'Co-owner added. An account setup link was sent by email.'
      : `Co-owner added. SMTP is not configured. Use this local setup link: ${delivery.url}`;
    sendWorkspace(res, context, message, 201);
  } catch (error) {
    context.db.coOwners = context.db.coOwners.filter((item) => item.id !== coOwner.id);
    property.coOwnerIds = property.coOwnerIds.filter((id) => id !== coOwner.id);
    throw error;
  }
});

router.delete('/properties/:propertyId/co-owners/:coOwnerId', (req: AuthenticatedRequest, res) => {
  const context = getWorkspaceContext(req, res);
  if (!context || !ensureUnlocked(context, res) || !requireRole(context, res, ['landlord', 'co_owner'])) return;
  if (!requirePropertyAccess(context, res, String(req.params.propertyId))) return;
  const property = context.db.properties.find((item) => item.id === req.params.propertyId && item.landlordId === context.landlord.id);
  const coOwner = context.db.coOwners.find((item) => item.id === req.params.coOwnerId && item.landlordId === context.landlord.id);
  if (!property || !coOwner || !property.coOwnerIds?.includes(coOwner.id)) {
    res.status(404).json({ message: 'Co-owner not found for this property.' });
    return;
  }
  property.coOwnerIds = property.coOwnerIds.filter((id) => id !== coOwner.id);
  coOwner.propertyIds = coOwner.propertyIds.filter((id) => id !== property.id);
  if (coOwner.propertyIds.length === 0) {
    context.db.coOwners = context.db.coOwners.filter((item) => item.id !== coOwner.id);
  }
  recordAudit(context.db, context.actor, 'removed-co-owner', 'property', property.id, coOwner.name);
  sendWorkspace(res, context, `${coOwner.name} was removed from the property.`);
});

router.delete('/properties/:propertyId', (req: AuthenticatedRequest, res) => {
  const context = getWorkspaceContext(req, res);
  if (!context || !ensureUnlocked(context, res) || !requireRole(context, res, ['landlord'])) return;
  const index = context.db.properties.findIndex((item) => item.id === req.params.propertyId && item.landlordId === context.landlord.id);
  if (index < 0) {
    res.status(404).json({ message: 'Property not found.' });
    return;
  }
  const property = context.db.properties[index];
  const hasTenantHistory = context.db.tenants.some((tenant) => tenant.propertyId === property.id);
  if (hasTenantHistory) {
    res.status(409).json({ message: 'This property has tenant history and must be retained for reporting.' });
    return;
  }
  context.db.properties.splice(index, 1);
  context.db.caretakers.filter((caretaker) => caretaker.landlordId === context.landlord.id).forEach((caretaker) => {
    setCaretakerPropertyIds(caretaker, getCaretakerPropertyIds(caretaker).filter((id) => id !== property.id));
  });
  const removedCoOwnerIds = new Set(property.coOwnerIds || []);
  context.db.coOwners.forEach((coOwner) => {
    if (removedCoOwnerIds.has(coOwner.id)) coOwner.propertyIds = coOwner.propertyIds.filter((id) => id !== property.id);
  });
  context.db.coOwners = context.db.coOwners.filter((coOwner) => coOwner.propertyIds.length > 0);
  recordAudit(context.db, context.actor, 'deleted', 'property', property.id, property.name);
  sendWorkspace(res, context, 'Property deleted.');
});

router.post('/properties/:propertyId/units', (req: AuthenticatedRequest, res) => {
  const context = getWorkspaceContext(req, res);
  if (!context || !ensureUnlocked(context, res) || !requireRole(context, res, ['landlord', 'co_owner'])) return;
  if (!requirePropertyAccess(context, res, String(req.params.propertyId))) return;
  const parsed = unitSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ message: validationMessage(parsed.error) });
    return;
  }
  const property = context.db.properties.find((item) => item.id === req.params.propertyId && item.landlordId === context.landlord.id);
  if (!property) {
    res.status(404).json({ message: 'Property not found.' });
    return;
  }
  if (property.units.some((unit) => unit.name.toLowerCase() === parsed.data.name.toLowerCase())) {
    res.status(409).json({ message: 'A unit with that name already exists at this property.' });
    return;
  }
  const unit = {
    id: createId('unit'),
    name: parsed.data.name,
    occupied: false,
    monthlyRent: parsed.data.monthlyRent,
    waterRate: property.waterRate ?? 500,
    garbageFee: property.garbageFee ?? 0
  };
  property.units.push(unit);
  recordAudit(context.db, context.actor, 'created', 'unit', unit.id, `${property.name} / ${unit.name}`);
  sendWorkspace(res, context, 'Unit added successfully.', 201);
});

router.patch('/properties/:propertyId/units/bulk-charges', (req: AuthenticatedRequest, res) => {
  const context = getWorkspaceContext(req, res);
  if (!context || !ensureUnlocked(context, res) || !requireRole(context, res, ['landlord', 'co_owner'])) return;
  if (!requirePropertyAccess(context, res, String(req.params.propertyId))) return;
  const parsed = bulkUnitChargeSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ message: validationMessage(parsed.error) });
    return;
  }
  const property = context.db.properties.find((item) => item.id === req.params.propertyId && item.landlordId === context.landlord.id);
  if (!property) {
    res.status(404).json({ message: 'Property not found.' });
    return;
  }
  const selectedIds = new Set(parsed.data.unitIds);
  const selectedUnits = property.units.filter((unit) => selectedIds.has(unit.id));
  if (selectedUnits.length !== selectedIds.size) {
    res.status(404).json({ message: 'One or more selected units were not found.' });
    return;
  }
  selectedUnits.forEach((unit) => {
    if (parsed.data.monthlyRent !== undefined) unit.monthlyRent = parsed.data.monthlyRent;
    const tenant = context.db.tenants.find((item) => item.unitId === unit.id && item.status !== 'vacated');
    if (tenant && parsed.data.monthlyRent !== undefined) {
      tenant.monthlyRent = parsed.data.monthlyRent;
    }
  });
  recordAudit(context.db, context.actor, 'bulk-updated', 'unit-rent', property.id, `${selectedUnits.length} units`);
  sendWorkspace(res, context, `Rent updated for ${selectedUnits.length} units.`);
});

router.put('/properties/:propertyId/units/:unitId', (req: AuthenticatedRequest, res) => {
  const context = getWorkspaceContext(req, res);
  if (!context || !ensureUnlocked(context, res) || !requireRole(context, res, ['landlord', 'co_owner', 'caretaker'])) return;
  if (!requirePropertyAccess(context, res, String(req.params.propertyId))) return;
  const parsed = context.actor.role === 'caretaker'
    ? z.object({ name: nonEmpty }).safeParse(req.body)
    : unitSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ message: validationMessage(parsed.error) });
    return;
  }
  const property = context.db.properties.find((item) => item.id === req.params.propertyId && item.landlordId === context.landlord.id);
  const unit = property?.units.find((item) => item.id === req.params.unitId);
  if (!property || !unit) {
    res.status(404).json({ message: 'Unit not found.' });
    return;
  }
  unit.name = parsed.data.name;
  if (context.actor.role === 'landlord' || context.actor.role === 'co_owner') {
    const landlordUnit = unitSchema.parse(req.body);
    unit.monthlyRent = landlordUnit.monthlyRent;
    unit.waterRate = property.waterRate ?? 500;
    unit.garbageFee = property.garbageFee ?? 0;
  }
  const tenant = context.db.tenants.find((item) => item.unitId === unit.id && item.status !== 'vacated');
  if (tenant) tenant.monthlyRent = unit.monthlyRent;
  recordAudit(context.db, context.actor, 'updated', 'unit', unit.id, `${property.name} / ${unit.name}`);
  sendWorkspace(res, context, 'Unit updated successfully.');
});

router.delete('/properties/:propertyId/units/:unitId', (req: AuthenticatedRequest, res) => {
  const context = getWorkspaceContext(req, res);
  if (!context || !ensureUnlocked(context, res) || !requireRole(context, res, ['landlord', 'co_owner'])) return;
  if (!requirePropertyAccess(context, res, String(req.params.propertyId))) return;
  const property = context.db.properties.find((item) => item.id === req.params.propertyId && item.landlordId === context.landlord.id);
  const index = property?.units.findIndex((item) => item.id === req.params.unitId) ?? -1;
  if (!property || index < 0) {
    res.status(404).json({ message: 'Unit not found.' });
    return;
  }
  const unit = property.units[index];
  if (unit.occupied || context.db.tenants.some((tenant) => tenant.unitId === unit.id)) {
    res.status(409).json({ message: 'This unit has tenant history and must be retained for reporting.' });
    return;
  }
  property.units.splice(index, 1);
  recordAudit(context.db, context.actor, 'deleted', 'unit', unit.id, `${property.name} / ${unit.name}`);
  sendWorkspace(res, context, 'Unit deleted.');
});

function assignCaretaker(req: AuthenticatedRequest, res: Response) {
  const context = getWorkspaceContext(req, res);
  if (!context || !ensureUnlocked(context, res) || !requireRole(context, res, ['landlord', 'co_owner'])) return;
  if (!requirePropertyAccess(context, res, String(req.params.propertyId))) return;
  const property = context.db.properties.find((item) => item.id === req.params.propertyId && item.landlordId === context.landlord.id);
  if (!property) {
    res.status(404).json({ message: 'Property not found.' });
    return;
  }
  const caretakerId = String(req.body.caretakerId || '');
  const caretaker = caretakerId ? context.db.caretakers.find((item) => item.id === caretakerId && item.landlordId === context.landlord.id) : undefined;
  if (caretakerId && !caretaker) {
    res.status(404).json({ message: 'Caretaker not found.' });
    return;
  }
  context.db.caretakers.filter((item) => item.landlordId === context.landlord.id).forEach((item) => {
    setCaretakerPropertyIds(item, getCaretakerPropertyIds(item).filter((id) => id !== property.id));
  });
  property.caretakerId = caretaker?.id;
  if (caretaker) setCaretakerPropertyIds(caretaker, [...getCaretakerPropertyIds(caretaker), property.id]);
  recordAudit(context.db, context.actor, caretaker ? 'assigned' : 'unassigned', 'property-caretaker', property.id, caretaker?.fullName);
  sendWorkspace(res, context, caretaker ? 'Caretaker assigned successfully.' : 'Caretaker assignment removed.');
}

router.post('/properties/:propertyId/assign-caretaker', assignCaretaker);
router.post('/properties/:propertyId/assignCaretaker', assignCaretaker);

export default router;
