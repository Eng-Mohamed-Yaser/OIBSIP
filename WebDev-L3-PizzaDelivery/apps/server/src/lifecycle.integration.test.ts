import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import type { Server } from 'node:http';
import { fileURLToPath } from 'node:url';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { getDatabaseStatus } from './infrastructure/database/connect.js';
import { getRedisStatus } from './infrastructure/redis/client.js';
import { startServer, stopServer } from './lifecycle.js';
import { cleanupMongoTestDatabase, cleanupRedisTestKeys, requireEnv } from './test/integration-helpers.js';

const serverRoot = fileURLToPath(new URL('..', import.meta.url));
const tsxCli = fileURLToPath(new URL('../../../node_modules/tsx/dist/cli.mjs', import.meta.url));

interface ChildResult {
  code: number | null;
  signal: NodeJS.Signals | null;
  output: string;
}

// Allow for slow tsx/TypeScript startup on some development machines.
function runServerUntilExit(envOverrides: Record<string, string>, timeoutMs = 60_000): Promise<ChildResult> {
  if (!existsSync(tsxCli)) throw new Error(`tsx CLI not found at ${tsxCli}`);

  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [tsxCli, 'src/server.ts'], {
      cwd: serverRoot,
      env: { ...process.env, LOG_LEVEL: 'fatal', ...envOverrides },
      stdio: ['ignore', 'pipe', 'pipe']
    });
    let output = '';
    child.stdout.on('data', (chunk: Buffer) => {
      output += chunk.toString();
    });
    child.stderr.on('data', (chunk: Buffer) => {
      output += chunk.toString();
    });
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error(`Server process did not exit within ${timeoutMs}ms. Output: ${output}`));
    }, timeoutMs);
    child.once('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.once('exit', (code, signal) => {
      clearTimeout(timer);
      resolve({ code, signal, output });
    });
  });
}

afterAll(async () => {
  await cleanupMongoTestDatabase();
  await cleanupRedisTestKeys();
});

describe('server lifecycle integration', () => {
  let server: Server | null = null;

  afterEach(async () => {
    if (server) {
      await stopServer(server);
      server = null;
    }
  });

  it('starts, reports ready, and releases resources on graceful shutdown', async () => {
    server = await startServer(0);
    const address = server.address();
    expect(address).not.toBeNull();
    if (!address || typeof address === 'string') return;

    const response = await fetch(`http://127.0.0.1:${address.port}/api/v1/health/ready`);
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({
      success: true,
      data: {
        status: 'ready',
        dependencies: { mongodb: 'connected', redis: 'connected' }
      }
    });
    expect(getDatabaseStatus()).toBe('connected');
    expect(getRedisStatus()).toBe('connected');

    await stopServer(server);
    expect(server.listening).toBe(false);
    expect(getDatabaseStatus()).toBe('disconnected');
    expect(getRedisStatus()).toBe('disconnected');

    await expect(fetch(`http://127.0.0.1:${address.port}/api/v1/health/live`)).rejects.toThrow();
    server = null;
  });
});

describe('startup failure behavior', () => {
  it('exits non-zero and closes resources when Redis is unavailable', async () => {
    const result = await runServerUntilExit({
      MONGODB_URI: requireEnv('MONGODB_URI'),
      REDIS_URL: 'redis://127.0.0.1:6399',
      PORT: '48101'
    });

    expect(result.code).toBe(1);
    expect(result.output).toContain('API startup failed');
    expect(getDatabaseStatus()).toBe('disconnected');
    expect(getRedisStatus()).toBe('disconnected');
  });

  it('exits non-zero when MongoDB is unavailable', async () => {
    const result = await runServerUntilExit({
      MONGODB_URI: 'mongodb://127.0.0.1:1/oibsip_failure?replicaSet=rs0',
      REDIS_URL: requireEnv('REDIS_URL'),
      PORT: '48102'
    });

    expect(result.code).toBe(1);
    expect(result.output).toContain('API startup failed');
  });
});
