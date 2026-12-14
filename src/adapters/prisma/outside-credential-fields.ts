import { createCredentialFields } from '../crypto/credential-fields.js';

/** The storage coordinates bind each credential to its own record. */
export function outsideCredentialFields(fleetId: string, { recordType, recordId }: { recordType: string; recordId: string }) {
  const fields = createCredentialFields(process.env);
  return {
    seal(field: string, value: unknown): string {
      return fields.seal({ fleetId, recordType, recordId, field }, value);
    },
    open(field: string, sealed: unknown): unknown {
      if (typeof sealed !== 'string') {
        throw new Error('Gateway credential field could not be opened');
      }
      return fields.open({ fleetId, recordType, recordId, field }, sealed);
    },
    openString(field: string, sealed: string): string {
      const value = fields.open({ fleetId, recordType, recordId, field }, sealed);
      if (typeof value !== 'string') {
        throw new Error('Gateway credential field could not be opened');
      }
      return value;
    },
  };
}
