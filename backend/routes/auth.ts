import { Router } from 'express';
import { z } from 'zod';
import crypto from 'crypto';
import { createId, Landlord, readDb, writeDb } from '../models/store';
import { AuthenticatedRequest, clearAccessCookie, createAccessToken, hashInvitationToken, hashPassword, requireAuth, setAccessCookie, verifyPassword } from '../middleware/security';
import { addDays } from '../utils/trial';
import { buildPlatformWorkspace, buildWorkspace, getWorkspaceContext, recordAudit } from '../services/domain/workspace';
import { email, validationMessage } from '../services/domain/validation';
import { sendPasswordReset } from '../services/integrations/email';

const router = Router();

const signupSchema = z.object({
  firstName: z.string().trim().min(2, 'Enter your first name.'),
  lastName: z.string().trim().min(2, 'Enter your last name.'),
  username: z.string().trim().min(3, 'Username must contain at least 3 characters.').regex(/^[a-zA-Z0-9_.-]+$/, 'Username may contain letters, numbers, dots, hyphens and underscores.'),
  email,
  password: z.string().min(8, 'Password must contain at least 8 characters.')
});

const loginSchema = z.object({
  identifier: z.string().trim().min(1, 'Username or email is required.'),
  password: z.string().min(1, 'Password is required.')
});
const resetRequestSchema = z.object({ identifier: z.string().trim().min(1, 'Username or email is required.') });
const resetSchema = z.object({ token: z.string().min(32), password: z.string().min(8, 'Password must contain at least 8 characters.') });

const caretakerInviteSchema = z.object({
  token: z.string().min(32),
  fullName: z.string().trim().min(2, 'Enter your full name.'),
  firstName: z.string().trim().optional(),
  lastName: z.string().trim().optional(),
  username: z.string().trim().min(3).regex(/^[a-zA-Z0-9_.-]+$/).optional(),
  phone: z.string().trim().min(3, 'Enter your phone number.'),
  password: z.string().min(8, 'Password must contain at least 8 characters.')
});
const tenantInviteSchema = caretakerInviteSchema;

function findByIdentifier(db: ReturnType<typeof readDb>, identifier: string) {
  const normalized = identifier.trim().toLowerCase();
  const superAdmin = db.superAdmins.find((item) => item.email.toLowerCase() === normalized || item.username.toLowerCase() === normalized);
  if (superAdmin) return { user: superAdmin, role: 'super_admin' as const, landlordId: 'platform', name: superAdmin.name };
  const landlord = db.landlords.find((item) => item.email.toLowerCase() === normalized || item.username?.toLowerCase() === normalized);
  if (landlord) return { user: landlord, role: 'landlord' as const, landlordId: landlord.id, name: landlord.name };
  const caretaker = db.caretakers.find((item) => item.email.toLowerCase() === normalized || item.username?.toLowerCase() === normalized);
  if (caretaker) return { user: caretaker, role: 'caretaker' as const, landlordId: caretaker.landlordId, name: caretaker.fullName };
  const tenant = db.tenants.find((item) => (item.email.toLowerCase() === normalized || item.username?.toLowerCase() === normalized) && item.status !== 'vacated' && item.accountActive !== false);
  if (tenant) return { user: tenant, role: 'tenant' as const, landlordId: tenant.landlordId, name: tenant.fullName };
  return null;
}

router.post('/signup', async (req, res) => {
  const parsed = signupSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ message: validationMessage(parsed.error) });
    return;
  }

  const db = readDb();
  if (db.landlords.some((item) => item.email.toLowerCase() === parsed.data.email || item.username?.toLowerCase() === parsed.data.username.toLowerCase())) {
    res.status(409).json({ message: 'That email or username is already in use.' });
    return;
  }

  const now = new Date();
  const landlord: Landlord = {
    id: createId('landlord'),
    name: `${parsed.data.firstName} ${parsed.data.lastName}`,
    firstName: parsed.data.firstName,
    lastName: parsed.data.lastName,
    username: parsed.data.username,
    email: parsed.data.email,
    password: await hashPassword(parsed.data.password),
    role: 'landlord',
    createdAt: now.toISOString(),
    trialEndsAt: addDays(now, 30).toISOString(),
    subscriptionStatus: 'trial',
    plan: 'free-trial'
  };
  db.landlords.push(landlord);
  const actor = { id: landlord.id, name: landlord.name, role: 'landlord' as const, landlordId: landlord.id };
  recordAudit(db, actor, 'created', 'landlord-account', landlord.id, 'Landlord account created.');
  writeDb(db);

  const token = createAccessToken({ sub: landlord.id, role: 'landlord', landlordId: landlord.id });
  setAccessCookie(res, token);
  res.status(201).json({ message: 'Account created. Your 30-day free trial has started.', workspace: buildWorkspace(db, landlord, actor) });
});

