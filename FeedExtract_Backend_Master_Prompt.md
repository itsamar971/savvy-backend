# FeedExtract — Backend Master Build Prompt (v1.0)

> Copy-paste this entire document into your AI IDE (Cursor / Antigravity / Windsurf) as the initial project prompt. It is scoped to Phase 1 MVP only, per the FeedExtract Master Spec v2.0. API keys are intentionally left as empty placeholders — do not invent or hardcode any key, secret, or sample credential anywhere in the codebase.

---

## 1. Project Context

Build the backend for **FeedExtract**, a Flutter mobile app that converts shared short-form videos (Instagram Reels first, Phase 1) into structured, searchable knowledge cards.

**Stack:**
- Node.js + Express + TypeScript
- Firebase Admin SDK (Firestore + Auth)
- Sarvam AI Saaras v3 — speech-to-text (replaces Whisper; better Hinglish/code-mixed accuracy for Indian creators)
- Google Gemini 1.5 Flash — structured knowledge extraction
- A video/media resolver step (see Section 6 — this is a gap in the original spec that must be solved before Sarvam can run)

**Not in scope for this build:** TikTok/YouTube Shorts ingest, vector/semantic search, Notion export, Telegram/WhatsApp fallback capture, Teams/shared collections. These are Phase 2 — stub nothing for them, just don't build them.

---

## 2. Project Structure

Scaffold this exact folder structure:

```
feedextract-backend/
├── src/
│   ├── config/
│   │   ├── firebase.ts          # Firebase Admin init
│   │   └── env.ts               # env var loading + validation
│   ├── middleware/
│   │   ├── auth.ts              # Firebase Auth token verification
│   │   ├── rateLimiter.ts       # per-user daily card cap check
│   │   └── errorHandler.ts      # centralized error responses
│   ├── routes/
│   │   ├── reels.ts             # ingest + status
│   │   ├── cards.ts             # list, get, delete
│   │   ├── collections.ts       # CRUD
│   │   ├── search.ts            # keyword search
│   │   └── user.ts              # usage, delete account
│   ├── services/
│   │   ├── mediaResolver.ts     # URL -> downloadable media file
│   │   ├── sarvamStt.ts         # Sarvam Saaras v3 client wrapper
│   │   ├── geminiExtract.ts     # Gemini 1.5 Flash extraction call
│   │   └── firestoreCards.ts    # all Firestore reads/writes for cards
│   ├── jobs/
│   │   └── processReel.ts       # the orchestration pipeline (see Section 5)
│   ├── types/
│   │   └── card.ts              # TS interfaces matching the Firestore schema
│   ├── app.ts                   # Express app setup
│   └── server.ts                # entrypoint
├── functions/
│   └── onCardCreate.ts          # Firestore-triggered Cloud Function (queue mechanism)
├── .env.example
├── .gitignore
├── package.json
├── tsconfig.json
└── README.md
```

---

## 3. Environment Variables

Create `.env.example` with these keys — **leave every value empty**, do not fill in placeholders like `sk-xxx` or sample keys:

```
# Firebase
FIREBASE_PROJECT_ID=
FIREBASE_CLIENT_EMAIL=
FIREBASE_PRIVATE_KEY=

# Sarvam AI
SARVAM_API_KEY=

# Google Gemini
GEMINI_API_KEY=

# Media Resolver (see Section 6 — provider TBD)
MEDIA_RESOLVER_API_KEY=

# App config
PORT=8080
NODE_ENV=development
FREE_TIER_MONTHLY_CARD_LIMIT=30
```

`src/config/env.ts` should load these via `dotenv`, validate that all required ones are present at boot **except leave a clear TODO comment that in local dev these will be blank and calls to external services will fail until the user fills them in** — do not throw on missing keys at startup, only when a route that needs them is actually called. This lets the scaffold run and be tested (auth, routing, Firestore CRUD) before external keys are added.

---

## 4. Auth Middleware (build first)

