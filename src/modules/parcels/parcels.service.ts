import type { PoolClient } from 'pg';
import { pool, withTransaction } from '../../db/pool.js';
import { badRequest, conflict, forbidden, notFound } from '../../lib/http-error.js';
import type { AuthUser } from '../../middleware/auth.js';
import type {
  BuildingInput,
  CreateParcelInput,
  ListQuery,
  Polygon,
  StatusInput,
  TransferInput,
  UpdateParcelInput,
} from './parcels.schemas.js';

type Queryable = Pick<PoolClient, 'query'>;

// Parcels larger than this (200 hectares) are almost certainly digitising mistakes.
const MAX_PARCEL_AREA_SQM = 2_000_000;
// Neighbouring parcels share edges; ignore overlaps smaller than this.
const OVERLAP_TOLERANCE_SQM = 1;

const GEOM = 'ST_SetSRID(ST_GeomFromGeoJSON($1), 4326)';

const PARCEL_COLUMNS = `
  p.id,
  p.plan_number AS "planNumber",
  p.title,
  p.land_use AS "landUse",
  p.zoning,
  p.address,
  p.lga,
  p.state,
  p.legal_description AS "legalDescription",
  p.survey_date AS "surveyDate",
  p.area_sqm AS "areaSqm",
  p.status,
  p.status_note AS "statusNote",
  p.verified_at AS "verifiedAt",
  p.is_sample AS "isSample",
  p.surveyed_by AS "surveyedById",
  p.created_at AS "createdAt",
  p.updated_at AS "updatedAt",
  ST_AsGeoJSON(p.boundary, 7)::json AS boundary,
  ST_AsGeoJSON(p.location, 7)::json AS location,
  s.full_name AS "surveyorName",
  o.full_name AS "ownerName",
  o.owner_type AS "ownerType",
  o.phone AS "ownerPhone",
  o.email AS "ownerEmail",
  os.title_type AS "titleType",
  os.title_number AS "titleNumber",
  os.acquired_on AS "acquiredOn",
  (SELECT count(*) FROM buildings b WHERE b.parcel_id = p.id) AS "buildingCount"`;

const PARCEL_FROM = `
  FROM parcels p
  LEFT JOIN users s ON s.id = p.surveyed_by
  LEFT JOIN ownerships os ON os.parcel_id = p.id AND os.is_current
  LEFT JOIN owners o ON o.id = os.owner_id`;

interface ParcelRow {
  id: string;
  planNumber: string;
  title: string;
  landUse: string;
  zoning: string | null;
  address: string;
  lga: string;
  state: string;
  legalDescription: string | null;
  surveyDate: string | null;
  areaSqm: number;
  status: 'pending' | 'verified' | 'disputed';
  statusNote: string | null;
  verifiedAt: string | null;
  isSample: boolean;
  surveyedById: string | null;
  createdAt: string;
  updatedAt: string;
  boundary: Polygon;
  location: { type: 'Point'; coordinates: [number, number] };
  surveyorName: string | null;
  ownerName: string | null;
  ownerType: string | null;
  ownerPhone: string | null;
  ownerEmail: string | null;
  titleType: string | null;
  titleNumber: string | null;
  acquiredOn: string | null;
  buildingCount: number;
}

/** "Adebayo Okonkwo" -> "A. O•••••••". Owner identities are only shown in full to signed-in users. */
export function maskName(name: string | null): string | null {
  if (!name) return null;
  const parts = name.trim().split(/\s+/);
  const first = parts[0] ?? '';
  const last = parts.length > 1 ? parts[parts.length - 1]! : '';
  const initial = first ? `${first[0]!.toUpperCase()}.` : '';
  const masked = last ? `${last[0]!.toUpperCase()}${'•'.repeat(Math.max(last.length - 1, 2))}` : '';
  return [initial, masked].filter(Boolean).join(' ');
}

/** Shows only the last four characters of a title number, e.g. "••••3021". */
export function maskTitleNumber(value: string | null): string | null {
  if (!value) return null;
  return value.length <= 4 ? '••••' : `••••${value.slice(-4)}`;
}

function present(row: ParcelRow, viewer?: AuthUser) {
  const signedIn = Boolean(viewer);
  const { ownerName, ownerPhone, ownerEmail, titleNumber, surveyedById, ...rest } = row;
  return {
    ...rest,
    owner: ownerName
      ? {
          name: signedIn ? ownerName : maskName(ownerName),
          type: row.ownerType,
          phone: signedIn ? ownerPhone : null,
          email: signedIn ? ownerEmail : null,
        }
      : null,
    titleNumber: signedIn ? titleNumber : maskTitleNumber(titleNumber),
    canEdit: Boolean(viewer && (viewer.role === 'admin' || viewer.id === surveyedById)),
  };
}

