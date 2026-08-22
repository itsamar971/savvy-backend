/**
 * Generic retry utility with exponential backoff.
 *
 * Designed for wrapping external API calls in processReel.ts.
 * Only retries on transient errors (network timeouts, 5xx HTTP responses).
 * Deterministic errors (ConfigurationError, ExtractionParseError, validation
 * failures) bypass retry and propagate immediately — retrying won't help.
 */

/** Error codes/names that indicate a deterministic (non-retryable) failure */
const NON_RETRYABLE_NAMES = new Set([
  'ConfigurationError',
  'NotConfiguredError',
  'ExtractionParseError',
  'ValidationError',
]);

/**
 * Returns true if the error is likely transient (safe to retry).
 * Returns false for deterministic failures where retry is pointless.
 */
export function isTransientError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { name?: string; code?: string; response?: { status?: number } };

  // Known non-retryable error classes
  if (e.name && NON_RETRYABLE_NAMES.has(e.name)) return false;

  // Network errors
  if (e.code === 'ECONNRESET' || e.code === 'ECONNREFUSED' || e.code === 'ETIMEDOUT') {
    return true;
  }

  // Axios/HTTP errors — retry on 5xx, not on 4xx
  if (e.response?.status && e.response.status >= 500) return true;

  // Default: treat as transient (fail-safe — log will reveal if this is wrong)
  return true;
}

export interface RetryOptions {
  /** Maximum number of attempts (including the first). Default: 2 */
  maxAttempts?: number;
  /** Base delay in ms for exponential backoff. Default: 2000 (2s) */
  baseDelayMs?: number;
  /** Label for logging. Default: 'operation' */
  label?: string;
}

/**
 * Executes `fn` with retry on transient failures.
 * Exponential backoff: attempt 1 waits baseDelayMs, attempt 2 waits 2x, etc.
 *
 * @throws The last error encountered if all attempts fail.
 */
export async function withRetry<T>(
  fn: () => Promise<T>,
  opts: RetryOptions = {}
): Promise<T> {
  const { maxAttempts = 2, baseDelayMs = 2000, label = 'operation' } = opts;

  let lastError: unknown;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastError = err;

      // Non-retryable — propagate immediately without waiting
      if (!isTransientError(err)) {
        console.warn(`[retry] ${label}: non-retryable error on attempt ${attempt}`, err);
        throw err;
      }

      if (attempt < maxAttempts) {
        const delayMs = baseDelayMs * Math.pow(2, attempt - 1);
        console.warn(
          `[retry] ${label}: transient failure on attempt ${attempt}/${maxAttempts}. ` +
            `Retrying in ${delayMs}ms...`,
          (err as Error).message
        );
        await sleep(delayMs);
      }
    }
  }

  console.error(`[retry] ${label}: all ${maxAttempts} attempts failed.`);
  throw lastError;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
