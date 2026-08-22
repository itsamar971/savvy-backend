import * as admin from 'firebase-admin';
import { onDocumentCreated } from 'firebase-functions/v2/firestore';
import { processReel } from '../src/jobs/processReel';

// Initialize Firebase Admin in the functions context.
// In the Cloud Functions runtime, admin.initializeApp() with no arguments
// uses the service account attached to the function automatically.
// The explicit credential config from src/config/firebase.ts is NOT used here.
if (admin.apps.length === 0) {
  admin.initializeApp();
}

/**
 * Firestore onCreate trigger — the Phase 1 async queue mechanism.
 *
 * Fires when a new document is created at:
 *   /users/{userId}/cards/{cardId}
 *
 * This is triggered by POST /api/v1/reels/ingest (via firestoreCards.createCard),
 * which creates the card with status: QUEUED.
 *
 * The trigger calls processReel(), which:
 *   1. Resolves the Instagram URL to downloadable media
 *   2. Transcribes audio with Sarvam Saaras v3
 *   3. Extracts a knowledge card with Gemini 1.5 Flash
 *   4. Writes COMPLETED (or FAILED) status back to the same card doc
 *
 * Runtime configuration:
 *   - Region: asia-south1 (Mumbai) — co-locate with Firestore for Indian creators
 *   - Timeout: 540s (9 min) — accommodates Sarvam + Gemini chain for longer videos
 *   - Memory: 512MiB — sufficient for ffmpeg audio buffer in /tmp
 *
 * IMPORTANT: The Firestore onCreate trigger does NOT automatically re-fire
 * if this function fails. On failure, processReel() sets card.status = FAILED
 * and card.retryable = true/false. The Flutter app reads retryable to decide
 * whether to show a "Retry" button. A future retry endpoint will call
 * processReel() directly without needing the trigger to re-fire.
 */
export const onCardCreate = onDocumentCreated(
  {
    document: 'users/{userId}/cards/{cardId}',
    region: 'asia-south1',
    timeoutSeconds: 540,
    memory: '512MiB',
  },
  async (event) => {
    const { userId, cardId } = event.params;
    const data = event.data?.data();

    if (!data) {
      console.warn(`[onCardCreate] Event fired for ${cardId} but no document data found.`);
      return;
    }

    // Guard: only process cards that were created with QUEUED status.
    // This prevents the trigger from running on docs created by other means
    // (e.g., manual Firestore writes in the console during debugging).
    if (data.status !== 'QUEUED') {
      console.log(
        `[onCardCreate] Card ${cardId} has status "${data.status}", not QUEUED. Skipping trigger.`
      );
      return;
    }

    console.log(`[onCardCreate] Triggered for user=${userId}, card=${cardId}`);

    // processReel handles all status updates and error recording internally.
    // We allow it to throw so the Cloud Functions runtime logs the full error.
    // The card is already marked FAILED before the throw propagates.
    await processReel(userId, cardId);
  }
);
