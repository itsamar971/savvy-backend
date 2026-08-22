import * as admin from 'firebase-admin';
import { onSchedule } from 'firebase-functions/v2/scheduler';
import { Timestamp } from 'firebase-admin/firestore';

if (admin.apps.length === 0) {
  admin.initializeApp();
}

const db = admin.firestore();

/**
 * Scheduled Cloud Function — resets monthly card counters for all users.
 *
 * Fires at 00:00 on the 1st of every month (midnight IST / UTC+5:30 = 18:30 UTC).
 * Cron expression uses UTC: '30 18 1 * *' = 00:00 IST on 1st of each month.
 *
 * For simplicity, the cron below runs at 00:00 UTC on the 1st which is
 * 05:30 IST — acceptable for a counter reset with no user-visible SLA.
 *
 * What it does:
 *   - Fetches all user docs in /users collection
 *   - Batch-updates cardsThisMonth = 0 and monthResetAt = now() on each
 *   - Uses paginated reads (500 per page) to handle large user bases
 *
 * Region: asia-south1 to co-locate with Firestore.
 *
 * NOTE: If the function fails mid-run, some users may not get their counter
 * reset. The function is idempotent — it can be re-run safely. Consider
 * adding a Cloud Monitoring alert on function failures for production.
 */
export const resetMonthlyCounters = onSchedule(
  {
    schedule: '0 0 1 * *',  // 00:00 UTC on 1st of every month
    timeZone: 'UTC',
    region: 'asia-south1',
    timeoutSeconds: 300,
    memory: '256MiB',
  },
  async (_event) => {
    console.log('[resetMonthlyCounters] Starting monthly counter reset...');

    const now = Timestamp.now();
    let totalReset = 0;
    let lastDoc: admin.firestore.QueryDocumentSnapshot | null = null;
    const PAGE_SIZE = 500;
    const BATCH_SIZE = 499;

    // Paginate through all user docs
    do {
      let query = db.collection('users').limit(PAGE_SIZE);
      if (lastDoc) {
        query = query.startAfter(lastDoc) as typeof query;
      }

      const snap = await query.get();
      if (snap.empty) break;

      lastDoc = snap.docs[snap.docs.length - 1];

      // Batch-write resets (stay under Firestore 500-op batch limit)
      for (let i = 0; i < snap.docs.length; i += BATCH_SIZE) {
        const batch = db.batch();
        snap.docs.slice(i, i + BATCH_SIZE).forEach((doc) => {
          batch.update(doc.ref, {
            cardsThisMonth: 0,
            monthResetAt: now,
          });
        });
        await batch.commit();
        totalReset += Math.min(BATCH_SIZE, snap.docs.length - i);
      }

      if (snap.docs.length < PAGE_SIZE) break;
    } while (true);

    console.log(`[resetMonthlyCounters] Reset complete. Users updated: ${totalReset}`);
  }
);
