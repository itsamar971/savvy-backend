import express, { Request, Response } from 'express';
import helmet from 'helmet';
import cors from 'cors';
import { authenticate } from './middleware/auth';
import { errorHandler } from './middleware/errorHandler';
import { collectionsRouter } from './routes/collections';
import { reelsRouter } from './routes/reels';
import { cardsRouter } from './routes/cards';
import { searchRouter } from './routes/search';
import { userRouter } from './routes/user';

const app = express();

// ---------------------------------------------------------------------------
// Security & parsing middleware
// ---------------------------------------------------------------------------

app.use(helmet());

app.use(
  cors({
    // In production, lock this to your Flutter app's domain / Firebase Hosting URL
    // For local dev, allow all origins
    origin: process.env.NODE_ENV === 'production' ? process.env.ALLOWED_ORIGIN ?? false : '*',
    methods: ['GET', 'POST', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Authorization', 'Content-Type'],
  })
);

// Limit request body size — ingest payloads are just URLs, not binaries
app.use(express.json({ limit: '10kb' }));

// ---------------------------------------------------------------------------
// Public routes (no auth required)
// ---------------------------------------------------------------------------

app.get('/health', (_req: Request, res: Response) => {
  res.json({ status: 'ok', timestamp: new Date().toISOString() });
});

// ---------------------------------------------------------------------------
// Protected routes — authenticate middleware applied globally here
// ---------------------------------------------------------------------------

app.use('/api/v1', authenticate);

app.use('/api/v1/reels', reelsRouter);
app.use('/api/v1/cards', cardsRouter);
app.use('/api/v1/collections', collectionsRouter);
app.use('/api/v1/search', searchRouter);
app.use('/api/v1/user', userRouter);

// ---------------------------------------------------------------------------
// 404 handler for unknown routes
// ---------------------------------------------------------------------------

app.use((_req: Request, res: Response) => {
  res.status(404).json({
    error: { code: 'NOT_FOUND', message: 'The requested endpoint does not exist.' },
  });
});

// ---------------------------------------------------------------------------
// Centralized error handler — MUST be last
// ---------------------------------------------------------------------------

app.use(errorHandler);

export { app };
