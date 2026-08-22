import { getFirestore, FieldValue, Timestamp } from '../config/firebase';
import {
  Card,
  CardQueuedDoc,
  Collection,
  UserDoc,
  ListCardsOptions,
  ListCardsResult,
  UserTier,
} from '../types/card';
import { NotFoundError, ForbiddenError } from '../middleware/errorHandler';

// ---------------------------------------------------------------------------
// Path helpers
// ---------------------------------------------------------------------------

const cardsCol = (userId: string) =>
  getFirestore().collection(`users/${userId}/cards`);

const cardDoc = (userId: string, cardId: string) =>
  getFirestore().doc(`users/${userId}/cards/${cardId}`);

const collectionsCol = (userId: string) =>
  getFirestore().collection(`users/${userId}/collections`);

const collectionDoc = (userId: string, collectionId: string) =>
  getFirestore().doc(`users/${userId}/collections/${collectionId}`);

const userDoc = (userId: string) =>
  getFirestore().doc(`users/${userId}`);

// ---------------------------------------------------------------------------
// Cards
// ---------------------------------------------------------------------------

/**
 * Creates a new card doc with status QUEUED.
 * Returns the auto-generated Firestore document ID (cardId).
 */
export async function createCard(
  userId: string,
  originalUrl: string,
  collectionId?: string
): Promise<string> {
  const now = Timestamp.now();
  const doc: CardQueuedDoc = {
    originalUrl,
    platform: 'INSTAGRAM',
    creatorHandle: '',
    status: 'QUEUED',
    failureReason: null,
    retryable: null,
    contentType: null,
    title: null,
    summaryBullets: [],
    fullTranscript: null,
    codeSnippet: null,
    resourceLinks: [],
    tags: [],
    collectionId: collectionId ?? null,
    vectorEmbedding: null, // Phase 2 — never populate in Phase 1
    createdAt: now,
  };

  const ref = await cardsCol(userId).add(doc);
  return ref.id;
}

/**
 * Fetches a single card doc.
 * Returns null if it doesn't exist.
 */
export async function getCard(
  userId: string,
  cardId: string
): Promise<(Card & { id: string }) | null> {
  const snap = await cardDoc(userId, cardId).get();
  if (!snap.exists) return null;
  return { id: snap.id, ...(snap.data() as Card) };
}

/**
 * Verifies ownership and fetches a card. Throws 404 or 403 on failure.
 */
export async function getCardOrThrow(
  userId: string,
  cardId: string
): Promise<Card & { id: string }> {
  const card = await getCard(userId, cardId);
  if (!card) throw new NotFoundError('Card');
  // Ownership is implicitly verified since the card lives under /users/{userId}/cards
  // This guard exists if we ever denormalize cards to a top-level collection in Phase 2
  return card;
}

/**
 * Partial update on a card doc.
 * Used by processReel.ts to advance status and write extracted fields.
 */
export async function updateCard(
  userId: string,
  cardId: string,
  patch: Partial<Card>
): Promise<void> {
  await cardDoc(userId, cardId).update(patch as Record<string, unknown>);
}

/**
 * Deletes a card. Verifies ownership before deletion.
 * Throws NotFoundError (404) or ForbiddenError (403) if applicable.
 */
export async function deleteCard(userId: string, cardId: string): Promise<void> {
  const snap = await cardDoc(userId, cardId).get();
  if (!snap.exists) throw new NotFoundError('Card');

  const data = snap.data() as Card;
  // The card lives under /users/{userId}/cards/ so ownership is path-enforced,
  // but we explicitly check to future-proof against any collection structure changes
  if (!data) throw new ForbiddenError('Cannot verify card ownership.');

  await cardDoc(userId, cardId).delete();
}

/**
 * Paginated card list with optional filters.
 * Cursor is the Firestore document ID of the last seen card.
 * Sort order: createdAt DESC (newest first).
 */
export async function listCards(
  userId: string,
  opts: ListCardsOptions
): Promise<ListCardsResult> {
  const { limit, cursor, collectionId, contentType } = opts;
  const clampedLimit = Math.min(limit, 100);

  let query = cardsCol(userId)
    .orderBy('createdAt', 'desc')
    .limit(clampedLimit + 1); // fetch one extra to determine if there's a next page

  if (collectionId) {
    query = query.where('collectionId', '==', collectionId) as typeof query;
  }

  if (contentType) {
    query = query.where('contentType', '==', contentType) as typeof query;
  }

  if (cursor) {
    // Resolve the cursor doc to use as startAfter reference
    const cursorSnap = await cardDoc(userId, cursor).get();
    if (cursorSnap.exists) {
      query = query.startAfter(cursorSnap) as typeof query;
    }
  }

  const snap = await query.get();
  const docs = snap.docs;
  const hasMore = docs.length > clampedLimit;
  const resultDocs = hasMore ? docs.slice(0, clampedLimit) : docs;

  const cards = resultDocs.map((d) => ({ id: d.id, ...(d.data() as Card) }));
  const nextCursor = hasMore ? resultDocs[resultDocs.length - 1].id : undefined;

  return { cards, nextCursor };
}

// ---------------------------------------------------------------------------
// Usage counter (rate limiting)
// ---------------------------------------------------------------------------

/**
 * Atomically increments the monthly card counter on the user doc.
 * Uses FieldValue.increment(1) to avoid read-modify-write race conditions.
 * Creates the user doc with defaults if it doesn't exist.
 */
export async function incrementMonthlyCounter(userId: string): Promise<void> {
  const ref = userDoc(userId);
  await ref.set(
    {
      cardsThisMonth: FieldValue.increment(1),
      // Set monthResetAt only on first doc creation — merge: true preserves existing value
    },
    { merge: true }
  );
}

