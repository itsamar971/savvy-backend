import { Router, Request, Response, NextFunction } from 'express';
import { getUserDoc, deleteAllUserData } from '../services/firestoreCards';
import { getAuth } from '../config/firebase';
import { env } from '../config/env';

export const userRouter = Router();

// ---------------------------------------------------------------------------
// GET /api/v1/user/usage
// Returns current month card usage, limit, and tier for the Profile screen.
// ---------------------------------------------------------------------------

userRouter.get('/usage', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const userDoc = await getUserDoc(req.userId);

    const tier = userDoc?.tier ?? 'FREE';
    const cardsThisMonth = userDoc?.cardsThisMonth ?? 0;
    // PRO tier has no enforced limit — return null to signal unlimited
    const limit = tier === 'PRO' ? null : env.freeTierMonthlyCardLimit;

    res.json({ cardsThisMonth, limit, tier });
  } catch (err) {
    next(err);
  }
});

// ---------------------------------------------------------------------------
// DELETE /api/v1/user/account
// Permanently deletes all Firestore data + Firebase Auth user.
// Order matters: Firestore cleanup FIRST, then Auth deletion.
// If Auth deletion fails after Firestore cleanup, the user is orphaned in Auth
// only (acceptable — support can clean up, data is already gone).
// ---------------------------------------------------------------------------

userRouter.delete('/account', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const userId = req.userId;

    // Step 1: Delete all Firestore data (cards, collections, user doc)
    await deleteAllUserData(userId);

    // Step 2: Delete Firebase Auth user — done last so auth token remains valid
    // for the duration of this request
    const auth = getAuth();
    await auth.deleteUser(userId);

    res.status(204).send();
  } catch (err) {
    next(err);
  }
});
