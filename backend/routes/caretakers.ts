import { Response, Router } from 'express';
import { z } from 'zod';
import { AuthenticatedRequest, clearLoginOtpChallenge, hashPassword } from '../middleware/security';
import crypto from 'crypto';
import { hashInvitationToken } from '../middleware/security';
import { sendCaretakerInvitation } from '../services/integrations/email';
import { Caretaker, createId, Property } from '../models/store';
import {
  ensureUnlocked,
  getCaretakerPropertyIds,
  getWorkspaceContext,
  recordAudit,
  requirePropertyAccess,
  requireRole,
  sendWorkspace,
  setCaretakerPropertyIds
} from '../services/domain/workspace';
import { email, nonEmpty, validationMessage } from '../services/domain/validation';

const router = Router({ mergeParams: true });
const blankStringAsUndefined = <T extends z.ZodType>(schema: T) => z.preprocess(
  (value) => typeof value === 'string' && value.trim() === '' ? undefined : value,
  schema.optional()
);

export const caretakerSchema = z.object({
  propertyId: blankStringAsUndefined(z.string().trim().min(1)),
  propertyIds: z.array(z.string()).optional(),
  firstName: blankStringAsUndefined(nonEmpty),
  lastName: blankStringAsUndefined(nonEmpty),
  username: blankStringAsUndefined(z.string().trim().min(3).regex(/^[a-zA-Z0-9_.-]+$/)),
  fullName: blankStringAsUndefined(nonEmpty),
  phone: nonEmpty,
  email,
  password: z.string().optional()
});

export const createCaretakerSchema = caretakerSchema.superRefine((value, ctx) => {
  if (!value.firstName) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['firstName'], message: 'First name is required.' });
  if (!value.lastName) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['lastName'], message: 'Last name is required.' });
  if (!value.username) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['username'], message: 'Username is required.' });
});

export const transferCaretakerSchema = z.object({
  sourcePropertyId: nonEmpty,
  targetPropertyId: nonEmpty
}).refine((value) => value.sourcePropertyId !== value.targetPropertyId, {
  message: 'Choose a different destination property.',
  path: ['targetPropertyId']
});

function requestedProperties(body: z.infer<typeof caretakerSchema>) {
  return [...new Set([...(body.propertyIds || []), ...(body.propertyId ? [body.propertyId] : [])])];
}

function emailInUse(context: NonNullable<ReturnType<typeof getWorkspaceContext>>, value: string, exceptId?: string) {
  return [
    ...context.db.landlords.map((item) => ({ id: item.id, email: item.email })),
    ...context.db.coOwners.map((item) => ({ id: item.id, email: item.email })),
    ...context.db.caretakers.map((item) => ({ id: item.id, email: item.email })),
    ...context.db.tenants.map((item) => ({ id: item.id, email: item.email }))
  ].some((item) => item.id !== exceptId && item.email && item.email.toLowerCase() === value.toLowerCase());
}

function usernameInUse(context: NonNullable<ReturnType<typeof getWorkspaceContext>>, value: string, exceptId?: string) {
  const normalized = value.toLowerCase();
  return [...context.db.landlords, ...context.db.coOwners, ...context.db.caretakers, ...context.db.tenants]
    .some((item) => item.id !== exceptId && item.username?.toLowerCase() === normalized);
}

function applyAssignments(context: NonNullable<ReturnType<typeof getWorkspaceContext>>, caretaker: Caretaker, propertyIds: string[]) {
  const manageablePropertyIds = context.actor.role === 'co_owner'
    ? context.actor.propertyIds || []
    : context.db.properties.filter((property) => property.landlordId === context.landlord.id).map((property) => property.id);
  const targetIds = new Set(propertyIds);
  context.db.caretakers
    .filter((item) => item.landlordId === context.landlord.id && item.id !== caretaker.id)
    .forEach((item) => setCaretakerPropertyIds(item, getCaretakerPropertyIds(item).filter((id) => !targetIds.has(id))));

  context.db.properties.filter((property) => property.landlordId === context.landlord.id && manageablePropertyIds.includes(property.id)).forEach((property) => {
    if (property.caretakerId === caretaker.id && !propertyIds.includes(property.id)) property.caretakerId = undefined;
    if (propertyIds.includes(property.id)) property.caretakerId = caretaker.id;
  });
  const externalAssignments = context.actor.role === 'co_owner'
    ? getCaretakerPropertyIds(caretaker).filter((id) => !manageablePropertyIds.includes(id))
    : [];
  setCaretakerPropertyIds(caretaker, [...externalAssignments, ...propertyIds]);
}

