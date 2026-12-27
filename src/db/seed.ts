import bcrypt from 'bcryptjs';
import { pool, withTransaction } from './pool.js';

// Seeds two local accounts and a set of SAMPLE parcels around Ile-Ife so the map
// has something to show. Sample parcels are flagged with is_sample = true and the
// interface labels them clearly; they are not real survey records.

if (process.env.NODE_ENV === 'production' && process.env.SEED_ALLOW_PRODUCTION !== 'true') {
  console.error('Refusing to seed sample data in production. Set SEED_ALLOW_PRODUCTION=true to override.');
  process.exit(1);
}

const accounts = [
  {
    fullName: 'Registry Administrator',
    email: 'admin@geolandmark.local',
    role: 'admin',
    surcon: null,
    memberSince: '2023-01-01T00:00:00.000Z',
    passwordEnv: 'SEED_ADMIN_PASSWORD',
  },
  {
    fullName: 'Akinpelu Adedamola Basit',
    email: 'adedamolabasit09@gmail.com',
    role: 'surveyor',
    surcon: null,
    memberSince: null,
    passwordEnv: 'SEED_SURVEYOR_PASSWORD',
  },
  {
    fullName: 'Surv. A. O. Abiri',
    email: 'survabiri@geolandmark.local',
    role: 'surveyor',
    surcon: null,
    memberSince: '2023-01-01T00:00:00.000Z',
    passwordEnv: 'SEED_ABIRI_PASSWORD',
  },
] as const;

const M_PER_DEG_LAT = 110_600;
const M_PER_DEG_LNG = 110_400; // at about 7.5° N

/** A rectangle of width × depth metres, rotated by `angle` degrees around its centre. */
function plot(lat: number, lng: number, width: number, depth: number, angle: number) {
  const rad = (angle * Math.PI) / 180;
  const corners = [
    [-width / 2, -depth / 2],
    [width / 2, -depth / 2],
    [width / 2, depth / 2],
    [-width / 2, depth / 2],
  ].map(([x, y]) => {
    const dx = x! * Math.cos(rad) - y! * Math.sin(rad);
    const dy = x! * Math.sin(rad) + y! * Math.cos(rad);
    return [
      Number((lng + dx / M_PER_DEG_LNG).toFixed(7)),
      Number((lat + dy / M_PER_DEG_LAT).toFixed(7)),
    ];
  });
  return { type: 'Polygon', coordinates: [[...corners, corners[0]!]] };
}

/** Places `count` plots side by side along a street starting at (lat, lng). */
function street(lat: number, lng: number, count: number, width: number, depth: number, angle: number) {
  const rad = (angle * Math.PI) / 180;
  return Array.from({ length: count }, (_, i) => {
    const offset = i * (width + 2);
    return plot(
      lat + (offset * Math.sin(rad)) / M_PER_DEG_LAT,
      lng + (offset * Math.cos(rad)) / M_PER_DEG_LNG,
      width,
      depth,
      angle,
    );
  });
}

const boundaries = [
  ...street(7.4898, 4.5524, 4, 18, 30, 12), // Lagere area
  ...street(7.4772, 4.5598, 3, 22, 34, -8), // Enuwa area
  ...street(7.4935, 4.5632, 3, 30, 45, 25), // Mayfair area
  ...street(7.4705, 4.5487, 2, 40, 60, 5), // Ilode area
];

const demoAreas = [
  { name: 'Lagere North', lat: 7.496, lng: 4.550, angle: 8 },
  { name: 'Enuwa East', lat: 7.481, lng: 4.567, angle: -12 },
  { name: 'Mayfair North', lat: 7.501, lng: 4.569, angle: 18 },
  { name: 'Ilode South', lat: 7.462, lng: 4.552, angle: 4 },
  { name: 'Parakin', lat: 7.485, lng: 4.538, angle: -5 },
  { name: 'OAU Campus North', lat: 7.527, lng: 4.531, angle: 12 },
  { name: 'OAU Campus South', lat: 7.509, lng: 4.520, angle: -8 },
  { name: 'Iremo', lat: 7.487, lng: 4.580, angle: 10 },
  { name: 'Ilare', lat: 7.505, lng: 4.584, angle: -14 },
  { name: 'Modakeke Road', lat: 7.465, lng: 4.579, angle: 6 },
  { name: 'Ife West', lat: 7.456, lng: 4.532, angle: -10 },
  { name: 'Ife Central', lat: 7.477, lng: 4.545, angle: 15 },
] as const;

