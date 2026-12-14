/** The streaming part of core's public ship contract, called as a person ship. */
import { request as httpRequest, type IncomingMessage } from 'node:http';
import { request as httpsRequest } from 'node:https';
import type { Readable } from 'node:stream';

import type { MediaId, MessageId } from '@aeolus-fleet/common';

export type PersonMediaDoor = ReturnType<typeof createPersonMediaDoor>;

export function createPersonMediaDoor(fleetUrl: string) {
  function call(path: string, transfer: {
    crewToken: string;
    headers: Record<string, string>;
    body: Readable | string;
    signal: AbortSignal;
  }): Promise<IncomingMessage | undefined> {
    const url = new URL(`${fleetUrl}/api/v1/ship/${path}`);
    const request = url.protocol === 'https:' ? httpsRequest : httpRequest;

    return new Promise((resolve) => {
      const upstream = request(url, {
        method: 'POST',
        headers: { ...transfer.headers, authorization: `Bearer ${transfer.crewToken}` },
        signal: transfer.signal,
      }, resolve);
      upstream.once('error', () => { resolve(undefined); });
      if (typeof transfer.body === 'string') {
        upstream.end(transfer.body);
      } else {
        const body = transfer.body;
        body.once('error', (error) => { upstream.destroy(error); });
        upstream.once('close', () => { body.unpipe(upstream); });
        body.pipe(upstream);
      }
    });
  }

  return {
    put: (crewToken: string, transfer: { headers: Record<string, string>; body: Readable; signal: AbortSignal }) =>
      call('putMedia', { ...transfer, crewToken }),
    fetch: (crewToken: string, transfer: { input: { messageId: MessageId; mediaId: MediaId }; signal: AbortSignal }) =>
      call('media', {
        crewToken,
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(transfer.input),
        signal: transfer.signal,
      }),
  };
}