function validatePropertyAssignments(
  context: NonNullable<ReturnType<typeof getWorkspaceContext>>,
  res: Response,
  propertyIds: string[]
) {
  for (const id of propertyIds) {
    const property = context.db.properties.find((item) => item.id === id && item.landlordId === context.landlord.id);
    if (!property) {
      res.status(400).json({ message: 'Select only properties from this workspace.' });
      return false;
    }
    if (!requirePropertyAccess(context, res, id)) return false;
  }
  return true;
}

function replaceCaretakerProperty(caretaker: Caretaker, sourcePropertyId: string, targetPropertyId: string) {
  const propertyIds = getCaretakerPropertyIds(caretaker).filter((id) => id !== sourcePropertyId);
  if (!propertyIds.includes(targetPropertyId)) propertyIds.push(targetPropertyId);
  setCaretakerPropertyIds(caretaker, propertyIds);
}

export function transferPropertyAssignment(
  caretaker: Caretaker,
  sourceProperty: Property,
  targetProperty: Property,
  targetCaretaker?: Caretaker
) {
  replaceCaretakerProperty(caretaker, sourceProperty.id, targetProperty.id);
  targetProperty.caretakerId = caretaker.id;

  if (targetCaretaker) {
    replaceCaretakerProperty(targetCaretaker, targetProperty.id, sourceProperty.id);
    sourceProperty.caretakerId = targetCaretaker.id;
    return;
  }

  sourceProperty.caretakerId = undefined;
}

router.post('/caretakers', async (req: AuthenticatedRequest, res) => {
  const context = getWorkspaceContext(req, res);
  if (!context || !ensureUnlocked(context, res) || !requireRole(context, res, ['landlord', 'co_owner'])) return;
  const parsed = createCaretakerSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ message: validationMessage(parsed.error) });
    return;
  }
  const { firstName, lastName, username } = parsed.data;
  if (!firstName || !lastName || !username) {
    res.status(400).json({ message: 'First name, last name and username are required.' });
    return;
  }
  const propertyIds = requestedProperties(parsed.data);
  if (!validatePropertyAssignments(context, res, propertyIds)) return;
  if (context.actor.role === 'co_owner' && propertyIds.length === 0) {
    res.status(400).json({ message: 'Assign the caretaker to at least one property you co-own.' });
    return;
  }
  if (emailInUse(context, parsed.data.email)) {
    res.status(409).json({ message: 'That email is already used by another account.' });
    return;
  }
  if (usernameInUse(context, username)) {
    res.status(409).json({ message: 'That username is already used by another account.' });
    return;
  }
  const invitationToken = crypto.randomBytes(32).toString('hex');
  const caretaker: Caretaker = {
    id: createId('caretaker'),
    landlordId: context.landlord.id,
    firstName,
    lastName,
    username,
    fullName: `${firstName} ${lastName}`,
    phone: parsed.data.phone,
    email: parsed.data.email,
    invitationTokenHash: hashInvitationToken(invitationToken),
    invitationExpiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
    profileCompleted: false,
    role: 'caretaker',
    createdAt: new Date().toISOString(),
    propertyId: propertyIds[0],
    propertyIds
  };
  context.db.caretakers.push(caretaker);
  applyAssignments(context, caretaker, propertyIds);
  recordAudit(context.db, context.actor, 'created', 'caretaker', caretaker.id, caretaker.fullName);
  try {
    const delivery = await sendCaretakerInvitation({ email: caretaker.email, name: caretaker.fullName, token: invitationToken });
    const message = delivery.delivered
      ? 'Caretaker created. An account setup link was sent by email.'
      : `Caretaker created. SMTP is not configured. Use this local setup link: ${delivery.url}`;
    sendWorkspace(res, context, message, 201);
  } catch (error) {
    context.db.caretakers = context.db.caretakers.filter((item) => item.id !== caretaker.id);
    applyAssignments(context, caretaker, []);
    throw error;
  }
});

