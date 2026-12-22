import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../app.js';
import { connectDatabase, disconnectDatabase } from '../../infrastructure/database/connect.js';
import { cleanupMongoTestDatabase } from '../../test/integration-helpers.js';
import { unconfiguredEmailSender } from './email/email-sender.js';
import { RefreshSessionModel } from './models/refresh-session.model.js';
import { UserModel } from './models/user.model.js';
import { argon2PasswordHasher } from './security/password.js';
import {
  ACCESS_TOKEN_COOKIE,
  REFRESH_TOKEN_COOKIE
} from './security/cookies.js';
import { hashRefreshToken } from './security/tokens.js';
import { createAuthService } from './services/auth.service.js';

const PASSWORD = 'Pizza1234';

const app = createApp({
  authService: createAuthService({
    emailSender: unconfiguredEmailSender,
    passwordHasher: argon2PasswordHasher
  })
});

let passwordHash = '';

function setCookiesOf(response: request.Response): string[] {
  const header = response.headers['set-cookie'] as string | string[] | undefined;
  if (header === undefined) return [];
  return Array.isArray(header) ? header : [header];
}

function cookiePair(response: request.Response, name: string): string | undefined {
  const entry = setCookiesOf(response).find((cookie) => cookie.startsWith(`${name}=`));
  if (!entry) return undefined;
  return entry.split(';')[0];
}

function cookieValue(response: request.Response, name: string): string | undefined {
  const pair = cookiePair(response, name);
  return pair?.slice(name.length + 1);
}

async function createAccount(
  email: string,
  overrides: { status?: 'pending' | 'active' | 'suspended'; emailVerified?: boolean; role?: 'customer' | 'admin' } = {}
) {
  return UserModel.create({
    firstName: 'Sara',
    lastName: 'Ali',
    email,
    passwordHash,
    role: overrides.role ?? 'customer',
    status: overrides.status ?? 'active',
    emailVerified: overrides.emailVerified ?? true
  });
}

async function login(email: string, password = PASSWORD) {
  return request(app).post('/api/v1/auth/login').send({ email, password });
}

beforeAll(async () => {
  await connectDatabase();
  await UserModel.init();
  await RefreshSessionModel.init();
  passwordHash = await argon2PasswordHasher.hash(PASSWORD);
});

beforeEach(async () => {
  await UserModel.deleteMany({});
  await RefreshSessionModel.deleteMany({});
});

afterAll(async () => {
  await disconnectDatabase();
  await cleanupMongoTestDatabase();
});

