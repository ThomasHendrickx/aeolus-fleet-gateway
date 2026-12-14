import { createSealer } from './sealer.js';

const KEY_BYTES = 32;

interface CredentialField {
  readonly fleetId: string;
  readonly recordType: string;
  readonly recordId: string;
  readonly field: string;
}

/** Reads a dedicated base64url deployment key. Key errors are deferred to credential operations. */
export function createCredentialFields(environment: Readonly<Record<string, string | undefined>>) {
  const key = environment.GATEWAY_CREDENTIAL_KEY;

  function sealerFor(field: CredentialField) {
    if (key === undefined) {
      throw new Error('Gateway credential key is unavailable');
    }
    const bytes = Buffer.from(key, 'base64url');
    if (bytes.length !== KEY_BYTES || bytes.toString('base64url') !== key) {
      throw new Error('Gateway credential key is unavailable');
    }

    // The tuple keeps each storage coordinate distinct in the key derivation.
    const label = JSON.stringify(['credential-field', field.fleetId, field.recordType, field.recordId, field.field]);
    return createSealer(key, label);
  }

  return {
    seal(field: CredentialField, value: unknown): string {
      return sealerFor(field).seal(value);
    },
    open(field: CredentialField, sealed: string): unknown {
      const sealer = sealerFor(field);
      const isCanonical = Buffer.from(sealed, 'base64url').toString('base64url') === sealed;
      const value = isCanonical ? sealer.open(sealed) : undefined;
      if (value === undefined) {
        throw new Error('Gateway credential field could not be opened');
      }
      return value;
    },
  };
}
