import { NextFunction, Request, Response } from 'express';
import * as jwt from 'jsonwebtoken';
import { getConfig } from './config';

export type AuthenticatedUser = {
  sub: string;
  role: string;
  institution_id: string;
  batch_id: string[];
  email?: string;
};

declare global {
  namespace Express {
    interface Request {
      user?: AuthenticatedUser;
    }
  }
}

export function authenticate(req: Request, res: Response, next: NextFunction) {
  const authorization = req.headers.authorization;
  const token = authorization?.match(/^Bearer\s+(.+)$/i)?.[1];
  if (!token) return res.status(401).json({ error: 'authentication required' });

  try {
    const payload = jwt.verify(token, getConfig().jwt.accessSecret);
    if (typeof payload === 'string') {
      console.warn('[Auth] Rejected token with a non-object payload');
      return res.status(401).json({ error: 'invalid token' });
    }
    if (typeof payload.sub !== 'string' ||
        typeof payload.role !== 'string' ||
        typeof payload.institution_id !== 'string' ||
        !Array.isArray(payload.batch_id) ||
        payload.batch_id.some((id) => typeof id !== 'string')) {
      const invalidClaims = [
        typeof payload.sub !== 'string' && 'sub',
        typeof payload.role !== 'string' && 'role',
        typeof payload.institution_id !== 'string' && 'institution_id',
        (!Array.isArray(payload.batch_id) || payload.batch_id.some((id) => typeof id !== 'string')) && 'batch_id',
      ].filter((claim): claim is string => Boolean(claim));
      console.warn(`[Auth] Rejected token with invalid claims: ${invalidClaims.join(', ')}`);
      return res.status(401).json({ error: 'invalid token' });
    }
    req.user = {
      sub: payload.sub,
      role: payload.role.toLowerCase(),
      institution_id: payload.institution_id,
      batch_id: payload.batch_id as string[],
      email: typeof payload.email === 'string' ? payload.email : undefined,
    };
    return next();
  } catch (error) {
    const reason = error instanceof Error ? `${error.name}: ${error.message}` : 'unknown verification error';
    console.warn(`[Auth] Token verification failed (${reason})`);
    return res.status(401).json({ error: 'invalid token' });
  }
}

export function requireRoles(...roles: string[]) {
  const allowed = new Set(roles.map((role) => role.toLowerCase()));
  return (req: Request, res: Response, next: NextFunction) => {
    if (!req.user) return res.status(401).json({ error: 'authentication required' });
    if (!allowed.has(req.user.role)) return res.status(403).json({ error: 'insufficient permissions' });
    return next();
  };
}

export function isAdmin(role: string) {
  return role === 'admin' || role === 'institution_admin';
}
