import { idSchema } from '@aeolus-fleet/common';
import { z } from 'zod';

import type { ClientSecretSeals } from '../../core/parties/ports.js';
import { createSealer } from './sealer.js';

/** Its own label, so no other sealed text opens as a client secret. */
const SEAL_LABEL = 'client-secret-seal';

const sealedSchema = z.object({ fleetId: idSchema('fleet'), url: z.string(), clientId: z.string(), clientSecret: z.string(), expiresAt: z.coerce.date() });

/** Seals a supplied client's secret for the browser to carry from the client step to adding the server, under a key derived from the gateway's secret: it travels encrypted (oauth-fixed-clients Q1). */
export function createClientSecretSeals(secret: string): ClientSecretSeals {
  const sealer = createSealer(secret, SEAL_LABEL);
  return {
    seal: (sealed) => sealer.seal({ ...sealed, expiresAt: sealed.expiresAt.toISOString() }),
    open: (sealed) => sealedSchema.safeParse(sealer.open(sealed)).data,
  };
}
