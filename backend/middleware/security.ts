import { NextFunction, Request, Response } from 'express';
import crypto from 'crypto';
import bcrypt from 'bcryptjs';
import jwt, { JwtPayload, SignOptions } from 'jsonwebtoken';
import { LoginOtpFields, UserRole } from '../models/store';

export type AuthClaims = {
  sub: string;
  role: UserRole;
  landlordId: string;
};

export interface AuthenticatedRequest extends Request {
  auth?: AuthClaims;
}

const developmentSecret = 'rentflow-local-development-secret-change-before-production';
const userRoles: readonly UserRole[] = ['super_admin', 'landlord', 'co_owner', 'caretaker', 'tenant'];
export const accessCookieName = 'rentflow-access';

function readCookie(header: string | undefined, name: string) {
  if (!header) return null;
  const prefix = `${name}=`;
  const value = header.split(';').map((item) => item.trim()).find((item) => item.startsWith(prefix));
  if (!value) return null;

  try {
    return decodeURIComponent(value.slice(prefix.length));
  } catch {
    return null;
  }
}

export function setAccessCookie(res: Response, token: string) {
  res.cookie(accessCookieName, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge: 12 * 60 * 60 * 1000
  });
}

export function clearAccessCookie(res: Response) {
  res.clearCookie(accessCookieName, { httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production', path: '/' });
}

function jwtSecret() {
  const secret = process.env.JWT_SECRET || developmentSecret;

  if (process.env.NODE_ENV === 'production' && secret === developmentSecret) {
    throw new Error('JWT_SECRET must be configured in production.');
  }

  return secret;
}

export async function hashPassword(password: string) {
  return bcrypt.hash(password, 12);
}

export function hashInvitationToken(token: string) {
  return crypto.createHash('sha256').update(token).digest('hex');
}

export function hashLoginOtp(challengeId: string, code: string) {
  return crypto.createHmac('sha256', jwtSecret()).update(`${challengeId}:${code}`).digest('hex');
}

export function clearLoginOtpChallenge(user: LoginOtpFields, clearSentAt = true) {
  delete user.loginOtpChallengeHash;
  delete user.loginOtpHash;
  delete user.loginOtpExpiresAt;
  delete user.loginOtpAttempts;
  if (clearSentAt) delete user.loginOtpSentAt;
}

export async function verifyPassword(password: string, storedPassword: string) {
  return bcrypt.compare(password, storedPassword);
}

export function createAccessToken(claims: AuthClaims) {
  const options: SignOptions = {
    expiresIn: (process.env.JWT_EXPIRES_IN || '12h') as SignOptions['expiresIn'],
    issuer: 'rentflow-api',
    audience: 'rentflow-web'
  };

  return jwt.sign(
    { role: claims.role, landlordId: claims.landlordId },
    jwtSecret(),
    { ...options, subject: claims.sub }
  );
}

export function decodeAccessToken(token: string): AuthClaims {
  const payload = jwt.verify(token, jwtSecret(), {
    issuer: 'rentflow-api',
    audience: 'rentflow-web'
  }) as JwtPayload;

  if (
    typeof payload.sub !== 'string'
    || typeof payload.role !== 'string'
    || !userRoles.includes(payload.role as UserRole)
    || typeof payload.landlordId !== 'string'
    || !payload.landlordId
  ) {
    throw new Error('Session token is incomplete.');
  }

  return {
    sub: payload.sub,
    role: payload.role as UserRole,
    landlordId: payload.landlordId
  };
}

export function requireAuth(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  const header = req.headers.authorization || '';
  const [scheme, token] = header.split(' ');
  const cookieToken = readCookie(req.headers.cookie, accessCookieName);
  const accessToken = cookieToken || (scheme === 'Bearer' ? token : null);

  if (!accessToken) {
    res.status(401).json({ message: 'Sign in to continue.' });
    return;
  }

  try {
    req.auth = decodeAccessToken(accessToken);
    next();
  } catch {
    res.status(401).json({ message: 'Your session is invalid or has expired. Please sign in again.' });
  }
}
