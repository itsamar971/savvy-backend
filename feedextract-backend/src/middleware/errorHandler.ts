import { Request, Response, NextFunction } from 'express';
import { isProduction } from '../config/env';

// ---------------------------------------------------------------------------
// Base error class
// ---------------------------------------------------------------------------

export class AppError extends Error {
  public readonly statusCode: number;
  public readonly code: string;
  public readonly isOperational: boolean;

  constructor(statusCode: number, code: string, message: string, isOperational = true) {
    super(message);
    this.name = this.constructor.name;
    this.statusCode = statusCode;
    this.code = code;
    this.isOperational = isOperational;
    // Restore prototype chain (required for custom Error subclasses in TypeScript)
    Object.setPrototypeOf(this, new.target.prototype);
    Error.captureStackTrace(this, this.constructor);
  }
}

// ---------------------------------------------------------------------------
// Typed error subclasses — use these throughout the codebase
// ---------------------------------------------------------------------------

/** Thrown when a required env var is missing. Maps to 503. */
export class ConfigurationError extends AppError {
  constructor(code: string, message: string) {
    super(503, code, message);
  }
}

/**
 * Thrown by service stubs (mediaResolver, sarvamStt, geminiExtract) before
 * a real provider is configured. Distinct from ConfigurationError so the
 * pipeline can set a specific failureReason on the card.
 */
export class NotConfiguredError extends ConfigurationError {
  constructor(code: string, message: string) {
    super(code, message);
  }
}

/** Thrown when a requested resource does not exist. Maps to 404. */
export class NotFoundError extends AppError {
  constructor(resource = 'Resource') {
    super(404, 'NOT_FOUND', `${resource} not found.`);
  }
}

/** Thrown on invalid Firebase auth token. Maps to 401. */
export class UnauthorizedError extends AppError {
  constructor(message = 'Authentication required.') {
    super(401, 'UNAUTHORIZED', message);
  }
}

/** Thrown when a user does not own the requested resource. Maps to 403. */
export class ForbiddenError extends AppError {
  constructor(message = 'You do not have permission to perform this action.') {
    super(403, 'FORBIDDEN', message);
  }
}

/** Thrown when request body fails zod validation. Maps to 400. */
export class ValidationError extends AppError {
  constructor(message: string) {
    super(400, 'VALIDATION_ERROR', message);
  }
}

/** Thrown when monthly card limit is exceeded. Maps to 429. */
export class RateLimitError extends AppError {
  constructor(message: string) {
    super(429, 'RATE_LIMIT_EXCEEDED', message);
  }
}

/** Thrown when Gemini returns unparseable JSON. Not an HTTP error — caught inside pipeline. */
export class ExtractionParseError extends AppError {
  constructor(message: string) {
    super(500, 'EXTRACTION_PARSE_ERROR', message);
  }
}

// ---------------------------------------------------------------------------
// Global Express error handler — mount LAST in app.ts
// ---------------------------------------------------------------------------

export function errorHandler(
  err: Error,
  _req: Request,
  res: Response,
  _next: NextFunction
): void {
  if (err instanceof AppError) {
    res.status(err.statusCode).json({
      error: {
        code: err.code,
        message: err.message,
        // Include stack trace only in non-production environments
        ...(isProduction() ? {} : { stack: err.stack }),
      },
    });
    return;
  }

  // Unexpected (non-operational) errors — do not leak details in production
  console.error('[UNHANDLED_ERROR]', err);
  res.status(500).json({
    error: {
      code: 'INTERNAL_SERVER_ERROR',
      message: isProduction()
        ? 'An unexpected error occurred. Please try again later.'
        : err.message,
      ...(isProduction() ? {} : { stack: err.stack }),
    },
  });
}
