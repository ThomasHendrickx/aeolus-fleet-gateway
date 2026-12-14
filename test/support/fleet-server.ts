/**
 * A real fleet server for the integration tests: core from the
 * @aeolus-fleet/core devDependency, run by its own `aeolus-core` bin as an
 * installation runs it, on a database of its own in the shared Postgres.
 */
import { execFile, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

import { idSchema, type FleetId } from '@aeolus-fleet/common';
import { createApp } from '@aeolus-fleet/core/testing';
import { z } from 'zod';

import { createPrismaClient } from '../../src/adapters/prisma/client.js';

const run = promisify(execFile);

/** How long a starting fleet server gets to listen. */
const START_TIMEOUT_MS = 60_000;
const START_POLL_MS = 200;
/** The end of core's log kept to find its listening line in. */
const LOG_TAIL = 4096;

/** argo's console sign-in on every test fleet. */
export const OPERATOR = { email: 'argo@example.com', password: 'correct horse battery staple' };

export interface FleetServer {
  /** Where ships reach the fleet, such as `http://127.0.0.1:41234`. */
  url: string;
  databaseUrl: string;
  stop(): Promise<void>;
}

const corePackage = z.object({ bin: z.object({ 'aeolus-core': z.string() }) });

/** Core's installed package; its exports name no package.json, so it is found from here. */
const CORE_PACKAGE = fileURLToPath(new URL('../../node_modules/@aeolus-fleet/core/', import.meta.url));

/** The path of core's `aeolus-core` bin in node_modules. */
export function coreBin(): string {
  const bin = corePackage.parse(JSON.parse(readFileSync(join(CORE_PACKAGE, 'package.json'), 'utf8'))).bin['aeolus-core'];
  return join(CORE_PACKAGE, bin);
}

/** The URL of a new database on the server the admin URL points at; Prisma Migrate creates it. */
export function aNewDatabaseUrl(adminUrl: string, prefix: string): string {
  const url = new URL(adminUrl);
  url.pathname = `/${prefix}_${randomUUID().replaceAll('-', '')}`;
  return url.toString();
}

/** Each test worker takes ports from a block of its own, below the range the system hands out to port 0. */
const PORTS_PER_WORKER = 400;
const FIRST_PORT = 10_000;
const WORKER_BLOCKS = 50;
const workerPoolId = z.coerce.number().int().min(1);
let nextPort = 0;

/**
 * A port nothing listens on, that no other test worker hands out: a port from port 0
 * is free again once closed, so two files starting servers side by side could be given
 * the same one, and a server then answered for another's.
 */
export async function aFreePort(): Promise<number> {
  const poolId = workerPoolId.parse(process.env.VITEST_POOL_ID ?? process.pid);
  const block = (poolId % WORKER_BLOCKS) * PORTS_PER_WORKER;
  for (let tries = 0; tries < PORTS_PER_WORKER; tries += 1) {
    const port = FIRST_PORT + block + (nextPort % PORTS_PER_WORKER);
    nextPort += 1;
    if (await isFree(port)) {
      return port;
    }
  }
  throw new Error('no free port');
}

function isFree(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const server = createServer();
    server.once('error', () => {
      resolve(false);
    });
    server.listen(port, '127.0.0.1', () => {
      server.close(() => {
        resolve(true);
      });
    });
  });
}

/**
 * Waits until this child itself listens: its own log line says so. Another
 * process can take the port between choosing it and core binding it, and
 * would answer a version request in core's place.
 */
async function waitForListening(child: { port: number; isListening(): boolean; exited(): string | undefined }): Promise<void> {
  const { port } = child;
  const deadline = Date.now() + START_TIMEOUT_MS;
  while (Date.now() < deadline) {
    const exit = child.exited();
    if (exit !== undefined) {
      throw new Error(`the fleet server exited before it listened on port ${String(port)}: ${exit}`);
    }
    if (child.isListening()) {
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, START_POLL_MS));
  }
  throw new Error(`the fleet server did not listen on port ${String(port)} within ${String(START_TIMEOUT_MS)} ms`);
}

