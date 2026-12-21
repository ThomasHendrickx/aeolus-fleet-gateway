import type { ToolResult } from './ports.js';

export function errorResult(text: string): ToolResult {
  return { content: [{ type: 'text', text }], isError: true };
}
