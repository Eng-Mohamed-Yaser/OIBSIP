import pino from 'pino';
import { env } from './env.js';

export const logger = pino({
  level: env.LOG_LEVEL,
  redact: {
    paths: [
      'req.headers.authorization',
      'req.headers.cookie',
      'req.headers["set-cookie"]',
      'res.headers["set-cookie"]',
      '*.password',
      '*.passwordHash',
      '*.passwordResetTokenHash',
      '*.token',
      '*.tokenHash',
      '*.accessToken',
      '*.refreshToken',
      '*.verificationToken',
      '*.verificationUrl',
      '*.emailVerificationTokenHash',
      '*.cookie'
    ],
    censor: '[REDACTED]'
  },
  base: { service: 'oibsip-api', environment: env.NODE_ENV },
  timestamp: pino.stdTimeFunctions.isoTime
});
