import { Router, Request, Response, NextFunction } from 'express';
import { z } from 'zod';
import {
  createCollection,
  listCollections,
  deleteCollectionAndUnsetCards,
} from '../services/firestoreCards';
import { ValidationError } from '../middleware/errorHandler';

export const collectionsRouter = Router();

// ---------------------------------------------------------------------------
// POST /api/v1/collections
// Create a new collection for the authenticated user
// ---------------------------------------------------------------------------

const CreateCollectionSchema = z.object({
  name: z
    .string({ required_error: 'Collection name is required.' })
    .min(1, 'Collection name cannot be empty.')
    .max(100, 'Collection name must be 100 characters or fewer.')
    .trim(),
});

collectionsRouter.post('/', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const parsed = CreateCollectionSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new ValidationError(parsed.error.issues[0].message);
    }

    const collectionId = await createCollection(req.userId, parsed.data.name);
    res.status(201).json({ collectionId });
  } catch (err) {
    next(err);
  }
});

// ---------------------------------------------------------------------------
// GET /api/v1/collections
// List all collections for the authenticated user
// ---------------------------------------------------------------------------

collectionsRouter.get('/', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const collections = await listCollections(req.userId);
    res.json({ collections });
  } catch (err) {
    next(err);
  }
});

// ---------------------------------------------------------------------------
// DELETE /api/v1/collections/:id
// Delete a collection. Cards are NOT deleted — their collectionId is cleared.
// ---------------------------------------------------------------------------

collectionsRouter.delete('/:id', async (req: Request, res: Response, next: NextFunction) => {
  try {
    await deleteCollectionAndUnsetCards(req.userId, String(req.params.id));
    res.status(204).send();
  } catch (err) {
    next(err);
  }
});
