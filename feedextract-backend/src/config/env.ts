import * as dotenv from 'dotenv';
import * as path from 'path';

// Load .env from the project root
dotenv.config({ path: path.resolve(__dirname, '../../.env') });

// ---------------------------------------------------------------------------
// TODO (LOCAL DEV): All values below will be empty until you copy .env.example
// to .env and fill in your keys. The application will start successfully with
// empty values — calls to external services (Firebase, Sarvam, Gemini, media
// resolver) will fail with a descriptive ConfigurationError at the point the
// route is actually invoked. This is intentional: it lets you verify routing,
// auth, and Firestore CRUD before wiring up external keys.
// ---------------------------------------------------------------------------

export const env = {
  // App
  port: parseInt(process.env.PORT ?? '8080', 10),
  nodeEnv: process.env.NODE_ENV ?? 'development',
  freeTierMonthlyCardLimit: parseInt(process.env.FREE_TIER_MONTHLY_CARD_LIMIT ?? '30', 10),

  // Firebase — required for auth + Firestore
  firebaseProjectId: process.env.FIREBASE_PROJECT_ID ?? '',
  firebaseClientEmail: process.env.FIREBASE_CLIENT_EMAIL ?? '',
  // FIREBASE_PRIVATE_KEY is stored with literal \n in env; replace for actual newlines
  firebasePrivateKey: (process.env.FIREBASE_PRIVATE_KEY ?? '').replace(/\\n/g, '\n'),

  // Sarvam AI (STT)
  sarvamApiKey: process.env.SARVAM_API_KEY ?? '',

  // Google Gemini (extraction)
  geminiApiKey: process.env.GEMINI_API_KEY ?? '',

  // Media Resolver — provider TBD (see README "Wiring the Media Resolver")
  mediaResolverApiKey: process.env.MEDIA_RESOLVER_API_KEY ?? '',
} as const;

export type EnvKey = keyof typeof env;

/**
 * Lazily validates that a required env var is present.
 * Call this at the start of any function that needs the key, NOT at startup.
 *
 * @throws {ConfigurationError} when the key is empty/missing
 */
export function requireEnv(key: EnvKey): string {
  const value = env[key] as string;
  if (!value) {
    // Convert camelCase key to UPPER_SNAKE_CASE for the error message
    // e.g. 'firebaseProjectId' → 'FIREBASE_PROJECT_ID'
    const envVarName = key
      .replace(/([A-Z])/g, '_$1')
      .toUpperCase();
    // Import lazily to avoid circular dependency with errorHandler
    const { ConfigurationError } = require('../middleware/errorHandler');
    throw new ConfigurationError(
      'SERVICE_NOT_CONFIGURED',
      `Environment variable "${envVarName}" is not set. ` +
        `See README for setup instructions.`
    );
  }
  return value;
}


export function isProduction(): boolean {
  return env.nodeEnv === 'production';
}