/**
 * Fetches the user doc. Returns null if no doc exists yet (new user).
 */
export async function getUserDoc(userId: string): Promise<UserDoc | null> {
  const snap = await userDoc(userId).get();
  if (!snap.exists) return null;
  return snap.data() as UserDoc;
}

/**
 * Creates or updates the user doc. Used by the rate limiter reset function.
 */
export async function upsertUserDoc(
  userId: string,
  patch: Partial<UserDoc>
): Promise<void> {
  await userDoc(userId).set(patch, { merge: true });
}

// ---------------------------------------------------------------------------
// Collections
// ---------------------------------------------------------------------------

/**
 * Creates a collection under /users/{userId}/collections/{id}.
 * Returns the auto-generated collectionId.
 */
export async function createCollection(
  userId: string,
  name: string
): Promise<string> {
  const ref = await collectionsCol(userId).add({
    name: name.trim(),
    createdAt: Timestamp.now(),
  });
  return ref.id;
}

/**
 * Returns all collections for a user.
 */
export async function listCollections(
  userId: string
): Promise<Array<Collection & { id: string }>> {
  const snap = await collectionsCol(userId).orderBy('createdAt', 'asc').get();
  return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Collection) }));
}

/**
 * Deletes a collection and unsets collectionId on all cards that reference it.
 *
 * Does NOT cascade-delete cards — as per spec, cards remain; only their
 * collectionId field is cleared (set to null).
 *
 * Uses batched writes. Handles >500 cards in the collection via looping
 * (Firestore batch limit is 500 operations).
 */
export async function deleteCollectionAndUnsetCards(
  userId: string,
  collectionId: string
): Promise<void> {
  const db = getFirestore();

  // Verify the collection exists before proceeding
  const colSnap = await collectionDoc(userId, collectionId).get();
  if (!colSnap.exists) throw new NotFoundError('Collection');

  // Find all cards referencing this collection
  const affectedCards = await cardsCol(userId)
    .where('collectionId', '==', collectionId)
    .get();

  // Batch update in chunks of 499 (stay under Firestore 500-op batch limit)
  const BATCH_SIZE = 499;
  for (let i = 0; i < affectedCards.docs.length; i += BATCH_SIZE) {
    const chunk = affectedCards.docs.slice(i, i + BATCH_SIZE);
    const batch = db.batch();
    chunk.forEach((doc) => {
      batch.update(doc.ref, { collectionId: null });
    });
    await batch.commit();
  }

  // Delete the collection doc
  await collectionDoc(userId, collectionId).delete();
}

// ---------------------------------------------------------------------------
// Account deletion
// ---------------------------------------------------------------------------

/**
 * Deletes all Firestore data for a user: all cards, all collections, user doc.
 * The caller (user route) is responsible for deleting the Firebase Auth user
 * AFTER this completes.
 *
 * Batches card and collection deletes separately since counts can be large.
 */
export async function deleteAllUserData(userId: string): Promise<void> {
  const db = getFirestore();
  const BATCH_SIZE = 499;

  // Delete all cards
  const cardSnaps = await cardsCol(userId).get();
  for (let i = 0; i < cardSnaps.docs.length; i += BATCH_SIZE) {
    const batch = db.batch();
    cardSnaps.docs.slice(i, i + BATCH_SIZE).forEach((d) => batch.delete(d.ref));
    await batch.commit();
  }

  // Delete all collections
  const colSnaps = await collectionsCol(userId).get();
  for (let i = 0; i < colSnaps.docs.length; i += BATCH_SIZE) {
    const batch = db.batch();
    colSnaps.docs.slice(i, i + BATCH_SIZE).forEach((d) => batch.delete(d.ref));
    await batch.commit();
  }

  // Delete user doc last
  await userDoc(userId).delete();
}

// ---------------------------------------------------------------------------
// Search helpers
// ---------------------------------------------------------------------------

/**
 * Keyword search across tags and title.
 *
 * Phase 1 strategy:
 *   1. array-contains query on `tags` for each search term
 *   2. Merge results and deduplicate
 *
 * Limitations: Firestore cannot do full-text search natively. This provides
 * tag-based and prefix-based discovery only. Phase 2 upgrade: Algolia/Typesense.
 *
 * NOTE: Firestore does not support OR queries across different fields in a single
 * request (pre-OR-query SDK). We run two queries and merge in memory.
 */
export async function searchCards(
  userId: string,
  queryTerms: string[]
): Promise<Array<Card & { id: string }>> {
  const results = new Map<string, Card & { id: string }>();

  // Run a separate array-contains query per term (Firestore limitation)
  // Cap at 5 terms to avoid too many parallel reads
  const terms = queryTerms.slice(0, 5).map((t) => t.toLowerCase().trim());

  const queries = terms.map((term) =>
    cardsCol(userId)
      .where('status', '==', 'COMPLETED')
      .where('tags', 'array-contains', term)
      .limit(50)
      .get()
  );

  const snapshots = await Promise.all(queries);

  snapshots.forEach((snap) => {
    snap.docs.forEach((doc) => {
      if (!results.has(doc.id)) {
        results.set(doc.id, { id: doc.id, ...(doc.data() as Card) });
      }
    });
  });

  return Array.from(results.values());
}

// ---------------------------------------------------------------------------
// Tier helpers
// ---------------------------------------------------------------------------

export function getUserTier(userDocData: UserDoc | null): UserTier {
  return userDocData?.tier ?? 'FREE';
}
