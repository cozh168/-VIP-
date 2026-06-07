import { IncomingMessage } from 'node:http';
import crypto from 'node:crypto';
import { Role, User } from '../src/types';
import { ServerDB } from './repository';

const tokenPrefix = 'dev-token-';
const signedTokenPrefix = 'lvip';
const defaultSessionTtlSeconds = 8 * 60 * 60;
const defaultFailedLoginLockThreshold = 5;
const defaultLoginLockMinutes = 15;

interface SessionTokenPayload {
  v: 1;
  sub: string;
  role: Role;
  storeId?: string;
  iat: number;
  exp: number;
  nonce: string;
}

interface SessionTokenOptions {
  now?: Date;
  ttlSeconds?: number;
}

type UserWithPassword = User & { passwordHash?: string };

export function isProductionServerMode() {
  return process.env.APP_MODE === 'production' || process.env.VITE_APP_MODE === 'production' || process.env.NODE_ENV === 'production';
}

function getSessionSecret() {
  const secret = process.env.SESSION_SECRET;
  if (isProductionServerMode()) {
    if (!secret || secret.length < 32) throw new Error('生产模式必须配置长度不少于32位的 SESSION_SECRET。');
    return secret;
  }
  return secret || 'laoyou-vip-local-session-secret';
}

function base64UrlEncode(value: string | Buffer) {
  return Buffer.from(value).toString('base64url');
}

function base64UrlJson(payload: SessionTokenPayload) {
  return base64UrlEncode(JSON.stringify(payload));
}

function signPayload(encodedPayload: string) {
  return crypto.createHmac('sha256', getSessionSecret()).update(encodedPayload).digest('base64url');
}

function safeEqual(left: string, right: string) {
  const leftBuffer = Buffer.from(left);
  const rightBuffer = Buffer.from(right);
  return leftBuffer.length === rightBuffer.length && crypto.timingSafeEqual(leftBuffer, rightBuffer);
}

export function hashPassword(password: string, salt = crypto.randomBytes(16).toString('base64url')) {
  const iterations = 120_000;
  const digest = crypto.pbkdf2Sync(password, salt, iterations, 32, 'sha256').toString('base64url');
  return `pbkdf2_sha256$${iterations}$${salt}$${digest}`;
}

export function verifyPassword(password: string, passwordHash?: string) {
  if (!passwordHash || !password) return false;
  const [scheme, rawIterations, salt, expected] = passwordHash.split('$');
  if (scheme !== 'pbkdf2_sha256' || !rawIterations || !salt || !expected) return false;
  const iterations = Number(rawIterations);
  if (!Number.isInteger(iterations) || iterations < 10_000) return false;
  const actual = crypto.pbkdf2Sync(password, salt, iterations, 32, 'sha256').toString('base64url');
  return safeEqual(actual, expected);
}

export function validatePasswordPolicy(password: string) {
  if (!password || password.length < 10) return { ok: false as const, reason: '密码长度不能少于10位' };
  if (password.length > 128) return { ok: false as const, reason: '密码长度不能超过128位' };
  if (/\s/.test(password)) return { ok: false as const, reason: '密码不能包含空格' };
  if (!/[A-Za-z]/.test(password) || !/\d/.test(password)) return { ok: false as const, reason: '密码必须同时包含字母和数字' };
  return { ok: true as const };
}

export function sanitizeUser(user: User): User {
  const { passwordHash: _passwordHash, ...safeUser } = user as UserWithPassword;
  return safeUser as User;
}

export function getUserPasswordHash(user: User) {
  return (user as UserWithPassword).passwordHash;
}

export function setUserPasswordHash(user: User, passwordHash: string) {
  (user as UserWithPassword).passwordHash = passwordHash;
}

export function getLoginLockPolicy() {
  const threshold = Number(process.env.LOGIN_LOCK_THRESHOLD || defaultFailedLoginLockThreshold);
  const lockMinutes = Number(process.env.LOGIN_LOCK_MINUTES || defaultLoginLockMinutes);
  return {
    threshold: Number.isFinite(threshold) && threshold >= 3 ? Math.floor(threshold) : defaultFailedLoginLockThreshold,
    lockMinutes: Number.isFinite(lockMinutes) && lockMinutes >= 1 ? Math.floor(lockMinutes) : defaultLoginLockMinutes
  };
}

export function isUserLoginLocked(user: User, now = new Date()) {
  return Boolean(user.lockedUntil && new Date(user.lockedUntil).getTime() > now.getTime());
}

