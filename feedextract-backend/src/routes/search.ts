import { Router, Request, Response, NextFunction } from 'express';
import { z } from 'zod';
import { searchCards } from '../services/firestoreCards';
import { ValidationError } from '../middleware/errorHandler';

export const searchRouter = Router();

// ---------------------------------------------------------------------------
// POST /api/v1/search
// Phase 1: keyword search against tags (array-contains).
// See firestoreCards.searchCards for limitations and Phase 2 upgrade path.
// ---------------------------------------------------------------------------

const SearchSchema = z.object({
  query: z
    .string({ required_error: 'Search query is required.' })
    .min(1, 'Search query cannot be empty.')
    .max(200, 'Search query is too long.')
    .trim(),
});

searchRouter.post('/', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const parsed = SearchSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new ValidationError(parsed.error.issues[0].message);
    }

    // Split query into individual terms for multi-term tag search
    const terms = parsed.data.query
      .split(/\s+/)
      .map((t) => t.toLowerCase().trim())
      .filter(Boolean);

    if (terms.length === 0) {
      res.json({ cards: [] });
      return;
    }

    const cards = await searchCards(req.userId, terms);

    // Cap results at 50 for Phase 1
    res.json({ cards: cards.slice(0, 50) });
  } catch (err) {
    next(err);
  }
});
