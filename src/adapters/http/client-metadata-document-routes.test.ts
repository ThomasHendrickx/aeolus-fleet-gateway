import Fastify, { type FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { memoryPartyStore } from '../../../test/support/party-fakes.js';
import { ATTIO_CLIENT, anAttioParty } from '../../../test/support/party-grant-fakes.js';
import { createReadClientMetadataDocument } from '../../core/parties/read-client-metadata-document.js';
import { registerClientMetadataDocumentRoutes, urlClientIdOf, urlClientsUrlOf } from './client-metadata-document-routes.js';

const PUBLIC_URL = 'https://gateway.example.com';
const REDIRECT_URI = 'https://gateway.example.com/outside-parties/sign-in/done';
const OPAQUE_ID = '0d5b1f6e-8c1e-4c71-a7a1-6b4b0b1f3a22';
const DOCUMENT_URL = `https://gateway.example.com/outside-oauth/clients/${OPAQUE_ID}`;

let server: FastifyInstance;
let parties: ReturnType<typeof memoryPartyStore>;

beforeEach(async () => {
  parties = memoryPartyStore();
  server = Fastify();
  registerClientMetadataDocumentRoutes(server, { read: createReadClientMetadataDocument({ parties, redirectUri: REDIRECT_URI }), publicUrl: PUBLIC_URL });
  await server.ready();
});

afterEach(async () => {
  await server.close();
});

const URL_CLIENT = { ...ATTIO_CLIENT, source: 'url', clientId: DOCUMENT_URL, clientSecret: null, tokenEndpointAuthMethod: 'none' } as const;

describe("a party's gateway URL client id answers its client metadata JSON or its HTML page by what is asked (decision 0074, oauth-fixed-clients Q2)", () => {
  it('makes gateway URL client ids beneath the public address', () => {
    expect(urlClientsUrlOf(PUBLIC_URL)).toBe('https://gateway.example.com/outside-oauth/clients');
  });

  it('allocates URL client ids beneath the public address, each distinct', () => {
    const allocated = [urlClientIdOf(PUBLIC_URL)(), urlClientIdOf(PUBLIC_URL)()];

    expect(allocated[0]).toMatch(/^https:\/\/gateway\.example\.com\/outside-oauth\/clients\/[0-9a-f-]{36}$/);
    expect(allocated[0]).not.toBe(allocated[1]);
  });

  it('serves the public JSON document to a JSON request, without any sign-in', async () => {
    await parties.save(anAttioParty({ credential: { kind: 'personSignIn', client: URL_CLIENT } }));

    const answer = await server.inject({ url: `/outside-oauth/clients/${OPAQUE_ID}`, headers: { accept: 'application/json' } });

    expect({ status: answer.statusCode, type: answer.headers['content-type'], body: answer.json<unknown>() }).toEqual({
      status: 200,
      type: 'application/json; charset=utf-8',
      body: {
        client_id: DOCUMENT_URL,
        client_name: 'Aeolus: attio',
        redirect_uris: [REDIRECT_URI],
        grant_types: ['authorization_code', 'refresh_token'],
        response_types: ['code'],
        token_endpoint_auth_method: 'none',
      },
    });
  });

  it.each(['application/json, text/html;q=0.5', 'application/*+json, application/json'])('serves JSON to a request that accepts JSON among others (%s)', async (accept) => {
    await parties.save(anAttioParty({ credential: { kind: 'personSignIn', client: URL_CLIENT } }));

    const answer = await server.inject({ url: `/outside-oauth/clients/${OPAQUE_ID}`, headers: { accept } });

    expect(answer.headers['content-type']).toBe('application/json; charset=utf-8');
  });

  it.each([
    { what: 'a request naming no type', headers: {} },
    { what: 'a request for any type, as Home Assistant reads it', headers: { accept: '*/*' } },
    { what: 'a browser request', headers: { accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8' } },
    { what: 'a request that refuses JSON', headers: { accept: 'application/json;q=0, text/html' } },
  ])('serves the small HTML page with its name and callback as rel=redirect_uri to $what', async ({ headers }) => {
    await parties.save(anAttioParty({ credential: { kind: 'personSignIn', client: URL_CLIENT } }));

    const answer = await server.inject({ url: `/outside-oauth/clients/${OPAQUE_ID}`, headers });

    expect({ status: answer.statusCode, type: answer.headers['content-type'], vary: answer.headers.vary, body: answer.body }).toEqual({
      status: 200,
      type: 'text/html; charset=utf-8',
      vary: 'Accept',
      body: [
        '<!doctype html>',
        '<html lang="en">',
        '<head>',
        '<meta charset="utf-8">',
        '<title>Aeolus: attio</title>',
        `<link rel="redirect_uri" href="${REDIRECT_URI}">`,
        '</head>',
        '<body>',
        `<div class="h-app"><a class="u-url p-name" href="${DOCUMENT_URL}">Aeolus: attio</a></div>`,
        '</body>',
        '</html>',
        '',
      ].join('\n'),
    });
  });

  it('tells a cache the answer differs by what is asked', async () => {
    await parties.save(anAttioParty({ credential: { kind: 'personSignIn', client: URL_CLIENT } }));

    const answer = await server.inject({ url: `/outside-oauth/clients/${OPAQUE_ID}`, headers: { accept: 'application/json' } });

    expect(answer.headers.vary).toBe('Accept');
  });

  it("escapes the party's name in the HTML page", async () => {
    await parties.save(anAttioParty({ name: 'a<b>&"c\'', credential: { kind: 'personSignIn', client: URL_CLIENT } }));

    const answer = await server.inject({ url: `/outside-oauth/clients/${OPAQUE_ID}` });

    expect(answer.body).toContain('<title>Aeolus: a&lt;b&gt;&amp;&quot;c&#39;</title>');
  });

  it.each([{ accept: 'application/json' }, {}])('answers not found where no live party holds the URL client (%o)', async (headers) => {
    const answer = await server.inject({ url: `/outside-oauth/clients/${OPAQUE_ID}`, headers });

    expect(answer.statusCode).toBe(404);
  });
});
