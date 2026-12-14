#!/usr/bin/env node
/**
 * `aeolus-gateway start`: checks that the fleet's core is new enough,
 * migrates the gateway's database, connects again to every fleet with its
 * kept crew token, then serves until SIGINT or SIGTERM.
 * `aeolus-gateway migrate`: migrates the database alone. Every setting
 * comes from environment variables (src/config.ts).
 */
import { fileURLToPath } from 'node:url';

import { requireCoreVersion } from '../adapters/fleet/core-version.js';
import { maintainCredentials } from '../adapters/prisma/credential-maintenance.js';
import { MigrationError, migrateDatabase } from '../adapters/prisma/migrate.js';
import { startNextWebApp } from '../adapters/web/next-web-app.js';
import { createGatewayApp } from '../app.js';
import { ConfigError, loadConfig, loadDatabaseUrl } from '../config.js';

const USAGE = 'Usage: aeolus-gateway start | migrate | seal-credentials | rotate-credentials';

/** The web app's folder, at the package's root beside src and dist. */
const WEB_DIR = new URL('../../web', import.meta.url);

async function start(): Promise<void> {
  const config = loadConfig(process.env);
  await requireCoreVersion(config.fleetUrl);
  await migrateDatabase(config.databaseUrl);
  // Started from source (tsx), the web app compiles as it is asked; from the package, it serves its build.
  const web = await startNextWebApp({ dir: fileURLToPath(WEB_DIR), isDevelopment: import.meta.url.endsWith('.ts'), apiUrl: config.apiUrl, mcpUrl: `${config.publicUrl}/mcp` });
  const app = createGatewayApp({
    databaseUrl: config.databaseUrl,
    fleetUrl: config.fleetUrl,
    publicUrl: config.publicUrl,
    gatewaySecret: config.gatewaySecret,
    mcpWaitMaxMs: config.mcpWaitMaxMs,
    emailWakeWindowMs: config.emailWakeWindowMs,
    ...(config.webPush === undefined ? {} : { webPush: config.webPush }),
    webPushWakeWindowMs: config.webPushWakeWindowMs,
    logger: { level: config.logLevel },
    ...(config.installationToken === undefined ? {} : { installationToken: config.installationToken }),
    ...(config.pagasae === undefined ? {} : { pagasae: config.pagasae }),
    ...(config.pagasaeApp === undefined ? {} : { pagasaeApp: config.pagasaeApp }),
    ...(config.openAiAppsChallenge === undefined ? {} : { openAiAppsChallenge: config.openAiAppsChallenge }),
    web: web.handle,
    slackApiUrl: config.slackApiUrl,
    routingOnByDefault: config.routingOnByDefault,
  });
  // Every fleet the gateway was connected to, connected again with its kept crew token.
  const restored = await app.restoreConnections();
  for (const { fleetId, ship } of restored) {
    app.server.log.info({ fleet: fleetId, ship }, 'connected as the gateway ship');
  }
  if (restored.length === 0) {
    app.server.log.warn('connected to no fleet: argo connects the gateway in the console');
  }
  for (const signal of ['SIGINT', 'SIGTERM'] as const) {
    process.once(signal, () => {
      void app
        .close()
        .then(() => web.close())
        .then(() => process.exit(0));
    });
  }
  await app.server.listen({ host: config.host, port: config.port });
}

try {
  const command = process.argv[2] ?? '';
  switch (command) {
    case 'start':
      await start();
      break;
    case 'migrate':
      await migrateDatabase(loadDatabaseUrl(process.env));
      break;
    case 'seal-credentials':
    case 'rotate-credentials': {
      const databaseUrl = loadDatabaseUrl(process.env);
      try {
        await maintainCredentials(databaseUrl, { mode: command, environment: process.env });
      } catch {
        process.stderr.write('Gateway credential maintenance failed. Check the deployment keys, stored credentials and database before resuming writers.\n');
        process.exitCode = 1;
      }
      break;
    }
    default:
      process.stderr.write(`${USAGE}\n`);
      process.exitCode = 2;
  }
} catch (error) {
  if (error instanceof ConfigError || error instanceof MigrationError) {
    process.stderr.write(`${error.message}\n`);
    process.exitCode = 1;
  } else {
    throw error;
  }
}
