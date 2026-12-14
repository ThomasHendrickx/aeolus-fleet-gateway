import { createServer } from 'node:http';

import Fastify from 'fastify';
import { afterAll, beforeAll, expect, it } from 'vitest';

import { createPersonMediaDoor } from '../fleet/person-media-door.js';
import { registerPersonMediaRoutes } from './person-media-routes.js';

const coreRefusals = [
  { path: 'putMedia', status: 501, code: 'MEDIA_NOT_AVAILABLE' },
  { path: 'putMedia', status: 413, code: 'MEDIA_TOO_LARGE' },
  { path: 'putMedia', status: 403, code: 'MEDIA_STORAGE_LIMIT' },
  { path: 'putMedia', status: 503, code: 'MEDIA_STORE_UNAVAILABLE' },
  { path: 'putMedia', status: 400, code: 'MEDIA_LENGTH_MISMATCH' },
  { path: 'putMedia', status: 400, code: 'INVALID_MEDIA_LENGTH' },
  { path: 'putMedia', status: 400, code: 'INVALID_MEDIA_NAME' },
  { path: 'putMedia', status: 503, code: 'MEDIA_TRANSFERS_BUSY' },
  { path: 'putMedia', status: 503, code: 'KEY_UNAVAILABLE' },
  { path: 'putMedia', status: 409, code: 'IDEMPOTENCY_KEY_REUSED' },
  { path: 'media', status: 501, code: 'MEDIA_NOT_AVAILABLE' },
  { path: 'media', status: 503, code: 'MEDIA_TRANSFERS_BUSY' },
  { path: 'media', status: 404, code: 'MEDIA_NOT_FOUND' },
  { path: 'media', status: 404, code: 'MEDIA_LOST' },
  { path: 'media', status: 503, code: 'MEDIA_STORE_UNAVAILABLE' },
  { path: 'media', status: 503, code: 'KEY_UNAVAILABLE' },
];

const messageId = 'msg_01m3tbfspe96yf1rnr4ank0001';
const mediaId = 'med_01m3tbfspe96yf1rnr4ank0001';

const gateway = Fastify();
let refusal: (typeof coreRefusals)[number];
const core = createServer((request, response) => {
  if (request.url !== `/api/v1/ship/${refusal.path}` || request.method !== 'POST') {
    response.writeHead(500).end();
    return;
  }
  request.resume();
  response.writeHead(refusal.status, { 'content-type': 'application/json' });
  response.end(JSON.stringify({ code: refusal.code, message: 'Core refused the media call' }));
});

beforeAll(async () => {
  await new Promise<void>((ready) => { core.listen(0, '127.0.0.1', ready); });
  const address = core.address();
  if (address === null || typeof address === 'string') throw new Error('Core has no TCP address');
  registerPersonMediaRoutes(gateway, {
    door: createPersonMediaDoor(`http://127.0.0.1:${String(address.port)}`),
    crewToken: () => Promise.resolve('test-person-crew'),
  });
  await gateway.ready();
});

afterAll(async () => {
  await gateway.close();
  await new Promise<void>((closed) => { core.close(() => { closed(); }); });
});

it.each(coreRefusals)('preserves $code and HTTP $status from core $path', async (expected) => {
  refusal = expected;
  const response = await gateway.inject(expected.path === 'putMedia'
    ? { method: 'POST', url: '/people/media', headers: { 'content-type': 'image/png' }, payload: Buffer.from([1, 2, 3]) }
    : { method: 'GET', url: `/people/media/${messageId}/${mediaId}` });

  expect(response.statusCode).toBe(expected.status);
  expect(JSON.parse(response.body)).toEqual({ code: expected.code, message: 'Core refused the media call' });
});
