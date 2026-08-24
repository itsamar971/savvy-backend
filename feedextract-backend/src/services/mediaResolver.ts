

// ---------------------------------------------------------------------------
// Media Resolver Interface
// ---------------------------------------------------------------------------

/**
 * The result of resolving an Instagram post URL to downloadable media.
 *
 * mediaPath: absolute local filesystem path to the downloaded video/audio file.
 * caption:   Instagram caption text, if returned by the resolver provider.
 * creatorHandle: @handle of the creator, if returned by the resolver.
 */
export interface MediaResolveResult {
  mediaPath: string;
  caption?: string;
  creatorHandle?: string;
}

/**
 * The interface contract for any media resolver provider.
 * Swap in a real implementation without touching processReel.ts or any route.
 *
 * Example providers:
 *   - Self-hosted yt-dlp HTTP service (see README "Wiring the Media Resolver")
 *   - RapidAPI Instagram scraper (see README for endpoint details)
 */
export interface MediaResolver {
  resolve(url: string): Promise<MediaResolveResult>;
}

// ---------------------------------------------------------------------------
// Stub implementation — throws NotConfiguredError until a real provider is wired
// ---------------------------------------------------------------------------

/**
 * Default media resolver stub.
 *
 * HOW TO REPLACE:
 *   1. Implement the MediaResolver interface in a new file
 *      (e.g., src/services/providers/ytDlpResolver.ts)
 *   2. Set MEDIA_RESOLVER_API_KEY in your .env
 *   3. Export your implementation as mediaResolverService below
 *
 * See README section "Wiring the Media Resolver" for step-by-step guides
 * for both yt-dlp and RapidAPI providers.
 *
 * IMPORTANT: Do not fake or mock resolved media. The stub must throw so the
 * pipeline fails loudly and the card is marked FAILED with a clear reason.
 */
// stubResolver removed in favor of ytDlpResolver

import { ytDlpResolver } from './providers/ytDlpResolver';

/**
 * The active media resolver instance used by processReel.ts.
 * Replace `stubResolver` with your real implementation when ready.
 */
export const mediaResolverService: MediaResolver = ytDlpResolver;

// ---------------------------------------------------------------------------
// Temporary file cleanup helper (used by processReel after pipeline completes)
// ---------------------------------------------------------------------------

import * as fs from 'fs';

/**
 * Safely removes a temporary media file downloaded during processing.
 * Silently swallows errors — cleanup failure should not fail the pipeline.
 */
export async function cleanupMediaFile(filePath: string): Promise<void> {
  try {
    await fs.promises.unlink(filePath);
  } catch {
    // Not critical — OS will eventually clean /tmp on Cloud Functions
  }
}