`src/middleware/auth.ts`:
- Verifies Firebase Auth ID token from `Authorization: Bearer <token>` header using Firebase Admin SDK
- Attaches `req.userId` on success
- Returns `401` on missing/invalid token
- Every route below requires this except none — there are no public routes in this backend

---

## 5. Core Endpoints (Phase 1 only)

Build exactly these — do not add Notion export, vector search params, or TikTok/YouTube fields.

### Reels
| Method | Endpoint | Behavior |
|---|---|---|
| POST | `/api/v1/reels/ingest` | Validate `originalUrl` + optional `collectionId`. Check rate limiter (Section 8). Create Firestore doc with `status: QUEUED`. Return `{ cardId }` immediately — do not process synchronously. |
| GET | `/api/v1/reels/:id/status` | Return current card doc (status + populated fields if `COMPLETED`). |

### Cards
| Method | Endpoint | Behavior |
|---|---|---|
| GET | `/api/v1/cards` | Paginated (cursor-based), filterable by `collectionId` and `contentType`. |
| DELETE | `/api/v1/cards/:id` | Delete card doc. Must verify ownership (`userId` match) before delete. |

### Collections
| Method | Endpoint | Behavior |
|---|---|---|
| POST | `/api/v1/collections` | Create `{ name }` under `/users/{userId}/collections/{collectionId}`. |
| GET | `/api/v1/collections` | List user's collections. |
| DELETE | `/api/v1/collections/:id` | Delete collection. Do NOT cascade-delete cards — just unset `collectionId` on any cards that referenced it. |

### Search
| Method | Endpoint | Behavior |
|---|---|---|
| POST | `/api/v1/search` | Body: `{ query }`. Phase 1 = keyword only — Firestore query against `title`, `tags` (array-contains), and `summaryBullets`. No embeddings, no vector math. |

### User
| Method | Endpoint | Behavior |
|---|---|---|
| GET | `/api/v1/user/usage` | Return `{ cardsThisMonth, limit, tier }` — used by the Profile screen. |
| DELETE | `/api/v1/user/account` | Delete Firebase Auth user + all their Firestore data (cards, collections). |

---

## 6. Media Resolver — the unresolved gap, solve this explicitly

Instagram's native share sheet hands the extension a **post URL**, not a video file or caption text. Before Sarvam STT can run, `src/services/mediaResolver.ts` must:

1. Accept the shared `originalUrl`
2. Resolve it to a downloadable audio/video stream
3. Extract available caption text if the provider returns it

Build this as a swappable interface (`MediaResolver` type with a single `resolve(url): Promise<{ mediaPath, caption? }>` method) so the actual provider (yt-dlp-based service, or a scraping API) can be dropped in later without touching the rest of the pipeline. Leave `MEDIA_RESOLVER_API_KEY` empty and stub the implementation to throw a clear `NotConfiguredError` until the user wires in a real provider — do not fake or mock resolved media.

---

## 7. Extraction Pipeline (`src/jobs/processReel.ts`)

Triggered by `functions/onCardCreate.ts` (Firestore `onCreate` trigger on `/users/{userId}/cards/{cardId}` — this is the queue mechanism for Phase 1, no separate Redis/BullMQ infra needed at this volume).

Pipeline steps, in order, with the card's `status` updated at each stage:

1. `status: PROCESSING`
2. Call `mediaResolver.resolve(originalUrl)` → get media file + optional caption
3. Call `sarvamStt.transcribe(mediaPath)` → transcript text (handle Sarvam's response format — do not assume it matches Whisper's schema, normalize into a plain `{ transcript: string }` shape internally)
4. Call `geminiExtract.extract(transcript, caption)` using this exact system prompt:

```
SYSTEM: You are the Knowledge Extraction Engine for FeedExtract. Analyze the transcript
and caption of a short-form video and return a clean, actionable JSON knowledge card.

OUTPUT SCHEMA:
{
  "title": "6-10 words describing the core value",
  "contentType": "CODE" | "DEV_TOOL" | "RECIPE" | "PRODUCTIVITY" | "GENERAL",
  "summaryBullets": ["Takeaway 1", "Takeaway 2", "Takeaway 3"],
  "codeSnippet": "Syntactically valid code block or null",
  "resourceLinks": [{ "title": "Tool Name", "url": "Resolved official URL" }],
  "tags": ["3 to 5 lowercase tags"]
}

Rules: never invent a URL you cannot resolve with confidence. If no code is present, codeSnippet is null.
```

