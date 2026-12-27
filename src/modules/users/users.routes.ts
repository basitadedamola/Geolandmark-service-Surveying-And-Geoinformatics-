import { Router } from 'express';
import { z } from 'zod';
import { pool } from '../../db/pool.js';
import { badRequest, notFound } from '../../lib/http-error.js';
import { requireAuth, requireRole } from '../../middleware/auth.js';
import { parse } from '../../middleware/validate.js';
import { USER_COLUMNS, type PublicUser } from '../auth/auth.service.js';

export const usersRouter = Router();

usersRouter.use(requireAuth, requireRole('admin'));

usersRouter.get('/', async (_req, res) => {
  const { rows } = await pool.query(
    `SELECT ${USER_COLUMNS},
            (SELECT count(*) FROM parcels p WHERE p.surveyed_by = users.id) AS "parcelCount"
     FROM users ORDER BY (status = 'pending') DESC, created_at DESC`,
  );
  res.json({ users: rows });
});

const updateSchema = z
  .object({
    status: z.enum(['pending', 'active', 'suspended']).optional(),
    role: z.enum(['admin', 'surveyor']).optional(),
  })
  .refine((value) => value.status || value.role, 'Send a status or role');

usersRouter.patch('/:id', async (req, res) => {
  const { id } = parse(z.object({ id: z.uuid() }), req.params);
  const input = parse(updateSchema, req.body);
  if (id === req.user!.id) {
    throw badRequest('You cannot change your own role or status');
  }
  const { rows } = await pool.query<PublicUser>(
    `UPDATE users SET status = COALESCE($2, status), role = COALESCE($3, role), updated_at = now()
     WHERE id = $1 RETURNING ${USER_COLUMNS}`,
    [id, input.status ?? null, input.role ?? null],
  );
  if (!rows[0]) throw notFound('User not found');
  res.json({ user: rows[0] });
});