router.post('/login', async (req, res) => {
  const parsed = loginSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ message: validationMessage(parsed.error) });
    return;
  }

  const db = readDb();
  const identity = findByIdentifier(db, parsed.data.identifier);
  if (!identity?.user.password || !(await verifyPassword(parsed.data.password, identity.user.password))) {
    res.status(401).json({ message: 'Invalid email or password.' });
    return;
  }

  if (identity.role === 'super_admin') {
    const actor = { id: identity.user.id, name: identity.name, role: 'super_admin' as const, landlordId: 'platform' as const };
    const token = createAccessToken({ sub: identity.user.id, role: identity.role, landlordId: 'platform' });
    setAccessCookie(res, token);
    res.json({ message: 'Welcome to the Nyumbara administration console.', workspace: buildPlatformWorkspace(db, actor) });
    return;
  }
  const landlord = db.landlords.find((item) => item.id === identity.landlordId);
  if (!landlord) {
    res.status(401).json({ message: 'The workspace for this account is unavailable.' });
    return;
  }

  const propertyIds = identity.role === 'caretaker'
    ? ('propertyIds' in identity.user ? identity.user.propertyIds || [] : [])
    : identity.role === 'tenant' && 'propertyId' in identity.user ? [identity.user.propertyId] : undefined;
  const actor = {
    id: identity.user.id,
    name: identity.name,
    role: identity.role,
    landlordId: identity.landlordId,
    propertyId: propertyIds?.[0],
    propertyIds
  };
  recordAudit(db, actor, 'signed-in', 'session', identity.user.id);
  writeDb(db);

  const token = createAccessToken({ sub: identity.user.id, role: identity.role, landlordId: identity.landlordId });
  setAccessCookie(res, token);
  res.json({ message: 'Welcome back to Nyumbara.', workspace: buildWorkspace(db, landlord, actor) });
});

router.post('/forgot-password', async (req, res) => {
  const parsed = resetRequestSchema.safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ message: validationMessage(parsed.error) }); return; }
  const db = readDb();
  const identity = findByIdentifier(db, parsed.data.identifier);
  if (identity?.role !== 'super_admin' && identity?.user.email) {
    const token = crypto.randomBytes(32).toString('hex');
    identity.user.passwordResetTokenHash = hashInvitationToken(token);
    identity.user.passwordResetExpiresAt = new Date(Date.now() + 60 * 60 * 1000).toISOString();
    const delivery = await sendPasswordReset({ email: identity.user.email, name: identity.name, token });
    writeDb(db);
    res.json({ message: delivery.delivered ? 'If the account exists, a password reset link has been sent.' : `If the account exists, use this local reset link: ${delivery.url}` });
    return;
  }
  res.json({ message: 'If the account exists, a password reset link has been sent.' });
});

router.post('/reset-password', async (req, res) => {
  const parsed = resetSchema.safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ message: validationMessage(parsed.error) }); return; }
  const db = readDb();
  const collections = [db.landlords, db.caretakers, db.tenants];
  const user = collections.flat().find((item) => item.passwordResetTokenHash === hashInvitationToken(parsed.data.token));
  if (!user || !user.passwordResetExpiresAt || new Date(user.passwordResetExpiresAt).getTime() <= Date.now()) {
    res.status(400).json({ message: 'This password reset link is invalid or has expired.' }); return;
  }
  user.password = await hashPassword(parsed.data.password);
  delete user.passwordResetTokenHash;
  delete user.passwordResetExpiresAt;
  writeDb(db);
  res.json({ message: 'Password reset successfully. Please sign in.' });
});

router.get('/caretaker-invitations/:token', (req, res) => {
  const caretaker = readDb().caretakers.find((item) => item.invitationTokenHash === hashInvitationToken(req.params.token));
  if (!caretaker || !caretaker.invitationExpiresAt || new Date(caretaker.invitationExpiresAt).getTime() <= Date.now()) {
    res.status(404).json({ message: 'This caretaker invitation is invalid or has expired.' });
    return;
  }
  res.json({ name: caretaker.fullName, email: caretaker.email, phone: caretaker.phone });
});