5. **Validate the JSON response defensively** — Gemini can return malformed JSON or miss required fields. Parse with a schema validator (zod), and on failure set `status: FAILED` with a `failureReason: "EXTRACTION_PARSE_ERROR"` field rather than crashing the function.
6. On success: write all extracted fields to the card doc, set `status: COMPLETED`
7. Do **not** populate `vectorEmbedding` — that field exists in the schema for Phase 2 but must stay unwritten in Phase 1 to avoid unnecessary embedding API cost.

**Retry logic:** wrap steps 2–4 in a retry (max 2 attempts, exponential backoff) for transient failures (timeouts, 5xx). On final failure, set `status: FAILED`, `failureReason`, and a `retryable: boolean` flag the client can use to show a "retry" button.

---

## 8. Rate Limiting

`src/middleware/rateLimiter.ts`, applied to `POST /api/v1/reels/ingest` only:
- Read the user's current month's card count (query Firestore, or maintain a running counter on the user doc — prefer the counter for cost, increment on ingest, reset via a scheduled function on the 1st of each month)
- Compare against `FREE_TIER_MONTHLY_CARD_LIMIT` for free-tier users; Pro/Teams tiers bypass this check
- Return `429` with a clear message if exceeded, before the card doc is even created

---

## 9. Firestore Schema (unchanged from spec)

```
/users/{userId}/cards/{cardId}
  ├── originalUrl: String
  ├── platform: "INSTAGRAM"
  ├── creatorHandle: String
  ├── status: "QUEUED" | "PROCESSING" | "COMPLETED" | "FAILED"
  ├── failureReason: String | null
  ├── retryable: Boolean | null
  ├── contentType: "CODE" | "DEV_TOOL" | "RECIPE" | "PRODUCTIVITY" | "GENERAL"
  ├── title: String
  ├── summaryBullets: Array<String>
  ├── fullTranscript: String
  ├── codeSnippet: String | null
  ├── resourceLinks: Array<{ title, url }>
  ├── tags: Array<String>
  ├── collectionId: String | null
  ├── vectorEmbedding: null   # unused in Phase 1, do not populate
  └── createdAt: Timestamp

/users/{userId}/collections/{collectionId}
  ├── name: String
  └── createdAt: Timestamp
```

---

## 10. Error Handling Standard

Every route returns errors in this shape via `src/middleware/errorHandler.ts`:
```json
{ "error": { "code": "STRING_CODE", "message": "human readable" } }
```
No stack traces or internal details leak to the client in `NODE_ENV=production`.

---

## 11. Build Order (do it in this sequence, confirm each step works before moving on)

1. Scaffold project, install deps, get `npm run dev` serving an empty `/health` route
2. Firebase Admin config + auth middleware, test with a dummy token flow
3. Collections CRUD (simplest, validates Firestore read/write pattern)
4. Reels ingest + status endpoints (writes `QUEUED` doc, no processing yet)
5. Media resolver interface (stubbed, throws `NotConfiguredError`)
6. Sarvam STT wrapper (stubbed the same way)
7. Gemini extraction wrapper (stubbed the same way)
8. Wire steps 5–7 into `processReel.ts` + the Firestore trigger
9. Cards list/delete, search, user usage/delete-account
10. Rate limiter
11. Write `README.md` documenting every empty env var and exactly what each one is for, so integration later is a fill-in-the-blank exercise

---

## 12. Explicit Constraints

- Do not hardcode, mock, or invent any API key, secret, or sample credential anywhere, including in tests or comments
- Do not build anything marked Phase 2 above
- Do not silently swallow errors from Sarvam/Gemini/resolver calls — always set `status: FAILED` with a reason
- Every external service call must be isolated in its own file under `src/services/` so it can be swapped or mocked in tests without touching route or job logic
