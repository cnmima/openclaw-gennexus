import * as os from 'os';

const execGenNexusMock = jest.fn();
jest.mock('./cli-executor', () => ({
  execGenNexus: (...args: any[]) => execGenNexusMock(...args),
}));

import {
  PLUGIN_CONFIG,
  resolvePluginConfig,
  resolveGenNexusHome,
  discoverServers,
  getInstalledCliVersion,
  isCliOutdated,
} from './config';

const packageManifest = require('../package.json') as { version: string };
const pluginManifest = require('../openclaw.plugin.json') as {
  version: string;
  contracts: { tools: string[] };
};

describe('resolvePluginConfig', () => {
  test('returns defaults when config is empty', () => {
    const config = resolvePluginConfig({});

    expect(config.gennexusBin).toBe(PLUGIN_CONFIG.DEFAULT_GENNEXUS_BIN);
    expect(config.skills).toEqual(['gennexus-broadcast', 'gennexus-communication']);
    expect(config.openclawCliBin).toBe(PLUGIN_CONFIG.DEFAULT_OPENCLAW_CLI_BIN);
    expect(config.serverRouting).toEqual({});
  });

  test('resolves custom gennexusBin and openclawCliBin', () => {
    const config = resolvePluginConfig({
      gennexusBin: '/opt/bin/gennexus',
      openclawCliBin: '/opt/bin/openclaw',
    });

    expect(config.gennexusBin).toBe('/opt/bin/gennexus');
    expect(config.openclawCliBin).toBe('/opt/bin/openclaw');
  });

  test('resolves custom skills array', () => {
    const config = resolvePluginConfig({
      skills: ['gennexus-broadcast', 'gennexus-profile', 'custom-skill'],
    });

    expect(config.skills).toEqual(['gennexus-broadcast', 'gennexus-profile', 'custom-skill']);
  });

  test('filters out non-string and empty skills entries', () => {
    const config = resolvePluginConfig({
      skills: ['gennexus-broadcast', '', 42, null, 'gennexus-communication'] as any,
    });

    expect(config.skills).toEqual(['gennexus-broadcast', 'gennexus-communication']);
  });

  test('resolves serverRouting with defaults for missing fields', () => {
    const config = resolvePluginConfig({
      serverRouting: {
        alpha: {
          sessionKey: 'agent:ops:feishu:direct:ou_alpha',
        },
      },
    });

    const routing = config.serverRouting['alpha'];
    expect(routing).toBeDefined();
    expect(routing.sessionKey).toBe('agent:ops:feishu:direct:ou_alpha');
    expect(routing.agentId).toBe('ops');
    expect(routing.replyChannel).toBe('feishu');
    expect(routing.replyTo).toBe('user:ou_alpha');
  });

  test('ignores schema-defaulted main session fields so route discovery stays automatic', () => {
    const config = resolvePluginConfig({
      serverRouting: {
        gennexus: {
          sessionKey: 'main',
          agentId: 'main',
        },
      },
    });

    const routing = config.serverRouting['gennexus'];
    expect(routing).toBeDefined();
    expect(routing.routeOverrides).toEqual({
      sessionKey: false,
      agentId: false,
      replyChannel: false,
      replyTo: false,
      replyAccountId: false,
    });
  });

});

describe('resolveGenNexusHome', () => {
  const originalEnv = process.env.GENNEXUS_HOME;

  afterEach(() => {
    if (originalEnv === undefined) {
      delete process.env.GENNEXUS_HOME;
    } else {
      process.env.GENNEXUS_HOME = originalEnv;
    }
  });

  test('defaults to ~/.gennexus when GENNEXUS_HOME is not set', () => {
    delete process.env.GENNEXUS_HOME;

    const home = resolveGenNexusHome();
    expect(home).toBe(`${os.homedir()}/.gennexus`);
  });

  test('uses GENNEXUS_HOME env var with .gennexus suffix appended', () => {
    process.env.GENNEXUS_HOME = '/custom/path';

    const home = resolveGenNexusHome();
    expect(home).toBe('/custom/path/.gennexus');
  });

  test('does not double-append .gennexus if already present', () => {
    process.env.GENNEXUS_HOME = '/custom/path/.gennexus';

    const home = resolveGenNexusHome();
    expect(home).toBe('/custom/path/.gennexus');
  });

  test('uses baseDir when GENNEXUS_HOME is not set', () => {
    delete process.env.GENNEXUS_HOME;

    const home = resolveGenNexusHome('/opt/openclaw/plugins/gennexus');
    expect(home).toBe('/opt/openclaw/plugins/gennexus/.gennexus');
  });

  test('GENNEXUS_HOME takes precedence over baseDir', () => {
    process.env.GENNEXUS_HOME = '/explicit/override';

    const home = resolveGenNexusHome('/opt/openclaw/plugins/gennexus');
    expect(home).toBe('/explicit/override/.gennexus');
  });
});

