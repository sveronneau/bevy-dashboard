import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, it } from 'node:test';
import {
  assertCommunityUrl,
  DEFAULT_PUBLIC_MAX_PAGES,
  DEFAULT_REQUEST_TIMEOUT_MS,
  DEFAULT_SERVER_HOST,
  DEFAULT_SERVER_PORT,
  loadConfig,
  normalizeMcpEndpoint,
  sanitizeConfig,
  validateSafeHttpUrl,
} from '../src/config/config.js';
import {
  BevyManagerError,
  ConfigError,
  McpAuthError,
  McpTransportError,
  PublicApiError,
  ReportError,
} from '../src/shared/errors.js';

const tempDirs: string[] = [];

async function makeTempDir(): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'bevy-manager-config-test-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      await rm(dir, { recursive: true, force: true });
    }
  }
});

describe('config & validation', () => {
  it('loads defaults cleanly when communityUrl is not required', async () => {
    const cwd = await makeTempDir();
    const cfg = await loadConfig({ cwd, env: {} });

    assert.equal(cfg.communityUrl, undefined);
    assert.equal(cfg.mcpEndpoint, undefined);
    assert.equal(cfg.agentSetupUrl, undefined);
    assert.equal(cfg.tokenStorePath, path.join(cwd, '.bevy-manager', 'tokens.json'));
    assert.equal(cfg.requestTimeoutMs, DEFAULT_REQUEST_TIMEOUT_MS);
    assert.equal(cfg.publicMaxPages, DEFAULT_PUBLIC_MAX_PAGES);
    assert.equal(cfg.serverHost, DEFAULT_SERVER_HOST);
    assert.equal(cfg.serverPort, DEFAULT_SERVER_PORT);
    assert.equal(cfg.allowInsecureHttp, false);
  });

  it('throws CONFIG_MISSING_URL when requireCommunityUrl is true or assertCommunityUrl is called without URL', async () => {
    const cwd = await makeTempDir();
    await assert.rejects(
      () => loadConfig({ cwd, env: {}, requireCommunityUrl: true }),
      (err: unknown) => err instanceof ConfigError && err.code === 'CONFIG_MISSING_URL',
    );

    const cfg = await loadConfig({ cwd, env: {} });
    assert.throws(
      () => assertCommunityUrl(cfg),
      (err: unknown) => err instanceof ConfigError && err.code === 'CONFIG_MISSING_URL',
    );
  });

  it('enforces precedence: CLI > Env > JSON file > Defaults', async () => {
    const cwd = await makeTempDir();
    const configPath = path.join(cwd, 'bevy-manager.config.json');
    await writeFile(
      configPath,
      JSON.stringify({
        communityUrl: 'https://file.example.com/',
        mcpEndpoint: 'https://file.example.com/mcp/community',
        oauthClientId: 'file-client',
        oauthScopes: ['file:read', 'file:write'],
        requestTimeoutMs: 20000,
        publicMaxPages: 25,
        serverHost: '0.0.0.0',
        serverPort: 4000,
      }),
      'utf8',
    );

    // Env overrides JSON file
    const envCfg = await loadConfig({
      cwd,
      env: {
        BEVY_COMMUNITY_URL: 'https://env.example.com/',
        BEVY_OAUTH_CLIENT_ID: 'env-client',
        BEVY_OAUTH_SCOPES: 'env:read events:write',
        BEVY_SERVER_PORT: '4100',
      },
    });

    assert.equal(envCfg.communityUrl, 'https://env.example.com');
    assert.equal(envCfg.mcpEndpoint, 'https://file.example.com/mcp/community/');
    assert.equal(envCfg.agentSetupUrl, 'https://env.example.com/agent-setup/prompt.md');
    assert.equal(envCfg.oauthClientId, 'env-client');
    assert.deepEqual(envCfg.oauthScopes, ['env:read', 'events:write']);
    assert.equal(envCfg.requestTimeoutMs, 20000);
    assert.equal(envCfg.publicMaxPages, 25);
    assert.equal(envCfg.serverHost, '0.0.0.0');
    assert.equal(envCfg.serverPort, 4100);

    // CLI overrides Env and JSON file
    const cliCfg = await loadConfig(
      [
        'serve',
        '--community-url',
        'https://cli.example.com/',
        '--mcp-endpoint=https://cli.example.com/custom/mcp',
        '--oauth-client-id',
        'cli-client',
        '--oauth-scopes',
        'cli:read cli:admin',
        '--timeout-ms',
        '30000',
        '--max-pages',
        '100',
        '--host',
        '127.0.0.1',
        '--port',
        '5000',
      ],
      {
        cwd,
        env: {
          BEVY_COMMUNITY_URL: 'https://env.example.com/',
          BEVY_OAUTH_CLIENT_ID: 'env-client',
          BEVY_SERVER_PORT: '4100',
        },
      },
    );

    assert.equal(cliCfg.communityUrl, 'https://cli.example.com');
    assert.equal(cliCfg.mcpEndpoint, 'https://cli.example.com/custom/mcp');
    assert.equal(cliCfg.oauthClientId, 'cli-client');
    assert.deepEqual(cliCfg.oauthScopes, ['cli:read', 'cli:admin']);
    assert.equal(cliCfg.requestTimeoutMs, 30000);
    assert.equal(cliCfg.publicMaxPages, 100);
    assert.equal(cliCfg.serverHost, '127.0.0.1');
    assert.equal(cliCfg.serverPort, 5000);
    assert.equal(assertCommunityUrl(cliCfg), 'https://cli.example.com');
  });

  it('reads BEVY_SESSION_ID from env, ignores organizerSessionId in JSON config, and skips COMMAND_VALUE_FLAGS', async () => {
    const cwd = await makeTempDir();
    await writeFile(
      path.join(cwd, 'bevy-manager.config.json'),
      JSON.stringify({
        communityUrl: 'https://json.example.com',
        organizerSessionId: 'MUST_BE_IGNORED',
      }),
      'utf8',
    );
    const jsonOnly = await loadConfig({ cwd, env: {} });
    assert.equal(jsonOnly.organizerSessionId, undefined);

    const fromEnv = await loadConfig({
      cwd,
      env: { BEVY_SESSION_ID: 'env-session-secret' },
    });
    assert.equal(fromEnv.organizerSessionId, 'env-session-secret');
    const sanitized = sanitizeConfig(fromEnv);
    assert.equal(sanitized.hasOrganizerSession, true);
    assert.ok(!JSON.stringify(sanitized).includes('env-session-secret'));

    const skippedCmdVal = await loadConfig(
      ['mcp', 'draft-event', '--description', '--port', '--title', 'Hello'],
      { cwd, env: {} },
    );
    assert.equal(skippedCmdVal.serverPort, 3847);
  });

  it('supports BEVY_CONFIG_PATH and rejects invalid or missing explicit config files', async () => {
    const cwd = await makeTempDir();
    const customPath = path.join(cwd, 'custom.json');
    await writeFile(
      customPath,
      JSON.stringify({ communityUrl: 'https://custom.example.com' }),
      'utf8',
    );

    const cfg = await loadConfig({
      cwd,
      env: { BEVY_CONFIG_PATH: './custom.json' },
    });
    assert.equal(cfg.communityUrl, 'https://custom.example.com');

    await assert.rejects(
      () => loadConfig({ cwd, env: { BEVY_CONFIG_PATH: './does-not-exist.json' } }),
      (err: unknown) => err instanceof ConfigError && err.code === 'CONFIG_INVALID',
    );

    const badJsonPath = path.join(cwd, 'bad.json');
    await writeFile(badJsonPath, '{not-json', 'utf8');
    await assert.rejects(
      () => loadConfig({ cwd, configPath: badJsonPath, env: {} }),
      (err: unknown) => err instanceof ConfigError && err.code === 'CONFIG_INVALID',
    );
  });

  it('normalizes MCP endpoints properly', () => {
    assert.equal(
      normalizeMcpEndpoint('https://community.example.com/mcp/community?foo=1#bar'),
      'https://community.example.com/mcp/community/',
    );
    assert.equal(
      normalizeMcpEndpoint('https://community.example.com/mcp/community/'),
      'https://community.example.com/mcp/community/',
    );
    assert.equal(
      normalizeMcpEndpoint('https://community.example.com/custom/mcp?x=1'),
      'https://community.example.com/custom/mcp',
    );
    assert.equal(
      normalizeMcpEndpoint('https://community.example.com/custom/mcp/'),
      'https://community.example.com/custom/mcp/',
    );
    assert.equal(
      normalizeMcpEndpoint('http://127.0.0.1:8080/mcp/community'),
      'http://127.0.0.1:8080/mcp/community/',
    );
  });

  it('enforces HTTPS/loopback, rejects embedded credentials, and blocks link-local/metadata IPs', async () => {
    // Loopback http is allowed
    assert.equal(
      validateSafeHttpUrl('http://localhost:3000/api', { fieldName: 'test' }).hostname,
      'localhost',
    );
    assert.equal(
      validateSafeHttpUrl('http://127.0.0.1:9000/mcp', { fieldName: 'test' }).hostname,
      '127.0.0.1',
    );
    assert.equal(
      validateSafeHttpUrl('http://[::1]:9000/mcp', { fieldName: 'test' }).hostname,
      '[::1]',
    );

    // Non-loopback http requires allowInsecureHttp
    assert.throws(
      () => validateSafeHttpUrl('http://community.example.com', { fieldName: 'communityUrl' }),
      (err: unknown) => err instanceof ConfigError && err.code === 'CONFIG_INVALID',
    );
    assert.equal(
      validateSafeHttpUrl('http://community.example.com', {
        fieldName: 'communityUrl',
        allowInsecureHttp: true,
      }).protocol,
      'http:',
    );

    // CLI --allow-insecure-http allows http BEVY_COMMUNITY_URL
    const cwd = await makeTempDir();
    const insecureCfg = await loadConfig(['--allow-insecure-http'], {
      cwd,
      env: { BEVY_COMMUNITY_URL: 'http://staging.example.com/' },
    });
    assert.equal(insecureCfg.allowInsecureHttp, true);
    assert.equal(insecureCfg.communityUrl, 'http://staging.example.com');

    // Rejects non-HTTP(S) schemes
    for (const badScheme of ['ftp://example.com', 'javascript:alert(1)', 'file:///etc/passwd']) {
      assert.throws(
        () => validateSafeHttpUrl(badScheme, { fieldName: 'test' }),
        (err: unknown) => err instanceof ConfigError && err.code === 'CONFIG_INVALID',
      );
    }

    // Rejects embedded credentials
    for (const credUrl of [
      'https://user:secret@example.com/api',
      'https://user@example.com/api',
      'https://:secret@example.com/api',
      'https://@example.com/api',
    ]) {
      assert.throws(
        () => validateSafeHttpUrl(credUrl, { fieldName: 'test' }),
        (err: unknown) => err instanceof ConfigError && err.code === 'CONFIG_INVALID',
      );
    }

    // Blocks link-local / cloud metadata IPs even with allowInsecureHttp: true
    for (const ssrfUrl of [
      'https://169.254.169.254/latest/meta-data/',
      'http://169.254.169.254/latest/meta-data/',
      'https://169.254.1.10/test',
      'https://[fe80::1]/test',
      'https://[febf::abcd]/test',
      'https://[::ffff:169.254.169.254]/test',
      'https://[::ffff:a9fe:a9fe]/test',
      'https://2852039166/latest/meta-data/',
    ]) {
      assert.throws(
        () =>
          validateSafeHttpUrl(ssrfUrl, {
            fieldName: 'communityUrl',
            allowInsecureHttp: true,
          }),
        (err: unknown) => err instanceof ConfigError && err.code === 'CONFIG_INVALID',
      );
    }

    // Supports auth error kind for discovery metadata validation
    assert.throws(
      () =>
        validateSafeHttpUrl('https://169.254.169.254/prm', {
          fieldName: 'resource_metadata',
          errorKind: 'auth',
        }),
      (err: unknown) => err instanceof McpAuthError && err.code === 'AUTH_DISCOVERY_FAILED',
    );
  });

  it('validates numeric bounds cleanly', async () => {
    const cwd = await makeTempDir();
    await assert.rejects(
      () => loadConfig({ cwd, env: { BEVY_REQUEST_TIMEOUT_MS: '500' } }),
      (err: unknown) => err instanceof ConfigError && err.code === 'CONFIG_INVALID',
    );
    await assert.rejects(
      () => loadConfig({ cwd, env: { BEVY_PUBLIC_MAX_PAGES: '501' } }),
      (err: unknown) => err instanceof ConfigError && err.code === 'CONFIG_INVALID',
    );
    await assert.rejects(
      () => loadConfig(['--port', '70000'], { cwd, env: {} }),
      (err: unknown) => err instanceof ConfigError && err.code === 'CONFIG_INVALID',
    );
    await assert.rejects(
      () => loadConfig(['--port', 'not-a-port'], { cwd, env: {} }),
      (err: unknown) => err instanceof ConfigError && err.code === 'CONFIG_INVALID',
    );
  });

  it('sanitizes config without leaking secrets or unexpected fields', () => {
    const rawConfig = {
      communityUrl: 'https://user:pass@community.example.com',
      mcpEndpoint: 'https://community.example.com/mcp/community/',
      oauthClientId: 'public-client-id',
      oauthScopes: ['read', 'write'],
      tokenStorePath: './.bevy-manager/tokens.json',
      requestTimeoutMs: 15000,
      publicMaxPages: 50,
      serverHost: '127.0.0.1',
      serverPort: 3847,
      allowInsecureHttp: false,
      accessToken: 'super-secret-token',
      clientSecret: 'super-secret',
    };

    const sanitized = sanitizeConfig(rawConfig);
    assert.equal(sanitized.communityUrl, 'https://community.example.com');
    assert.equal(sanitized.mcpEndpoint, 'https://community.example.com/mcp/community/');
    assert.equal(sanitized.oauthClientId, 'public-client-id');
    assert.deepEqual(sanitized.oauthScopes, ['read', 'write']);
    assert.equal('accessToken' in sanitized, false);
    assert.equal('clientSecret' in sanitized, false);
  });

  it('constructs all typed error subclasses with expected properties', () => {
    const errs = [
      new ConfigError('CONFIG_INVALID', 'bad config', { details: { key: 'port' } }),
      new PublicApiError('PUBLIC_API_HTTP_ERROR', 'http 500', {
        statusCode: 500,
        retryable: true,
      }),
      new McpAuthError('INSUFFICIENT_SCOPE', 'missing scope', { statusCode: 403 }),
      new McpTransportError('MCP_SESSION_INVALID', 'expired', { statusCode: 404 }),
      new ReportError('REPORT_FORMAT_INVALID', 'bad format'),
    ];

    for (const err of errs) {
      assert.ok(err instanceof BevyManagerError);
      assert.ok(err instanceof Error);
      assert.equal(typeof err.code, 'string');
    }
    assert.equal(errs[1]?.statusCode, 500);
    assert.equal(errs[1]?.retryable, true);
    assert.deepEqual(errs[0]?.details, { key: 'port' });
  });
});