async function inspectBoundary(db: Queryable, boundary: Polygon, excludeId?: string) {
  const geojson = JSON.stringify(boundary);
  const { rows } = await db.query<{ valid: boolean; reason: string; area: number }>(
    `SELECT ST_IsValid(g) AS valid, ST_IsValidReason(g) AS reason,
            CASE WHEN ST_IsValid(g) THEN ST_Area(g::geography) ELSE 0 END AS area
     FROM (SELECT ${GEOM} AS g) AS input`,
    [geojson],
  );
  const check = rows[0]!;
  if (!check.valid) {
    throw badRequest('The boundary is not a valid polygon', {
      boundary: `The boundary lines cross or touch themselves (${check.reason}). Check the order of the corner points.`,
    });
  }
  if (check.area > MAX_PARCEL_AREA_SQM) {
    throw badRequest('The boundary is too large', {
      boundary: `This boundary covers ${(check.area / 10_000).toFixed(1)} ha. Parcels above 200 ha are rejected as likely mistakes.`,
    });
  }

  const overlaps = await db.query<{ planNumber: string; overlapSqm: number }>(
    `SELECT p.plan_number AS "planNumber",
            ST_Area(ST_Intersection(p.boundary, ${GEOM})::geography) AS "overlapSqm"
     FROM parcels p
     WHERE ST_Intersects(p.boundary, ${GEOM})
       AND ($2::uuid IS NULL OR p.id <> $2::uuid)
       AND ST_Area(ST_Intersection(p.boundary, ${GEOM})::geography) > $3
     LIMIT 5`,
    [geojson, excludeId ?? null, OVERLAP_TOLERANCE_SQM],
  );
  if (overlaps.rows.length) {
    const list = overlaps.rows
      .map((row) => `${row.planNumber} (${Math.round(row.overlapSqm)} m²)`)
      .join(', ');
    throw conflict('The boundary overlaps a registered parcel', {
      boundary: `This boundary overlaps ${list}. Parcels in the registry cannot overlap.`,
    });
  }
}

async function findRow(db: Queryable, where: string, value: string) {
  const { rows } = await db.query<ParcelRow>(
    `SELECT ${PARCEL_COLUMNS} ${PARCEL_FROM} WHERE ${where}`,
    [value],
  );
  return rows[0];
}

async function upsertOwner(db: Queryable, owner: TransferInput['owner']) {
  const { rows } = await db.query<{ id: string }>(
    `INSERT INTO owners (full_name, owner_type, phone, email) VALUES ($1, $2, $3, $4) RETURNING id`,
    [owner.fullName, owner.ownerType, owner.phone ?? null, owner.email ?? null],
  );
  return rows[0]!.id;
}