router.post('/caretakers/:caretakerId/transfer', (req: AuthenticatedRequest, res) => {
  const context = getWorkspaceContext(req, res);
  if (!context || !ensureUnlocked(context, res) || !requireRole(context, res, ['landlord', 'co_owner'])) return;
  const parsed = transferCaretakerSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ message: validationMessage(parsed.error) });
    return;
  }

  const caretaker = context.db.caretakers.find((item) => item.id === req.params.caretakerId && item.landlordId === context.landlord.id);
  if (!caretaker) {
    res.status(404).json({ message: 'Caretaker not found.' });
    return;
  }
  if (!requirePropertyAccess(context, res, parsed.data.sourcePropertyId) || !requirePropertyAccess(context, res, parsed.data.targetPropertyId)) return;

  const sourceProperty = context.db.properties.find((property) => property.id === parsed.data.sourcePropertyId && property.landlordId === context.landlord.id);
  const targetProperty = context.db.properties.find((property) => property.id === parsed.data.targetPropertyId && property.landlordId === context.landlord.id);
  if (!sourceProperty || !targetProperty) {
    res.status(400).json({ message: 'Select properties from this workspace.' });
    return;
  }
  if (sourceProperty.caretakerId !== caretaker.id) {
    res.status(409).json({ message: `${caretaker.fullName} is no longer assigned to ${sourceProperty.name}. Refresh and try again.` });
    return;
  }
  if (targetProperty.caretakerId === caretaker.id) {
    res.status(400).json({ message: 'Choose a property assigned to another caretaker or an unassigned property.' });
    return;
  }

  const targetCaretaker = targetProperty.caretakerId
    ? context.db.caretakers.find((item) => item.id === targetProperty.caretakerId && item.landlordId === context.landlord.id)
    : undefined;
  if (targetProperty.caretakerId && !targetCaretaker) {
    res.status(409).json({ message: `${targetProperty.name} has an invalid caretaker assignment. Refresh and try again.` });
    return;
  }

  transferPropertyAssignment(caretaker, sourceProperty, targetProperty, targetCaretaker);
  const details = targetCaretaker
    ? `Swapped ${sourceProperty.name} with ${targetProperty.name} (${targetCaretaker.fullName}).`
    : `Transferred from ${sourceProperty.name} to ${targetProperty.name}.`;
  recordAudit(context.db, context.actor, targetCaretaker ? 'swapped' : 'transferred', 'caretaker-assignment', caretaker.id, details);
  sendWorkspace(
    res,
    context,
    targetCaretaker
      ? `${caretaker.fullName} and ${targetCaretaker.fullName} swapped properties successfully.`
      : `${caretaker.fullName} transferred to ${targetProperty.name} successfully.`
  );
});

