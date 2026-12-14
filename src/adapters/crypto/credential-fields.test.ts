import { describe, expect, it } from 'vitest';
import { createCredentialFields } from './credential-fields.js';

const deployment = { GATEWAY_CREDENTIAL_KEY: Buffer.alloc(32, 1).toString('base64url') };
const field = { fleetId: 'fleet-1', recordType: 'PartyGrant', recordId: 'grant-1', field: 'accessToken' };
const credential = 'outside access token';

describe('credential fields', () => {
  it('opens a sealed field with the same deployment key in another instance', () => {
    const sealed = createCredentialFields(deployment).seal(field, credential);

    expect(sealed).not.toContain(credential);
    expect(createCredentialFields({ ...deployment }).open(field, sealed)).toBe(credential);
  });

  it.each([undefined, '', 'short'])('refuses to seal or open with a missing or invalid deployment key (%s)', (key) => {
    const sealed = createCredentialFields(deployment).seal(field, credential);
    const unavailable = createCredentialFields({ GATEWAY_CREDENTIAL_KEY: key });

    expect(() => unavailable.seal(field, credential)).toThrow('Gateway credential key is unavailable');
    expect(() => unavailable.open(field, sealed)).toThrow('Gateway credential key is unavailable');
  });

  it('refuses to open with a different deployment key', () => {
    const sealed = createCredentialFields(deployment).seal(field, credential);
    const other = createCredentialFields({ GATEWAY_CREDENTIAL_KEY: Buffer.alloc(32, 2).toString('base64url') });

    expect(() => other.open(field, sealed)).toThrow('Gateway credential field could not be opened');
  });

  it('refuses to open a tampered seal', () => {
    const fields = createCredentialFields(deployment);
    const bytes = Buffer.from(fields.seal(field, credential), 'base64url');
    bytes[bytes.length - 1] = (bytes.at(-1) ?? 0) ^ 1;

    expect(() => fields.open(field, bytes.toString('base64url'))).toThrow('Gateway credential field could not be opened');
  });

  it.each([
    ['fleet', { ...field, fleetId: 'fleet-2' }],
    ['record type', { ...field, recordType: 'Party' }],
    ['row', { ...field, recordId: 'grant-2' }],
    ['field', { ...field, field: 'refreshToken' }],
  ])('refuses to open a seal moved to another %s', (_scope, destination) => {
    const fields = createCredentialFields(deployment);
    const sealed = fields.seal(field, credential);

    expect(() => fields.open(destination, sealed)).toThrow('Gateway credential field could not be opened');
  });
});