describe('login', () => {
  it('logs in an active verified account with HttpOnly SameSite=Strict cookies and no token in the body', async () => {
    const user = await createAccount('sara@example.com');

    const response = await login('  SARA@Example.COM ');

    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      success: true,
      message: 'Login successful',
      data: {
        user: {
          id: user._id.toString(),
          firstName: 'Sara',
          lastName: 'Ali',
          email: 'sara@example.com',
          role: 'customer',
          status: 'active',
          emailVerified: true,
          preferredLanguage: 'en',
          preferredTheme: 'light'
        }
      }
    });

    const accessToken = cookieValue(response, ACCESS_TOKEN_COOKIE);
    const refreshToken = cookieValue(response, REFRESH_TOKEN_COOKIE);
    expect(accessToken).toMatch(/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/);
    expect(refreshToken).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(JSON.stringify(response.body)).not.toContain(accessToken!);
    expect(JSON.stringify(response.body)).not.toContain(refreshToken!);
    expect(JSON.stringify(response.body)).not.toContain('passwordHash');

    const cookies = setCookiesOf(response);
    const accessCookie = cookies.find((cookie) => cookie.startsWith(`${ACCESS_TOKEN_COOKIE}=`))!;
    const refreshCookie = cookies.find((cookie) => cookie.startsWith(`${REFRESH_TOKEN_COOKIE}=`))!;

    expect(accessCookie).toContain('HttpOnly');
    expect(accessCookie).toContain('SameSite=Strict');
    expect(accessCookie).toContain('Path=/api/v1');
    expect(accessCookie).toContain('Max-Age=3600');
    expect(accessCookie).not.toContain('Secure');

    expect(refreshCookie).toContain('HttpOnly');
    expect(refreshCookie).toContain('SameSite=Strict');
    expect(refreshCookie).toContain('Path=/api/v1/auth');
    expect(refreshCookie).toContain('Max-Age=259200');

    // The refresh token is stored only as a SHA-256 hash.
    expect(await RefreshSessionModel.countDocuments()).toBe(1);
    const storedSession = await RefreshSessionModel.findOne({}).select('+tokenHash').exec();
    expect(storedSession?.tokenHash).toBe(hashRefreshToken(refreshToken!));
    expect(storedSession?.tokenHash).not.toBe(refreshToken);
    expect(storedSession?.expiresAt.getTime()).toBeGreaterThan(Date.now() + 2 * 24 * 60 * 60 * 1000);
    expect(storedSession?.revokedAt).toBeUndefined();

    const updated = await UserModel.findById(user._id).exec();
    expect(updated?.lastLoginAt).toBeInstanceOf(Date);
  });

  it('returns identical generic errors for wrong password, unknown email, pending, and suspended accounts', async () => {
    await createAccount('active@example.com');
    await createAccount('pending@example.com', { status: 'pending', emailVerified: false });
    await createAccount('suspended@example.com', { status: 'suspended' });

    const attempts = await Promise.all([
      login('active@example.com', 'WrongPassword1'),
      login('unknown@example.com', PASSWORD),
      login('pending@example.com', PASSWORD),
      login('suspended@example.com', PASSWORD)
    ]);

    for (const attempt of attempts) {
      expect(attempt.status).toBe(401);
      expect(attempt.body).toEqual({
        success: false,
        message: 'Invalid email or password',
        data: { code: 'INVALID_CREDENTIALS' }
      });
      expect(setCookiesOf(attempt)).toHaveLength(0);
    }
    expect(await RefreshSessionModel.countDocuments()).toBe(0);
  });

  it('truncates an oversized User-Agent before persisting session metadata', async () => {
    await createAccount('sara@example.com');
    const longUserAgent = `${'A'.repeat(2000)}-tail-marker`;

    const response = await request(app)
      .post('/api/v1/auth/login')
      .set('User-Agent', longUserAgent)
      .send({ email: 'sara@example.com', password: PASSWORD });

    expect(response.status).toBe(200);
    const stored = await RefreshSessionModel.findOne({}).exec();
    expect(stored?.userAgent).toBe('A'.repeat(512));
    expect(stored?.userAgent).not.toContain('tail-marker');
  });
});

describe('access token authentication', () => {
  it('accepts a valid access cookie, rejects missing or tampered cookies, and enforces revocation', async () => {
    await createAccount('sara@example.com');
    const loginResponse = await login('sara@example.com');
    const accessPair = cookiePair(loginResponse, ACCESS_TOKEN_COOKIE)!;

    const me = await request(app).get('/api/v1/auth/me').set('Cookie', accessPair);
    expect(me.status).toBe(200);
    expect(me.body.data.user.email).toBe('sara@example.com');

    const anonymous = await request(app).get('/api/v1/auth/me');
    expect(anonymous.status).toBe(401);
    expect(anonymous.body).toEqual({
      success: false,
      message: 'Authentication required',
      data: { code: 'UNAUTHENTICATED' }
    });

    const tampered = await request(app)
      .get('/api/v1/auth/me')
      .set('Cookie', `${ACCESS_TOKEN_COOKIE}=${cookieValue(loginResponse, ACCESS_TOKEN_COOKIE)}x`);
    expect(tampered.status).toBe(401);
  });

  it('rejects access tokens immediately once the account is suspended', async () => {
    const user = await createAccount('sara@example.com');
    const loginResponse = await login('sara@example.com');
    const accessPair = cookiePair(loginResponse, ACCESS_TOKEN_COOKIE)!;
    const refreshPair = cookiePair(loginResponse, REFRESH_TOKEN_COOKIE)!;

    await UserModel.updateOne({ _id: user._id }, { $set: { status: 'suspended' } });

    const me = await request(app).get('/api/v1/auth/me').set('Cookie', accessPair);
    expect(me.status).toBe(401);

    const refresh = await request(app).post('/api/v1/auth/refresh').set('Cookie', refreshPair);
    expect(refresh.status).toBe(401);
    expect(refresh.body).toEqual({
      success: false,
      message: 'Invalid or expired refresh token',
      data: { code: 'INVALID_REFRESH_TOKEN' }
    });
    const sessions = await RefreshSessionModel.find({});
    expect(sessions.every((session) => session.revokedAt !== undefined)).toBe(true);
  });
});

