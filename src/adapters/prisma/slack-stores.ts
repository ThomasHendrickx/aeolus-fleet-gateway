import { idSchema } from '@aeolus-fleet/common';

import type { SlackApps, SlackWorkspaces } from '../../core/slack/ports.js';
import type { SlackApp } from '../../core/slack/slack-app.js';
import type { SlackWorkspace } from '../../core/slack/slack-workspace.js';
import type { PrismaClient } from './client.js';
import type { SlackApp as SlackAppRow, SlackWorkspace as SlackWorkspaceRow } from './generated/client.js';
import { outsideCredentialFields } from './outside-credential-fields.js';

/** How long a change holding a workspace may take: a rotation waits on Slack. */
const CHANGE_TIMEOUT_MS = 30_000;

function workspaceOf(row: SlackWorkspaceRow, read: 'credential' | 'metadata' = 'credential'): SlackWorkspace {
  const fields = workspaceFields(row.fleetId);
  return {
    fleetId: idSchema('fleet').parse(row.fleetId),
    teamId: row.teamId,
    teamName: row.teamName,
    connectedBy: { shipId: idSchema('ship').parse(row.connectedByShipId), name: row.connectedByName },
    connectedAt: row.connectedAt,
    token: { accessToken: read === 'metadata' ? '' : fields.openString('configAccessToken', row.configAccessToken), refreshToken: read === 'metadata' ? '' : fields.openString('configRefreshToken', row.configRefreshToken), expiresAt: row.configExpiresAt },
    isTokenRefused: row.isConfigRefused,
  };
}

function workspaceFields(fleetId: string) {
  return outsideCredentialFields(fleetId, { recordType: 'SlackWorkspace', recordId: fleetId });
}

function rowOf(workspace: SlackWorkspace): Omit<SlackWorkspaceRow, 'fleetId'> {
  const fields = workspaceFields(workspace.fleetId);
  return {
    teamId: workspace.teamId,
    teamName: workspace.teamName,
    connectedByShipId: workspace.connectedBy.shipId,
    connectedByName: workspace.connectedBy.name,
    connectedAt: workspace.connectedAt,
    configAccessToken: fields.seal('configAccessToken', workspace.token.accessToken),
    configRefreshToken: fields.seal('configRefreshToken', workspace.token.refreshToken),
    configExpiresAt: workspace.token.expiresAt,
    isConfigRefused: workspace.isTokenRefused,
  };
}

function appFields(app: Pick<SlackAppRow, 'fleetId' | 'appId'>) {
  return outsideCredentialFields(app.fleetId, { recordType: 'SlackApp', recordId: app.appId });
}

function appOf(row: SlackAppRow, read: 'credential' | 'metadata' = 'credential'): SlackApp {
  const fields = appFields(row);
  return {
    fleetId: idSchema('fleet').parse(row.fleetId),
    appId: row.appId,
    shipId: row.shipId === null ? null : idSchema('ship').parse(row.shipId),
    clientId: row.clientId,
    clientSecret: read === 'metadata' ? '' : fields.openString('clientSecret', row.clientSecret),
    signingSecret: read === 'metadata' ? '' : fields.openString('signingSecret', row.signingSecret),
    installUrl: row.installUrl,
    name: row.name,
    madeAt: row.madeAt,
    installStartedAt: row.installStartedAt,
    bot: row.botToken === null || row.botUserId === null ? null : { token: read === 'metadata' ? '' : fields.openString('botToken', row.botToken), userId: row.botUserId },
    removedInSlackAt: row.removedInSlackAt,
  };
}

