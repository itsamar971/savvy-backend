import { app } from './app';
import { env } from './config/env';

const server = app.listen(env.port, () => {
  console.log(`[FeedExtract] Server running on port ${env.port} (${env.nodeEnv})`);
  console.log(`[FeedExtract] Health: http://localhost:${env.port}/health`);

  if (env.nodeEnv === 'development') {
    console.log('');
    console.log('[FeedExtract] ⚠  External service keys are NOT validated at startup.');
    console.log('[FeedExtract]    Copy .env.example → .env and fill in your keys to enable:');
    console.log('[FeedExtract]    - Firebase Auth + Firestore (FIREBASE_*)');
    console.log('[FeedExtract]    - Sarvam STT        (SARVAM_API_KEY)');
    console.log('[FeedExtract]    - Google Gemini      (GEMINI_API_KEY)');
    console.log('[FeedExtract]    - Media Resolver     (MEDIA_RESOLVER_API_KEY)');
  }
});

// Graceful shutdown
process.on('SIGTERM', () => {
  console.log('[FeedExtract] SIGTERM received, shutting down gracefully...');
  server.close(() => {
    console.log('[FeedExtract] Server closed.');
    process.exit(0);
  });
});

process.on('SIGINT', () => {
  console.log('[FeedExtract] SIGINT received, shutting down...');
  server.close(() => process.exit(0));
});
