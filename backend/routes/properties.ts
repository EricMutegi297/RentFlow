import { Response, Router } from 'express';
import { z } from 'zod';
import { AuthenticatedRequest } from '../middleware/security';
import { createId } from '../models/store';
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
const propertySchema = z.object({
  name: nonEmpty,
  location: nonEmpty,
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
  monthlyRent: optionalMoney.default(0),
  waterRate: optionalMoney.default(500),
  garbageFee: optionalMoney.default(0)
});
const bulkUnitChargeSchema = z.object({
  unitIds: z.array(z.string().min(1)).min(1, 'Select at least one unit.'),
  monthlyRent: optionalMoney,
  waterRate: optionalMoney,
  garbageFee: optionalMoney
}).refine((value) => value.monthlyRent !== undefined || value.waterRate !== undefined || value.garbageFee !== undefined, 'Provide at least one charge to update.');

router.post('/properties', (req: AuthenticatedRequest, res) => {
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
    waterRate: 500,
    garbageFee: 0,
    createdAt: new Date().toISOString(),
    units: parsed.data.unitsCount
      ? Array.from({ length: parsed.data.unitsCount }, (_, index) => ({
        id: createId('unit'),
        name: `Unit ${index + 1}`,
        occupied: false,
        monthlyRent: 0,
        waterRate: 500,
        garbageFee: 0
      }))
      : parseUnitsInput(parsed.data.units)
  };
  context.db.properties.push(property);
  recordAudit(context.db, context.actor, 'created', 'property', property.id, property.name);
  sendWorkspace(res, context, 'Property created successfully.', 201);
});

router.put('/properties/:propertyId', (req: AuthenticatedRequest, res) => {
  const context = getWorkspaceContext(req, res);
  if (!context || !ensureUnlocked(context, res) || !requireRole(context, res, ['landlord'])) return;
  const parsed = z.object({ name: nonEmpty, location: nonEmpty }).safeParse(req.body);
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
  recordAudit(context.db, context.actor, 'updated', 'property', property.id, property.name);
  sendWorkspace(res, context, 'Property updated successfully.');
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
  recordAudit(context.db, context.actor, 'deleted', 'property', property.id, property.name);
  sendWorkspace(res, context, 'Property deleted.');
});

router.post('/properties/:propertyId/units', (req: AuthenticatedRequest, res) => {
  const context = getWorkspaceContext(req, res);
  if (!context || !ensureUnlocked(context, res) || !requireRole(context, res, ['landlord'])) return;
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
  const unit = { id: createId('unit'), name: parsed.data.name, occupied: false, monthlyRent: parsed.data.monthlyRent, waterRate: property.waterRate ?? parsed.data.waterRate, garbageFee: property.garbageFee ?? parsed.data.garbageFee };
  property.units.push(unit);
  recordAudit(context.db, context.actor, 'created', 'unit', unit.id, `${property.name} / ${unit.name}`);
  sendWorkspace(res, context, 'Unit added successfully.', 201);
});

router.patch('/properties/:propertyId/units/bulk-charges', (req: AuthenticatedRequest, res) => {
  const context = getWorkspaceContext(req, res);
  if (!context || !ensureUnlocked(context, res) || !requireRole(context, res, ['landlord'])) return;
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
  if (parsed.data.waterRate !== undefined) property.waterRate = parsed.data.waterRate;
  if (parsed.data.garbageFee !== undefined) property.garbageFee = parsed.data.garbageFee;
  const unitsToUpdate = parsed.data.waterRate !== undefined || parsed.data.garbageFee !== undefined ? property.units : selectedUnits;
  unitsToUpdate.forEach((unit) => {
    if (parsed.data.monthlyRent !== undefined) unit.monthlyRent = parsed.data.monthlyRent;
    if (parsed.data.waterRate !== undefined) unit.waterRate = parsed.data.waterRate;
    if (parsed.data.garbageFee !== undefined) unit.garbageFee = parsed.data.garbageFee;
    const tenant = context.db.tenants.find((item) => item.unitId === unit.id && item.status !== 'vacated');
    if (tenant && parsed.data.monthlyRent !== undefined) {
      tenant.monthlyRent = parsed.data.monthlyRent;
    }
  });
  recordAudit(context.db, context.actor, 'bulk-updated', 'unit-charges', property.id, `${unitsToUpdate.length} units; water and garbage are apartment-wide`);
  sendWorkspace(res, context, `Charges updated for ${unitsToUpdate.length} units.`);
});

router.put('/properties/:propertyId/units/:unitId', (req: AuthenticatedRequest, res) => {
  const context = getWorkspaceContext(req, res);
  if (!context || !ensureUnlocked(context, res) || !requireRole(context, res, ['landlord', 'caretaker'])) return;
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
  if (context.actor.role === 'landlord') {
    const landlordUnit = unitSchema.parse(req.body);
    unit.monthlyRent = landlordUnit.monthlyRent;
    const waterRate = landlordUnit.waterRate ?? 500;
    const garbageFee = landlordUnit.garbageFee ?? 0;
    unit.waterRate = property.waterRate = waterRate;
    unit.garbageFee = property.garbageFee = garbageFee;
    property.units.forEach((item) => {
      item.waterRate = waterRate;
      item.garbageFee = garbageFee;
    });
  }
  const tenant = context.db.tenants.find((item) => item.unitId === unit.id && item.status !== 'vacated');
  if (tenant) tenant.monthlyRent = unit.monthlyRent;
  recordAudit(context.db, context.actor, 'updated', 'unit', unit.id, `${property.name} / ${unit.name}`);
  sendWorkspace(res, context, 'Unit updated successfully.');
});

router.delete('/properties/:propertyId/units/:unitId', (req: AuthenticatedRequest, res) => {
  const context = getWorkspaceContext(req, res);
  if (!context || !ensureUnlocked(context, res) || !requireRole(context, res, ['landlord'])) return;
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
  if (!context || !ensureUnlocked(context, res) || !requireRole(context, res, ['landlord'])) return;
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
