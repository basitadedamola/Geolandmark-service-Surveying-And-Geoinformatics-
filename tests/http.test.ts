import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';

// These requests are rejected before any database query runs.
const app = createApp();

describe('HTTP validation', () => {
  it('rejects an invalid login body with field errors', async () => {
    const response = await request(app).post('/api/auth/login').send({ email: 'nope' });
    expect(response.status).toBe(400);
    expect(response.body.error.details).toHaveProperty('email');
    expect(response.body.error.details).toHaveProperty('password');
  });

  it('requires a token to create a parcel', async () => {
    const response = await request(app).post('/api/parcels').send({});
    expect(response.status).toBe(401);
  });

  it('rejects an expired or forged token', async () => {
    const response = await request(app).get('/api/auth/me').set('Authorization', 'Bearer forged');
    expect(response.status).toBe(401);
  });

  it('rejects a malformed parcel id', async () => {
    const response = await request(app).get('/api/parcels/not-a-uuid');
    expect(response.status).toBe(400);
  });

  it('returns JSON for unknown routes', async () => {
    const response = await request(app).get('/api/nothing-here');
    expect(response.status).toBe(404);
    expect(response.body.error.message).toContain('/api/nothing-here');
  });

  it('reports malformed JSON bodies', async () => {
    const response = await request(app)
      .post('/api/auth/login')
      .set('Content-Type', 'application/json')
      .send('{"email":');
    expect(response.status).toBe(400);
  });
});