async function recordOwnership(
  db: Queryable,
  parcelId: string,
  input: TransferInput,
  recordedBy: string,
) {
  const ownerId = await upsertOwner(db, input.owner);
  await db.query('UPDATE ownerships SET is_current = false WHERE parcel_id = $1 AND is_current', [
    parcelId,
  ]);
  await db.query(
    `INSERT INTO ownerships (parcel_id, owner_id, title_type, title_number, acquired_on, recorded_by)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [
      parcelId,
      ownerId,
      input.ownership.titleType,
      input.ownership.titleNumber ?? null,
      input.ownership.acquiredOn ?? null,
      recordedBy,
    ],
  );
}

async function assertCanEdit(db: Queryable, parcelId: string, user: AuthUser) {
  const { rows } = await db.query<{ surveyedBy: string | null }>(
    'SELECT surveyed_by AS "surveyedBy" FROM parcels WHERE id = $1 FOR UPDATE',
    [parcelId],
  );
  const parcel = rows[0];
  if (!parcel) throw notFound('Parcel not found');
  if (user.role !== 'admin' && parcel.surveyedBy !== user.id) {
    throw forbidden('Only the surveyor who registered this parcel or an administrator can change it');
  }
}

export async function listParcels(query: ListQuery, viewer?: AuthUser) {
  const conditions: string[] = [];
  const values: unknown[] = [];
  const add = (sql: string, value: unknown) => {
    values.push(value);
    conditions.push(sql.replaceAll('?', `$${values.length}`));
  };

  if (query.q) {
    add(
      `(p.plan_number ILIKE ? OR p.title ILIKE ? OR p.address ILIKE ? OR o.full_name ILIKE ?)`,
      `%${query.q.replace(/[%_\\]/g, '\\$&')}%`,
    );
  }
  if (query.landUse) add('p.land_use = ?', query.landUse);
  if (query.status) add('p.status = ?', query.status);
  if (query.mine && viewer) add('p.surveyed_by = ?', viewer.id);
  if (query.bbox) {
    values.push(...query.bbox);
    const n = values.length;
    conditions.push(
      `p.boundary && ST_MakeEnvelope($${n - 3}, $${n - 2}, $${n - 1}, $${n}, 4326)`,
    );
  }
  values.push(query.limit);

  const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
  const { rows } = await pool.query<ParcelRow>(
    `SELECT ${PARCEL_COLUMNS} ${PARCEL_FROM} ${where}
     ORDER BY p.created_at DESC LIMIT $${values.length}`,
    values,
  );

  return {
    type: 'FeatureCollection' as const,
    features: rows.map((row) => {
      const { boundary, ...properties } = present(row, viewer);
      return { type: 'Feature' as const, id: row.id, geometry: boundary, properties };
    }),
  };
}

export async function getParcel(id: string, viewer?: AuthUser) {
  const row = await findRow(pool, 'p.id = $1', id);
  if (!row) throw notFound('Parcel not found');

  const [history, buildings] = await Promise.all([
    pool.query(
      `SELECT os.id, o.full_name AS "ownerName", o.owner_type AS "ownerType",
              os.title_type AS "titleType", os.title_number AS "titleNumber",
              os.acquired_on AS "acquiredOn", os.is_current AS "isCurrent",
              os.created_at AS "recordedAt"
       FROM ownerships os JOIN owners o ON o.id = os.owner_id
       WHERE os.parcel_id = $1 ORDER BY os.created_at DESC`,
      [id],
    ),
    pool.query(
      `SELECT id, name, building_use AS "buildingUse", storeys, year_built AS "yearBuilt",
              ST_AsGeoJSON(location, 7)::json AS location, created_at AS "createdAt"
       FROM buildings WHERE parcel_id = $1 ORDER BY created_at`,
      [id],
    ),
  ]);

  return {
    ...present(row, viewer),
    ownershipHistory: history.rows.map((entry) => ({
      ...entry,
      ownerName: viewer ? entry.ownerName : maskName(entry.ownerName),
      titleNumber: viewer ? entry.titleNumber : maskTitleNumber(entry.titleNumber),
    })),
    buildings: buildings.rows,
  };
}

/** Public lookup used by buyers to check a survey plan number before paying for land. */
export async function verifyPlanNumber(planNumber: string) {
  const row = await findRow(pool, 'upper(p.plan_number) = upper($1)', planNumber.trim());
  if (!row) return { found: false as const, planNumber: planNumber.trim().toUpperCase() };

  const { rows } = await pool.query<{ count: number }>(
    'SELECT count(*) AS count FROM ownerships WHERE parcel_id = $1',
    [row.id],
  );
  const parcel = present(row);
  return {
    found: true as const,
    planNumber: row.planNumber,
    parcel: {
      id: parcel.id,
      title: parcel.title,
      status: parcel.status,
      statusNote: parcel.statusNote,
      landUse: parcel.landUse,
      areaSqm: parcel.areaSqm,
      address: parcel.address,
      lga: parcel.lga,
      state: parcel.state,
      surveyDate: parcel.surveyDate,
      verifiedAt: parcel.verifiedAt,
      isSample: parcel.isSample,
      owner: parcel.owner?.name ?? null,
      titleType: parcel.titleType,
      titleNumber: parcel.titleNumber,
      ownershipRecords: rows[0]?.count ?? 0,
      location: parcel.location,
    },
  };
}

export async function createParcel(input: CreateParcelInput, user: AuthUser) {
  return withTransaction(async (db) => {
    await inspectBoundary(db, input.boundary);
    const { rows } = await db.query<{ id: string }>(
      `INSERT INTO parcels (plan_number, title, land_use, zoning, address, legal_description,
                            survey_date, boundary, location, area_sqm, surveyed_by)
       SELECT $2, $3, $4::land_use, $5, $6, $7, $8::date, g, ST_PointOnSurface(g), ST_Area(g::geography), $9::uuid
       FROM (SELECT ${GEOM} AS g) AS input
       RETURNING id`,
      [
        JSON.stringify(input.boundary),
        input.planNumber,
        input.title,
        input.landUse,
        input.zoning ?? null,
        input.address,
        input.legalDescription ?? null,
        input.surveyDate ?? null,
        user.id,
      ],
    ).catch((error: { code?: string }) => {
      if (error.code === '23505') {
        throw conflict('This plan number is already registered', {
          planNumber: 'A parcel with this plan number already exists',
        });
      }
      throw error;
    });
    const id = rows[0]!.id;
    await recordOwnership(db, id, { owner: input.owner, ownership: input.ownership }, user.id);
    return id;
  });
}

export async function updateParcel(id: string, input: UpdateParcelInput, user: AuthUser) {
  await withTransaction(async (db) => {
    await assertCanEdit(db, id, user);
    if (input.boundary) await inspectBoundary(db, input.boundary, id);

    const columns: Record<string, string> = {
      planNumber: 'plan_number',
      title: 'title',
      landUse: 'land_use',
      zoning: 'zoning',
      address: 'address',
      legalDescription: 'legal_description',
      surveyDate: 'survey_date',
    };
    const sets: string[] = [];
    const values: unknown[] = [id];
    for (const [key, column] of Object.entries(columns)) {
      const value = input[key as keyof UpdateParcelInput];
      if (value !== undefined) {
        values.push(value);
        sets.push(`${column} = $${values.length}`);
      }
    }
    if (input.boundary) {
      values.push(JSON.stringify(input.boundary));
      const g = `ST_SetSRID(ST_GeomFromGeoJSON($${values.length}), 4326)`;
      sets.push(`boundary = ${g}`, `location = ST_PointOnSurface(${g})`, `area_sqm = ST_Area(${g}::geography)`);
    }
    // Any change to a record means it has to be checked again.
    sets.push(
      `status = 'pending'`,
      `status_note = NULL`,
      `verified_by = NULL`,
      `verified_at = NULL`,
      `updated_at = now()`,
    );

    await db.query(`UPDATE parcels SET ${sets.join(', ')} WHERE id = $1`, values).catch(
      (error: { code?: string }) => {
        if (error.code === '23505') {
          throw conflict('This plan number is already registered', {
            planNumber: 'A parcel with this plan number already exists',
          });
        }
        throw error;
      },
    );
  });
}

export async function deleteParcel(id: string, user: AuthUser) {
  await withTransaction(async (db) => {
    await assertCanEdit(db, id, user);
    await db.query('DELETE FROM parcels WHERE id = $1', [id]);
  });
}

export async function transferOwnership(id: string, input: TransferInput, user: AuthUser) {
  await withTransaction(async (db) => {
    await assertCanEdit(db, id, user);
    await recordOwnership(db, id, input, user.id);
    await db.query('UPDATE parcels SET updated_at = now() WHERE id = $1', [id]);
  });
}

export async function setStatus(id: string, input: StatusInput, admin: AuthUser) {
  const { rowCount } = await pool.query(
    `UPDATE parcels
     SET status = $2, status_note = $3,
         verified_by = CASE WHEN $2::parcel_status = 'verified' THEN $4::uuid END,
         verified_at = CASE WHEN $2::parcel_status = 'verified' THEN now() END,
         updated_at = now()
     WHERE id = $1`,
    [id, input.status, input.note ?? null, admin.id],
  );
  if (!rowCount) throw notFound('Parcel not found');
}

export async function addBuilding(parcelId: string, input: BuildingInput, user: AuthUser) {
  return withTransaction(async (db) => {
    await assertCanEdit(db, parcelId, user);
    const point = JSON.stringify(input.location);
    const inside = await db.query<{ inside: boolean }>(
      `SELECT ST_Intersects(boundary, ST_SetSRID(ST_GeomFromGeoJSON($2), 4326)) AS inside
       FROM parcels WHERE id = $1`,
      [parcelId, point],
    );
    if (!inside.rows[0]?.inside) {
      throw badRequest('The building must be inside the parcel', {
        location: 'Place the building inside the parcel boundary',
      });
    }
    const { rows } = await db.query<{ id: string }>(
      `INSERT INTO buildings (parcel_id, name, building_use, storeys, year_built, location, recorded_by)
       VALUES ($1, $2, $3, $4, $5, ST_SetSRID(ST_GeomFromGeoJSON($6), 4326), $7)
       RETURNING id`,
      [parcelId, input.name, input.buildingUse, input.storeys, input.yearBuilt ?? null, point, user.id],
    );
    return rows[0]!.id;
  });
}

export async function deleteBuilding(parcelId: string, buildingId: string, user: AuthUser) {
  await withTransaction(async (db) => {
    await assertCanEdit(db, parcelId, user);
    const { rowCount } = await db.query('DELETE FROM buildings WHERE id = $1 AND parcel_id = $2', [
      buildingId,
      parcelId,
    ]);
    if (!rowCount) throw notFound('Building not found');
  });
}
