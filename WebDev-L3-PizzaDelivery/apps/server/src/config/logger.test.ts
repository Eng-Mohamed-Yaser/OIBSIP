import pino from 'pino';
import { describe, expect, it } from 'vitest';
import { loggerOptions } from './logger.js';

describe('logger redaction', () => {
  it('redacts resetToken in logged objects without exposing the raw token', () => {
    const output: string[] = [];
    const testLogger = pino(
      { ...loggerOptions, level: 'info' },
      {
        write(message: string) {
          output.push(message);
        }
      }
    );
    const rawResetToken = 'raw-reset-token-that-must-never-be-logged';

    testLogger.info(
      {
        emailMessage: {
          to: 'sara@example.com',
          firstName: 'Sara',
          resetToken: rawResetToken,
          expiresInMinutes: 20
        }
      },
      'Password reset email prepared'
    );

    const serialized = output.join('');
    expect(serialized).toContain('[REDACTED]');
    expect(serialized).not.toContain(rawResetToken);
    expect(JSON.parse(serialized)).toMatchObject({
      emailMessage: { resetToken: '[REDACTED]' }
    });
  });
});