describe('refresh token rotation and replay protection', () => {
  it('rotates refresh tokens and revokes the whole family when a consumed token is replayed', async () => {
    await createAccount('sara@example.com');
    const loginResponse = await login('sara@example.com');
    const oldRefreshPair = cookiePair(loginResponse, REFRESH_TOKEN_COOKIE)!;
    const oldRefreshValue = cookieValue(loginResponse, REFRESH_TOKEN_COOKIE)!;

    const rotated = await request(app).post('/api/v1/auth/refresh').set('Cookie', oldRefreshPair);
    expect(rotated.status).toBe(200);
    expect(rotated.body.message).toBe('Session refreshed');
    const newRefreshValue = cookieValue(rotated, REFRESH_TOKEN_COOKIE)!;
    const newRefreshPair = cookiePair(rotated, REFRESH_TOKEN_COOKIE)!;
    const newAccessPair = cookiePair(rotated, ACCESS_TOKEN_COOKIE)!;
    expect(newRefreshValue).not.toBe(oldRefreshValue);

    // The rotated access token works before replay is detected.
    expect((await request(app).get('/api/v1/auth/me').set('Cookie', newAccessPair)).status).toBe(200);

    const oldSession = await RefreshSessionModel.findOne({ tokenHash: hashRefreshToken(oldRefreshValue) })
      .select('+tokenHash')
      .exec();
    expect(oldSession?.consumedAt).toBeInstanceOf(Date);
    expect(oldSession?.replacedBySessionId).toBeDefined();

    // Replaying the consumed token fails and revokes the entire family.
    const replay = await request(app).post('/api/v1/auth/refresh').set('Cookie', oldRefreshPair);
    expect(replay.status).toBe(401);

    const afterReplay = await request(app).post('/api/v1/auth/refresh').set('Cookie', newRefreshPair);
    expect(afterReplay.status).toBe(401);

    const meAfterReplay = await request(app).get('/api/v1/auth/me').set('Cookie', newAccessPair);
    expect(meAfterReplay.status).toBe(401);

    const sessions = await RefreshSessionModel.find({});
    expect(sessions).toHaveLength(2);
    expect(sessions.every((session) => session.revocationReason === 'reuse_detected')).toBe(true);
  });

  it('rejects the old access token immediately after its refresh session is rotated', async () => {
    await createAccount('sara@example.com');
    const loginResponse = await login('sara@example.com');
    const oldAccessPair = cookiePair(loginResponse, ACCESS_TOKEN_COOKIE)!;
    const oldRefreshPair = cookiePair(loginResponse, REFRESH_TOKEN_COOKIE)!;

    const stillValid = await request(app).get('/api/v1/auth/me').set('Cookie', oldAccessPair);
    expect(stillValid.status).toBe(200);

    const rotated = await request(app).post('/api/v1/auth/refresh').set('Cookie', oldRefreshPair);
    expect(rotated.status).toBe(200);
    const newAccessPair = cookiePair(rotated, ACCESS_TOKEN_COOKIE)!;

    // The consumed session's access token no longer authenticates; the rotated one does.
    const oldAccessAfterRotation = await request(app)
      .get('/api/v1/auth/me')
      .set('Cookie', oldAccessPair);
    expect(oldAccessAfterRotation.status).toBe(401);
    expect(oldAccessAfterRotation.body).toEqual({
      success: false,
      message: 'Authentication required',
      data: { code: 'UNAUTHENTICATED' }
    });

    const newAccessAfterRotation = await request(app)
      .get('/api/v1/auth/me')
      .set('Cookie', newAccessPair);
    expect(newAccessAfterRotation.status).toBe(200);
  });

  it('allows only one of two concurrent refreshes using the same token', async () => {
    await createAccount('sara@example.com');
    const loginResponse = await login('sara@example.com');
    const refreshPair = cookiePair(loginResponse, REFRESH_TOKEN_COOKIE)!;

    const [first, second] = await Promise.all([
      request(app).post('/api/v1/auth/refresh').set('Cookie', refreshPair),
      request(app).post('/api/v1/auth/refresh').set('Cookie', refreshPair)
    ]);

    expect([first.status, second.status].sort()).toEqual([200, 401]);
    const winner = first.status === 200 ? first : second;
    const winningPair = cookiePair(winner, REFRESH_TOKEN_COOKIE)!;

    // The winning token is not usable either: losing the race is treated as replay.
    const reuseWinner = await request(app).post('/api/v1/auth/refresh').set('Cookie', winningPair);
    expect(reuseWinner.status).toBe(401);
    const sessions = await RefreshSessionModel.find({});
    expect(sessions.every((session) => session.revokedAt !== undefined)).toBe(true);
  });

  it('rejects expired refresh sessions and missing refresh cookies', async () => {
    await createAccount('sara@example.com');
    const loginResponse = await login('sara@example.com');
    const refreshPair = cookiePair(loginResponse, REFRESH_TOKEN_COOKIE)!;
    const refreshValue = cookieValue(loginResponse, REFRESH_TOKEN_COOKIE)!;

    await RefreshSessionModel.updateOne(
      { tokenHash: hashRefreshToken(refreshValue) },
      { $set: { expiresAt: new Date(Date.now() - 1000) } }
    );

    const expired = await request(app).post('/api/v1/auth/refresh').set('Cookie', refreshPair);
    expect(expired.status).toBe(401);
    expect(expired.body.data).toEqual({ code: 'INVALID_REFRESH_TOKEN' });
    // Cookies are cleared on failure.
    const cleared = setCookiesOf(expired);
    expect(cleared.some((cookie) => cookie.startsWith(`${REFRESH_TOKEN_COOKIE}=;`))).toBe(true);

    const missing = await request(app).post('/api/v1/auth/refresh');
    expect(missing.status).toBe(401);
    expect(missing.body).toEqual({
      success: false,
      message: 'Invalid or expired refresh token',
      data: { code: 'INVALID_REFRESH_TOKEN' }
    });
  });
});

