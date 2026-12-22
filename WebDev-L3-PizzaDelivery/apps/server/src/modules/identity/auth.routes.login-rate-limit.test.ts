import request from 'supertest';
import { describe, expect, it } from 'vitest';

process.env.RATE_LIMIT_MAX = '300';
process.env.RATE_LIMIT_WINDOW_MS = '60000';
process.env.LOGIN_RATE_LIMIT_MAX = '2';
process.env.LOGIN_RATE_LIMIT_WINDOW_MS = '60000';

const { app } = await import('../../app.js');

describe('login endpoint rate limiting', () => {
  it('enforces the 10-per-minute-style login limit with the standard error envelope', async () => {
    const first = await request(app).post('/api/v1/auth/login').send({});
    const second = await request(app).post('/api/v1/auth/login').send({});
    const third = await request(app).post('/api/v1/auth/login').send({});

    expect(first.status).toBe(400);
    expect(second.status).toBe(400);
    expect(third.status).toBe(429);
    expect(third.body).toEqual({
      success: false,
      message: 'Too many requests. Please try again later.',
      data: { code: 'RATE_LIMITED' }
    });
  });
});
