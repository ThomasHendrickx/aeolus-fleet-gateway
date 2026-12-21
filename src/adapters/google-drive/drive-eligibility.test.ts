import { expect, it } from 'vitest';

import { createDriveEligibility } from './drive-eligibility.js';

const item = {
  url: 'https://drivemcp.googleapis.com/mcp/v1self', accessToken: 'fixture', fileId: 'target-file',
};

it('accepts a Drive reference only when MCP returns the same item', async () => {
  const eligible = createDriveEligibility({
    callTool: (_connection, call) => {
      expect(call.name).toBe('get_file_metadata');
      expect(call.arguments).toEqual({ fileId: 'target-file', excludeContentSnippets: true });
      return Promise.resolve({
        kind: 'answered',
        result: { content: [], structuredContent: { id: 'target-file', mimeType: 'application/pdf' }, isError: false },
      });
    },
  });
  await expect(eligible(item)).resolves.toEqual({ kind: 'eligible', mimeType: 'application/pdf', parents: [] });
});

it('withholds Drive references denied by MCP', async () => {
  const eligible = createDriveEligibility({
    callTool: () => Promise.resolve({ kind: 'answered', result: { isError: true, content: [] } }),
  });
  await expect(eligible(item)).resolves.toEqual({ kind: 'ineligible' });
});
