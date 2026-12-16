#!/usr/bin/env node
import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { createServer } from './server.js';

export { createServer } from './server.js';
export {
  DEFAULT_BASE_URL,
  UPGRADE_URL,
  HtsKitClient,
  HtsKitApiError,
  QuotaExceededError,
  resolveConfig,
  formatQuotaExceededMessage,
} from './client.js';

export async function startStdioServer(): Promise<void> {
  const server = createServer();
  const transport = new StdioServerTransport();

  const shutdown = async () => {
    await server.close().catch(() => undefined);
    process.exit(0);
  };

  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);

  await server.connect(transport);
}

function isDirectCliRun(): boolean {
  const entry = process.argv[1];
  if (!entry) return false;
  try {
    const resolvedEntry = realpathSync(entry);
    const currentFile = realpathSync(fileURLToPath(import.meta.url));
    if (process.platform === 'win32') {
      return resolvedEntry.toLowerCase() === currentFile.toLowerCase();
    }
    return resolvedEntry === currentFile;
  } catch {
    return false;
  }
}

if (isDirectCliRun()) {
  startStdioServer().catch((error) => {
    const message = error instanceof Error ? error.stack || error.message : String(error);
    process.stderr.write(`[htskit-tariff-mcp] Fatal startup error: ${message}\n`);
    process.exit(1);
  });
}
