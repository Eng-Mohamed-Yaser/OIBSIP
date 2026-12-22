import { Router } from 'express';
import { getDatabaseStatus } from '../../infrastructure/database/connect.js';
import { getRedisStatus } from '../../infrastructure/redis/client.js';

export const healthRouter = Router();

healthRouter.get('/live', (_req, res) => {
  res.status(200).json({
    success: true,
    message: 'API process is alive',
    data: { status: 'ok', timestamp: new Date().toISOString() }
  });
});

healthRouter.get('/ready', (_req, res) => {
  const dependencies = {
    mongodb: getDatabaseStatus(),
    redis: getRedisStatus()
  };
  const ready = Object.values(dependencies).every((status) => status === 'connected');
  res.status(ready ? 200 : 503).json({
    success: ready,
    message: ready ? 'API is ready' : 'API dependencies are unavailable',
    data: { status: ready ? 'ready' : 'not_ready', dependencies, timestamp: new Date().toISOString() }
  });
});

// Backward-compatible aggregate health route.
healthRouter.get('/', (_req, res) => {
  const dependencies = { mongodb: getDatabaseStatus(), redis: getRedisStatus() };
  const ready = Object.values(dependencies).every((status) => status === 'connected');
  res.status(ready ? 200 : 503).json({
    success: ready,
    message: ready ? 'API is healthy' : 'API dependencies are unavailable',
    data: { status: ready ? 'ok' : 'degraded', dependencies, timestamp: new Date().toISOString() }
  });
});
