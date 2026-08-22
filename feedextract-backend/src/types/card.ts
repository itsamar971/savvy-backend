import * as admin from 'firebase-admin';

// ---------------------------------------------------------------------------
// Enumerations — kept as string literal unions so Firestore docs are readable
// ---------------------------------------------------------------------------

export type CardStatus = 'QUEUED' | 'PROCESSING' | 'COMPLETED' | 'FAILED';

export type ContentType =
  | 'CODE'
  | 'DEV_TOOL'
  | 'RECIPE'
  | 'PRODUCTIVITY'
  | 'GENERAL';

export type FailureReason =
  | 'MEDIA_RESOLVER_FAILED'
  | 'MEDIA_RESOLVER_NOT_CONFIGURED'
  | 'STT_FAILED'
  | 'STT_NOT_CONFIGURED'
  | 'EXTRACTION_FAILED'
  | 'EXTRACTION_PARSE_ERROR'
  | 'EXTRACTION_NOT_CONFIGURED'
  | 'SERVICE_NOT_CONFIGURED'
  | 'UNKNOWN';

export type Platform = 'INSTAGRAM';

export type UserTier = 'FREE' | 'PRO';

// ---------------------------------------------------------------------------
// Firestore document shapes
// ---------------------------------------------------------------------------

export interface ResourceLink {
  title: string;
  url: string;
}

/**
 * /users/{userId}/cards/{cardId}
 *
 * Fields marked optional are only populated once the pipeline reaches
 * COMPLETED status. vectorEmbedding is reserved for Phase 2 and MUST NOT
 * be written in Phase 1 to avoid unnecessary embedding API cost.
 */
export interface Card {
  originalUrl: string;
  platform: Platform;
  creatorHandle: string;
  status: CardStatus;
  failureReason: FailureReason | null;
  retryable: boolean | null;
  contentType: ContentType | null;
  title: string | null;
  summaryBullets: string[];
  fullTranscript: string | null;
  codeSnippet: string | null;
  resourceLinks: ResourceLink[];
  tags: string[];
  collectionId: string | null;
  vectorEmbedding: null; // Phase 2 — never write this in Phase 1
  createdAt: admin.firestore.Timestamp;
}

/**
 * Shape of the initial card doc created at ingest time (status: QUEUED).
 * All extraction fields are absent until the pipeline completes.
 */
export interface CardQueuedDoc
  extends Pick<Card, 'originalUrl' | 'platform' | 'status' | 'createdAt' | 'vectorEmbedding'> {
  status: 'QUEUED';
  creatorHandle: '';
  failureReason: null;
  retryable: null;
  contentType: null;
  title: null;
  summaryBullets: [];
  fullTranscript: null;
  codeSnippet: null;
  resourceLinks: [];
  tags: [];
  collectionId: string | null;
}

/**
 * /users/{userId}/collections/{collectionId}
 */
export interface Collection {
  name: string;
  createdAt: admin.firestore.Timestamp;
}

/**
 * /users/{userId}  (top-level user doc for tier + usage counters)
 */
export interface UserDoc {
  tier: UserTier;
  cardsThisMonth: number;
  monthResetAt: admin.firestore.Timestamp;
}

// ---------------------------------------------------------------------------
// Input/Request types (what routes receive from the client)
// ---------------------------------------------------------------------------

export interface IngestReelInput {
  originalUrl: string;
  collectionId?: string;
}

export interface ListCardsOptions {
  limit: number;
  cursor?: string;
  collectionId?: string;
  contentType?: ContentType;
}

export interface ListCardsResult {
  cards: Array<Card & { id: string }>;
  nextCursor?: string;
}
