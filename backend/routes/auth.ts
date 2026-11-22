import { Response, Router } from 'express';
import { z } from 'zod';
import crypto from 'crypto';
import { createId, DatabaseShape, Landlord, LoginOtpFields, readDb, writeDb, writeDbAndWait } from '../models/store';
import { AuthenticatedRequest, clearAccessCookie, clearLoginOtpChallenge, createAccessToken, hashInvitationToken, hashLoginOtp, hashPassword, requireAuth, setAccessCookie, verifyPassword } from '../middleware/security';
import { addDays, FREE_TRIAL_DAYS } from '../utils/trial';
import { buildPlatformWorkspace, buildWorkspace, getWorkspaceContext, reconcilePropertyOccupancy, recordAudit } from '../services/domain/workspace';
import { paymentService } from '../services/domain/payment-service';
import { reconcileMonthlyRentBalances } from '../services/domain/finance';
import { email, validationMessage } from '../services/domain/validation';
import { isEmailConfigured, sendLoginOtp, sendPasswordReset } from '../services/integrations/email';
import { notifyPlatformAdmins } from '../services/domain/platform-notifications';

const router = Router();

const signupSchema = z.object({
  firstName: z.string().trim().min(2, 'Enter your first name.'),
  lastName: z.string().trim().min(2, 'Enter your last name.'),
  username: z.string().trim().min(3, 'Username must contain at least 3 characters.').regex(/^[a-zA-Z0-9_.-]+$/, 'Username may contain letters, numbers, dots, hyphens and underscores.'),
  email,
  password: z.string().min(8, 'Password must contain at least 8 characters.')
});

router.get('/co-owner-invitations/:token', (req, res) => {
  const coOwner = readDb().coOwners.find((item) => item.invitationTokenHash === hashInvitationToken(req.params.token));
  if (!coOwner || !coOwner.invitationExpiresAt || new Date(coOwner.invitationExpiresAt).getTime() <= Date.now()) {
    res.status(404).json({ message: 'This co-owner invitation is invalid or has expired.' });
    return;
  }
  res.json({ name: coOwner.name, email: coOwner.email, phone: coOwner.phone });
});

router.post('/co-owner-invitations/accept', async (req, res) => {
  const parsed = coOwnerInviteSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ message: validationMessage(parsed.error) });
    return;
  }
  const db = readDb();
  const coOwner = db.coOwners.find((item) => item.invitationTokenHash === hashInvitationToken(parsed.data.token));
  if (!coOwner || !coOwner.invitationExpiresAt || new Date(coOwner.invitationExpiresAt).getTime() <= Date.now()) {
    res.status(400).json({ message: 'This co-owner invitation is invalid or has expired.' });
    return;
  }
  coOwner.name = parsed.data.fullName;
  coOwner.phone = parsed.data.phone;
  coOwner.password = await hashPassword(parsed.data.password);
  coOwner.profileCompleted = true;
  delete coOwner.invitationTokenHash;
  delete coOwner.invitationExpiresAt;
  const landlord = db.landlords.find((item) => item.id === coOwner.landlordId);
  if (!landlord) {
    res.status(400).json({ message: 'The workspace for this invitation is unavailable.' });
    return;
  }
  const actor = { id: coOwner.id, name: coOwner.name, role: 'co_owner' as const, landlordId: coOwner.landlordId, propertyIds: coOwner.propertyIds };
  recordAudit(db, actor, 'completed-invitation', 'co-owner-account', coOwner.id);
  writeDb(db);
  res.json({ message: 'Profile completed. Sign in with your email and new password.' });
});

const loginSchema = z.object({
  identifier: z.string().trim().min(1, 'Username or email is required.'),
  password: z.string().min(1, 'Password is required.')
});
const loginOtpSchema = z.object({
  challengeId: z.string().min(32),
  code: z.string().regex(/^\d{6}$/, 'Enter the six-digit code sent to your email.')
});
const resetRequestSchema = z.object({ identifier: z.string().trim().min(1, 'Username or email is required.') });
const resetSchema = z.object({ token: z.string().min(32), password: z.string().min(8, 'Password must contain at least 8 characters.') });
const loginOtpLifetimeMs = 10 * 60 * 1000;
const loginOtpCooldownMs = 60 * 1000;
const loginOtpMaxAttempts = 5;

