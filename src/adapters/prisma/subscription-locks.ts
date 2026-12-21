/** Serialize reconciliation without holding a Prisma connection across remote calls. */
import type { FleetId } from '@aeolus-fleet/common';
import pg from 'pg';

// Leave Prisma's query pool free even when a subscription is waiting on Google or core.
const MAX_LOCK_CONNECTIONS = 10;
// Only connecting and the local advisory-lock queries use this timeout.
const LOCK_QUERY_TIMEOUT_MS = 5_000;

export function createSubscriptionLocks(databaseUrl: string, provider: string) {
  const locks = new pg.Pool({
    connectionString: databaseUrl,
    application_name: 'aeolus-gateway-' + provider + '-locks',
    max: MAX_LOCK_CONNECTIONS,
    connectionTimeoutMillis: LOCK_QUERY_TIMEOUT_MS,
    query_timeout: LOCK_QUERY_TIMEOUT_MS,
  });
  // pg discards a broken idle connection. A later reconciliation can connect again.
  locks.on('error', () => undefined);
  return {
    close: () => locks.end(),
    locked: async <T>(id: { fleetId: FleetId; id: string }, run: () => Promise<T>) => {
      if (locks.idleCount === 0 && locks.totalCount >= MAX_LOCK_CONNECTIONS) return undefined;
      const client = await locks.connect().catch(() => undefined);
      if (client === undefined) return undefined;
      const connection = { isBroken: false };
      const markBroken = () => { connection.isBroken = true; };
      client.on('error', markBroken);
      const key = provider + ':' + id.fleetId + ':' + id.id;
      let isTaken: boolean;
      try {
        const result = await client.query<{ isTaken: boolean }>(
          'SELECT pg_try_advisory_lock(hashtextextended($1, 0)) AS "isTaken"', [key],
        );
        isTaken = result.rows[0]?.isTaken === true;
      } catch {
        // The server may have taken the lock before the reply was lost.
        client.removeListener('error', markBroken);
        client.release(true);
        return undefined;
      }
      const release = async () => {
        if (isTaken && !connection.isBroken) {
          await client.query('SELECT pg_advisory_unlock(hashtextextended($1, 0))', [key]).catch(markBroken);
        }
        client.removeListener('error', markBroken);
        client.release(connection.isBroken);
      };
      const result = await Promise.resolve().then(() => isTaken ? run() : undefined).finally(release);
      return connection.isBroken ? undefined : result;
    },
  };
}
