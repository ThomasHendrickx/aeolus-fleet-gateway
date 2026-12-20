import { describe, expect, it } from 'vitest';

import { ConfigError } from '../../config.js';
import { requireCoreVersion, type VersionFetch } from './core-version.js';

const FLEET_URL = 'https://fleet.example';

/** A core that answers `/api/version` with this body, recording each URL asked. */
function aCore(body: unknown, status = 200): VersionFetch & { asked: string[] } {
  const asked: string[] = [];
  const fetch = (url: string) => {
    asked.push(url);
    return Promise.resolve({ status, json: () => Promise.resolve(body) });
  };
  return Object.assign(fetch, { asked });
}

/** A core that answers `/api/version` with this server version. */
function aCoreAt(server: string): VersionFetch {
  return aCore({ server, common: server });
}

describe('the gateway starts only against a core it runs with (decision 0049)', () => {
  it('refuses core before delegated Calendar send reach', async () => {
    await expect(requireCoreVersion(FLEET_URL, aCoreAt('0.54.0'))).rejects.toThrow('needs core 0.55.0 or later');
  });

  it('starts against a core at its minimum', async () => {
    await expect(requireCoreVersion(FLEET_URL, aCoreAt('0.55.0'))).resolves.toBeUndefined();
  });

  it('refuses core 0.45.0 before serving agent meeting reads and closeCall', async () => {
    // Given core before agent meeting calls.
    const core = aCoreAt('0.45.0');
    // When the gateway checks whether it can start.
    const start = requireCoreVersion(FLEET_URL, core);
    // Then it requires the release that carries person meeting calls.
    await expect(start).rejects.toThrow('needs core 0.55.0 or later');
  });

  it('refuses core 0.44.0, before the person meeting list can complete', async () => {
    // Given a released core that has no ship.meetings call.
    const core = aCoreAt('0.44.0');

    // When the gateway checks whether it can start.
    const start = requireCoreVersion(FLEET_URL, core);

    // Then it refuses before serving the person meeting list.
    await expect(start).rejects.toThrow('needs core 0.55.0 or later');
  });

  it('refuses core 0.43.0, before compact discovery and full statement lookup', async () => {
    await expect(requireCoreVersion(FLEET_URL, aCoreAt('0.43.0'))).rejects.toThrow('needs core 0.55.0 or later');
  });

  it('refuses core 0.37.2, whose Harbour words no awaiting crew or blocked ship', async () => {
    await expect(requireCoreVersion(FLEET_URL, aCoreAt('0.37.2'))).rejects.toEqual(
      new ConfigError('gateway 0.0.0 needs core 0.55.0 or later; the fleet at https://fleet.example runs core 0.37.2: upgrade core first'),
    );
  });

  it('starts against a newer core, compared by number and not as text', async () => {
    await expect(requireCoreVersion(FLEET_URL, aCoreAt('0.100.0'))).resolves.toBeUndefined();
  });

  it('starts against core 0.0.0, a build from main', async () => {
    await expect(requireCoreVersion(FLEET_URL, aCoreAt('0.0.0'))).resolves.toBeUndefined();
  });

  it('refuses to start against core 0.30.0, which holds no meetings, naming the gateway and both versions', async () => {
    await expect(requireCoreVersion(FLEET_URL, aCoreAt('0.30.0'))).rejects.toThrow(
      new ConfigError('gateway 0.0.0 needs core 0.55.0 or later; the fleet at https://fleet.example runs core 0.30.0: upgrade core first'),
    );
  });

  it('refuses to start against an older minor whose patch is higher', async () => {
    await expect(requireCoreVersion(FLEET_URL, aCoreAt('0.28.12'))).rejects.toThrow(
      new ConfigError('gateway 0.0.0 needs core 0.55.0 or later; the fleet at https://fleet.example runs core 0.28.12: upgrade core first'),
    );
  });

  it('asks the fleet at /api/version, keeping its path, whether or not it ends in a slash', async () => {
    const core = aCore({ server: '0.55.0', common: '0.55.0' });
    await requireCoreVersion('https://example.com/fleet/', core);
    expect(core.asked).toEqual(['https://example.com/fleet/api/version']);
  });

  it('refuses to start when the fleet does not answer, saying why', async () => {
    const down: VersionFetch = () => Promise.reject(new Error('connect ECONNREFUSED 127.0.0.1:4000'));
    await expect(requireCoreVersion(FLEET_URL, down)).rejects.toThrow(
      new ConfigError('gateway 0.0.0 needs core 0.55.0 or later, and could not read the version of the fleet at https://fleet.example: connect ECONNREFUSED 127.0.0.1:4000'),
    );
  });

  it('refuses to start when the fleet answers an HTTP error', async () => {
    await expect(requireCoreVersion(FLEET_URL, aCore({}, 503))).rejects.toThrow(
      new ConfigError('gateway 0.0.0 needs core 0.55.0 or later, and could not read the version of the fleet at https://fleet.example: HTTP 503'),
    );
  });

  it('refuses to start when the answer holds no MAJOR.MINOR.PATCH version', async () => {
    await expect(requireCoreVersion(FLEET_URL, aCoreAt('0.28'))).rejects.toThrow(
      new ConfigError('gateway 0.0.0 needs core 0.55.0 or later, and could not read the version of the fleet at https://fleet.example: its /api/version answered no core version'),
    );
  });
});