/** A repeatable block of non-overlapping rectangles for visibly synthetic demo records. */
function demoBlock(lat: number, lng: number, width: number, depth: number, angle: number) {
  const rad = (angle * Math.PI) / 180;
  return Array.from({ length: 3 }, (_, row) =>
    Array.from({ length: 4 }, (_, column) => {
      const east = (column - 1.5) * (width + 5);
      const north = (row - 1) * (depth + 5);
      const rotatedEast = east * Math.cos(rad) - north * Math.sin(rad);
      const rotatedNorth = east * Math.sin(rad) + north * Math.cos(rad);
      return plot(
        lat + rotatedNorth / M_PER_DEG_LAT,
        lng + rotatedEast / M_PER_DEG_LNG,
        width,
        depth,
        angle,
      );
    }),
  ).flat();
}

const details = [
  ['Residential plot, Lagere', 'residential', 'Lagere Road, Ile-Ife', 'Ayodele Fashola', 'certificate_of_occupancy', 'verified'],
  ['Corner shop plot, Lagere', 'commercial', 'Lagere Road, Ile-Ife', 'Funmilayo Adeyemi', 'governors_consent', 'verified'],
  ['Residential plot, Lagere', 'residential', 'Lagere Road, Ile-Ife', 'Ibrahim Salami', 'deed_of_assignment', 'pending'],
  ['Family compound, Lagere', 'residential', 'Lagere Road, Ile-Ife', 'Oyelaran Family', 'customary', 'disputed'],
  ['Market stall plot, Enuwa', 'commercial', 'Enuwa Square, Ile-Ife', 'Kehinde Ojo', 'certificate_of_occupancy', 'verified'],
  ['Mixed use plot, Enuwa', 'mixed_use', 'Enuwa Square, Ile-Ife', 'Grace Okafor', 'registered_conveyance', 'pending'],
  ['Residential plot, Enuwa', 'residential', 'Enuwa Square, Ile-Ife', 'Babatunde Alabi', 'deed_of_assignment', 'verified'],
  ['School extension site, Mayfair', 'institutional', 'Mayfair, Ile-Ife', 'Ife Community Schools Ltd', 'certificate_of_occupancy', 'verified'],
  ['Clinic site, Mayfair', 'institutional', 'Mayfair, Ile-Ife', 'Ayo Health Services Ltd', 'governors_consent', 'pending'],
  ['Residential plot, Mayfair', 'residential', 'Mayfair, Ile-Ife', 'Temitope Bello', 'certificate_of_occupancy', 'verified'],
  ['Farm plot, Ilode', 'agricultural', 'Ilode, Ile-Ife', 'Olumide Akande', 'customary', 'pending'],
  ['Workshop plot, Ilode', 'industrial', 'Ilode, Ile-Ife', 'Ilode Metalworks Ltd', 'registered_conveyance', 'verified'],
] as const;

