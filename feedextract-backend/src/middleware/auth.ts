import { Request, Response, NextFunction } from 'express';
import { getAuth } from '../config/firebase';
import { UnauthorizedError } from './errorHandler';

// ---------------------------------------------------------------------------
// Extend Express Request to carry the authenticated userId
// ---------------------------------------------------------------------------
declare global {
  namespace Express {
    interface Request {
      userId: string;
    }
  }
}

/**
 * Firebase Auth token verification middleware.
 *
 * Expects:  Authorization: Bearer <Firebase ID token>
 * Attaches: req.userId (Firebase UID) on success
 * Throws:   UnauthorizedError (401) on any failure
 *
 * There are NO public routes in this backend — this middleware is applied
 * globally in app.ts. The only exception is GET /health.
 */
export async function authenticate(
  req: Request,
  _res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const authHeader = req.headers.authorization;

    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      throw new UnauthorizedError('Missing or malformed Authorization header.');
    }

    const idToken = authHeader.split('Bearer ')[1];

    if (!idToken) {
      throw new UnauthorizedError('Authorization header does not contain a token.');
    }

    // getAuth() initializes Firebase Admin lazily — throws ConfigurationError
    // if Firebase env vars are not set (maps to 503 via errorHandler)
    const auth = getAuth();
    const decodedToken = await auth.verifyIdToken(idToken);

    req.userId = decodedToken.uid;
    next();
  } catch (err) {
    if (err instanceof UnauthorizedError) {
      next(err);
      return;
    }

    // Firebase token verification errors (expired, revoked, malformed)
    // Firebase throws these as objects with a 'code' property
    const firebaseErr = err as { code?: string; message?: string };
    if (firebaseErr.code?.startsWith('auth/')) {
      next(new UnauthorizedError(`Token verification failed: ${firebaseErr.message}`));
      return;
    }

    // ConfigurationError or any other unexpected error — pass through
    next(err);
  }
}