type LoginMfaUser = LoginOtpFields & {
  id: string;
  email: string;
  role?: 'super_admin' | 'landlord' | 'co_owner' | 'caretaker' | 'tenant';
};

class LoginMfaError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

function maskEmail(value: string) {
  const [localPart, domain] = value.split('@');
  if (!domain) return 'your registered email';
  return `${localPart.slice(0, 1)}***@${domain}`;
}

function emailDeliveryErrorDetails(error: unknown) {
  if (!(error instanceof Error)) return { errorType: typeof error };
  const mailError = error as Error & {
    code?: unknown;
    command?: unknown;
    responseCode?: unknown;
    errno?: unknown;
    syscall?: unknown;
  };
  return {
    errorName: error.name,
    ...(typeof mailError.code === 'string' ? { code: mailError.code } : {}),
    ...(typeof mailError.command === 'string' ? { command: mailError.command } : {}),
    ...(typeof mailError.responseCode === 'number' ? { responseCode: mailError.responseCode } : {}),
    ...(typeof mailError.errno === 'string' || typeof mailError.errno === 'number' ? { errno: mailError.errno } : {}),
    ...(typeof mailError.syscall === 'string' ? { syscall: mailError.syscall } : {})
  };
}

async function issueLoginOtp(db: DatabaseShape, user: LoginMfaUser, options: { allowCooldownBypass?: boolean } = {}) {
  if (!user.email.trim()) {
    throw new LoginMfaError(403, 'An email address is required for sign-in verification. Contact your landlord.');
  }
  const now = Date.now();
  const lastSentAt = user.loginOtpSentAt ? new Date(user.loginOtpSentAt).getTime() : 0;
  if (!options.allowCooldownBypass && lastSentAt && now - lastSentAt < loginOtpCooldownMs) {
    throw new LoginMfaError(429, 'A verification code was sent recently. Check your email or wait a minute before trying again.');
  }

  const challengeId = crypto.randomBytes(32).toString('hex');
  const code = String(crypto.randomInt(0, 1_000_000)).padStart(6, '0');
  user.loginOtpChallengeHash = hashInvitationToken(challengeId);
  user.loginOtpHash = hashLoginOtp(challengeId, code);
  user.loginOtpExpiresAt = new Date(now + loginOtpLifetimeMs).toISOString();
  user.loginOtpAttempts = 0;
  user.loginOtpSentAt = new Date(now).toISOString();
  await writeDbAndWait(db);

  try {
    await sendLoginOtp({ email: user.email, code });
  } catch {
    console.error('Sign-in verification email delivery failed.');
    clearLoginOtpChallenge(user);
    await writeDbAndWait(db);
    throw new LoginMfaError(503, 'We could not email your sign-in code. Verify email settings and try again.');
  }

  return {
    mfaRequired: true as const,
    challengeId,
    emailHint: maskEmail(user.email),
    message: `A six-digit verification code was sent to ${maskEmail(user.email)}.`
  };
}

function identityForLoginOtp(db: DatabaseShape, user: LoginMfaUser) {
  switch (user.role) {
    case 'super_admin': {
      const account = db.superAdmins.find((item) => item.id === user.id);
      return account ? { user: account, role: 'super_admin' as const, landlordId: 'platform', name: account.name } : null;
    }
    case 'landlord': {
      const account = db.landlords.find((item) => item.id === user.id);
      return account ? { user: account, role: 'landlord' as const, landlordId: account.id, name: account.name } : null;
    }
    case 'co_owner': {
      const account = db.coOwners.find((item) => item.id === user.id);
      return account ? { user: account, role: 'co_owner' as const, landlordId: account.landlordId, name: account.name } : null;
    }
    case 'caretaker': {
      const account = db.caretakers.find((item) => item.id === user.id);
      return account ? { user: account, role: 'caretaker' as const, landlordId: account.landlordId, name: account.fullName } : null;
    }
    case 'tenant': {
      const account = db.tenants.find((item) => item.id === user.id && item.status !== 'vacated' && item.accountActive !== false);
      return account ? { user: account, role: 'tenant' as const, landlordId: account.landlordId, name: account.fullName } : null;
    }
    case undefined: {
      const account = db.tenants.find((item) => item.id === user.id && item.status !== 'vacated' && item.accountActive !== false);
      return account ? { user: account, role: 'tenant' as const, landlordId: account.landlordId, name: account.fullName } : null;
    }
  }
}