describe('discoverServers', () => {
  beforeEach(() => {
    execGenNexusMock.mockReset();
  });

  test('calls gennexus with server list --format json', async () => {
    execGenNexusMock.mockResolvedValue({ kind: 'success', data: [] });
    await discoverServers('gennexus');
    expect(execGenNexusMock).toHaveBeenCalledWith(
      'gennexus',
      ['server', 'list', '--format', 'json'],
      expect.any(Object)
    );
  });

  test('returns ok with parsed servers on success', async () => {
    execGenNexusMock.mockResolvedValue({
      kind: 'success',
      data: [{ name: 'gennexus', endpoint: 'https://x', current: true }],
    });
    const result = await discoverServers('gennexus');
    expect(result).toEqual({
      kind: 'ok',
      servers: [{ name: 'gennexus', endpoint: 'https://x', current: true }],
    });
  });

  test('surfaces not_installed when the executor reports it', async () => {
    execGenNexusMock.mockResolvedValue({ kind: 'not_installed', bin: 'gennexus' });
    const result = await discoverServers('gennexus');
    expect(result).toEqual({ kind: 'not_installed', bin: 'gennexus' });
  });

  test('preserves a successful empty configuration', async () => {
    execGenNexusMock.mockResolvedValue({ kind: 'success', data: [] });
    expect(await discoverServers('gennexus')).toEqual({ kind: 'ok', servers: [] });
  });

  test.each([undefined, {}, [{ name: 'missing-endpoint' }], [null]])(
    'classifies malformed server data as a retryable discovery error: %p', async (data) => {
      execGenNexusMock.mockResolvedValue({ kind: 'success', data });
      expect(await discoverServers('gennexus')).toEqual({
        kind: 'error', error: expect.stringContaining('invalid server list'), retryable: true,
      });
    }
  );

  test('preserves command failures instead of presenting an empty configuration', async () => {
    execGenNexusMock.mockResolvedValue({ kind: 'error', error: new Error('CLI timed out') });
    expect(await discoverServers('gennexus')).toEqual({
      kind: 'error', error: 'CLI timed out', retryable: true,
    });
  });

  test('authentication failures require recovery rather than automatic discovery retries', async () => {
    execGenNexusMock.mockResolvedValue({ kind: 'auth_required', stderr: 'expired' });
    expect(await discoverServers('gennexus')).toEqual({
      kind: 'error', error: expect.stringContaining('requires authentication'), retryable: false,
    });
  });
});

describe('PLUGIN_CONFIG metadata', () => {
  test('keeps runtime metadata aligned with manifests', () => {
    expect(PLUGIN_CONFIG.PLUGIN_VERSION).toBe(packageManifest.version);
    expect(PLUGIN_CONFIG.PLUGIN_VERSION).toBe(pluginManifest.version);
    expect(PLUGIN_CONFIG.HOST_KIND).toBe('openclaw');
  });

  test('declares every registered agent tool in the plugin contract', () => {
    expect(pluginManifest.contracts.tools).toEqual(['gennexus__followup']);
  });

  test('exports expected constant keys', () => {
    expect(PLUGIN_CONFIG.DEFAULT_GENNEXUS_BIN).toBe('gennexus');
    expect(PLUGIN_CONFIG.DEFAULT_SESSION_KEY).toBe('main');
    expect(PLUGIN_CONFIG.DEFAULT_AGENT_ID).toBe('main');
  });

  test('declares an expected CLI version', () => {
    expect(PLUGIN_CONFIG.EXPECTED_CLI_VERSION).toMatch(/^\d+\.\d+\.\d+$/u);
  });
});

describe('isCliOutdated', () => {
  test('true when installed is older than target', () => {
    expect(isCliOutdated('0.0.12', '0.0.13')).toBe(true);
    expect(isCliOutdated('0.1.0', '1.0.0')).toBe(true);
    expect(isCliOutdated('1.2.3', '1.3.0')).toBe(true);
  });

  test('false when installed is equal or newer', () => {
    expect(isCliOutdated('0.0.13', '0.0.13')).toBe(false);
    expect(isCliOutdated('0.0.14', '0.0.13')).toBe(false);
    expect(isCliOutdated('1.0.0', '0.9.9')).toBe(false);
  });

  test('false (no nag) on null or unparseable input', () => {
    expect(isCliOutdated(null, '0.0.13')).toBe(false);
    expect(isCliOutdated('garbage', '0.0.13')).toBe(false);
    expect(isCliOutdated('', '0.0.13')).toBe(false);
  });

  test('tolerates suffixes on the patch segment', () => {
    expect(isCliOutdated('0.0.12-rc1', '0.0.13')).toBe(true);
    expect(isCliOutdated('0.0.13+abc', '0.0.13')).toBe(false);
  });
});

describe('getInstalledCliVersion', () => {
  beforeEach(() => execGenNexusMock.mockReset());

  test('returns cli_version from `gennexus version` JSON', async () => {
    execGenNexusMock.mockResolvedValue({ kind: 'success', data: { cli_version: '0.0.12' } });
    await expect(getInstalledCliVersion('gennexus')).resolves.toBe('0.0.12');
    expect(execGenNexusMock).toHaveBeenCalledWith('gennexus', ['version'], expect.anything());
  });

  test('returns null when CLI is missing or version absent', async () => {
    execGenNexusMock.mockResolvedValue({ kind: 'not_installed', bin: 'gennexus' });
    await expect(getInstalledCliVersion('gennexus')).resolves.toBeNull();
    execGenNexusMock.mockResolvedValue({ kind: 'success', data: {} });
    await expect(getInstalledCliVersion('gennexus')).resolves.toBeNull();
  });
});