/** Each fleet's Slack workspace, one row per fleet; a change holds its row (FOR UPDATE) until it is kept. */
export function createPrismaSlackWorkspaces(db: PrismaClient): SlackWorkspaces & {
  find(fleetId: Parameters<SlackWorkspaces['find']>[0], read?: 'metadata'): ReturnType<SlackWorkspaces['find']>;
} {
  return {
    find: async (fleetId, read?: 'metadata') => {
      const row = await db.slackWorkspace.findUnique({ where: { fleetId } });
      return row === null ? undefined : workspaceOf(row, read);
    },
    rotatable: async () => {
      const rows = await db.slackWorkspace.findMany({ where: { isConfigRefused: false }, select: { fleetId: true }, orderBy: { fleetId: 'asc' } });
      return rows.map(({ fleetId }) => idSchema('fleet').parse(fleetId));
    },
    save: async (workspace) => {
      const row = rowOf(workspace);
      await db.slackWorkspace.upsert({ where: { fleetId: workspace.fleetId }, create: { fleetId: workspace.fleetId, ...row }, update: row });
    },
    change: (fleetId, change) =>
      db.$transaction(
        async (tx) => {
          await tx.$queryRaw`SELECT 1 FROM "slack_workspaces" WHERE "fleet_id" = ${fleetId} FOR UPDATE`;
          const row = await tx.slackWorkspace.findUnique({ where: { fleetId } });
          if (row === null) {
            return undefined;
          }
          const changed = await change(workspaceOf(row));
          await tx.slackWorkspace.update({ where: { fleetId }, data: rowOf(changed) });
          return changed;
        },
        { timeout: CHANGE_TIMEOUT_MS },
      ),
    remove: async (fleetId) => {
      await db.$transaction([db.slackApp.deleteMany({ where: { fleetId } }), db.slackWorkspace.deleteMany({ where: { fleetId } })]);
    },
  };
}

/** The Slack apps the gateway made, by fleet and app id. */
export function createPrismaSlackApps(db: PrismaClient): SlackApps & {
  gatewayBot(fleetId: Parameters<SlackApps['gatewayBot']>[0], read?: 'metadata'): ReturnType<SlackApps['gatewayBot']>;
  all(fleetId: Parameters<SlackApps['all']>[0], read?: 'metadata'): ReturnType<SlackApps['all']>;
} {
  return {
    gatewayBot: async (fleetId, read?: 'metadata') => {
      const row = await db.slackApp.findFirst({ where: { fleetId, shipId: null } });
      return row === null ? undefined : appOf(row, read);
    },
    all: async (fleetId, read?: 'metadata') => (await db.slackApp.findMany({ where: { fleetId }, orderBy: { madeAt: 'asc' } })).map((row) => appOf(row, read)),
    find: async (fleetId, appId) => {
      const row = await db.slackApp.findUnique({ where: { fleetId_appId: { fleetId, appId } } });
      return row === null ? undefined : appOf(row);
    },
    findByAppId: async (appId) => {
      const row = await db.slackApp.findUnique({ where: { appId } });
      return row === null ? undefined : appOf(row);
    },
    ofShip: async (fleetId, shipId) => {
      const row = await db.slackApp.findFirst({ where: { fleetId, shipId } });
      return row === null ? undefined : appOf(row);
    },
    remove: async (fleetId, appId) => {
      await db.slackApp.deleteMany({ where: { fleetId, appId } });
    },
    save: async (app) => {
      const fields = appFields(app);
      const row = {
        shipId: app.shipId,
        clientId: app.clientId,
        clientSecret: fields.seal('clientSecret', app.clientSecret),
        signingSecret: fields.seal('signingSecret', app.signingSecret),
        installUrl: app.installUrl,
        name: app.name,
        madeAt: app.madeAt,
        installStartedAt: app.installStartedAt,
        botToken: app.bot === null ? null : fields.seal('botToken', app.bot.token),
        botUserId: app.bot?.userId ?? null,
        removedInSlackAt: app.removedInSlackAt,
      };
      await db.slackApp.upsert({ where: { fleetId_appId: { fleetId: app.fleetId, appId: app.appId } }, create: { fleetId: app.fleetId, appId: app.appId, ...row }, update: row });
    },
  };
}