async function establishSession(
  db: DatabaseShape,
  identity: NonNullable<ReturnType<typeof findByIdentifier>>,
  res: Response
) {
  if (identity.role === 'super_admin') {
    const actor = { id: identity.user.id, name: identity.name, role: 'super_admin' as const, landlordId: 'platform' as const };
    await writeDbAndWait(db);
    setAccessCookie(res, createAccessToken({ sub: identity.user.id, role: identity.role, landlordId: 'platform' }));
    res.json({ message: 'Welcome to the Nyumbara administration console.', workspace: buildPlatformWorkspace(db, actor) });
    return;
  }
  const landlord = db.landlords.find((item) => item.id === identity.landlordId);
  if (!landlord) {
    res.status(401).json({ message: 'The workspace for this account is unavailable.' });
    return;
  }
  if (landlord.accountStatus === 'deactivated' || landlord.accountStatus === 'archived') {
    res.status(401).json({ message: 'This landlord workspace is deactivated. Contact Nyumbara support.' });
    return;
  }
  const propertyIds = identity.role === 'caretaker' || identity.role === 'co_owner'
    ? identity.user.propertyIds || []
    : identity.role === 'tenant' ? [identity.user.propertyId] : undefined;
  const actor = {
    id: identity.user.id,
    name: identity.name,
    role: identity.role,
    landlordId: identity.landlordId,
    propertyId: propertyIds?.[0],
    propertyIds
  };
  reconcileMonthlyRentBalances(db, landlord.id);
  reconcilePropertyOccupancy(db, landlord.id);
  recordAudit(db, actor, 'signed-in', 'session', identity.user.id);
  await writeDbAndWait(db);
  setAccessCookie(res, createAccessToken({ sub: identity.user.id, role: identity.role, landlordId: identity.landlordId }));
  res.json({ message: 'Welcome back to Nyumbara.', workspace: buildWorkspace(db, landlord, actor) });
}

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
const coOwnerInviteSchema = z.object({
  token: z.string().min(32),
  fullName: z.string().trim().min(2, 'Enter your full name.'),
  phone: z.string().trim().min(3, 'Enter your phone number.'),
  password: z.string().min(8, 'Password must contain at least 8 characters.')
});

function findByIdentifier(db: ReturnType<typeof readDb>, identifier: string) {
  const normalized = identifier.trim().toLowerCase();
  const superAdmin = db.superAdmins.find((item) => item.email.toLowerCase() === normalized || item.username.toLowerCase() === normalized);
  if (superAdmin) return { user: superAdmin, role: 'super_admin' as const, landlordId: 'platform', name: superAdmin.name };
  const landlord = db.landlords.find((item) => item.email.toLowerCase() === normalized || item.username?.toLowerCase() === normalized);
  if (landlord) return { user: landlord, role: 'landlord' as const, landlordId: landlord.id, name: landlord.name };
  const coOwner = db.coOwners.find((item) => item.email.toLowerCase() === normalized);
  if (coOwner) return { user: coOwner, role: 'co_owner' as const, landlordId: coOwner.landlordId, name: coOwner.name };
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
  if ([...db.landlords, ...db.coOwners, ...db.caretakers, ...db.tenants].some((item) => item.email.toLowerCase() === parsed.data.email || item.username?.toLowerCase() === parsed.data.username.toLowerCase())) {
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
    accountStatus: 'active',
    createdAt: now.toISOString(),
    trialEndsAt: addDays(now, FREE_TRIAL_DAYS).toISOString(),
    subscriptionStatus: 'trial',
    plan: 'free-trial'
  };
  db.landlords.push(landlord);
  const actor = { id: landlord.id, name: landlord.name, role: 'landlord' as const, landlordId: landlord.id };
  recordAudit(db, actor, 'created', 'landlord-account', landlord.id, 'Landlord account created.');
  try {
    await notifyPlatformAdmins(db, { type: 'landlord-signup', landlord });
    const challenge = await issueLoginOtp(db, landlord);
    res.status(201).json({ ...challenge, message: `Account created. Your two-month free trial has started. ${challenge.message}` });
  } catch (error) {
    if (!(error instanceof LoginMfaError)) throw error;
    res.status(error.status).json({ message: error.message });
  }
});

