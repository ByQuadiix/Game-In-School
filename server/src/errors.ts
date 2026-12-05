import type { ApiError } from '@ki-firma/shared';
import type { z } from 'zod';

/** An expected error with an HTTP status and a German message for the user. */
export class AppError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly problems?: string[],
  ) {
    super(message);
    this.name = 'AppError';
  }

  toJSON(): ApiError {
    return {
      error: this.code,
      message: this.message,
      ...(this.problems && { problems: this.problems }),
    };
  }
}

export function parseBody<T extends z.ZodType>(schema: T, body: unknown): z.infer<T> {
  const res = schema.safeParse(body);
  if (!res.success) throw new AppError(400, 'invalid_request', 'Ungültige Anfrage.');
  return res.data;
}