describe('logout', () => {
  it('revokes the session immediately and clears cookies', async () => {
    await createAccount('sara@example.com');
    const loginResponse = await login('sara@example.com');
    const accessPair = cookiePair(loginResponse, ACCESS_TOKEN_COOKIE)!;
    const refreshPair = cookiePair(loginResponse, REFRESH_TOKEN_COOKIE)!;

    const logout = await request(app).post('/api/v1/auth/logout').set('Cookie', refreshPair);
    expect(logout.status).toBe(200);
    expect(logout.body).toEqual({
      success: true,
      message: 'Logged out successfully',
      data: { status: 'logged_out' }
    });
    const cleared = setCookiesOf(logout);
    expect(cleared.some((cookie) => cookie.startsWith(`${ACCESS_TOKEN_COOKIE}=;`))).toBe(true);
    expect(cleared.some((cookie) => cookie.startsWith(`${REFRESH_TOKEN_COOKIE}=;`))).toBe(true);

    // Existing access token is rejected on the very next request.
    const me = await request(app).get('/api/v1/auth/me').set('Cookie', accessPair);
    expect(me.status).toBe(401);

    const refresh = await request(app).post('/api/v1/auth/refresh').set('Cookie', refreshPair);
    expect(refresh.status).toBe(401);

    const session = await RefreshSessionModel.findOne({});
    expect(session?.revokedAt).toBeInstanceOf(Date);
    expect(session?.revocationReason).toBe('logout');
  });

  it('revokes the bound session when only the access cookie is present', async () => {
    await createAccount('sara@example.com');
    const loginResponse = await login('sara@example.com');
    const accessPair = cookiePair(loginResponse, ACCESS_TOKEN_COOKIE)!;

    const logout = await request(app).post('/api/v1/auth/logout').set('Cookie', accessPair);
    expect(logout.status).toBe(200);
    expect(logout.body).toEqual({
      success: true,
      message: 'Logged out successfully',
      data: { status: 'logged_out' }
    });

    const cleared = setCookiesOf(logout);
    expect(cleared.some((cookie) => cookie.startsWith(`${ACCESS_TOKEN_COOKIE}=;`))).toBe(true);
    expect(cleared.some((cookie) => cookie.startsWith(`${REFRESH_TOKEN_COOKIE}=;`))).toBe(true);

    const session = await RefreshSessionModel.findOne({});
    expect(session?.revokedAt).toBeInstanceOf(Date);
    expect(session?.revocationReason).toBe('logout');

    const me = await request(app).get('/api/v1/auth/me').set('Cookie', accessPair);
    expect(me.status).toBe(401);
  });

  it('is idempotent without a refresh cookie', async () => {
    const logout = await request(app).post('/api/v1/auth/logout');
    expect(logout.status).toBe(200);
    expect(logout.body.data).toEqual({ status: 'logged_out' });
  });
});