router.post('/login', async (req, res) => {
  const parsed = loginSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ message: validationMessage(parsed.error) });
    return;
  }

  clearAccessCookie(res);
  const db = readDb();
  const identity = findByIdentifier(db, parsed.data.identifier);
  if (!identity?.user.password || !(await verifyPassword(parsed.data.password, identity.user.password))) {
    res.status(401).json({ message: 'Invalid email or password.' });
    return;
  }
  const landlord = db.landlords.find((item) => item.id === identity.landlordId);
  if (landlord?.accountStatus === 'deactivated' || landlord?.accountStatus === 'archived') {
    res.status(403).json({ message: 'This landlord workspace is deactivated. Contact Nyumbara support.' });
    return;
  }

  try {
    const challenge = await issueLoginOtp(db, identity.user, { allowCooldownBypass: true });
    res.json(challenge);
  } catch (error) {
    if (!(error instanceof LoginMfaError)) throw error;
    res.status(error.status).json({ message: error.message });
  }
});

router.post('/resend-login-otp', async (req, res) => {
  const parsed = z.object({ challengeId: z.string().min(32) }).safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ message: validationMessage(parsed.error) });
    return;
  }
  const db = readDb();
  const challengeHash = hashInvitationToken(parsed.data.challengeId);
  const user = [...db.superAdmins, ...db.landlords, ...db.coOwners, ...db.caretakers, ...db.tenants]
    .find((item) => item.loginOtpChallengeHash === challengeHash);
  if (!user || !user.loginOtpExpiresAt || new Date(user.loginOtpExpiresAt).getTime() <= Date.now()) {
    res.status(401).json({ message: 'The verification session has expired. Sign in again to request a new code.' });
    return;
  }
  try {
    const challenge = await issueLoginOtp(db, user);
    res.json(challenge);
  } catch (error) {
    if (!(error instanceof LoginMfaError)) throw error;
    res.status(error.status).json({ message: error.message });
  }
});

router.post('/verify-login-otp', async (req, res) => {
  const parsed = loginOtpSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ message: validationMessage(parsed.error) });
    return;
  }

  const db = readDb();
  const challengeHash = hashInvitationToken(parsed.data.challengeId);
  const user = [...db.superAdmins, ...db.landlords, ...db.coOwners, ...db.caretakers, ...db.tenants]
    .find((item) => item.loginOtpChallengeHash === challengeHash);
  if (!user) {
    res.status(401).json({ message: 'The verification code is invalid or has expired. Sign in again to request a new code.' });
    return;
  }
  if (!user.loginOtpExpiresAt || new Date(user.loginOtpExpiresAt).getTime() <= Date.now()) {
    clearLoginOtpChallenge(user, false);
    await writeDbAndWait(db);
    res.status(401).json({ message: 'The verification code is invalid or has expired. Sign in again to request a new code.' });
    return;
  }
  if ((user.loginOtpAttempts || 0) >= loginOtpMaxAttempts) {
    clearLoginOtpChallenge(user, false);
    await writeDbAndWait(db);
    res.status(401).json({ message: 'The verification code is invalid or has expired. Sign in again to request a new code.' });
    return;
  }

  const expectedHash = Buffer.from(user.loginOtpHash || '', 'hex');
  const actualHash = Buffer.from(hashLoginOtp(parsed.data.challengeId, parsed.data.code), 'hex');
  if (expectedHash.length !== actualHash.length || !crypto.timingSafeEqual(expectedHash, actualHash)) {
    user.loginOtpAttempts = (user.loginOtpAttempts || 0) + 1;
    if (user.loginOtpAttempts >= loginOtpMaxAttempts) clearLoginOtpChallenge(user, false);
    await writeDbAndWait(db);
    res.status(401).json({ message: 'The verification code is invalid or has expired. Sign in again to request a new code.' });
    return;
  }

  clearLoginOtpChallenge(user);
  const identity = identityForLoginOtp(db, user);
  if (!identity) {
    await writeDbAndWait(db);
    res.status(401).json({ message: 'This account is no longer available.' });
    return;
  }
  await establishSession(db, identity, res);
});

