import type { NextFunction, Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import { env } from '../config/env.js';
import { pool } from '../db/pool.js';
import { forbidden, unauthorized } from '../lib/http-error.js';

export type Role = 'admin' | 'surveyor';
export type UserStatus = 'pending' | 'active' | 'suspended';

export interface AuthUser {
  id: string;
  role: Role;
  status: UserStatus;
}

declare module 'express-serve-static-core' {
  interface Request {
    user?: AuthUser;
  }
}

export function signToken(userId: string): string {
  return jwt.sign({}, env.JWT_SECRET, {
    subject: userId,
    expiresIn: env.JWT_EXPIRES_IN as jwt.SignOptions['expiresIn'],
  });
}

export function verifyToken(token: string): string {
  try {
    const payload = jwt.verify(token, env.JWT_SECRET);
    if (typeof payload === 'string' || !payload.sub) throw new Error('missing subject');
    return payload.sub;
  } catch {
    throw unauthorized('Your session has expired. Sign in again.');
  }
}

// Role and status are read from the database on every request, so approving or
// suspending an account takes effect immediately instead of when the token expires.
async function loadUser(req: Request): Promise<AuthUser | undefined> {
  const header = req.headers.authorization;
  if (!header?.startsWith('Bearer ')) return undefined;
  const userId = verifyToken(header.slice(7));
  const { rows } = await pool.query<AuthUser>(
    'SELECT id, role, status FROM users WHERE id = $1',
    [userId],
  );
  const user = rows[0];
  if (!user) throw unauthorized('Your account no longer exists.');
  if (user.status === 'suspended') throw forbidden('Your account has been suspended.');
  return user;
}

/** Attaches req.user when a valid token is present, but lets anonymous requests through. */
export async function optionalAuth(req: Request, _res: Response, next: NextFunction) {
  req.user = await loadUser(req);
  next();
}

export async function requireAuth(req: Request, _res: Response, next: NextFunction) {
  const user = await loadUser(req);
  if (!user) throw unauthorized();
  req.user = user;
  next();
}

/** Only active accounts with one of the given roles may continue. Use after requireAuth. */
export function requireRole(...roles: Role[]) {
  return (req: Request, _res: Response, next: NextFunction) => {
    const user = req.user;
    if (!user) throw unauthorized();
    if (user.status !== 'active') {
      throw forbidden('Your account is waiting for approval by an administrator.');
    }
    if (!roles.includes(user.role)) throw forbidden();
    next();
  };
}
