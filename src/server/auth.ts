import type { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import bcrypt from 'bcryptjs';
import { q } from './db.ts';
import type { Role } from './workflow.ts';

export type AuthUser = { id: number; name: string; role: Role };

const SECRET = process.env.JWT_SECRET ?? (process.env.NODE_ENV === 'production' ? '' : 'dev-only-secret');
if (!SECRET) throw new Error('JWT_SECRET must be set in production');

export async function login(username: string, password: string) {
  const [u] = await q('SELECT * FROM users WHERE username = $1', [username]);
  if (!u || !(await bcrypt.compare(password, u.password_hash))) return null;
  const user: AuthUser = { id: u.id, name: u.name, role: u.role };
  return { token: jwt.sign(user, SECRET, { expiresIn: '12h' }), user };
}

export function requireAuth(req: Request, res: Response, next: NextFunction) {
  const token = req.headers.authorization?.replace(/^Bearer /, '');
  try {
    res.locals.user = jwt.verify(token ?? '', SECRET) as AuthUser;
    next();
  } catch {
    res.status(401).json({ error: 'unauthorized' });
  }
}
