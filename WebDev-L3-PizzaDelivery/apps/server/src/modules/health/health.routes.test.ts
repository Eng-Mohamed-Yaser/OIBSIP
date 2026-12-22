import { describe, expect, it } from 'vitest';
import request from 'supertest';
import { app } from '../../app.js';

describe('health endpoints', () => {
  it('reports that the API process is alive without requiring external dependencies', async () => {
    const response = await request(app).get('/api/v1/health/live');

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({
      success: true,
      data: { status: 'ok' }
    });
    expect(response.body.data.timestamp).toEqual(expect.any(String));
  });

  it('reports readiness as unavailable when dependencies are disconnected', async () => {
    const response = await request(app).get('/api/v1/health/ready');

    expect(response.status).toBe(503);
    expect(response.body).toMatchObject({
      success: false,
      data: {
        status: 'not_ready',
        dependencies: { mongodb: 'disconnected', redis: 'disconnected' }
      }
    });
  });

  it('uses the standard response envelope for unknown routes', async () => {
    const response = await request(app).get('/api/v1/does-not-exist');

    expect(response.status).toBe(404);
    expect(response.body).toMatchObject({ success: false, data: null });
  });
});
