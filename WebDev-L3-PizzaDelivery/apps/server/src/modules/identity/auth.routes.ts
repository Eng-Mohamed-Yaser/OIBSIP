import { Router, type Request } from 'express';
import type { ZodType } from 'zod';
import { validate } from '../../middleware/validate.js';
import {
  registerRequestSchema,
  verifyEmailRequestSchema,
  type RegisterBody,
  type VerifyEmailBody
} from './validators/auth.schemas.js';
import type { AuthService } from './services/auth.service.js';

interface RequestWithValidatedBody {
  validated?: { body?: unknown };
}

function validatedBody<T>(req: Request, schema: ZodType<T>): T {
  // The validate middleware has already parsed the request; re-parse only to obtain a typed value
  // without asserting away runtime validation.
  const validated = (req as Request & RequestWithValidatedBody).validated;
  return schema.parse(validated?.body);
}

export function createAuthRouter(authService: AuthService): Router {
  const router = Router();

  router.post('/register', validate(registerRequestSchema), async (req, res) => {
    const body = validatedBody<RegisterBody>(req, registerRequestSchema.shape.body);
    const result = await authService.register(body);
    res.status(201).json({
      success: true,
      message: 'Registration successful. Please check your email to verify your account.',
      data: result
    });
  });

  router.post('/verify-email', validate(verifyEmailRequestSchema), async (req, res) => {
    const body = validatedBody<VerifyEmailBody>(req, verifyEmailRequestSchema.shape.body);
    const result = await authService.verifyEmail(body);
    res.status(200).json({
      success: true,
      message: 'Email verified successfully',
      data: result
    });
  });

  return router;
}
