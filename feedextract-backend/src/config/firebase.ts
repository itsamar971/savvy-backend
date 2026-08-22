import * as admin from 'firebase-admin';
import { env, requireEnv } from './env';

let _initialized = false;

/**
 * Initializes Firebase Admin SDK using service account credentials from env.
 * Safe to call multiple times — idempotent.
 *
 * NOTE: firebaseProjectId, firebaseClientEmail, and firebasePrivateKey must be
 * set in .env before any Firebase operation will succeed. The app will start
 * without them, but the first Firestore or Auth call will throw ConfigurationError.
 */
function initializeFirebase(): void {
  if (_initialized || admin.apps.length > 0) return;

  // Validate all three Firebase credentials together at init time
  requireEnv('firebaseProjectId');
  requireEnv('firebaseClientEmail');
  requireEnv('firebasePrivateKey');

  admin.initializeApp({
    credential: admin.credential.cert({
      projectId: env.firebaseProjectId,
      clientEmail: env.firebaseClientEmail,
      privateKey: env.firebasePrivateKey,
    }),
    // Explicitly set the project ID — avoids "project not detected" errors in
    // environments where GOOGLE_APPLICATION_CREDENTIALS is not set
    projectId: env.firebaseProjectId,
  });

  _initialized = true;
}

/**
 * Returns the initialized Firestore instance.
 * Calls initializeFirebase() lazily on first access.
 */
export function getFirestore(): admin.firestore.Firestore {
  initializeFirebase();
  return admin.firestore();
}

/**
 * Returns the initialized Auth instance.
 * Calls initializeFirebase() lazily on first access.
 */
export function getAuth(): admin.auth.Auth {
  initializeFirebase();
  return admin.auth();
}

// Convenience re-export of FieldValue for use in service files
export const FieldValue = admin.firestore.FieldValue;
export const Timestamp = admin.firestore.Timestamp;
