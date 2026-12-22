import { z } from 'zod';
import { LANGUAGES, THEMES } from '../types/identity.types.js';

const passwordSchema = z
  .string()
  .min(8, 'Password must be at least 8 characters long')
  .max(128, 'Password must be at most 128 characters long')
  .refine(
    (value) => /[A-Za-z]/.test(value) && /\d/.test(value),
    'Password must contain at least one letter and one number'
  );

export const registerBodySchema = z
  .object({
    firstName: z.string().trim().min(1, 'First name is required').max(100),
    lastName: z.string().trim().min(1, 'Last name is required').max(100),
    email: z.string().trim().toLowerCase().pipe(z.email().max(254)),
    password: passwordSchema,
    preferredLanguage: z.enum(LANGUAGES).optional(),
    preferredTheme: z.enum(THEMES).optional()
  })
  .strict();

export const registerRequestSchema = z.object({
  body: registerBodySchema
});

export const verifyEmailBodySchema = z
  .object({
    token: z.string().trim().min(1, 'Verification token is required').max(512)
  })
  .strict();

export const verifyEmailRequestSchema = z.object({
  body: verifyEmailBodySchema
});

export const loginBodySchema = z
  .object({
    email: z.string().trim().toLowerCase().pipe(z.email().max(254)),
    password: z.string().min(1, 'Password is required').max(128)
  })
  .strict();

export const loginRequestSchema = z.object({
  body: loginBodySchema
});

export const forgotPasswordBodySchema = z
  .object({
    email: z.string().trim().toLowerCase().pipe(z.email().max(254))
  })
  .strict();

export const forgotPasswordRequestSchema = z.object({
  body: forgotPasswordBodySchema
});

export const resetPasswordBodySchema = z
  .object({
    token: z.string().trim().min(1, 'Password reset token is required').max(512),
    password: passwordSchema
  })
  .strict();

export const resetPasswordRequestSchema = z.object({
  body: resetPasswordBodySchema
});

export type RegisterBody = z.infer<typeof registerBodySchema>;
export type VerifyEmailBody = z.infer<typeof verifyEmailBodySchema>;
export type LoginBody = z.infer<typeof loginBodySchema>;
export type ForgotPasswordBody = z.infer<typeof forgotPasswordBodySchema>;
export type ResetPasswordBody = z.infer<typeof resetPasswordBodySchema>;
