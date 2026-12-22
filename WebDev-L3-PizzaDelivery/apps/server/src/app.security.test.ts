import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { app } from './app.js';

describe('HTTP baseline security controls', () => {
  it('sets baseline security headers and hides x-powered-by', async () => {
    const response = await request(app).get('/');

    expect(response.status).toBe(200);
    expect(response.headers['x-powered-by']).toBeUndefined();
    expect(response.headers['x-content-type-options']).toBe('nosniff');
    expect(response.headers['x-frame-options']).toBe('SAMEORIGIN');
    expect(response.headers['referrer-policy']).toBe('no-referrer');
    expect(response.headers['content-security-policy']).toContain("default-src 'self'");
    expect(response.headers['strict-transport-security']).toContain('max-age=');
  });

  it('allows configured client origins with credentials', async () => {
    const origin = 'http://localhost:5173';
    const response = await request(app).get('/').set('Origin', origin);

    expect(response.headers['access-control-allow-origin']).toBe(origin);
    expect(response.headers['access-control-allow-credentials']).toBe('true');
  });

  it('does not emit CORS allow headers for unapproved origins', async () => {
    const response = await request(app).get('/').set('Origin', 'https://unapproved.example');

    expect(response.headers['access-control-allow-origin']).toBeUndefined();
    expect(response.headers['access-control-allow-credentials']).toBeUndefined();
  });

  it('rejects JSON request bodies larger than the configured 1 MB limit', async () => {
    const response = await request(app)
      .post('/api/v1/auth/register')
      .send({ padding: 'a'.repeat(1024 * 1024 + 1) });

    expect(response.status).toBeGreaterThanOrEqual(400);
    expect(response.body.success).toBe(false);
    expect(response.body.data).toBeNull();
  });
});
