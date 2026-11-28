import { Router, Request, Response } from 'express';
import { login, logout, currentSession, requireRole } from '../services/auth';
import { dbOperations } from '../db/database';

export const authRouter = Router();
export const analyticsRouter = Router();

authRouter.post('/login', (req: Request, res: Response) => {
  const { username, password } = req.body || {};
  const result = typeof username === 'string' && typeof password === 'string' ? login(username, password) : null;
  if (!result) {
    res.status(401).json({ error: 'Invalid username or password' });
    return;
  }
  res.json(result);
});

authRouter.get('/me', (req: Request, res: Response) => {
  const s = currentSession(req);
  if (!s) {
    res.status(401).json({ error: 'Not logged in' });
    return;
  }
  res.json({ username: s.username, role: s.role });
});

authRouter.post('/logout', (req: Request, res: Response) => {
  const s = currentSession(req);
  if (s) logout(s.token);
  res.json({ ok: true });
});

analyticsRouter.get('/', requireRole('lead'), (_req: Request, res: Response) => {
  res.json(dbOperations.getAnalytics(14));
});