async function seed() {
  await withTransaction(async (db) => {
    const ids: Record<string, string> = {};
    const surveyor = accounts.find((account) => account.role === 'surveyor')!;
    // Keep existing demo parcels linked to the same account while replacing
    // the old fictional surveyor identity with the user's requested example.
    await db.query(
      `UPDATE users SET full_name = $1, email = $2, role = 'surveyor', status = 'active',
                        surcon_number = NULL, updated_at = now()
       WHERE lower(email) = 'surveyor@geolandmark.local'
         AND NOT EXISTS (SELECT 1 FROM users WHERE lower(email) = lower($2))`,
      [surveyor.fullName, surveyor.email],
    );

    for (const account of accounts) {
      const password = process.env[account.passwordEnv];
      if (!password || password.length < 20) {
        throw new Error(`${account.passwordEnv} must be set to a random password of at least 20 characters`);
      }
      const passwordHash = await bcrypt.hash(password, 12);
      const { rows } = await db.query<{ id: string }>(
        `INSERT INTO users (full_name, email, password_hash, role, status, surcon_number, created_at)
         VALUES ($1, $2, $3, $4, 'active', $5, COALESCE($6::timestamptz, now()))
         ON CONFLICT ((lower(email))) DO UPDATE SET
           full_name = EXCLUDED.full_name,
           password_hash = EXCLUDED.password_hash,
           role = EXCLUDED.role,
           status = EXCLUDED.status,
           surcon_number = EXCLUDED.surcon_number,
           created_at = COALESCE($6::timestamptz, users.created_at),
           updated_at = now()
         RETURNING id`,
        [account.fullName, account.email, passwordHash, account.role, account.surcon, account.memberSince],
      );
      ids[account.role] ??= rows[0]!.id;
    }

    for (const [index, boundary] of boundaries.entries()) {
      const [title, landUse, address, owner, titleType, status] = details[index]!;
      const planNumber = `SAMPLE/IFC/2023/${String(index + 1).padStart(3, '0')}`;
      const ownerType = /Ltd$/.test(owner) ? 'corporate' : /Family$/.test(owner) ? 'family' : 'individual';

      const inserted = await db.query<{ id: string }>(
        `INSERT INTO parcels (plan_number, title, land_use, address, legal_description, survey_date,
                              boundary, location, area_sqm, status, status_note, surveyed_by,
                              verified_by, verified_at, is_sample)
         SELECT $1, $2, $3::land_use, $4, $5, $6::date, g, ST_PointOnSurface(g), ST_Area(g::geography),
                $7::parcel_status, $8, $9::uuid,
                CASE WHEN $7::parcel_status = 'verified' THEN $10::uuid END,
                CASE WHEN $7::parcel_status = 'verified' THEN now() END, true
         FROM (SELECT ST_SetSRID(ST_GeomFromGeoJSON($11), 4326) AS g) AS input
         ON CONFLICT DO NOTHING
         RETURNING id`,
        [
          planNumber,
          title,
          landUse,
          address,
          'Sample record generated for demonstration. Not a real survey plan.',
          '2023-03-14',
          status,
          status === 'disputed' ? 'Two parties claim this parcel. Awaiting review.' : null,
          ids.surveyor,
          ids.admin,
          JSON.stringify(boundary),
        ],
      );
      const parcelId = inserted.rows[0]?.id;
      if (!parcelId) continue; // already seeded

      const ownerRow = await db.query<{ id: string }>(
        `INSERT INTO owners (full_name, owner_type) VALUES ($1, $2) RETURNING id`,
        [owner, ownerType],
      );
      await db.query(
        `INSERT INTO ownerships (parcel_id, owner_id, title_type, title_number, acquired_on, recorded_by)
         VALUES ($1, $2, $3, $4, '2021-06-01', $5)`,
        [parcelId, ownerRow.rows[0]!.id, titleType, `OS/${2100 + index}/2021`, ids.surveyor],
      );

      if (landUse !== 'agricultural') {
        await db.query(
          `INSERT INTO buildings (parcel_id, name, building_use, storeys, year_built, location, recorded_by)
           SELECT $1, $2, $3::building_use, $4::int, $5::int, location, $6::uuid FROM parcels WHERE id = $1`,
          [
            parcelId,
            landUse === 'residential' ? 'Main house' : 'Main building',
            landUse,
            landUse === 'institutional' ? 2 : 1,
            2010 + (index % 10),
            ids.surveyor,
          ],
        );
      }
    }

    let demoIndex = details.length;
    let insertedDemoParcels = 0;
    const demoLandUses = ['residential', 'commercial', 'institutional', 'mixed_use', 'agricultural'] as const;
    for (const area of demoAreas) {
      const block = demoBlock(area.lat, area.lng, 18, 28, area.angle);
      for (const boundary of block) {
        demoIndex += 1;
        const planNumber = `SAMPLE/IFC/2023/${String(demoIndex).padStart(3, '0')}`;
        const landUse = demoLandUses[(demoIndex - details.length - 1) % demoLandUses.length]!;
        const inserted = await db.query<{ id: string }>(
          `INSERT INTO parcels (plan_number, title, land_use, address, legal_description,
                                boundary, location, area_sqm, status, surveyed_by, is_sample)
           SELECT $1, $2, $3::land_use, $4, $5, g, ST_PointOnSurface(g),
                  ST_Area(g::geography), 'pending', $6::uuid, true
           FROM (SELECT ST_SetSRID(ST_GeomFromGeoJSON($7), 4326) AS g) AS input
           ON CONFLICT DO NOTHING
           RETURNING id`,
          [
            planNumber,
            `Demonstration ${landUse.replace('_', ' ')} parcel ${String(demoIndex).padStart(3, '0')}`,
            landUse,
            `${area.name}, Ile-Ife`,
            'Synthetic demonstration record only. This is not an authentic survey, ownership or title record.',
            ids.surveyor,
            JSON.stringify(boundary),
          ],
        );
        const parcelId = inserted.rows[0]?.id;
        if (!parcelId) continue;
        insertedDemoParcels += 1;

        const owner = await db.query<{ id: string }>(
          `INSERT INTO owners (full_name, owner_type) VALUES ($1, 'individual') RETURNING id`,
          [`Demo Owner ${String(demoIndex).padStart(3, '0')}`],
        );
        await db.query(
          `INSERT INTO ownerships (parcel_id, owner_id, title_type, title_number, recorded_by)
           VALUES ($1, $2, 'customary', $3, $4)`,
          [parcelId, owner.rows[0]!.id, `DEMO-NOT-REAL-${String(demoIndex).padStart(3, '0')}`, ids.surveyor],
        );

        if (landUse !== 'agricultural') {
          await db.query(
            `INSERT INTO buildings (parcel_id, name, building_use, location, recorded_by)
             SELECT $1, 'Example building', $2::building_use, location, $3::uuid
             FROM parcels WHERE id = $1`,
            [parcelId, landUse === 'institutional' ? 'institutional' : landUse, ids.surveyor],
          );
        }
      }
    }
    console.log(`Added ${insertedDemoParcels} synthetic demonstration parcels.`);
  });

  console.log('Seeded sample data and development accounts. Passwords are kept in local seed configuration.');
}

seed()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
