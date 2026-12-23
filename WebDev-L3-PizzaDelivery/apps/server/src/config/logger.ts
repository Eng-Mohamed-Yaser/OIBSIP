import pino, { type LoggerOptions } from 'pino';
import { env } from './env.js';

export const loggerOptions: LoggerOptions = {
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
      '*.resetToken',
      '*.cookie',
      '*.to',
      '*.email',
      '*.recipientEmail',
      '*.recipient',
      '*.from',
      '*.apiKey',
      '*.RESEND_API_KEY',
      '*.delivery.recipientEmail',
      '*.delivery.recipient',
      'emailMessage.to',
      'emailMessage.email',
      'emailMessage.recipientEmail'
    ],
    censor: '[REDACTED]'
  },
  base: { service: 'oibsip-api', environment: env.NODE_ENV },
  timestamp: pino.stdTimeFunctions.isoTime
};

export const logger = pino(loggerOptions);
