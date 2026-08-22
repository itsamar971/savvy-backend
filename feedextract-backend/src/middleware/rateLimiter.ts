import { Request, Response, NextFunction } from 'express';
import { getUserDoc, getUserTier } from '../services/firestoreCards';
import { RateLimitError } from './errorHandler';
import { env } from '../config/env';

/**
 * Rate limiter middleware — applied ONLY to POST /api/v1/reels/ingest.
 *
 * Strategy: running counter on the user doc (cardsThisMonth).
 * - Reads the user doc once per ingest request (1 Firestore read)
 * - PRO tier users bypass the check entirely
 * - FREE tier users are capped at FREE_TIER_MONTHLY_CARD_LIMIT (default: 30)
 * - Counter is incremented atomically in reelsRouter AFTER this check passes
 * - Counter is reset to 0 on the 1st of each month by functions/resetMonthlyCounters.ts
 *
 * NOTE: There is a small TOCTOU window — if a user fires concurrent requests,
 * two could both pass the limit check before either increments the counter.
 * At Phase 1 volume (30 cards/month limit) this is acceptable. Phase 2 can
 * use a Firestore transaction here if strict enforcement is needed.
 */
export async function rateLimiter(
  req: Request,
  _res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const userDoc = await getUserDoc(req.userId);
    const tier = getUserTier(userDoc);

    // PRO users bypass all rate limiting
    if (tier === 'PRO') {
      return next();
    }

    const cardsThisMonth = userDoc?.cardsThisMonth ?? 0;
    const limit = env.freeTierMonthlyCardLimit;

    if (cardsThisMonth >= limit) {
      throw new RateLimitError(
        `You have reached your monthly limit of ${limit} knowledge cards. ` +
          `Your limit resets on the 1st of next month. Upgrade to PRO for unlimited cards.`
      );
    }

    next();
  } catch (err) {
    next(err);
  }
}