export function recordFailedLogin(user: User, now = new Date()) {
  const policy = getLoginLockPolicy();
  user.failedLoginCount = (user.failedLoginCount || 0) + 1;
  user.lastLoginFailedAt = now.toISOString();
  if (user.failedLoginCount >= policy.threshold) {
    user.lockedUntil = new Date(now.getTime() + policy.lockMinutes * 60_000).toISOString();
  }
  return {
    locked: isUserLoginLocked(user, now),
    failedLoginCount: user.failedLoginCount,
    lockedUntil: user.lockedUntil
  };
}

export function recordSuccessfulLogin(user: User, now = new Date()) {
  user.failedLoginCount = 0;
  user.lockedUntil = undefined;
  user.lastLoginAt = now.toISOString();
}

export function setUserPassword(user: User, password: string, options: { mustChangePassword?: boolean; now?: Date } = {}) {
  const now = options.now || new Date();
  setUserPasswordHash(user, hashPassword(password));
  user.failedLoginCount = 0;
  user.lockedUntil = undefined;
  user.passwordUpdatedAt = now.toISOString();
  user.passwordResetAt = now.toISOString();
  user.mustChangePassword = Boolean(options.mustChangePassword);
}

export function createSessionToken(user: User, options: SessionTokenOptions = {}) {
  const now = Math.floor((options.now?.getTime() || Date.now()) / 1000);
  const ttlSeconds = Math.max(60, options.ttlSeconds || Number(process.env.SESSION_TTL_SECONDS) || defaultSessionTtlSeconds);
  const payload: SessionTokenPayload = {
    v: 1,
    sub: user.id,
    role: user.role,
    storeId: user.storeId,
    iat: now,
    exp: now + ttlSeconds,
    nonce: crypto.randomBytes(12).toString('base64url')
  };
  const encodedPayload = base64UrlJson(payload);
  return `${signedTokenPrefix}.${encodedPayload}.${signPayload(encodedPayload)}`;
}

function parseSignedToken(rawToken: string): SessionTokenPayload | null {
  const [prefix, encodedPayload, signature] = rawToken.split('.');
  if (prefix !== signedTokenPrefix || !encodedPayload || !signature) return null;
  if (!safeEqual(signPayload(encodedPayload), signature)) return null;
  try {
    const payload = JSON.parse(Buffer.from(encodedPayload, 'base64url').toString('utf8')) as Partial<SessionTokenPayload>;
    if (payload.v !== 1 || !payload.sub || !payload.role || !payload.iat || !payload.exp) return null;
    if (payload.exp <= Math.floor(Date.now() / 1000)) return null;
    return payload as SessionTokenPayload;
  } catch {
    return null;
  }
}

export function verifySessionToken(rawToken: string, db: ServerDB) {
  const payload = parseSignedToken(rawToken);
  if (payload) {
    const user = db.users.find((item) => item.id === payload.sub && item.status === '在职');
    if (!user) return null;
    if (user.role !== payload.role) return null;
    if ((user.storeId || '') !== (payload.storeId || '')) return null;
    return user;
  }

  if (!isProductionServerMode() && rawToken.startsWith(tokenPrefix)) {
    const userId = rawToken.slice(tokenPrefix.length);
    return db.users.find((user) => user.id === userId && user.status === '在职') || null;
  }

  return null;
}

export function getUserFromRequest(req: IncomingMessage, db: ServerDB) {
  const header = req.headers.authorization || '';
  const token = Array.isArray(header) ? header[0] : header;
  if (!token.startsWith('Bearer ')) return null;
  const rawToken = token.slice('Bearer '.length);
  return verifySessionToken(rawToken, db);
}

export function requireRoles(user: User | null, roles: Role[]) {
  return Boolean(user && roles.includes(user.role));
}

export function canViewAll(user: User) {
  return ['boss', 'admin', 'finance', 'system_admin'].includes(user.role);
}

export function isManagerRole(user: User) {
  return ['boss', 'admin', 'store_manager', 'system_admin'].includes(user.role);
}

export function canAccessCustomer(user: User, customer: { storeId: string; salesId?: string }) {
  if (canViewAll(user)) return true;
  if (user.role === 'store_manager' || user.role === 'frontdesk') return customer.storeId === user.storeId;
  if (user.role === 'sales') return customer.salesId === user.id;
  return false;
}