router.post('/forgot-password', async (req, res) => {
  const parsed = resetRequestSchema.safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ message: validationMessage(parsed.error) }); return; }
  if (process.env.NODE_ENV === 'production' && !isEmailConfigured()) {
    res.status(503).json({ message: 'Password reset email is temporarily unavailable. Please try again later or contact support.' });
    return;
  }
  const db = readDb();
  const identity = findByIdentifier(db, parsed.data.identifier);
  console.info('Password reset request processed.', {
    accountFound: Boolean(identity?.user.email),
    role: identity?.role ?? 'unknown',
    emailConfigured: isEmailConfigured()
  });
  if (identity?.user.email) {
    const token = crypto.randomBytes(32).toString('hex');
    identity.user.passwordResetTokenHash = hashInvitationToken(token);
    identity.user.passwordResetExpiresAt = new Date(Date.now() + 60 * 60 * 1000).toISOString();
    await writeDbAndWait(db);
    try {
      const delivery = await sendPasswordReset({ email: identity.user.email, name: identity.name, token });
      if (!delivery.delivered && process.env.NODE_ENV !== 'production') {
        res.json({ message: `If the account exists, use this local reset link: ${delivery.url}` });
        return;
      }
    } catch (error) {
      delete identity.user.passwordResetTokenHash;
      delete identity.user.passwordResetExpiresAt;
      await writeDbAndWait(db);
      console.error('Password reset email delivery failed.', emailDeliveryErrorDetails(error));
    }
  }
  res.json({ message: 'If the account exists, a password reset link has been sent.' });
});

router.post('/reset-password', async (req, res) => {
  const parsed = resetSchema.safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ message: validationMessage(parsed.error) }); return; }
  const db = readDb();
  const collections = [db.superAdmins, db.landlords, db.coOwners, db.caretakers, db.tenants];
  const user = collections.flat().find((item) => item.passwordResetTokenHash === hashInvitationToken(parsed.data.token));
  if (!user || !user.passwordResetExpiresAt || new Date(user.passwordResetExpiresAt).getTime() <= Date.now()) {
    res.status(400).json({ message: 'This password reset link is invalid or has expired.' }); return;
  }
  user.password = await hashPassword(parsed.data.password);
  clearLoginOtpChallenge(user);
  delete user.passwordResetTokenHash;
  delete user.passwordResetExpiresAt;
  await writeDbAndWait(db);
  clearAccessCookie(res);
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
  clearLoginOtpChallenge(caretaker);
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
  if (tenant.username && [...db.landlords, ...db.coOwners, ...db.caretakers, ...db.tenants].some((item) => item.id !== tenant.id && item.username?.toLowerCase() === tenant.username!.toLowerCase())) {
    res.status(409).json({ message: 'That username is already used by another account.' });
    return;
  }
  tenant.phone = parsed.data.phone;
  tenant.password = await hashPassword(parsed.data.password);
  clearLoginOtpChallenge(tenant);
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

router.get('/me', requireAuth, async (req: AuthenticatedRequest, res) => {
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
  let context = getWorkspaceContext(req, res);
  if (!context) return;
  if (context.access.locked && ['landlord', 'co_owner', 'caretaker'].includes(context.actor.role)) {
    await paymentService.reconcileCompletedSubscription(context.landlord.id);
    context = getWorkspaceContext(req, res);
    if (!context) return;
  }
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
    : context.actor.role === 'co_owner'
      ? context.db.coOwners
      : context.actor.role === 'caretaker'
      ? context.db.caretakers
      : context.db.tenants;
  const user = collection.find((item) => item.id === context.actor.id);

  if (!user?.password || !(await verifyPassword(parsed.data.currentPassword, user.password))) {
    res.status(400).json({ message: 'Current password is incorrect.' });
    return;
  }

  user.password = await hashPassword(parsed.data.newPassword);
  clearLoginOtpChallenge(user);
  recordAudit(context.db, context.actor, 'changed-password', 'account', context.actor.id);
  writeDb(context.db);
  res.json({ message: 'Password updated successfully.' });
});

export default router;