/** Creates the fleet and argo as an operator does once: the one-use sign-in ticket its printed link carries. */
async function initialiseFleet(bin: string, environment: Record<string, string>): Promise<string> {
  const child = spawn(process.execPath, [bin, 'fleet:init', '--name', 'test fleet'], { env: { ...process.env, ...environment }, stdio: ['ignore', 'pipe', 'pipe'] });
  let stdout = '';
  let stderr = '';
  child.stdout.on('data', (chunk: Buffer) => {
    stdout += chunk.toString();
  });
  child.stderr.on('data', (chunk: Buffer) => {
    stderr += chunk.toString();
  });
  const code = await new Promise<number | null>((resolve) => child.once('close', resolve));
  const ticket = /[?&]ticket=([^\s&]+)/.exec(stdout)?.[1];
  if (code !== 0 || ticket === undefined) {
    throw new Error(`aeolus-core fleet:init failed: ${stderr}`);
  }
  return decodeURIComponent(ticket);
}

/** argo signs in with the init link's ticket and sets its email and password in Settings, so a test signs in with them. */
async function setOperatorLogin(url: string, ticket: string): Promise<void> {
  const headers = { 'content-type': 'application/json', origin: url };
  const redeemed = await fetch(`${url}/trpc/console.redeemSignInTicket`, { method: 'POST', headers, body: JSON.stringify({ ticket }) });
  const cookie = redeemed.headers.getSetCookie().find((each) => each.startsWith('aeolus_session='))?.split(';')[0];
  if (cookie === undefined) {
    throw new Error(`argo could not sign in with the init link: ${await redeemed.text()}`);
  }
  const set = await fetch(`${url}/trpc/console.setLogin`, { method: 'POST', headers: { ...headers, cookie }, body: JSON.stringify({ email: OPERATOR.email, password: OPERATOR.password }) });
  if (!set.ok) {
    throw new Error(`argo could not set its email and password: ${await set.text()}`);
  }
}

/** A new database, migrated by core's own bin, for a test that runs core's app itself. */
export async function aMigratedDatabase(adminUrl: string): Promise<string> {
  const databaseUrl = aNewDatabaseUrl(adminUrl, 'fleet');
  await run(process.execPath, [coreBin(), 'migrate'], { env: { ...process.env, DATABASE_URL: databaseUrl } });
  return databaseUrl;
}

/** How many ports a start tries: another process can take a chosen port before core binds it. */
const START_ATTEMPTS = 3;
const PORT_TAKEN = 'exited before it listened';

/**
 * Starts core on its own copy of the initialised fleet database. Tests of
 * persistence or concurrency can request a fresh migration and fleet:init.
 * A taken port is retried with a new database and port.
 */
export async function startFleetServer(adminUrl: string, options: { aPort?: () => Promise<number>; isFresh?: boolean; environment?: Record<string, string> } = {}): Promise<FleetServer> {
  const aPort = options.aPort ?? aFreePort;
  const bin = coreBin();
  for (let attempt = 1; ; attempt += 1) {
    const databaseUrl = aNewDatabaseUrl(adminUrl, 'fleet');
    if (options.isFresh) {
      await run(process.execPath, [bin, 'migrate'], { env: { ...process.env, DATABASE_URL: databaseUrl } });
    } else {
      const { inject } = await import('vitest');
      const templateUrl = inject('fleetTemplateUrl');
      const database = new URL(databaseUrl).pathname.slice(1);
      const template = new URL(templateUrl).pathname.slice(1);
      const identifier = z.string().regex(/^[a-z0-9_]+$/);
      const client = createPrismaClient(adminUrl);
      try {
        await client.$executeRawUnsafe(`CREATE DATABASE "${identifier.parse(database)}" TEMPLATE "${identifier.parse(template)}"`);
      } finally {
        await client.$disconnect();
      }
    }
    const port = await aPort();
    const url = `http://127.0.0.1:${String(port)}`;
    const ticket = options.isFresh ? await initialiseFleet(bin, { DATABASE_URL: databaseUrl, PUBLIC_URL: url }) : undefined;
    let core: { stop(): Promise<void> };
    try {
      core = await startCore(bin, { databaseUrl, port, environment: options.environment });
    } catch (error) {
      if (attempt < START_ATTEMPTS && error instanceof Error && error.message.includes(PORT_TAKEN)) {
        continue;
      }
      throw error;
    }
    try {
      if (ticket !== undefined) {
        await setOperatorLogin(url, ticket);
      }
    } catch (error) {
      await core.stop();
      throw error;
    }
    return { url, databaseUrl, stop: () => core.stop() };
  }
}

