import { Router, Request, Response, NextFunction } from 'express';
import { z } from 'zod';
import { createCard, getCard } from '../services/firestoreCards';
import { rateLimiter } from '../middleware/rateLimiter';
import { ValidationError, NotFoundError } from '../middleware/errorHandler';

export const reelsRouter = Router();

// ---------------------------------------------------------------------------
// Validation schema for reel ingest
// ---------------------------------------------------------------------------

const IngestSchema = z.object({
  originalUrl: z
    .string({ required_error: 'originalUrl is required.' })
    .url('originalUrl must be a valid URL.')
    .refine(
      (url) => {
        try {
          const parsed = new URL(url);
          const host = parsed.hostname.toLowerCase();
          return host === 'instagram.com' || host.endsWith('.instagram.com');
        } catch {
          return false;
        }
      },
      { message: 'originalUrl must be an Instagram URL (instagram.com).' }
    ),
  collectionId: z.string().optional(),
});

// ---------------------------------------------------------------------------
// POST /api/v1/reels/ingest
// Accepts an Instagram Reel URL, creates a QUEUED card doc, returns cardId.
// Processing happens asynchronously via the Firestore onCardCreate trigger.
// Rate limiter is applied BEFORE the handler.
// ---------------------------------------------------------------------------

reelsRouter.post(
  '/ingest',
  rateLimiter, // checks monthly card limit before creating the doc
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const parsed = IngestSchema.safeParse(req.body);
      if (!parsed.success) {
        throw new ValidationError(parsed.error.issues[0].message);
      }

      const { originalUrl, collectionId } = parsed.data;

      // Create the card doc with status QUEUED.
      // This triggers functions/onCardCreate.ts via Firestore onCreate event.
      const cardId = await createCard(req.userId, originalUrl, collectionId);

      // 202 Accepted — the card exists but processing has not started yet
      res.status(202).json({ cardId });
    } catch (err) {
      next(err);
    }
  }
);

// ---------------------------------------------------------------------------
// GET /api/v1/reels/:id/status
// Returns the current card doc. If COMPLETED, all extracted fields are present.
// ---------------------------------------------------------------------------

reelsRouter.get('/:id/status', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const card = await getCard(req.userId, String(req.params.id));
    if (!card) throw new NotFoundError('Card');
    res.json({ card });
  } catch (err) {
    next(err);
  }
});
