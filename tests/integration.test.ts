import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { pool } from '../src/db/pool.js';

// End-to-end checks against a real PostGIS database. Run with:
//   INTEGRATION_DATABASE_URL=postgres://... npm test
// The database must be migrated and seeded first (npm run migrate && npm run seed).
const enabled = Boolean(process.env.INTEGRATION_DATABASE_URL);
const app = createApp();
const password = process.env.SEED_PASSWORD ?? 'GeoLandmark2023';
const run = Date.now().toString(36).toUpperCase();

// A small square near Moore, Ile-Ife, offset per run so repeated runs do not overlap.
const offset = (Date.now() % 10_000) / 10_000_000;
function square(lng: number, lat: number, size = 0.0002) {
  return {
    type: 'Polygon',
    coordinates: [
      [
        [lng, lat],
        [lng + size, lat],
        [lng + size, lat + size],
        [lng, lat + size],
        [lng, lat],
      ],
    ],
  };
}
const baseLng = 4.6 + offset;
const baseLat = 7.52;

describe.skipIf(!enabled)('registry workflow', () => {
  let adminToken = '';
  let surveyorToken = '';
  let surveyorId = '';
  let parcelId = '';
  const planNumber = `TEST/${run}/001`;

  beforeAll(async () => {
    const admin = await request(app)
      .post('/api/auth/login')
      .send({ email: 'admin@geolandmark.local', password });
    expect(admin.status).toBe(200);
    adminToken = admin.body.token;
  });

  afterAll(async () => {
    await pool.query(`DELETE FROM parcels WHERE plan_number LIKE $1`, [`TEST/${run}/%`]);
    await pool.query(`DELETE FROM users WHERE email = $1`, [`surveyor-${run}@example.com`.toLowerCase()]);
    await pool.end();
  });

  it('registers a surveyor as pending', async () => {
    const response = await request(app)
      .post('/api/auth/register')
      .send({ fullName: 'Test Surveyor', email: `surveyor-${run}@example.com`, password: 'survey2023' });
    expect(response.status).toBe(201);
    expect(response.body.user.status).toBe('pending');
    surveyorToken = response.body.token;
    surveyorId = response.body.user.id;
  });

  it('rejects duplicate registration', async () => {
    const response = await request(app)
      .post('/api/auth/register')
      .send({ fullName: 'Test Surveyor', email: `SURVEYOR-${run}@example.com`, password: 'survey2023' });
    expect(response.status).toBe(409);
  });

  it('rejects a wrong password', async () => {
    const response = await request(app)
      .post('/api/auth/login')
      .send({ email: `surveyor-${run}@example.com`, password: 'wrong-password1' });
    expect(response.status).toBe(401);
  });

  const newParcel = () => ({
    planNumber,
    title: 'Integration test plot',
    landUse: 'residential',
    address: 'Moore, Ile-Ife',
    boundary: square(baseLng, baseLat),
    owner: { fullName: 'Adebayo Okonkwo', phone: '+2348000000000' },
    ownership: { titleType: 'certificate_of_occupancy', titleNumber: 'OS/9999/2023' },
  });

  it('blocks pending surveyors from adding parcels', async () => {
    const response = await request(app)
      .post('/api/parcels')
      .set('Authorization', `Bearer ${surveyorToken}`)
      .send(newParcel());
    expect(response.status).toBe(403);
  });

  it('lets an admin approve the surveyor, effective immediately', async () => {
    const response = await request(app)
      .patch(`/api/users/${surveyorId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'active' });
    expect(response.status).toBe(200);
    expect(response.body.user.status).toBe('active');
  });

  it('creates a parcel with computed area and location', async () => {
    const response = await request(app)
      .post('/api/parcels')
      .set('Authorization', `Bearer ${surveyorToken}`)
      .send(newParcel());
    expect(response.status).toBe(201);
    parcelId = response.body.id;
    expect(response.body.status).toBe('pending');
    expect(response.body.areaSqm).toBeGreaterThan(400);
    expect(response.body.areaSqm).toBeLessThan(600);
    expect(response.body.location.type).toBe('Point');
    expect(response.body.owner.name).toBe('Adebayo Okonkwo');
    expect(response.body.canEdit).toBe(true);
  });

  it('rejects a duplicate plan number', async () => {
    const response = await request(app)
      .post('/api/parcels')
      .set('Authorization', `Bearer ${surveyorToken}`)
      .send({ ...newParcel(), boundary: square(baseLng + 0.01, baseLat) });
    expect(response.status).toBe(409);
    expect(response.body.error.details).toHaveProperty('planNumber');
  });

  it('rejects an overlapping boundary', async () => {
    const response = await request(app)
      .post('/api/parcels')
      .set('Authorization', `Bearer ${surveyorToken}`)
      .send({ ...newParcel(), planNumber: `TEST/${run}/002`, boundary: square(baseLng + 0.0001, baseLat + 0.0001) });
    expect(response.status).toBe(409);
    expect(response.body.error.details.boundary).toContain(planNumber);
  });

  it('rejects a self-intersecting boundary', async () => {
    const bowtie = {
      type: 'Polygon',
      coordinates: [
        [
          [baseLng + 0.02, baseLat],
          [baseLng + 0.0202, baseLat + 0.0002],
          [baseLng + 0.0202, baseLat],
          [baseLng + 0.02, baseLat + 0.0002],
          [baseLng + 0.02, baseLat],
        ],
      ],
    };
    const response = await request(app)
      .post('/api/parcels')
      .set('Authorization', `Bearer ${surveyorToken}`)
      .send({ ...newParcel(), planNumber: `TEST/${run}/003`, boundary: bowtie });
    expect(response.status).toBe(400);
    expect(response.body.error.details).toHaveProperty('boundary');
  });

  it('masks owner details for the public', async () => {
    const response = await request(app).get(`/api/parcels/${parcelId}`);
    expect(response.status).toBe(200);
    expect(response.body.owner.name).toBe('A. O••••••');
    expect(response.body.owner.phone).toBeNull();
    expect(response.body.titleNumber).toBe('••••2023');
    expect(response.body.canEdit).toBe(false);
  });

  it('verifies a plan number regardless of case', async () => {
    const response = await request(app).get(`/api/verify/${encodeURIComponent(planNumber.toLowerCase())}`);
    expect(response.status).toBe(200);
    expect(response.body.found).toBe(true);
    expect(response.body.parcel.status).toBe('pending');
    expect(response.body.parcel.owner).toBe('A. O••••••');
  });

  it('reports unknown plan numbers', async () => {
    const response = await request(app).get('/api/verify/NOT-A-PLAN');
    expect(response.body.found).toBe(false);
  });

  it('only allows buildings inside the parcel', async () => {
    const outside = await request(app)
      .post(`/api/parcels/${parcelId}/buildings`)
      .set('Authorization', `Bearer ${surveyorToken}`)
      .send({ name: 'Shed', buildingUse: 'other', location: { type: 'Point', coordinates: [baseLng + 0.01, baseLat] } });
    expect(outside.status).toBe(400);

    const inside = await request(app)
      .post(`/api/parcels/${parcelId}/buildings`)
      .set('Authorization', `Bearer ${surveyorToken}`)
      .send({ name: 'Main house', buildingUse: 'residential', storeys: 2, location: { type: 'Point', coordinates: [baseLng + 0.0001, baseLat + 0.0001] } });
    expect(inside.status).toBe(201);
    expect(inside.body.buildings).toHaveLength(1);
  });

  it('keeps ownership history on transfer', async () => {
    const response = await request(app)
      .post(`/api/parcels/${parcelId}/transfers`)
      .set('Authorization', `Bearer ${surveyorToken}`)
      .send({ owner: { fullName: 'Chiamaka Eze' }, ownership: { titleType: 'deed_of_assignment', acquiredOn: '2024-02-01' } });
    expect(response.status).toBe(201);
    expect(response.body.owner.name).toBe('Chiamaka Eze');
    expect(response.body.ownershipHistory).toHaveLength(2);
    expect(response.body.ownershipHistory.filter((entry: { isCurrent: boolean }) => entry.isCurrent)).toHaveLength(1);
  });

  it('only lets admins verify, and editing resets verification', async () => {
    const bySurveyor = await request(app)
      .patch(`/api/parcels/${parcelId}/status`)
      .set('Authorization', `Bearer ${surveyorToken}`)
      .send({ status: 'verified' });
    expect(bySurveyor.status).toBe(403);

    const byAdmin = await request(app)
      .patch(`/api/parcels/${parcelId}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'verified' });
    expect(byAdmin.status).toBe(200);
    expect(byAdmin.body.status).toBe('verified');
    expect(byAdmin.body.verifiedAt).toBeTruthy();

    const edited = await request(app)
      .patch(`/api/parcels/${parcelId}`)
      .set('Authorization', `Bearer ${surveyorToken}`)
      .send({ title: 'Integration test plot (revised)' });
    expect(edited.status).toBe(200);
    expect(edited.body.status).toBe('pending');
    expect(edited.body.verifiedAt).toBeNull();
  });

  it('finds the parcel by search and bounding box', async () => {
    const response = await request(app)
      .get('/api/parcels')
      .query({ q: run, bbox: `${baseLng - 0.001},${baseLat - 0.001},${baseLng + 0.001},${baseLat + 0.001}` });
    expect(response.status).toBe(200);
    expect(response.body.type).toBe('FeatureCollection');
    expect(response.body.features.map((feature: { id: string }) => feature.id)).toContain(parcelId);
  });

  it('stops suspended accounts immediately', async () => {
    await request(app)
      .patch(`/api/users/${surveyorId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'suspended' });
    const response = await request(app).get('/api/auth/me').set('Authorization', `Bearer ${surveyorToken}`);
    expect(response.status).toBe(403);
  });
});
