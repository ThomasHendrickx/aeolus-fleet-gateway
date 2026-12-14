/**
 * The door where an outside authorization server reads a party's gateway URL
 * client (decision 0074): `/outside-oauth/clients/<opaque id>`, beneath the
 * gateway's public address, the party's client id. One URL answers both ways
 * a service reads a URL client (oauth-fixed-clients Q2): client metadata JSON
 * to a request that accepts JSON, and otherwise a small HTML page with the
 * client's name and its callback as `rel=redirect_uri`, as IndieAuth services
 * such as Home Assistant read it. It takes no sign-in: both are public
 * identity information. A URL no live party holds answers not found.
 */
import { randomUUID } from 'node:crypto';

import type { FastifyInstance } from 'fastify';
import { z } from 'zod';

import type { ClientMetadataDocument, ReadClientMetadataDocument } from '../../core/parties/read-client-metadata-document.js';

const URL_CLIENTS_PATH = '/outside-oauth/clients';

const HTTP_NOT_FOUND = 404;

const JSON_TYPE = 'application/json';

const paramsSchema = z.object({ id: z.string() });

/** Where the gateway makes its URL client ids, beneath its public address. */
export function urlClientsUrlOf(publicUrl: string): string {
  return `${publicUrl}${URL_CLIENTS_PATH}`;
}

/** A distinct, opaque gateway URL client id beneath the public address, one per addition. */
export function urlClientIdOf(publicUrl: string): () => string {
  return () => `${urlClientsUrlOf(publicUrl)}/${randomUUID()}`;
}

/** Whether the Accept header names JSON with a weight above zero; any other request reads the HTML page. */
function isJsonAsked(accept: string | undefined): boolean {
  return (accept ?? '').split(',').some((range) => {
    const [type = '', ...parameters] = range.split(';').map((part) => part.trim().toLowerCase());
    const weight = parameters.find((parameter) => parameter.startsWith('q='));
    return type === JSON_TYPE && (weight === undefined || Number(weight.slice('q='.length)) > 0);
  });
}

const HTML_ESCAPES: Readonly<Record<string, string>> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (character) => HTML_ESCAPES[character] ?? character);
}

/** The IndieAuth client page: its name as an h-app, and each callback as `rel=redirect_uri`. */
function htmlPageOf(document: ClientMetadataDocument): string {
  const name = escapeHtml(document.client_name);
  return [
    '<!doctype html>',
    '<html lang="en">',
    '<head>',
    '<meta charset="utf-8">',
    `<title>${name}</title>`,
    ...document.redirect_uris.map((redirectUri) => `<link rel="redirect_uri" href="${escapeHtml(redirectUri)}">`),
    '</head>',
    '<body>',
    `<div class="h-app"><a class="u-url p-name" href="${escapeHtml(document.client_id)}">${name}</a></div>`,
    '</body>',
    '</html>',
    '',
  ].join('\n');
}

export function registerClientMetadataDocumentRoutes(server: FastifyInstance, deps: { read: ReadClientMetadataDocument; publicUrl: string }): void {
  server.get(`${URL_CLIENTS_PATH}/:id`, async (request, reply) => {
    const { id } = paramsSchema.parse(request.params);
    const document = await deps.read(`${urlClientsUrlOf(deps.publicUrl)}/${id}`);
    void reply.header('vary', 'Accept');
    if (!document.isOk) {
      return reply.code(HTTP_NOT_FOUND).send({ error: 'not_found' });
    }
    if (isJsonAsked(request.headers.accept)) {
      return reply.header('content-type', `${JSON_TYPE}; charset=utf-8`).send(document.value);
    }
    return reply.header('content-type', 'text/html; charset=utf-8').send(htmlPageOf(document.value));
  });
}
