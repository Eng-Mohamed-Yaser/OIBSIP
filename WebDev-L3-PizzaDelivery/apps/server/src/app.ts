import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import { pinoHttp } from 'pino-http';
import { env } from './config/env.js';
import { logger } from './config/logger.js';
import { healthRouter } from './modules/health/health.routes.js';
import { createAuthRouter } from './modules/identity/auth.routes.js';
import { createEmailSender } from './modules/identity/email/email-sender.js';
import { argon2PasswordHasher } from './modules/identity/security/password.js';
import { createAuthService, type AuthService } from './modules/identity/services/auth.service.js';
import { notFoundHandler } from './middleware/not-found.js';
import { errorHandler } from './middleware/error-handler.js';
import { apiRateLimiter } from './middleware/rate-limit.js';

export interface AppDependencies {
  authService?: AuthService;
}

export function createApp(dependencies: AppDependencies = {}) {
  const app = express();
  const authService =
    dependencies.authService ??
    createAuthService({
      emailSender: createEmailSender(),
      passwordHasher: argon2PasswordHasher
    });

  app.disable('x-powered-by');
  // Trust forwarded client addresses only when explicitly configured for the deployment proxy
  // topology. This affects rate-limit keys, session IP metadata, and request logging.
  app.set('trust proxy', env.TRUST_PROXY_HOPS > 0 ? env.TRUST_PROXY_HOPS : false);
  app.use(helmet());
  app.use(cors({
    origin(origin, callback) {
      if (!origin || env.CLIENT_ORIGINS.includes(origin)) return callback(null, true);
      return callback(new Error('Origin is not allowed by CORS'));
    },
    credentials: true
  }));
  app.use(express.json({ limit: '1mb' }));
  app.use(express.urlencoded({ extended: false, limit: '1mb' }));
  app.use(pinoHttp({ logger }));
  app.use(apiRateLimiter);

  app.get('/', (_req, res) => {
    res.status(200).json({ success: true, message: 'OIBSIP Pizza Ordering API', data: { version: '1.0.0' } });
  });
  app.use(`${env.API_PREFIX}/health`, healthRouter);
  app.use(`${env.API_PREFIX}/auth`, createAuthRouter(authService));
  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}

export const app = createApp();
