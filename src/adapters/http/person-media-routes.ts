/** The person media routes relay bytes without buffering a file in either direction. */
import type { IncomingMessage } from 'node:http';
import { Readable } from 'node:stream';

import { idSchema } from '@aeolus-fleet/common';
import { TRPCError } from '@trpc/server';
import { getHTTPStatusCodeFromError } from '@trpc/server/http';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';

import type { PersonMediaDoor } from '../fleet/person-media-door.js';

const uploadHeaders = ['content-type', 'content-length', 'aeolus-media-name', 'idempotency-key'];
const downloadHeaders = ['content-type', 'content-length', 'content-disposition'];
const mediaPath = z.object({ messageId: idSchema('message'), mediaId: idSchema('media') });

export function registerPersonMediaRoutes(server: FastifyInstance, deps: {
  crewToken: (request: FastifyRequest) => Promise<string>;
  door: PersonMediaDoor;
}): void {
  void server.register(async (routes) => {
    routes.removeAllContentTypeParsers();
    routes.addContentTypeParser('*', (_request: FastifyRequest, payload: Readable) => Promise.resolve(payload));
    // eslint-disable-next-line @typescript-eslint/max-params -- Fastify passes the error, request and reply.
    routes.setErrorHandler((error, _request, reply) => {
      if (error instanceof TRPCError) {
        return reply.code(getHTTPStatusCodeFromError(error)).send({ code: error.code, message: error.message });
      }
      return reply.send(error);
    });
    routes.route({
      method: 'POST',
      url: '/people/media',
      handler: async (request, reply) => {
        const crewToken = await deps.crewToken(request);
        const headers: Record<string, string> = {};
        for (const header of uploadHeaders) {
          const value = request.headers[header];
          if (typeof value === 'string') headers[header] = value;
        }
        const payload = request.body instanceof Readable ? request.body : request.raw;
        const answered = await deps.door.put(crewToken, { headers, body: payload, signal: transferSignal(reply) });
        return relay(reply, answered);
      },
    });
    routes.get('/people/media/:messageId/:mediaId', async (request, reply) => {
      const crewToken = await deps.crewToken(request);
      const input = mediaPath.safeParse(request.params);
      if (!input.success) {
        return reply.code(400).send({ code: 'BAD_REQUEST', message: 'Expected a message id and a media id' });
      }
      reply.header('content-security-policy', 'sandbox').header('x-content-type-options', 'nosniff').header('cache-control', 'private, no-store');
      return relay(reply, await deps.door.fetch(crewToken, { input: input.data, signal: transferSignal(reply) }));
    });
    return Promise.resolve();
  });
}

function relay(reply: FastifyReply, response: IncomingMessage | undefined) {
  if (response === undefined) {
    return reply.code(502).send({ code: 'UNAVAILABLE', message: 'Core did not answer the media request' });
  }
  for (const header of downloadHeaders) {
    const value = response.headers[header];
    if (value !== undefined) reply.header(header, value);
  }
  return reply.code(response.statusCode ?? 502).send(response);
}


function transferSignal(reply: FastifyReply): AbortSignal {
  const transfer = new AbortController();
  if (reply.raw.destroyed) transfer.abort();
  reply.raw.once('close', () => {
    if (!reply.raw.writableFinished) transfer.abort();
  });
  return transfer.signal;
}
