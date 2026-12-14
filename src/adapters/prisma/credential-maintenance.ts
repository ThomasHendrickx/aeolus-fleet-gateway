import { isDeepStrictEqual } from 'node:util';

import { createCredentialFields } from '../crypto/credential-fields.js';
import { createPrismaClient, type Db } from './client.js';
import { visitVault } from './vault-records.js';

type Mode = 'seal-credentials' | 'rotate-credentials';
type Environment = Readonly<Record<string, string | undefined>>;
const MAINTENANCE_TIMEOUT_MS = 30 * 60 * 1000;

async function credentialFleets(db: Db) {
  return db.$queryRaw<{ fleetId: string }[]>`
    SELECT fleet_id AS "fleetId" FROM parties
    UNION SELECT fleet_id FROM client_secret_drafts
    UNION SELECT fleet_id FROM party_grants
    UNION SELECT fleet_id FROM a2a_push_configs
    UNION SELECT fleet_id FROM slack_workspaces
    UNION SELECT fleet_id FROM slack_apps
    ORDER BY "fleetId"
  `;
}

/** Maintenance runs after all gateway writers have paused and drained. */
export async function maintainCredentials(databaseUrl: string, { mode, environment }: { mode: Mode; environment: Environment }): Promise<void> {
  const target = createCredentialFields(environment);
  const previous = mode === 'rotate-credentials'
    ? createCredentialFields({ GATEWAY_CREDENTIAL_KEY: environment.GATEWAY_PREVIOUS_CREDENTIAL_KEY })
    : undefined;
  target.requireKey();
  previous?.requireKey();

  const db = createPrismaClient(databaseUrl);
  try {
    await db.$transaction(async (transaction) => {
      // Serialize maintenance invocations while the fleet processes are offline.
      await transaction.$queryRaw`SELECT pg_advisory_xact_lock(hashtext('gateway-credential-maintenance'))::text`;
      for (const { fleetId } of await credentialFleets(transaction)) {
        await visitVault(transaction, { fleetId, record: (recordType, recordId) => (field, stored) => {
          const coordinates = { fleetId, recordType, recordId, field };
          if (typeof stored === 'string') {
            try {
              target.open(coordinates, stored);
              return stored;
            } catch {
              // The target key has already been validated. Rotation must authenticate the source below.
            }
          }
          const plaintext = previous === undefined ? stored : previous.open(coordinates, storedString(stored));
          const sealed = target.seal(coordinates, plaintext);
          if (!isDeepStrictEqual(target.open(coordinates, sealed), plaintext)) throw new Error('Credential seal verification failed');
          return sealed;
        } });
      }
    }, { timeout: MAINTENANCE_TIMEOUT_MS });
  } finally {
    await db.$disconnect();
  }
}

function storedString(stored: unknown): string {
  if (typeof stored !== 'string') throw new Error('Expected a sealed credential');
  return stored;
}
