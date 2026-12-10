import { Request, Response } from 'express';
import { completeUserProfile, createUser, findUserByEmail, findUserById } from '../models/userRepo';
import bcrypt from 'bcryptjs';
import * as jwt from 'jsonwebtoken';
import { createHash, randomBytes } from 'crypto';
import { resetPasswordWithToken, savePasswordResetToken } from '../models/userRepo';
import { publishMail } from '../utils/mailQueue';

import { getConfig } from '../../../../libs/shared/config';

const cfg = getConfig();
const accessSecret = cfg.jwt.accessSecret;
const refreshSecret = cfg.jwt.refreshSecret;
const accessExpiry = cfg.jwt.accessExpiry;

function normalizeRole(role: string) {
  const normalized = role.toLowerCase();
  return normalized === 'institutional_admin' ? 'institution_admin' : normalized;
}

function normalizeBatchIds(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((id): id is string => typeof id === 'string') : [];
}

function createAccessToken(user: {
  id: string;
  email: string;
  role: string;
  institution_id?: string | null;
  batch_id?: unknown;
}) {
  return jwt.sign(
    {
      sub: user.id,
      email: user.email,
      role: normalizeRole(user.role),
      institution_id: user.institution_id || '',
      batch_id: normalizeBatchIds(user.batch_id),
    } as unknown as string | Buffer | jwt.JwtPayload,
    accessSecret as unknown as jwt.Secret,
    { expiresIn: accessExpiry } as unknown as jwt.SignOptions
  ) as string;
}

export async function register(req: Request, res: Response) {
  const { email, password } = req.body;
  if (typeof email !== 'string' || typeof password !== 'string' || !email.trim() || password.length < 8) {
    return res.status(400).json({ error: 'a valid email and a password of at least 8 characters are required' });
  }

  const normalizedEmail = String(email).trim().toLowerCase();
  const existing = await findUserByEmail(normalizedEmail);
  if (existing) return res.status(409).json({ error: 'user exists' });

  const hash = await bcrypt.hash(password, Number(process.env.BCRYPT_SALT_ROUNDS || 10));
  const user = await createUser({ email: normalizedEmail, password_hash: hash });

  const token = createAccessToken(user);
  return res.status(201).json({ user: { id: user.id, email: user.email, name: user.name, role: user.role, institution_id: user.institution_id, batch_id: user.batch_id }, token });
}

export async function login(req: Request, res: Response) {
  const { email, password } = req.body;
  if (!email || !password) return res.status(400).json({ error: 'email and password required' });

  const user = await findUserByEmail(String(email).trim().toLowerCase());
  if (!user) return res.status(401).json({ error: 'invalid credentials' });

  const role = normalizeRole(user.role);
  const ok = await bcrypt.compare(password, user.password_hash);
  if (!ok) return res.status(401).json({ error: 'invalid credentials' });

  const token = createAccessToken({ ...user, role });
  return res.json({ token, user: { id: user.id, email: user.email, name: user.name, role, institution_id: user.institution_id, batch_id: user.batch_id } });
}

export async function requestPasswordReset(req: Request, res: Response) {
  const email = req.body?.email;
  if (typeof email !== 'string' || !email.trim()) {
    return res.status(400).json({ error: 'a valid email address is required' });
  }

  const user = await findUserByEmail(email.trim().toLowerCase());
  if (user) {
    const token = randomBytes(32).toString('hex');
    const tokenHash = createHash('sha256').update(token).digest('hex');
    const expiresAt = new Date(Date.now() + 30 * 60 * 1000);
    await savePasswordResetToken(user.id, tokenHash, expiresAt);

    const frontendUrl = new URL(process.env.FRONTEND_URL || 'http://localhost:5173');
    frontendUrl.searchParams.set('resetToken', token);
    try {
      await publishMail({
        to: user.email,
        subject: 'Reset your FIELDLAB password',
        text: `Use this link to reset your password. It expires in 30 minutes: ${frontendUrl.toString()}`,
        html: `<p>Use the link below to reset your FIELDLAB password. It expires in 30 minutes.</p><p><a href="${frontendUrl.toString()}">Reset password</a></p><p>If you did not request this, you can ignore this email.</p>`,
      });
    } catch (error) {
      console.error('Failed to queue password reset email:', error);
    }
  }

  return res.json({ message: 'If an account exists for that email, a password reset link has been sent.' });
}

export async function resetPassword(req: Request, res: Response) {
  const { token, password } = req.body || {};
  if (typeof token !== 'string' || !token || typeof password !== 'string' || password.length < 8) {
    return res.status(400).json({ error: 'a valid reset link and a password of at least 8 characters are required' });
  }

  const tokenHash = createHash('sha256').update(token).digest('hex');
  const passwordHash = await bcrypt.hash(password, Number(process.env.BCRYPT_SALT_ROUNDS || 10));
  const reset = await resetPasswordWithToken(tokenHash, passwordHash);
  if (!reset) return res.status(400).json({ error: 'this password reset link is invalid or has expired' });
  return res.json({ message: 'password updated successfully' });
}

export async function completeProfile(req: Request, res: Response) {
  const name = req.body?.name;
  const batch_id = req.body?.batch_id;
  const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
  if ((name !== undefined && typeof name !== 'string') || typeof batch_id !== 'string' || !uuidPattern.test(batch_id)) {
    return res.status(400).json({ error: 'one valid batch_id is required; name is optional' });
  }
  try {
    const user = await completeUserProfile(req.user!.sub,typeof name === 'string' ? name : '',batch_id);
    if (!user) return res.status(400).json({ error: 'batch not found or profile is already complete' });
    const token = createAccessToken(user);
    return res.json({ token,user });
  } catch (error) {
    console.error(error);
    return res.status(500).json({ error: 'failed to complete profile' });
  }
}

export async function me(req: Request, res: Response) {
  const userId = req.user?.sub;
  if (!userId) return res.status(401).end();
  const user = await findUserById(userId);
  if (!user) return res.status(404).end();
  res.json({ id: user.id, email: user.email, name: user.name, role: normalizeRole(user.role), institution_id: user.institution_id, batch_id: user.batch_id });
}
