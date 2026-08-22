# FeedExtract Backend

> Node.js + TypeScript backend for the FeedExtract Flutter app.
> Converts Instagram Reels into structured, searchable knowledge cards using
> Sarvam AI (STT) and Google Gemini (extraction).

---

## Table of Contents

1. [Project Overview](#1-project-overview)
2. [Prerequisites](#2-prerequisites)
3. [Quick Start](#3-quick-start)
4. [Environment Variable Reference](#4-environment-variable-reference)
5. [Wiring the Media Resolver](#5-wiring-the-media-resolver)
6. [Sarvam AI Setup](#6-sarvam-ai-setup)
7. [Gemini Setup](#7-gemini-setup)
8. [Firebase Setup](#8-firebase-setup)
9. [Architecture](#9-architecture)
10. [API Reference](#10-api-reference)
11. [Deployment](#11-deployment)
12. [Development Notes](#12-development-notes)

---

## 1. Project Overview

FeedExtract backend processes Instagram Reel URLs through a 3-step pipeline:

```
Instagram URL → [Media Resolver] → audio file
                                 → [Sarvam Saaras v3 STT] → transcript
                                                           → [Gemini 1.5 Flash] → knowledge card
```

The pipeline runs asynchronously via a Firestore `onCreate` Cloud Function trigger.
The Express API handles auth, queuing (creates QUEUED card docs), and data retrieval.

**Phase 1 scope:** Instagram Reels only. No TikTok, YouTube Shorts, vector search,
Notion export, or team collections.

---

## 2. Prerequisites

| Tool | Version | Required for |
|------|---------|-------------|
| Node.js | ≥ 18.0.0 | Runtime |
| npm | ≥ 9.0.0 | Package management |
| Firebase CLI | ≥ 13.0.0 | Cloud Functions deploy |
| ffmpeg | Any recent | Audio extraction from video files |
| Firebase project | - | Auth + Firestore |

**Install ffmpeg:**
```bash
# macOS
brew install ffmpeg

# Ubuntu/Debian
sudo apt install ffmpeg

# Windows (via Chocolatey)
choco install ffmpeg
```

---

## 3. Quick Start

```bash
# 1. Clone and install
git clone <repo-url>
cd feedextract-backend
npm install

# 2. Set up environment
cp .env.example .env
# Fill in .env — see Section 4 below

# 3. Start development server
npm run dev
# → Server starts on http://localhost:8080
# → GET http://localhost:8080/health should return { "status": "ok" }
```

The server starts successfully with empty env vars. External service calls
(Firestore, Sarvam, Gemini, media resolver) will fail with a descriptive error
until you fill in each key. This lets you verify routing before wiring up keys.

---

## 4. Environment Variable Reference

Copy `.env.example` to `.env` and fill in each value. **Never commit `.env`.**

### Firebase (required for auth + Firestore)

| Variable | What it is | Where to get it |
|----------|-----------|-----------------|
| `FIREBASE_PROJECT_ID` | Your Firebase project ID | Firebase Console → Project Settings → General |
| `FIREBASE_CLIENT_EMAIL` | Service account email | Firebase Console → Project Settings → Service Accounts → Generate new private key (JSON `client_email`) |
| `FIREBASE_PRIVATE_KEY` | Service account RSA private key | Same JSON file (`private_key`) — paste the full value including `-----BEGIN/END PRIVATE KEY-----` |

> **⚠ Private key gotcha:** The JSON file contains `\n` as literal `\n` characters.
> Paste the entire value including newlines into `.env`. The application handles
> the `\n` → newline conversion automatically.

### Sarvam AI

| Variable | What it is | Where to get it |
|----------|-----------|-----------------|
| `SARVAM_API_KEY` | API subscription key for Sarvam Saaras v3 | [console.sarvam.ai](https://console.sarvam.ai) → API Keys |

### Google Gemini

| Variable | What it is | Where to get it |
|----------|-----------|-----------------|
| `GEMINI_API_KEY` | Gemini API key | [aistudio.google.com/app/apikey](https://aistudio.google.com/app/apikey) |

### Media Resolver

| Variable | What it is | Where to get it |
|----------|-----------|-----------------|
| `MEDIA_RESOLVER_API_KEY` | API key for your chosen media resolver provider | See Section 5 |

### App Config

| Variable | Default | What it does |
|----------|---------|-------------|
| `PORT` | `8080` | Express server port |
| `NODE_ENV` | `development` | Controls error verbosity and CORS origin |
| `FREE_TIER_MONTHLY_CARD_LIMIT` | `30` | Monthly card cap for FREE tier users |
| `ALLOWED_ORIGIN` | (empty) | CORS origin for production. Leave empty for dev (allows all). |

---

## 5. Wiring the Media Resolver

> **This is the only external service that requires additional setup beyond an API key.**

Instagram post URLs are not directly downloadable. The media resolver bridges
this gap. The interface is pluggable — implement `MediaResolver` in
`src/services/providers/` and export it from `src/services/mediaResolver.ts`.

### The Interface Contract

```typescript
// src/services/mediaResolver.ts
export interface MediaResolver {
  resolve(url: string): Promise<{
    mediaPath: string;     // absolute path to downloaded file in /tmp
    caption?: string;      // Instagram caption text
    creatorHandle?: string; // @username
  }>;
}
```

### Option A: Self-Hosted yt-dlp Service (Recommended)

1. Deploy a simple HTTP wrapper around `yt-dlp` (e.g., on Cloud Run or a VPS)
2. The wrapper accepts `POST { url }` and returns a download URL or streams the file
3. Implement `src/services/providers/ytDlpResolver.ts`:

```typescript
import axios from 'axios';
import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';
import { MediaResolver, MediaResolveResult } from '../mediaResolver';
import { requireEnv } from '../../config/env';

export const ytDlpResolver: MediaResolver = {
  async resolve(url: string): Promise<MediaResolveResult> {
    const apiKey = requireEnv('mediaResolverApiKey');
    // Call your yt-dlp service endpoint
    const response = await axios.post('https://your-ytdlp-service.com/resolve', { url }, {
      headers: { 'Authorization': `Bearer ${apiKey}` },
      responseType: 'stream',
    });
    // Save stream to /tmp
    const tmpPath = path.join(os.tmpdir(), `reel_${Date.now()}.mp4`);
    await pipeToFile(response.data, tmpPath);
    return {
      mediaPath: tmpPath,
      caption: response.headers['x-caption'],
      creatorHandle: response.headers['x-creator-handle'],
    };
  },
};
```

4. In `src/services/mediaResolver.ts`, replace `stubResolver` with `ytDlpResolver`

### Option B: RapidAPI Instagram Scraper

1. Subscribe to an Instagram scraper on RapidAPI (e.g., "Instagram Downloader" APIs)
2. Set `MEDIA_RESOLVER_API_KEY` to your RapidAPI key
3. Implement `src/services/providers/rapidApiResolver.ts` using the scraper's endpoint
4. Replace `stubResolver` in `src/services/mediaResolver.ts`

---

## 6. Sarvam AI Setup

1. Create an account at [console.sarvam.ai](https://console.sarvam.ai)
2. Generate an API key → copy to `SARVAM_API_KEY` in `.env`
3. Activate the implementation in `src/services/sarvamStt.ts`:
   - Remove the `throw new NotConfiguredError(...)` line
   - Uncomment the `extractAudioToWav()` function
   - The `callSarvamApi()` function is already implemented

**API Details:**
- Endpoint: `POST https://api.sarvam.ai/speech-to-text`
- Auth header: `api-subscription-key: <your-key>`
- Model: `saaras:v3`
- Input format: WAV (16kHz, mono) — the pipeline extracts this from downloaded video via ffmpeg
- Optimized for: Hinglish, code-mixed Indian English

**ffmpeg on Cloud Functions:**
Cloud Functions v2 (Node 20) does NOT include ffmpeg by default. Options:
- Bundle a static binary: add `ffmpeg-static` npm package, point `fluent-ffmpeg` to it
- Use a Cloud Run sidecar that handles audio extraction
- Use a pre-built layer (if using Lambda instead of Cloud Functions)

For quickstart: `npm install ffmpeg-static` and add to `sarvamStt.ts`:
```typescript
import ffmpegPath from 'ffmpeg-static';
import ffmpeg from 'fluent-ffmpeg';
ffmpeg.setFfmpegPath(ffmpegPath!);
```

---

## 7. Gemini Setup

1. Go to [aistudio.google.com/app/apikey](https://aistudio.google.com/app/apikey)
2. Create an API key → copy to `GEMINI_API_KEY` in `.env`
3. Activate the implementation in `src/services/geminiExtract.ts`:
   - Remove the `throw new NotConfiguredError(...)` line
   - The rest of the function is already implemented

**Model:** `gemini-1.5-flash` — chosen for cost/speed tradeoff at Phase 1 volume.
Upgrade to `gemini-1.5-pro` for higher accuracy if extraction quality is insufficient.

**Response validation:** All Gemini responses are validated against a Zod schema.
Malformed responses set `status: FAILED, failureReason: EXTRACTION_PARSE_ERROR`.

---

## 8. Firebase Setup

### Create a Firebase Project
1. Go to [console.firebase.google.com](https://console.firebase.google.com)
2. Create a new project (or use an existing one)
3. Enable **Firestore** (Native mode) in `asia-south1` region
4. Enable **Firebase Authentication** → add "Sign in with Google" and "Email/Password"

### Get Service Account Credentials
1. Firebase Console → Project Settings → Service Accounts
2. Click "Generate new private key" → download the JSON file
3. Extract the three values into `.env`:
   - `FIREBASE_PROJECT_ID` = `project_id` field
   - `FIREBASE_CLIENT_EMAIL` = `client_email` field
   - `FIREBASE_PRIVATE_KEY` = `private_key` field

### Firestore Security Rules
Deploy these rules to allow the backend (using Admin SDK — bypasses rules) while
blocking direct client access:

```javascript
rules_version = '2';
service cloud.firestore {
  match /databases/{database}/documents {
    // All access goes through the backend Admin SDK — deny direct client access
    match /{document=**} {
      allow read, write: if false;
    }
  }
}
```

---

## 9. Architecture

```
Flutter App
    │
    │  Firebase ID Token (Auth header)
    ▼
Express API (src/)
    │
    ├── POST /api/v1/reels/ingest
    │       │
    │       ▼
    │   Firestore: creates /users/{uid}/cards/{cardId} { status: QUEUED }
    │       │
    │       ▼ (Firestore onCreate trigger)
    │   Cloud Function: onCardCreate
    │       │
    │       ▼
    │   processReel(userId, cardId)
    │       │
    │       ├── mediaResolver.resolve(url)   → /tmp/reel.mp4
    │       ├── sarvamStt.transcribe(path)   → { transcript }
    │       └── geminiExtract.extract(...)   → { title, tags, ... }
    │       │
    │       ▼
    │   Firestore: updates card { status: COMPLETED, ...fields }
    │
    └── GET /api/v1/reels/:id/status
            │
            ▼
        Returns card doc (Flutter polls this until COMPLETED or FAILED)
```

### Async Pipeline & Retry

The Firestore `onCreate` trigger does NOT auto-retry on failure. On failure:
- `card.status = 'FAILED'`
- `card.failureReason` = specific error code
- `card.retryable = true/false` (Flutter uses this to show/hide "Retry" button)

A future `POST /api/v1/reels/:id/retry` endpoint can call `processReel()` directly
without duplicating logic — the function guards against double-processing.

---

## 10. API Reference

All endpoints require `Authorization: Bearer <Firebase ID Token>`.
All errors return `{ "error": { "code": "STRING_CODE", "message": "human readable" } }`.

### Reels

#### `POST /api/v1/reels/ingest`
Queue an Instagram Reel for processing.

**Request:**
```json
{ "originalUrl": "https://www.instagram.com/reel/...", "collectionId": "optional" }
```
**Response:** `202 Accepted`
```json
{ "cardId": "abc123" }
```
**Errors:** `400` (invalid URL), `429` (rate limit exceeded)

---

#### `GET /api/v1/reels/:id/status`
Poll card processing status.

**Response:** `200 OK`
```json
{
  "card": {
    "status": "QUEUED | PROCESSING | COMPLETED | FAILED",
    "title": "...",          // populated when COMPLETED
    "summaryBullets": [...],
    "tags": [...],
    "failureReason": null,   // populated when FAILED
    "retryable": null        // true/false when FAILED
  }
}
```

---

### Cards

#### `GET /api/v1/cards`
List cards (paginated, newest first).

**Query params:** `limit` (1–100, default 20), `cursor` (cardId), `collectionId`, `contentType`

**Response:**
```json
{ "cards": [...], "nextCursor": "abc123" }
```

---

#### `DELETE /api/v1/cards/:id`
Delete a card. **Response:** `204 No Content`

---

### Collections

#### `POST /api/v1/collections`
```json
{ "name": "My Collection" }
```
**Response:** `201 Created` `{ "collectionId": "..." }`

#### `GET /api/v1/collections`
**Response:** `{ "collections": [{ "id", "name", "createdAt" }] }`

#### `DELETE /api/v1/collections/:id`
Deletes collection. Cards are NOT deleted — their `collectionId` is set to null.
**Response:** `204 No Content`

---

### Search

#### `POST /api/v1/search`
Phase 1: keyword search on tags.
```json
{ "query": "react hooks" }
```
**Response:** `{ "cards": [...] }` (max 50 results)

---

### User

#### `GET /api/v1/user/usage`
```json
{ "cardsThisMonth": 12, "limit": 30, "tier": "FREE" }
```
(`limit` is `null` for PRO tier — unlimited)

#### `DELETE /api/v1/user/account`
Permanently deletes all user data + Firebase Auth user.
**Response:** `204 No Content`

---

## 11. Deployment

### Deploy Cloud Functions
```bash
# Build functions
npm run build:functions

# Deploy to Firebase
firebase deploy --only functions

# Deploy specific function
firebase deploy --only functions:onCardCreate
firebase deploy --only functions:resetMonthlyCounters
```

### Deploy Express API (Cloud Run recommended)
```bash
# Build
npm run build

# Build Docker image (create your own Dockerfile — not included in scaffold)
docker build -t feedextract-api .
docker push gcr.io/YOUR_PROJECT_ID/feedextract-api

# Deploy to Cloud Run
gcloud run deploy feedextract-api \
  --image gcr.io/YOUR_PROJECT_ID/feedextract-api \
  --region asia-south1 \
  --set-env-vars FIREBASE_PROJECT_ID=...,FIREBASE_CLIENT_EMAIL=...,... \
  --allow-unauthenticated
```

---

## 12. Development Notes

### Why Firestore `onCreate` as queue (not Redis/BullMQ)?
At Phase 1 volume (≤30 cards/user/month for free tier), a Firestore trigger is
zero-infra overhead. BullMQ adds Redis infra cost and complexity with no benefit
at this volume. Phase 2 can migrate if volume requires it.

### Why a running counter vs. a count() query for rate limiting?
A `count()` query costs 1 Firestore read on every ingest. The running counter
costs 0 reads (already fetched as part of the user doc) plus 1 write (atomic
increment). At 30 ingests/month/user this saves negligible money, but it's the
correct pattern at any scale.

### Phase 2 upgrade paths
- **Full-text search:** Replace `searchCards()` with Algolia or Typesense client
- **Vector embeddings:** Populate `vectorEmbedding` field using text-embedding-004
- **Retry endpoint:** Add `POST /api/v1/reels/:id/retry` → calls `processReel()` directly
- **Queue:** Migrate from Firestore trigger to Cloud Tasks or BullMQ if volume grows