/** Starts core's `start` on a port, answering once it listens. */
export async function startCore(bin: string, options: { databaseUrl: string; port: number; environment?: Record<string, string> | undefined }): Promise<{ stop(): Promise<void> }> {
  const url = `http://127.0.0.1:${String(options.port)}`;
  const child = spawn(process.execPath, [bin, 'start'], {
    env: { ...process.env, DATABASE_URL: options.databaseUrl, PUBLIC_URL: url, HOST: '127.0.0.1', PORT: String(options.port), LOG_LEVEL: 'info', ...options.environment },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let stdout = '';
  let stderr = '';
  let exit: string | undefined;
  child.stdout.on('data', (chunk: Buffer) => {
    stdout = (stdout + chunk.toString()).slice(-LOG_TAIL);
  });
  child.stderr.on('data', (chunk: Buffer) => {
    stderr += chunk.toString();
  });
  child.once('exit', (code) => {
    exit = `exit ${String(code)}: ${stderr}`;
  });
  const stop = async (): Promise<void> => {
    if (exit !== undefined) {
      return;
    }
    const exited = new Promise((resolve) => child.once('exit', resolve));
    child.kill('SIGTERM');
    await exited;
  };
  try {
    await waitForListening({ port: options.port, isListening: () => stdout.includes(`Server listening at ${url}`), exited: () => exit });
  } catch (error) {
    await stop();
    throw error;
  }
  return { stop };
}

/**
 * A fleet server hosting many fleets, as an installation runs it: core's app
 * in this process, with no fleet yet, its installation token, and the
 * account token issuer whose keys it checks account tokens with (decisions
 * 0021, 0058). In this process, since core's bin takes only an https issuer.
 */
export async function startInstallationServer(adminUrl: string, installation: { installationToken: string; accountTokenIssuer: string }): Promise<FleetServer> {
  const databaseUrl = await aMigratedDatabase(adminUrl);
  const port = await aFreePort();
  const url = `http://127.0.0.1:${String(port)}`;
  const server = createApp({ databaseUrl, publicUrl: url, logger: false, ...installation });
  await server.listen({ host: '127.0.0.1', port });
  return {
    url,
    databaseUrl,
    stop: async () => {
      await server.close();
    },
  };
}

const fleetCreatedSchema = z.object({ result: z.object({ data: z.object({ fleetId: idSchema('fleet') }) }) });
const ticketSchema = z.object({ result: z.object({ data: z.object({ ticket: z.string() }) }) });

/**
 * A fleet the installation creates, as pagasae creates an organisation's
 * fleet (decision 0020): its id, and argo's console session in it, signed
 * in by a one-use ticket the installation issued.
 */
export async function aFleetOfTheInstallation(fleet: FleetServer, asked: { installationToken: string; name: string }): Promise<{ fleetId: FleetId; cookie: string }> {
  const headers = { 'content-type': 'application/json', origin: fleet.url, 'x-aeolus-installation-token': asked.installationToken };
  const created = await fetch(`${fleet.url}/trpc/installation.fleets.create`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ requestId: randomUUID(), name: asked.name, operatorEmail: `argo-${randomUUID()}@example.com` }),
  });
  const { fleetId } = fleetCreatedSchema.parse(await created.json()).result.data;
  const issued = await fetch(`${fleet.url}/trpc/installation.operators.issueSignInTicket`, { method: 'POST', headers, body: JSON.stringify({ fleetId }) });
  const { ticket } = ticketSchema.parse(await issued.json()).result.data;
  const redeemed = await fetch(`${fleet.url}/trpc/console.redeemSignInTicket`, { method: 'POST', headers: { 'content-type': 'application/json', origin: fleet.url }, body: JSON.stringify({ ticket }) });
  const cookie = redeemed.headers.getSetCookie().find((each) => each.startsWith('aeolus_session='))?.split(';')[0];
  if (cookie === undefined) {
    throw new Error(`argo of ${asked.name} could not sign in with the installation's ticket: ${await redeemed.text()}`);
  }
  return { fleetId, cookie };
}