router.post('/caretaker-invitations/accept', async (req, res) => {
  const parsed = caretakerInviteSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ message: validationMessage(parsed.error) });
    return;
  }
  const db = readDb();
  const caretaker = db.caretakers.find((item) => item.invitationTokenHash === hashInvitationToken(parsed.data.token));
  if (!caretaker || !caretaker.invitationExpiresAt || new Date(caretaker.invitationExpiresAt).getTime() <= Date.now()) {
    res.status(400).json({ message: 'This caretaker invitation is invalid or has expired.' });
    return;
  }
  caretaker.fullName = parsed.data.fullName;
  caretaker.phone = parsed.data.phone;
  caretaker.password = await hashPassword(parsed.data.password);
  caretaker.profileCompleted = true;
  delete caretaker.invitationTokenHash;
  delete caretaker.invitationExpiresAt;
  const landlord = db.landlords.find((item) => item.id === caretaker.landlordId);
  if (!landlord) {
    res.status(400).json({ message: 'The workspace for this invitation is unavailable.' });
    return;
  }
  const actor = { id: caretaker.id, name: caretaker.fullName, role: 'caretaker' as const, landlordId: caretaker.landlordId, propertyId: caretaker.propertyId, propertyIds: caretaker.propertyIds };
  recordAudit(db, actor, 'completed-invitation', 'caretaker-account', caretaker.id);
  writeDb(db);
  res.json({ message: 'Profile completed. Please sign in with your email and new password.' });
});

router.get('/tenant-invitations/:token', (req, res) => {
  const tenant = readDb().tenants.find((item) => item.invitationTokenHash === hashInvitationToken(req.params.token));
  if (!tenant || !tenant.invitationExpiresAt || new Date(tenant.invitationExpiresAt).getTime() <= Date.now()) {
    res.status(404).json({ message: 'This tenant invitation is invalid or has expired.' });
    return;
  }
  res.json({ name: tenant.fullName, firstName: tenant.firstName || '', lastName: tenant.lastName || '', username: tenant.username || '', email: tenant.email, phone: tenant.phone });
});

router.post('/tenant-invitations/accept', async (req, res) => {
  const parsed = tenantInviteSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ message: validationMessage(parsed.error) });
    return;
  }
  const db = readDb();
  const tenant = db.tenants.find((item) => item.invitationTokenHash === hashInvitationToken(parsed.data.token));
  if (!tenant || !tenant.invitationExpiresAt || new Date(tenant.invitationExpiresAt).getTime() <= Date.now()) {
    res.status(400).json({ message: 'This tenant invitation is invalid or has expired.' });
    return;
  }
  tenant.fullName = parsed.data.fullName;
  if (parsed.data.firstName) tenant.firstName = parsed.data.firstName;
  if (parsed.data.lastName) tenant.lastName = parsed.data.lastName;
  if (parsed.data.username) tenant.username = parsed.data.username;
  if (tenant.username && [...db.landlords, ...db.caretakers, ...db.tenants].some((item) => item.id !== tenant.id && item.username?.toLowerCase() === tenant.username!.toLowerCase())) {
    res.status(409).json({ message: 'That username is already used by another account.' });
    return;
  }
  tenant.phone = parsed.data.phone;
  tenant.password = await hashPassword(parsed.data.password);
  tenant.profileComplete = false;
  delete tenant.invitationTokenHash;
  delete tenant.invitationExpiresAt;
  writeDb(db);
  res.json({ message: 'Profile completed. Please sign in with your email and new password.' });
});

router.post('/logout', (_req, res) => {
  clearAccessCookie(res);
  res.json({ message: 'Signed out successfully.' });
});

router.get('/me', requireAuth, (req: AuthenticatedRequest, res) => {
  if (req.auth?.role === 'super_admin') {
    const db = readDb();
    const admin = db.superAdmins.find((item) => item.id === req.auth?.sub);
    if (!admin) {
      res.status(401).json({ message: 'This account is no longer available.' });
      return;
    }
    res.json({ workspace: buildPlatformWorkspace(db, { id: admin.id, name: admin.name, role: 'super_admin', landlordId: 'platform' }) });
    return;
  }
  const context = getWorkspaceContext(req, res);
  if (!context) return;
  res.json({ workspace: buildWorkspace(context.db, context.landlord, context.actor) });
});

router.post('/change-password', requireAuth, async (req: AuthenticatedRequest, res) => {
  const parsed = z.object({
    currentPassword: z.string().min(1),
    newPassword: z.string().min(8, 'New password must contain at least 8 characters.')
  }).safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ message: validationMessage(parsed.error) });
    return;
  }

  const context = getWorkspaceContext(req, res);
  if (!context) return;
  const collection = context.actor.role === 'landlord'
    ? context.db.landlords
    : context.actor.role === 'caretaker'
      ? context.db.caretakers
      : context.db.tenants;
  const user = collection.find((item) => item.id === context.actor.id);

  if (!user?.password || !(await verifyPassword(parsed.data.currentPassword, user.password))) {
    res.status(400).json({ message: 'Current password is incorrect.' });
    return;
  }

  user.password = await hashPassword(parsed.data.newPassword);
  recordAudit(context.db, context.actor, 'changed-password', 'account', context.actor.id);
  writeDb(context.db);
  res.json({ message: 'Password updated successfully.' });
});

export default router;
