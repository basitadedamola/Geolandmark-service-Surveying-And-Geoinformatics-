import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { requireAuth } from '../../middleware/auth.js';
import { parse } from '../../middleware/validate.js';
import { loginSchema, registerSchema } from './auth.schemas.js';
import * as auth from './auth.service.js';

export const authRouter = Router();

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 20,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  skip: () => process.env.NODE_ENV === 'test',
  message: { error: { message: 'Too many attempts. Try again in a few minutes.' } },
});

authRouter.post('/register', authLimiter, async (req, res) => {
  const result = await auth.register(parse(registerSchema, req.body));
  res.status(201).json(result);
});

authRouter.post('/login', authLimiter, async (req, res) => {
  res.json(await auth.login(parse(loginSchema, req.body)));
});

authRouter.get('/me', requireAuth, async (req, res) => {
  res.json({ user: await auth.getUser(req.user!.id) });
});
