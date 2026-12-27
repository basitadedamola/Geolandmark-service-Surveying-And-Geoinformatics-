import { Router } from 'express';
import { z } from 'zod';
import { optionalAuth, requireAuth, requireRole } from '../../middleware/auth.js';
import { parse } from '../../middleware/validate.js';
import {
  buildingSchema,
  createParcelSchema,
  listQuerySchema,
  statusSchema,
  transferSchema,
  updateParcelSchema,
} from './parcels.schemas.js';
import * as parcels from './parcels.service.js';

export const parcelsRouter = Router();
export const verifyRouter = Router();

const idParams = z.object({ id: z.uuid('Invalid parcel id') });
const buildingParams = idParams.extend({ buildingId: z.uuid('Invalid building id') });

// Public: anyone can browse the registry and verify a plan number.
// Owner names and title numbers are masked unless the caller is signed in.
parcelsRouter.get('/', optionalAuth, async (req, res) => {
  res.json(await parcels.listParcels(parse(listQuerySchema, req.query), req.user));
});

parcelsRouter.get('/:id', optionalAuth, async (req, res) => {
  const { id } = parse(idParams, req.params);
  res.json(await parcels.getParcel(id, req.user));
});

verifyRouter.get('/:planNumber', async (req, res) => {
  const { planNumber } = parse(z.object({ planNumber: z.string().trim().min(1).max(40) }), req.params);
  res.json(await parcels.verifyPlanNumber(planNumber));
});

// Changes require an approved surveyor or administrator account.
const canWrite = [requireAuth, requireRole('surveyor', 'admin')];

parcelsRouter.post('/', ...canWrite, async (req, res) => {
  const id = await parcels.createParcel(parse(createParcelSchema, req.body), req.user!);
  res.status(201).json(await parcels.getParcel(id, req.user));
});

parcelsRouter.patch('/:id', ...canWrite, async (req, res) => {
  const { id } = parse(idParams, req.params);
  await parcels.updateParcel(id, parse(updateParcelSchema, req.body), req.user!);
  res.json(await parcels.getParcel(id, req.user));
});

parcelsRouter.delete('/:id', ...canWrite, async (req, res) => {
  const { id } = parse(idParams, req.params);
  await parcels.deleteParcel(id, req.user!);
  res.status(204).end();
});

parcelsRouter.post('/:id/transfers', ...canWrite, async (req, res) => {
  const { id } = parse(idParams, req.params);
  await parcels.transferOwnership(id, parse(transferSchema, req.body), req.user!);
  res.status(201).json(await parcels.getParcel(id, req.user));
});

parcelsRouter.post('/:id/buildings', ...canWrite, async (req, res) => {
  const { id } = parse(idParams, req.params);
  await parcels.addBuilding(id, parse(buildingSchema, req.body), req.user!);
  res.status(201).json(await parcels.getParcel(id, req.user));
});

parcelsRouter.delete('/:id/buildings/:buildingId', ...canWrite, async (req, res) => {
  const { id, buildingId } = parse(buildingParams, req.params);
  await parcels.deleteBuilding(id, buildingId, req.user!);
  res.status(204).end();
});

// Only administrators can verify or dispute a record.
parcelsRouter.patch('/:id/status', requireAuth, requireRole('admin'), async (req, res) => {
  const { id } = parse(idParams, req.params);
  await parcels.setStatus(id, parse(statusSchema, req.body), req.user!);
  res.json(await parcels.getParcel(id, req.user));
});
