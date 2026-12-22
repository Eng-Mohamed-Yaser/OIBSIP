import type { RequestHandler } from 'express';
import type { ZodType } from 'zod';

export function validate(schema: ZodType): RequestHandler {
  return (req, _res, next) => {
    const result = schema.safeParse({ body: req.body, params: req.params, query: req.query });
    if (!result.success) return next(result.error);
    resAssignValidatedRequest(req, result.data);
    return next();
  };
}

function resAssignValidatedRequest(req: Parameters<RequestHandler>[0], value: unknown): void {
  Object.defineProperty(req, 'validated', { configurable: true, enumerable: false, value });
}
