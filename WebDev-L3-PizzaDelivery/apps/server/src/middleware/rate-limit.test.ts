import request from 'supertest';
import { describe, expect, it } from 'vitest';

process.env.RATE_LIMIT_MAX = '2';
process.env.RATE_LIMIT_WINDOW_MS = '60000';

const { app } = await import('../app.js');

describe('API rate limiting', () => {
  it('returns the standard error envelope after the limit is exceeded', async () => {
    const first = await request(app).get('/api/v1/health/live');
    const second = await request(app).get('/api/v1/health/live');
    const third = await request(app).get('/api/v1/health/live');

    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    expect(third.status).toBe(429);
    expect(third.body).toEqual({
      success: false,
      message: 'Too many requests. Please try again later.',
      data: { code: 'RATE_LIMITED' }
    });
  });
});
