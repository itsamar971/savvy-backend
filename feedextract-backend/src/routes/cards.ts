import { Router, Request, Response, NextFunction } from 'express';
import { z } from 'zod';
import { listCards, deleteCard } from '../services/firestoreCards';
import { ValidationError } from '../middleware/errorHandler';
import { ContentType } from '../types/card';

export const cardsRouter = Router();

// ---------------------------------------------------------------------------
// GET /api/v1/cards
// Paginated card list with optional filters
// Query params: limit, cursor, collectionId, contentType
// ---------------------------------------------------------------------------

const ListCardsQuerySchema = z.object({
  limit: z
    .string()
    .optional()
    .transform((v) => (v ? parseInt(v, 10) : 20))
    .pipe(z.number().min(1).max(100)),
  cursor: z.string().optional(),
  collectionId: z.string().optional(),
  contentType: z.enum(['CODE', 'DEV_TOOL', 'RECIPE', 'PRODUCTIVITY', 'GENERAL']).optional(),
});

cardsRouter.get('/', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const parsed = ListCardsQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      throw new ValidationError(parsed.error.issues[0].message);
    }

    const { limit, cursor, collectionId, contentType } = parsed.data;
    const result = await listCards(req.userId, {
      limit,
      cursor,
      collectionId,
      contentType: contentType as ContentType | undefined,
    });

    res.json(result);
  } catch (err) {
    next(err);
  }
});

// ---------------------------------------------------------------------------
// DELETE /api/v1/cards/:id
// Delete a card. Verifies ownership before deletion.
// ---------------------------------------------------------------------------

cardsRouter.delete('/:id', async (req: Request, res: Response, next: NextFunction) => {
  try {
    await deleteCard(req.userId, String(req.params.id));
    res.status(204).send();
  } catch (err) {
    next(err);
  }
});
