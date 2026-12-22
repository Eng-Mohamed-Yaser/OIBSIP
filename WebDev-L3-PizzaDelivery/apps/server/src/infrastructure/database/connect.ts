import mongoose from 'mongoose';
import { env } from '../../config/env.js';
import { logger } from '../../config/logger.js';

export async function connectDatabase(): Promise<void> {
  mongoose.set('strictQuery', true);
  await mongoose.connect(env.MONGODB_URI, {
    serverSelectionTimeoutMS: 10_000,
    autoIndex: env.NODE_ENV !== 'production'
  });

  const database = mongoose.connection.db;
  if (!database) {
    await mongoose.disconnect();
    throw new Error('MongoDB connection established without an active database handle');
  }

  // Transactional workflows require a replica set; refuse to start against a standalone server.
  const hello: { setName?: string; primary?: string } = await database.admin().command({ hello: 1 });
  if (!hello.setName) {
    await mongoose.disconnect();
    throw new Error('MongoDB must be configured as a replica set (transactions require a replica set)');
  }

  logger.info({ replicaSet: hello.setName, primary: hello.primary }, 'MongoDB connection established');
}

export async function disconnectDatabase(): Promise<void> {
  if (mongoose.connection.readyState === 0) return;
  await mongoose.disconnect();
  logger.info('MongoDB connection closed');
}

export function getDatabaseStatus(): 'connected' | 'disconnected' {
  return mongoose.connection.readyState === 1 ? 'connected' : 'disconnected';
}
