const baseUri = (process.env.MONGODB_TEST_BASE_URI ?? 'mongodb://127.0.0.1:27017').replace(/\/$/, '');
const runId = `${process.pid}_${Date.now()}`;

process.env.NODE_ENV = 'test';
process.env.LOG_LEVEL = 'silent';
process.env.MONGODB_URI = `${baseUri}/oibsip_pizza_it_${runId}?replicaSet=rs0`;
process.env.REDIS_URL = process.env.REDIS_TEST_URL ?? 'redis://127.0.0.1:6379/15';
process.env.INTEGRATION_RUN_ID = runId;
process.env.INTEGRATION_REDIS_DB = new URL(process.env.REDIS_URL).pathname.replace('/', '') || '0';
// Integration suites exercise many authentication requests; the stricter auth limiter is covered
// by its own unit test with a small explicit limit.
process.env.AUTH_RATE_LIMIT_MAX = '1000';
// Login and authenticated-user limits are verified by focused unit tests; integration suites make
// many login/authenticated requests from one IP and one account.
process.env.LOGIN_RATE_LIMIT_MAX = '1000';
process.env.AUTHENTICATED_RATE_LIMIT_MAX = '1000';
