import { getCard, updateCard } from '../services/firestoreCards';
import { mediaResolverService, cleanupMediaFile } from '../services/mediaResolver';
import { transcribe } from '../services/sarvamStt';
import { extract } from '../services/geminiExtract';
import { withRetry, isTransientError } from '../utils/retry';
import { FailureReason } from '../types/card';

// ---------------------------------------------------------------------------
// processReel — the core extraction pipeline
// ---------------------------------------------------------------------------

/**
 * Orchestrates the full reel-to-knowledge-card pipeline for a single card.
 *
 * Designed to be called from:
 *   - functions/onCardCreate.ts (Firestore onCreate trigger — primary path)
 *   - A future POST /api/v1/reels/:id/retry endpoint (zero code duplication)
 *
 * Pipeline steps (per spec Section 7):
 *   1. Mark card PROCESSING
 *   2. Resolve originalUrl → downloadable media file + optional caption  [retryable]
 *   3. Transcribe audio with Sarvam Saaras v3                            [retryable]
 *   4. Extract structured knowledge card with Gemini 1.5 Flash           [retryable]
 *   5. Validate Gemini response with Zod (done inside extract())
 *   6. Write completed card to Firestore
 *
 * On any failure: card is marked FAILED with failureReason + retryable flag.
 * vectorEmbedding is intentionally NEVER written (Phase 2 only).
 *
 * @param userId - Firebase UID of the card owner
 * @param cardId - Firestore document ID of the card
 */
export async function processReel(userId: string, cardId: string): Promise<void> {
  // Fetch the current card state — we need originalUrl from the QUEUED doc
  const card = await getCard(userId, cardId);
  if (!card) {
    console.error(`[processReel] Card ${cardId} not found for user ${userId}. Aborting.`);
    return;
  }

  // Guard: only process QUEUED cards.
  // This prevents re-processing if the function is accidentally called twice.
  if (card.status !== 'QUEUED') {
    console.warn(
      `[processReel] Card ${cardId} has status "${card.status}", expected "QUEUED". Skipping.`
    );
    return;
  }

  const { originalUrl } = card;
  let mediaPath: string | null = null;

  // Step 1: Mark PROCESSING
  await updateCard(userId, cardId, { status: 'PROCESSING' });
  console.log(`[processReel] Card ${cardId}: status → PROCESSING`);

  try {
    // Steps 2–4 are wrapped in retry (max 2 attempts, exponential backoff)
    const pipelineResult = await withRetry(
      async () => {
        // Step 2: Resolve media URL → local file
        console.log(`[processReel] Card ${cardId}: resolving media from ${originalUrl}`);
        const resolved = await mediaResolverService.resolve(originalUrl);
        mediaPath = resolved.mediaPath;
        console.log(`[processReel] Card ${cardId}: media resolved → ${mediaPath}`);

        // Step 3: Transcribe audio with Sarvam Saaras v3
        console.log(`[processReel] Card ${cardId}: running Sarvam STT`);
        const { transcript } = await transcribe(mediaPath);
        console.log(
          `[processReel] Card ${cardId}: transcript length = ${transcript.length} chars`
        );

        // Step 4: Extract knowledge card with Gemini 1.5 Flash
        // (Zod validation happens inside extract() — throws ExtractionParseError on failure)
        console.log(`[processReel] Card ${cardId}: running Gemini extraction`);
        const extracted = await extract(transcript, resolved.caption);
        console.log(`[processReel] Card ${cardId}: extraction complete`);

        return {
          extracted,
          transcript,
          creatorHandle: resolved.creatorHandle ?? '',
        };
      },
      {
        maxAttempts: 2,
        baseDelayMs: 2000,
        label: `processReel:${cardId}`,
      }
    );

    // Step 6: Write all extracted fields to Firestore — status → COMPLETED
    // vectorEmbedding is intentionally NOT written (Phase 2)
    await updateCard(userId, cardId, {
      status: 'COMPLETED',
      creatorHandle: pipelineResult.creatorHandle,
      fullTranscript: pipelineResult.transcript,
      title: pipelineResult.extracted.title,
      contentType: pipelineResult.extracted.contentType,
      summaryBullets: pipelineResult.extracted.summaryBullets,
      codeSnippet: pipelineResult.extracted.codeSnippet,
      resourceLinks: pipelineResult.extracted.resourceLinks,
      tags: pipelineResult.extracted.tags,
      failureReason: null,
      retryable: null,
    });

    console.log(`[processReel] Card ${cardId}: status → COMPLETED ✓`);
  } catch (err) {
    // Map the error to a structured failure reason
    const { failureReason, retryable } = classifyError(err);
    console.error(`[processReel] Card ${cardId}: FAILED — ${failureReason}`, err);

    await updateCard(userId, cardId, {
      status: 'FAILED',
      failureReason,
      retryable,
    });

    // Re-throw so Cloud Functions logs the full error (card is already marked FAILED)
    throw err;
  } finally {
    // Always attempt to clean up the downloaded media file
    if (mediaPath) {
      await cleanupMediaFile(mediaPath);
    }
  }
}

// ---------------------------------------------------------------------------
// Error classification
// ---------------------------------------------------------------------------

/**
 * Maps a caught error to a FailureReason code and a retryable flag.
 * The Flutter client uses `retryable` to decide whether to show a "Retry" button.
 */
function classifyError(err: unknown): { failureReason: FailureReason; retryable: boolean } {
  if (!err || typeof err !== 'object') {
    return { failureReason: 'UNKNOWN', retryable: true };
  }

  const e = err as { name?: string; code?: string };

  switch (e.name) {
    case 'NotConfiguredError':
      // Service not configured — retrying won't help until the user sets up the key
      return {
        failureReason: mapConfigCodeToFailureReason(e.code),
        retryable: false,
      };

    case 'ExtractionParseError':
      // Gemini returned bad JSON — likely a model issue, retry may help with a fresh call
      return { failureReason: 'EXTRACTION_PARSE_ERROR', retryable: true };

    case 'ConfigurationError':
      return { failureReason: 'SERVICE_NOT_CONFIGURED', retryable: false };

    default:
      // Transient failure (network, 5xx) — retry is reasonable
      return {
        failureReason: guessFailureReason(e.code),
        retryable: isTransientError(err),
      };
  }
}

function mapConfigCodeToFailureReason(code: string | undefined): FailureReason {
  switch (code) {
    case 'MEDIA_RESOLVER_NOT_CONFIGURED':
      return 'MEDIA_RESOLVER_NOT_CONFIGURED';
    case 'SARVAM_STT_NOT_CONFIGURED':
      return 'STT_NOT_CONFIGURED';
    case 'GEMINI_NOT_CONFIGURED':
      return 'EXTRACTION_NOT_CONFIGURED';
    default:
      return 'SERVICE_NOT_CONFIGURED';
  }
}

function guessFailureReason(code: string | undefined): FailureReason {
  if (!code) return 'UNKNOWN';
  if (code.includes('MEDIA') || code.includes('RESOLVER')) return 'MEDIA_RESOLVER_FAILED';
  if (code.includes('STT') || code.includes('SARVAM')) return 'STT_FAILED';
  if (code.includes('EXTRACT') || code.includes('GEMINI')) return 'EXTRACTION_FAILED';
  return 'UNKNOWN';
}
