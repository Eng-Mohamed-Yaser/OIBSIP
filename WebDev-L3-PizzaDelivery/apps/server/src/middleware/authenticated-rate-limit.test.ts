import express from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';

process.env.RATE_LIMIT_MAX = '300';
process.env.AUTHENTICATED_RATE_LIMIT_WINDOW_MS = '60000';
process.env.AUTHENTICATED_RATE_LIMIT_MAX = '2';

const { authenticatedRateLimiter } = await import('./rate-limit.js');

function buildApp() {
  const app = express();
  app.use((req, _res, next) => {
    const userId = req.get('x-test-user') ?? 'user-a';
    Object.defineProperty(req, 'auth', {
      configurable: true,
      enumerable: false,
      value: { userId, role: 'customer', sessionId: 'session', familyId: 'family' }
    });
    next();
  });
  app.get('/authenticated', authenticatedRateLimiter, (_req, res) => {
    res.status(200).json({ success: true, message: 'ok', data: null });
  });
  return app;
}

const app = buildApp();

describe('authenticated-user rate limiting', () => {
  it('keys the limit by authenticated account id and returns the standard envelope', async () => {
    const first = await request(app).get('/authenticated').set('x-test-user', 'user-a');
    const second = await request(app).get('/authenticated').set('x-test-user', 'user-a');
    const third = await request(app).get('/authenticated').set('x-test-user', 'user-a');
    const otherUser = await request(app).get('/authenticated').set('x-test-user', 'user-b');

    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    expect(third.status).toBe(429);
    expect(third.body).toEqual({
      success: false,
      message: 'Too many requests. Please try again later.',
      data: { code: 'RATE_LIMITED' }
    });
    expect(otherUser.status).toBe(200);
  });
});