router.put('/caretakers/:caretakerId', async (req: AuthenticatedRequest, res) => {
  const context = getWorkspaceContext(req, res);
  if (!context || !ensureUnlocked(context, res) || !requireRole(context, res, ['landlord', 'co_owner'])) return;
  const parsed = caretakerSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ message: validationMessage(parsed.error) });
    return;
  }
  const caretaker = context.db.caretakers.find((item) => item.id === req.params.caretakerId && item.landlordId === context.landlord.id);
  if (!caretaker) {
    res.status(404).json({ message: 'Caretaker not found.' });
    return;
  }
  if (context.actor.role === 'co_owner' && !getCaretakerPropertyIds(caretaker).some((id) => context.actor.propertyIds?.includes(id))) {
    res.status(404).json({ message: 'Caretaker not found in your co-owned property.' });
    return;
  }
  const propertyIds = requestedProperties(parsed.data);
  if (!validatePropertyAssignments(context, res, propertyIds)) return;
  if (context.actor.role === 'co_owner') {
    const hasExternalAssignments = getCaretakerPropertyIds(caretaker)
      .some((id) => !context.actor.propertyIds?.includes(id));
    const profileChanged = (parsed.data.firstName !== undefined && parsed.data.firstName !== caretaker.firstName)
      || (parsed.data.lastName !== undefined && parsed.data.lastName !== caretaker.lastName)
      || (parsed.data.fullName !== undefined && parsed.data.fullName !== caretaker.fullName)
      || (parsed.data.username !== undefined && parsed.data.username !== caretaker.username)
      || parsed.data.phone !== caretaker.phone
      || parsed.data.email.toLowerCase() !== caretaker.email?.toLowerCase()
      || Boolean(parsed.data.password);
    if (hasExternalAssignments && profileChanged) {
      res.status(403).json({ message: "You can change this caretaker's assignments in your properties, but only the landlord can change their account details." });
      return;
    }
  }
  if (emailInUse(context, parsed.data.email, caretaker.id)) {
    res.status(409).json({ message: 'That email is already used by another account.' });
    return;
  }
  if (parsed.data.username && usernameInUse(context, parsed.data.username, caretaker.id)) {
    res.status(409).json({ message: 'That username is already used by another account.' });
    return;
  }
  if (parsed.data.password && parsed.data.password.length < 8) {
    res.status(400).json({ message: 'New password must contain at least 8 characters.' });
    return;
  }
  if (caretaker.email.toLowerCase() !== parsed.data.email.toLowerCase() || Boolean(parsed.data.password)) clearLoginOtpChallenge(caretaker);
  caretaker.firstName = parsed.data.firstName || caretaker.firstName;
  caretaker.lastName = parsed.data.lastName || caretaker.lastName;
  caretaker.username = parsed.data.username || caretaker.username;
  caretaker.fullName = parsed.data.firstName && parsed.data.lastName
    ? `${parsed.data.firstName} ${parsed.data.lastName}`
    : parsed.data.fullName || caretaker.fullName;
  caretaker.phone = parsed.data.phone;
  caretaker.email = parsed.data.email;
  if (parsed.data.password) caretaker.password = await hashPassword(parsed.data.password);
  applyAssignments(context, caretaker, propertyIds);
  recordAudit(context.db, context.actor, 'updated', 'caretaker', caretaker.id, caretaker.fullName);
  sendWorkspace(res, context, 'Caretaker updated successfully.');
});

router.delete('/caretakers/:caretakerId', (req: AuthenticatedRequest, res) => {
  const context = getWorkspaceContext(req, res);
  if (!context || !ensureUnlocked(context, res) || !requireRole(context, res, ['landlord', 'co_owner'])) return;
  const index = context.db.caretakers.findIndex((item) => item.id === req.params.caretakerId && item.landlordId === context.landlord.id);
  if (index < 0) {
    res.status(404).json({ message: 'Caretaker not found.' });
    return;
  }
  const caretaker = context.db.caretakers[index];
  clearLoginOtpChallenge(caretaker);
  const assignedIds = getCaretakerPropertyIds(caretaker);
  const manageableIds = context.actor.role === 'co_owner'
    ? assignedIds.filter((id) => context.actor.propertyIds?.includes(id))
    : assignedIds;
  if (manageableIds.length === 0) {
    res.status(404).json({ message: 'Caretaker not found in your co-owned property.' });
    return;
  }
  context.db.properties.forEach((property) => {
    if (manageableIds.includes(property.id) && property.caretakerId === caretaker.id) property.caretakerId = undefined;
  });
  context.db.maintenanceIssues.forEach((issue) => {
    if (manageableIds.includes(issue.propertyId) && issue.assignedCaretakerId === caretaker.id) issue.assignedCaretakerId = undefined;
  });
  const remainingIds = assignedIds.filter((id) => !manageableIds.includes(id));
  const accountRemoved = context.actor.role !== 'co_owner' || remainingIds.length === 0;
  if (!accountRemoved) {
    setCaretakerPropertyIds(caretaker, remainingIds);
  } else {
    context.db.caretakers.splice(index, 1);
  }
  recordAudit(context.db, context.actor, accountRemoved ? 'deleted' : 'unassigned', 'caretaker', caretaker.id, caretaker.fullName);
  sendWorkspace(res, context, accountRemoved ? 'Caretaker deleted.' : 'Caretaker removed from your co-owned properties.');
});

export default router;
