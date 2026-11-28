import crypto from 'crypto';
import { Request, Response, NextFunction } from 'express';

export type Role = 'agent' | 'lead';

interface UserDef { username: string; password: string; role: Role }

// Demo credentials; override via env in any real deployment.
// Read lazily so values from .env (loaded elsewhere at startup) are picked up.
const getUsers = (): UserDef[] => [
  { username: process.env.AGENT_USER || 'agent', password: process.env.AGENT_PASSWORD || 'agent123', role: 'agent' },
  { username: process.env.LEAD_USER || 'lead', password: process.env.LEAD_PASSWORD || 'lead123', role: 'lead' },
];

const SESSION_TTL_MS = 8 * 60 * 60 * 1000;
const sessions = new Map<string, { username: string; role: Role; expires: number }>();

function safeEqual(a: string, b: string): boolean {
  const ha = crypto.createHash('sha256').update(a).digest();
  const hb = crypto.createHash('sha256').update(b).digest();
  return crypto.timingSafeEqual(ha, hb);
}

export function login(username: string, password: string) {
  const user = getUsers().find((u) => u.username === username);
  // Compare even when user is missing to keep timing uniform
  const ok = safeEqual(password, user ? user.password : crypto.randomBytes(8).toString('hex'));
  if (!user || !ok) return null;
  const token = crypto.randomBytes(32).toString('hex');
  sessions.set(token, { username: user.username, role: user.role, expires: Date.now() + SESSION_TTL_MS });
  return { token, username: user.username, role: user.role };
}

export function logout(token: string) {
  sessions.delete(token);
}

function sessionFor(req: Request) {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : '';
  const s = token ? sessions.get(token) : undefined;
  if (!s) return null;
  if (s.expires < Date.now()) {
    sessions.delete(token);
    return null;
  }
  return { token, ...s };
}

/** Agents and team leads may use agent features; only leads may use lead features. */
export function requireRole(role: Role) {
  return (req: Request, res: Response, next: NextFunction) => {
    const s = sessionFor(req);
    if (!s) {
      res.status(401).json({ error: 'Login required' });
      return;
    }
    if (role === 'lead' && s.role !== 'lead') {
      res.status(403).json({ error: 'Team lead access only' });
      return;
    }
    (req as any).session = s;
    next();
  };
}

export const currentSession = sessionFor;
