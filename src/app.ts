import cors from 'cors';
import express from 'express';
import helmet from 'helmet';
import { pinoHttp } from 'pino-http';
import { env } from './config/env.js';
import { pool } from './db/pool.js';
import { logger } from './lib/logger.js';
import { errorHandler, notFoundHandler } from './middleware/error.js';
import { authRouter } from './modules/auth/auth.routes.js';
import { parcelsRouter, verifyRouter } from './modules/parcels/parcels.routes.js';
import { statsRouter } from './modules/stats/stats.routes.js';
import { usersRouter } from './modules/users/users.routes.js';

export function createApp() {
  const app = express();

  app.disable('x-powered-by');
  app.set('trust proxy', 1);
  app.use(helmet());
  app.use(
    cors({
      origin: (origin, callback) => {
        // Requests without an Origin header come from curl, server-side code or the desktop shell.
        if (!origin || env.CORS_ORIGINS.includes(origin)) return callback(null, true);
        callback(null, false);
      },
    }),
  );
  app.use(express.json({ limit: '1mb' }));
  if (env.NODE_ENV !== 'test') app.use(pinoHttp({ logger }));

  app.get('/api/health', async (_req, res) => {
    await pool.query('SELECT 1');
    res.json({ status: 'ok', service: 'geolandmark-api', time: new Date().toISOString() });
  });

  // OSM building footprints and places are contextual map features only; they
  // are deliberately kept outside the registered-parcel/ownership tables.
  app.get('/api/public-map', async (_req, res) => {
    const { rows } = await pool.query<{
      sourceId: string;
      name: string | null;
      featureType: string;
      source: string;
      tags: Record<string, string>;
      sourceUrl: string;
      geometry: { type: string; coordinates: unknown };
    }>(
      `SELECT source_id AS "sourceId", name, feature_type AS "featureType", source,
              tags, source_url AS "sourceUrl", ST_AsGeoJSON(geometry, 7)::json AS geometry
       FROM public_map_features
       ORDER BY source_id`,
    );

    res.json({
      type: 'FeatureCollection',
      features: rows.map((row) => ({
        type: 'Feature',
        id: row.sourceId,
        geometry: row.geometry,
        properties: {
          name: row.name,
          featureType: row.featureType,
          source: row.source,
          tags: row.tags,
          sourceUrl: row.sourceUrl,
        },
      })),
    });
  });

  app.use('/api/auth', authRouter);
  app.use('/api/parcels', parcelsRouter);
  app.use('/api/verify', verifyRouter);
  app.use('/api/stats', statsRouter);
  app.use('/api/users', usersRouter);

  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}
