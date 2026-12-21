/** Ask Drive MCP itself whether a file is visible under the bound grant. */
import { z } from 'zod';

import type { McpServers } from '../../core/mcp-out/ports.js';

const METADATA_TIMEOUT_MS = 15_000;
const metadata = z.object({ id: z.string().min(1), mimeType: z.string().min(1), parentId: z.string().min(1).optional() });
const textContent = z.object({ type: z.literal('text'), text: z.string() });

function readMetadata(content: unknown) {
  const block = textContent.safeParse(content);
  if (!block.success) return undefined;
  try {
    const parsed: unknown = JSON.parse(block.data.text);
    return parsed;
  } catch {
    return undefined;
  }
}

export function createDriveEligibility(server: Pick<McpServers, 'callTool'>) {
  return async ({ url, accessToken, fileId }: { url: string; accessToken: string; fileId: string }) => {
    const answer = await server.callTool({ url, credential: { kind: 'bearer', token: accessToken } }, {
      name: 'get_file_metadata',
      arguments: { fileId, excludeContentSnippets: true },
      timeoutMs: METADATA_TIMEOUT_MS,
    });
    if (answer.kind !== 'answered') {
      return { kind: answer.kind === 'notSent' && answer.refusal !== undefined ? 'ineligible' : 'unavailable' } as const;
    }
    if (answer.result.isError) return { kind: 'ineligible' } as const;
    const parsed = metadata.safeParse(answer.result.structuredContent ?? readMetadata(answer.result.content[0]));
    return parsed.success && parsed.data.id === fileId
      ? { kind: 'eligible', mimeType: parsed.data.mimeType, parents: parsed.data.parentId === undefined ? [] : [parsed.data.parentId] } as const
      : { kind: 'unavailable' } as const;
  };
}
