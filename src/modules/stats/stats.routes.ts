import { Router } from 'express';
import { pool } from '../../db/pool.js';

export const statsRouter = Router();

statsRouter.get('/', async (_req, res) => {
  const [totals, byLandUse] = await Promise.all([
    pool.query(`
      SELECT
        (SELECT count(*) FROM parcels) AS parcels,
        (SELECT count(*) FROM parcels WHERE status = 'verified') AS verified,
        (SELECT count(*) FROM parcels WHERE status = 'pending') AS pending,
        (SELECT count(*) FROM parcels WHERE status = 'disputed') AS disputed,
        (SELECT coalesce(sum(area_sqm), 0) FROM parcels) AS "totalAreaSqm",
        (SELECT count(*) FROM buildings) AS buildings,
        (SELECT count(*) FROM users WHERE role = 'surveyor' AND status = 'active') AS surveyors,
        (SELECT bool_or(is_sample) FROM parcels) AS "hasSampleData"`),
    pool.query(`
      SELECT land_use AS "landUse", count(*) AS parcels, sum(area_sqm) AS "areaSqm"
      FROM parcels GROUP BY land_use ORDER BY count(*) DESC`),
  ]);
  res.json({ ...totals.rows[0], byLandUse: byLandUse.rows });
});
