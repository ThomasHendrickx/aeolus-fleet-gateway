/** Classify the entire tool result before making any fleet calls. */
import { MEDIA_FILE_MAX_BYTES, MEDIA_NAME_MAX_LENGTH, PAYLOAD_MAX_BYTES, contentTypeSchema, payloadBytes, type MediaId } from '@aeolus-fleet/common';

import { errorResult } from './error-result.js';
import type { ToolResult } from './ports.js';

export interface ResultAttachment {
  readonly index: number;
  readonly name: string;
  readonly contentType: string;
  readonly data: string;
  readonly encoding: 'base64' | 'utf8';
  readonly mediaId?: MediaId;
}

export interface ResultMedia {
  readonly result: ToolResult;
  readonly attachments: readonly ResultAttachment[];
}

const MEDIA_PER_MESSAGE_MAX = 10;
const DATA_URI = /^data:([^,\s]+);base64,([^\s]*)$/i;
const NON_BASE64 = /[^A-Za-z0-9+/]/;
const PADDED_BASE64 = /(?:[AQgw]==|[AEIMQUYcgkosw048]=)$/;

function isBase64(data: string): boolean {
  const unpadded = data.replace(/={1,2}$/, '');
  return data.length % 4 === 0 && !NON_BASE64.test(unpadded)
    && (unpadded.length === data.length || PADDED_BASE64.test(data));
}
const UNASSIGNED_MEDIA = 'med_00000000000000000000000000';

function record(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? Object.fromEntries(Object.entries(value)) : undefined;
}

function nameFromUri(uri: unknown): string | undefined {
  if (typeof uri !== 'string') {
    return undefined;
  }
  try {
    return decodeURIComponent(new URL(uri).pathname.split('/').at(-1) ?? '');
  } catch {
    return undefined;
  }
}

function fileOf(value: unknown): { data: unknown; contentType: unknown; name: unknown } | undefined {
  const part = record(value);
  switch (part?.type) {
    case 'image':
    case 'audio':
      return { data: part.data, contentType: part.mimeType, name: part.name };
    case 'resource': {
      const resource = record(part.resource);
      if (resource && 'blob' in resource) {
        return { data: resource.blob, contentType: resource.mimeType ?? 'application/octet-stream', name: resource.name ?? part.name ?? nameFromUri(resource.uri) };
      }
      return undefined;
    }
    case 'text': {
      const uri = typeof part.text === 'string' ? DATA_URI.exec(part.text) : null;
      return uri && uri[0] === part.text ? { data: uri[2], contentType: uri[1], name: part.name } : undefined;
    }
    default:
      return undefined;
  }
}

export function payloadWithMedia({ result, attachments }: ResultMedia): string {
  const content = [...result.content];
  for (const { index, mediaId, contentType, name } of attachments) {
    content[index] = { type: 'resource_link', uri: `aeolus-media:${mediaId ?? UNASSIGNED_MEDIA}`, mimeType: contentType, name };
  }
  return JSON.stringify({ ...result, content });
}

export function classifyResult(result: ToolResult): ResultMedia {
  const attachments: ResultAttachment[] = [];
  const fail = (reason: string): ResultMedia => ({ result: errorResult(reason), attachments: [] });
  const content = [...result.content];
  for (const [index, part] of content.entries()) {
    const file = fileOf(part);
    if (!file) {
      continue;
    }
    const { data, contentType } = file;
    if (typeof data !== 'string' || typeof contentType !== 'string' || !contentTypeSchema.safeParse(contentType).success) {
      return fail(`Tool result part ${String(index + 1)} is a malformed file.`);
    }
    const bytes = Math.floor(data.length * 3 / 4) - (data.endsWith('==') ? 2 : data.endsWith('=') ? 1 : 0);
    if (bytes > MEDIA_FILE_MAX_BYTES) {
      return fail(`Tool result part ${String(index + 1)} is ${String(bytes)} decoded bytes, over the ${String(MEDIA_FILE_MAX_BYTES)} byte media limit.`);
    }
    if (!isBase64(data)) {
      return fail(`Tool result part ${String(index + 1)} contains invalid base64.`);
    }
    const supplied = typeof file.name === 'string' ? file.name.trim() : '';
    const partLabel = `part-${String(index + 1)}`;
    if (bytes === 0) {
      content[index] = { type: 'text', text: `${supplied || partLabel} was empty.` };
      continue;
    }
    const name = supplied.length > 0 && supplied.length <= MEDIA_NAME_MAX_LENGTH && !/[\p{Cc}\p{Cs}]/u.test(supplied) ? supplied : partLabel;
    attachments.push({ index, name, contentType, data, encoding: 'base64' });
    content[index] = null;
  }
  if (attachments.length > MEDIA_PER_MESSAGE_MAX) {
    return fail(`The tool result has ${String(attachments.length)} files, over the ${String(MEDIA_PER_MESSAGE_MAX)} file limit.`);
  }
  if (attachments.length > 0) {
    const plan = { result: { ...result, content }, attachments };
    const bytes = payloadBytes(payloadWithMedia(plan));
    return bytes <= PAYLOAD_MAX_BYTES ? plan : fail(`The tool result after extracting files is ${String(bytes)} bytes, over the ${String(PAYLOAD_MAX_BYTES)} byte message limit.`);
  }
  const inlineResult = { ...result, content };
  const data = JSON.stringify(inlineResult);
  const bytes = payloadBytes(data);
  if (bytes <= PAYLOAD_MAX_BYTES) {
    return { result: inlineResult, attachments: [] };
  }
  if (bytes > MEDIA_FILE_MAX_BYTES) {
    return fail(`The tool result is ${String(bytes)} bytes as JSON, over the ${String(MEDIA_FILE_MAX_BYTES)} byte media limit.`);
  }
  return {
    result: { content: [], isError: result.isError },
    attachments: [{ index: 0, name: 'result.json', contentType: 'application/json', encoding: 'utf8', data }],
  };
}
