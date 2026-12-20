import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, rm, stat } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, it } from 'node:test';
import { loadConfig, type AppConfig } from '../src/config/config.js';
import { McpClient } from '../src/mcp/client.js';
import { discoverOAuthMetadata, resolveMcpEndpoint } from '../src/mcp/discovery.js';
import { ensureClientRegistration, generatePkcePair, OAuthClient } from '../src/mcp/oauth.js';
import {
  buildTokenStoreKey,
  FileTokenStore,
  MemoryTokenStore,
} from '../src/mcp/token-store.js';
import { OrganizerWorkflowService } from '../src/mcp/workflows.js';
import { McpAuthError, McpTransportError } from '../src/shared/errors.js';
import { MockMcpOAuthServer } from './mocks/mock-mcp-oauth-server.js';

const servers: MockMcpOAuthServer[] = [];
const tempDirs: string[] = [];

async function startMockServer(
  options?: ConstructorParameters<typeof MockMcpOAuthServer>[0],
): Promise<MockMcpOAuthServer> {
  const srv = new MockMcpOAuthServer(options);
  await srv.start();
  servers.push(srv);
  return srv;
}

async function makeTempDir(): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'bevy-mcp-test-'));
  tempDirs.push(dir);
  return dir;
}

async function makeTestConfig(
  srv: MockMcpOAuthServer,
  overrides: Partial<AppConfig> = {},
): Promise<AppConfig> {
  const base = await loadConfig({
    env: {
      BEVY_COMMUNITY_URL: srv.communityUrl,
    },
  });
  return {
    ...base,
    ...overrides,
  };
}

async function simulateBrowserAuthorizeRedirect(authorizationUrl: string): Promise<Response> {
  // Follow the /oauth/authorize 302 redirect to the loopback callback server
  const authRes = await fetch(authorizationUrl, { redirect: 'manual' });
  assert.equal(authRes.status, 302);
  const location = authRes.headers.get('location');
  assert.ok(location, 'Expected redirect Location from /oauth/authorize');
  return fetch(location, { redirect: 'manual' });
}

afterEach(async () => {
  while (servers.length > 0) {
    const srv = servers.pop();
    if (srv) {
      await srv.stop();
    }
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      await rm(dir, { recursive: true, force: true });
    }
  }
});

describe('MCP discovery & token store', () => {
  it('resolves MCP endpoint from explicit config, /agent-setup/prompt.md, or fallback', async () => {
    const srv = await startMockServer({
      mcpPath: '/custom/mcp/community/',
      agentSetupMarkdown: 'Connect via `https://other.example.com/mcp/community/` or `/mcp/community/`',
    });

    const explicitCfg = await makeTestConfig(srv, {
      mcpEndpoint: `${srv.baseUrl}/explicit/mcp/community`,
    });
    assert.equal(
      await resolveMcpEndpoint(explicitCfg),
      `${srv.baseUrl}/explicit/mcp/community`,
    );

    const canonicalCommunityCfg = await makeTestConfig(srv, {
      mcpEndpoint: `${srv.baseUrl}/mcp/community`,
    });
    assert.equal(
      await resolveMcpEndpoint(canonicalCommunityCfg),
      `${srv.baseUrl}/mcp/community/`,
    );

    // Relative /mcp/community/ in prompt.md ignores foreign origin URL
    const relativeCfg = await makeTestConfig(srv);
    assert.equal(
      await resolveMcpEndpoint(relativeCfg),
      `${srv.baseUrl}/mcp/community/`,
    );

    // Non-fatal fallback on 404 agent-setup
    const srv404 = await startMockServer({ agentSetupStatus: 404 });
    const fallbackCfg = await makeTestConfig(srv404);
    assert.equal(
      await resolveMcpEndpoint(fallbackCfg),
      `${srv404.baseUrl}/mcp/community/`,
    );
  });

  it('discovers RFC 9728 PRM (path-inserted, root fallback, WWW-Authenticate) and RFC 8414 / OIDC AS metadata', async () => {
    const srvPath = await startMockServer({ prmMode: 'path-inserted' });
    const meta1 = await discoverOAuthMetadata(srvPath.mcpEndpoint);
    assert.equal(meta1.resource, srvPath.mcpEndpoint);
    assert.ok(meta1.resourceMetadataUrl.includes('/.well-known/oauth-protected-resource/mcp/community/'));
    assert.equal(meta1.authorizationEndpoint, `${srvPath.baseUrl}/oauth/authorize`);
    assert.equal(meta1.tokenEndpoint, `${srvPath.baseUrl}/oauth/token`);
    assert.equal(meta1.registrationEndpoint, `${srvPath.baseUrl}/oauth/register`);

    // Root fallback + OIDC fallback + issuer path
    const srvFallback = await startMockServer({
      prmMode: 'root-only',
      asDiscoveryMode: 'oidc-fallback',
      issuerPath: '/auth/tenant1',
    });
    const meta2 = await discoverOAuthMetadata(srvFallback.mcpEndpoint);
    assert.equal(meta2.resourceMetadataUrl, `${srvFallback.baseUrl}/.well-known/oauth-protected-resource`);
    assert.equal(meta2.issuer, `${srvFallback.baseUrl}/auth/tenant1`);

    // WWW-Authenticate resource_metadata extraction & SSRF check
    const wwwHeader = `Bearer resource_metadata="${srvPath.baseUrl}/.well-known/oauth-protected-resource"`;
    const meta3 = await discoverOAuthMetadata(srvPath.mcpEndpoint, wwwHeader);
    assert.equal(meta3.resourceMetadataUrl, `${srvPath.baseUrl}/.well-known/oauth-protected-resource`);

    await assert.rejects(
      () =>
        discoverOAuthMetadata(
          srvPath.mcpEndpoint,
          'Bearer resource_metadata="https://169.254.169.254/prm"',
        ),
      (err: unknown) => err instanceof McpAuthError && err.code === 'AUTH_DISCOVERY_FAILED',
    );

    // RFC 8707 resource mismatch rejection
    const srvMismatch = await startMockServer({
      prmResourceOverride: 'https://different-resource.example.com/mcp/community/',
    });
    await assert.rejects(
      () => discoverOAuthMetadata(srvMismatch.mcpEndpoint),
      (err: unknown) => err instanceof McpAuthError && err.code === 'AUTH_DISCOVERY_FAILED',
    );

    // Path-appended PRM (<endpoint>/.well-known/oauth-protected-resource/) and slashless resource preservation
    const mockFetch: typeof fetch = async (input) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url === 'https://gdg.example.test/.well-known/oauth-protected-resource/mcp/community/') {
        return new Response('Not found', { status: 404 });
      }
      if (url === 'https://gdg.example.test/mcp/community/.well-known/oauth-protected-resource/') {
        return new Response(
          JSON.stringify({
            resource: 'https://gdg.example.test/mcp/community',
            authorization_servers: ['https://gdg.example.test'],
            scopes_supported: ['chapter:read', 'event:read'],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      if (url === 'https://gdg.example.test/.well-known/oauth-authorization-server') {
        return new Response(
          JSON.stringify({
            issuer: 'https://gdg.example.test',
            authorization_endpoint: 'https://gdg.example.test/o/authorize/',
            token_endpoint: 'https://gdg.example.test/o/token/',
            registration_endpoint: 'https://gdg.example.test/o/register/',
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      return new Response('Not found', { status: 404 });
    };

    const metaLiveShape = await discoverOAuthMetadata(
      'https://gdg.example.test/mcp/community/',
      undefined,
      mockFetch,
    );
    assert.equal(
      metaLiveShape.resourceMetadataUrl,
      'https://gdg.example.test/mcp/community/.well-known/oauth-protected-resource/',
    );
    assert.equal(metaLiveShape.resource, 'https://gdg.example.test/mcp/community');
    assert.equal(metaLiveShape.authorizationEndpoint, 'https://gdg.example.test/o/authorize/');
  });

  it('builds deterministic composite keys and persists tokens atomically with FileTokenStore', async () => {
    const keyA = buildTokenStoreKey({
      communityUrl: 'https://community.example.com/',
      mcpEndpoint: 'https://community.example.com/mcp/community',
      oauthScopes: ['write', 'read', 'read'],
    });
    const keyB = buildTokenStoreKey({
      communityUrl: 'https://community.example.com',
      mcpEndpoint: 'https://community.example.com/mcp/community/',
      oauthScopes: ['read', 'write'],
    });
    const keyDiffClient = buildTokenStoreKey({
      communityUrl: 'https://community.example.com',
      mcpEndpoint: 'https://community.example.com/mcp/community/',
      oauthClientId: 'custom-client',
      oauthScopes: ['read', 'write'],
    });
    const keyDiffScope = buildTokenStoreKey({
      communityUrl: 'https://community.example.com',
      mcpEndpoint: 'https://community.example.com/mcp/community/',
      oauthScopes: ['read'],
    });

    assert.equal(keyA, keyB);
    assert.notEqual(keyA, keyDiffClient);
    assert.notEqual(keyA, keyDiffScope);

    const dir = await makeTempDir();
    const storePath = path.join(dir, 'nested', 'tokens.json');
    const fileStore = new FileTokenStore(storePath);
    await fileStore.set(keyA, {
      communityUrl: 'https://community.example.com',
      mcpEndpoint: 'https://community.example.com/mcp/community/',
      issuer: 'https://community.example.com',
      clientId: 'dcr_123',
      accessToken: 'secret-atk',
      refreshToken: 'secret-rtk',
      tokenType: 'Bearer',
      scope: 'read write',
    });

    const reloaded = new FileTokenStore(storePath);
    const loaded = await reloaded.get(keyA);
    assert.equal(loaded?.accessToken, 'secret-atk');
    assert.equal(loaded?.refreshToken, 'secret-rtk');

    if (process.platform !== 'win32') {
      const info = await stat(storePath);
      assert.equal(info.mode & 0o777, 0o600);
    }

    await reloaded.delete(keyA);
    assert.equal(await reloaded.get(keyA), null);
  });
});

describe('OAuth 2.1 PKCE, DCR & single-flight refresh', () => {
  it('generates valid S256 PKCE pairs and completes interactive loopback login with DCR', async () => {
    const pkce = generatePkcePair();
    assert.equal(pkce.method, 'S256');
    assert.equal(
      createHash('sha256').update(pkce.codeVerifier).digest('base64url'),
      pkce.codeChallenge,
    );

    const srv = await startMockServer();
    const config = await makeTestConfig(srv);
    const store = new MemoryTokenStore();
    const oauth = new OAuthClient({ config, tokenStore: store });

    const login = await oauth.runInteractiveLoopbackLogin();
    const authUrl = new URL(login.authorizationUrl);
    assert.equal(authUrl.searchParams.get('response_type'), 'code');
    assert.equal(authUrl.searchParams.get('code_challenge_method'), 'S256');
    assert.equal(authUrl.searchParams.get('resource'), srv.mcpEndpoint);

    const [callbackRes, tokenRecord] = await Promise.all([
      simulateBrowserAuthorizeRedirect(login.authorizationUrl),
      login.waitForCompletion(),
    ]);
    assert.equal(callbackRes.status, 200);
    assert.ok(tokenRecord.accessToken.startsWith('atk_'));
    assert.ok(tokenRecord.refreshToken?.startsWith('rtk_'));
    assert.equal(srv.dcrClients.get(tokenRecord.clientId)?.authMethod, 'none');

    const stored = await oauth.getStoredToken();
    assert.equal(stored?.accessToken, tokenRecord.accessToken);

    // DCR client_name must avoid reserved brand terms and surface error_description on 400
    let seenClientName = '';
    const dcrMockFetch: typeof fetch = async (_input, init) => {
      const parsedBody = JSON.parse(String(init?.body ?? '{}')) as { client_name?: string };
      seenClientName = parsedBody.client_name ?? '';
      return new Response(
        JSON.stringify({
          error: 'invalid_client_metadata',
          error_description: 'redirect_uris rejected',
        }),
        { status: 400, headers: { 'content-type': 'application/json' } },
      );
    };
    const meta = await oauth.discover();
    await assert.rejects(
      () =>
        ensureClientRegistration(
          meta,
          config,
          'http://127.0.0.1:3847/api/auth/callback',
          dcrMockFetch,
        ),
      (err: unknown) =>
        err instanceof McpAuthError &&
        err.code === 'AUTH_DISCOVERY_FAILED' &&
        err.message.includes('HTTP 400: redirect_uris rejected'),
    );
    assert.ok(seenClientName.length > 0);
    assert.ok(!/bevy/i.test(seenClientName));
  });

  it('handles access_denied and state mismatch in loopback and two-step web PKCE flows', async () => {
    const srv = await startMockServer();
    srv.authorizeBehavior = 'access_denied';
    const config = await makeTestConfig(srv, { oauthClientId: 'web-client' });
    const store = new MemoryTokenStore();
    const oauth = new OAuthClient({ config, tokenStore: store });

    const login = await oauth.runInteractiveLoopbackLogin();
    const [, completionResult] = await Promise.all([
      simulateBrowserAuthorizeRedirect(login.authorizationUrl),
      login.waitForCompletion().then(
        () => ({ ok: true as const }),
        (err: unknown) => ({ ok: false as const, err }),
      ),
    ]);
    assert.equal(completionResult.ok, false);
    assert.ok(completionResult.err instanceof McpAuthError);
    assert.equal(completionResult.err.code, 'AUTH_DENIED');

    // Two-step Web PKCE flow
    srv.authorizeBehavior = 'consent';
    const webStart = await oauth.startWebAuth({
      redirectUri: 'http://127.0.0.1:3847/api/auth/callback',
    });

    // State mismatch rejected
    await assert.rejects(
      () =>
        oauth.completeWebAuth(webStart.pendingAuth, {
          code: 'anything',
          state: 'wrong-state',
        }),
      (err: unknown) => err instanceof McpAuthError && err.code === 'AUTH_STATE_MISMATCH',
    );

    // Valid web callback completes & stores token
    const authRes = await fetch(webStart.authorizationUrl, { redirect: 'manual' });
    const redirected = new URL(authRes.headers.get('location')!);
    const webToken = await oauth.completeWebAuth(webStart.pendingAuth, {
      code: redirected.searchParams.get('code') ?? undefined,
      state: redirected.searchParams.get('state') ?? undefined,
    });
    assert.equal(webToken.clientId, 'web-client');
    assert.equal((await oauth.getStoredToken())?.accessToken, webToken.accessToken);
  });

  it('deduplicates concurrent refreshes via single-flight lock under single-use refresh tokens', async () => {
    const srv = await startMockServer({ singleUseRefreshTokens: true });
    const config = await makeTestConfig(srv, { oauthClientId: 'single-flight-client' });
    const store = new MemoryTokenStore();
    const oauth = new OAuthClient({ config, tokenStore: store });
    const client = new McpClient({ config, oauthClient: oauth });

    // Seed an expired access token paired with a valid single-use refresh token
    const expiredPair = srv.issueTokenPair({
      clientId: 'single-flight-client',
      expiresInSeconds: -10,
    });
    const storeKey = await oauth.getCompositeStoreKey();
    await store.set(storeKey, {
      communityUrl: srv.communityUrl,
      mcpEndpoint: srv.mcpEndpoint,
      issuer: srv.issuer,
      clientId: 'single-flight-client',
      accessToken: expiredPair.accessToken,
      refreshToken: expiredPair.refreshToken,
      tokenType: 'Bearer',
      expiresAt: Date.now() + 60_000, // client thinks token is still fresh until server returns 401
    });

    await client.initialize();
    assert.equal(srv.tokenRefreshCount, 1);

    // Concurrent McpClient tool calls hitting 401 simultaneously trigger exactly 1 refresh
    const secondExpiredPair = srv.issueTokenPair({
      clientId: 'single-flight-client',
      expiresInSeconds: -10,
    });
    await store.set(storeKey, {
      communityUrl: srv.communityUrl,
      mcpEndpoint: srv.mcpEndpoint,
      issuer: srv.issuer,
      clientId: 'single-flight-client',
      accessToken: secondExpiredPair.accessToken,
      refreshToken: secondExpiredPair.refreshToken,
      tokenType: 'Bearer',
      expiresAt: Date.now() + 60_000,
    });

    const [chRes, modRes] = await Promise.all([
      client.callTool('get_chapter_info', { chapterId: 42 }),
      client.callTool('list_moderation_queue', { chapterId: 42 }),
    ]);
    assert.equal(chRes.isError ?? false, false);
    assert.equal(modRes.isError ?? false, false);
    assert.equal(srv.tokenRefreshCount, 2);

    // Direct concurrent refreshAccessToken calls also deduplicate via single-flight lock
    const results = await Promise.all([
      oauth.refreshAccessToken(),
      oauth.refreshAccessToken(),
      oauth.refreshAccessToken(),
      oauth.refreshAccessToken(),
      oauth.refreshAccessToken(),
    ]);
    assert.equal(srv.tokenRefreshCount, 3);
    const uniqueTokens = new Set(results.map((r) => r.accessToken));
    assert.equal(uniqueTokens.size, 1);
    await client.close();
  });

  it('preserves stored refresh tokens on transient 503 refresh failures', async () => {
    const srv = await startMockServer();
    const config = await makeTestConfig(srv, { oauthClientId: 'transient-client' });
    const store = new MemoryTokenStore();
    const failingFetch: typeof fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes('/token')) {
        return new Response(JSON.stringify({ error: 'temporarily_unavailable' }), {
          status: 503,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return fetch(input, init);
    };
    const oauth = new OAuthClient({ config, tokenStore: store, fetchImpl: failingFetch });
    const storeKey = await oauth.getCompositeStoreKey();
    await store.set(storeKey, {
      communityUrl: srv.communityUrl,
      mcpEndpoint: srv.mcpEndpoint,
      issuer: srv.issuer,
      clientId: 'transient-client',
      accessToken: 'old-atk',
      refreshToken: 'precious-rtk',
      tokenType: 'Bearer',
    });

    await assert.rejects(
      () => oauth.refreshAccessToken(),
      (err: unknown) => err instanceof McpAuthError && err.code === 'AUTH_DISCOVERY_FAILED' && err.retryable === true,
    );
    const preserved = await store.get(storeKey);
    assert.equal(preserved?.refreshToken, 'precious-rtk');
  });
});

describe('Streamable HTTP McpClient protocol & error handling', () => {
  it('supports SSE responses, same-origin redirects, cross-origin redirect rejection, 404 session re-init, and DELETE close', async () => {
    const srv = await startMockServer({ responseMode: 'sse' });
    const config = await makeTestConfig(srv, { oauthClientId: 'mcp-client-1' });
    const store = new MemoryTokenStore();
    const oauth = new OAuthClient({ config, tokenStore: store });
    const pair = srv.issueTokenPair({ clientId: 'mcp-client-1' });
    await store.set(await oauth.getCompositeStoreKey(), {
      communityUrl: srv.communityUrl,
      mcpEndpoint: srv.mcpEndpoint,
      issuer: srv.issuer,
      clientId: 'mcp-client-1',
      accessToken: pair.accessToken,
      refreshToken: pair.refreshToken,
      tokenType: 'Bearer',
    });

    const client = new McpClient({ config, oauthClient: oauth });

    // Same-origin 307 redirect during initialize over SSE
    srv.nextPostRedirect = 'same-origin-307';
    await client.initialize();
    assert.ok(client.getSessionId());
    assert.equal(srv.sessionInitCount, 1);

    // Same-origin 308 redirect during tools/list over SSE
    srv.nextPostRedirect = 'same-origin-308';
    const tools = await client.listTools();
    assert.ok(tools.length >= 10);

    // 404 session expiration triggers exactly one automatic re-initialize + retry
    srv.forceNextSession404 = true;
    const toolsAfterReinit = await client.listTools();
    assert.ok(toolsAfterReinit.length >= 10);
    assert.equal(srv.sessionInitCount, 2);

    // Persistent 404 fails cleanly with MCP_SESSION_INVALID
    srv.forcePersistentSession404 = true;
    await assert.rejects(
      () => client.listTools(),
      (err: unknown) =>
        err instanceof McpTransportError &&
        err.code === 'MCP_SESSION_INVALID' &&
        err.statusCode === 404,
    );
    srv.forcePersistentSession404 = false;

    // Re-initialize an active session, then verify cross-origin redirect rejection & DELETE close
    await client.initialize();
    assert.ok(client.getSessionId());

    // Cross-origin redirect fails cleanly with MCP_HTTP_ERROR
    srv.nextPostRedirect = 'cross-origin-307';
    await assert.rejects(
      () => client.listTools(),
      (err: unknown) => err instanceof McpTransportError && err.code === 'MCP_HTTP_ERROR',
    );

    await client.close();
    assert.equal(srv.deleteSessionCount, 1);
  });

  it('enforces 401 insufficient_scope, 403 AUTH_DENIED, unauthenticated AUTH_REQUIRED, and tool denial errors', async () => {
    const srv = await startMockServer();
    const config = await makeTestConfig(srv, { oauthClientId: 'auth-test' });
    const store = new MemoryTokenStore();
    const oauth = new OAuthClient({ config, tokenStore: store });
    const client = new McpClient({ config, oauthClient: oauth });

    // 1. Unauthenticated client -> AUTH_REQUIRED
    await assert.rejects(
      () => client.listTools(),
      (err: unknown) => err instanceof McpAuthError && err.code === 'AUTH_REQUIRED',
    );

    // Store valid token
    const pair = srv.issueTokenPair({
      clientId: 'auth-test',
      scope: 'organizer:read',
    });
    await store.set(await oauth.getCompositeStoreKey(), {
      communityUrl: srv.communityUrl,
      mcpEndpoint: srv.mcpEndpoint,
      issuer: srv.issuer,
      clientId: 'auth-test',
      accessToken: pair.accessToken,
      refreshToken: pair.refreshToken,
      tokenType: 'Bearer',
      scope: 'organizer:read',
    });

    await client.initialize();

    // 2. 401 with insufficient_scope does NOT attempt refresh
    const beforeRefreshCount = srv.tokenRefreshCount;
    srv.forceNextPost401 = 'insufficient_scope';
    await assert.rejects(
      () => client.listTools(),
      (err: unknown) => err instanceof McpAuthError && err.code === 'INSUFFICIENT_SCOPE',
    );
    assert.equal(srv.tokenRefreshCount, beforeRefreshCount);

    // 3. 403 -> AUTH_DENIED, and 403 with insufficient_scope -> INSUFFICIENT_SCOPE
    srv.forceNextPost403 = 'denied';
    await assert.rejects(
      () => client.listTools(),
      (err: unknown) => err instanceof McpAuthError && err.code === 'AUTH_DENIED',
    );

    srv.forceNextPost403 = 'insufficient_scope';
    await assert.rejects(
      () => client.listTools(),
      (err: unknown) => err instanceof McpAuthError && err.code === 'INSUFFICIENT_SCOPE',
    );

    // 4. Non-permission tool failure ({ isError: true }) -> MCP_TOOL_FAILED
    await assert.rejects(
      () => client.callTool('get_chapter_info', { chapterId: 'does-not-exist' }),
      (err: unknown) => err instanceof McpTransportError && err.code === 'MCP_TOOL_FAILED',
    );

    // 5. Write workflow with read-only token fails cleanly via tool permission check
    const workflows = new OrganizerWorkflowService(client);
    await assert.rejects(
      () =>
        workflows.draftChapterEvent({
          chapterId: 42,
          title: 'Unauthorized Draft',
          startDate: '2026-07-01T18:00:00Z',
        }),
      (err: unknown) =>
        err instanceof McpAuthError &&
        (err.code === 'AUTH_DENIED' || err.code === 'INSUFFICIENT_SCOPE'),
    );

    // 6. 401 when refresh token is invalid -> AUTH_REQUIRED
    await store.set(await oauth.getCompositeStoreKey(), {
      communityUrl: srv.communityUrl,
      mcpEndpoint: srv.mcpEndpoint,
      issuer: srv.issuer,
      clientId: 'auth-test',
      accessToken: 'invalid-atk',
      refreshToken: 'invalid-rtk',
      tokenType: 'Bearer',
    });
    await assert.rejects(
      () => client.listTools(),
      (err: unknown) => err instanceof McpAuthError && err.code === 'AUTH_REQUIRED',
    );

    await client.close();
  });
});

describe('OrganizerWorkflowService end-to-end workflows', () => {
  it('executes all 7 organizer workflows end-to-end and uses local transcript summary fallback', async () => {
    const srv = await startMockServer();
    const config = await makeTestConfig(srv);
    const store = new MemoryTokenStore();
    const oauth = new OAuthClient({ config, tokenStore: store });

    // Authenticate via full OAuth 2.1 + PKCE + DCR flow
    const login = await oauth.runInteractiveLoopbackLogin();
    await Promise.all([
      simulateBrowserAuthorizeRedirect(login.authorizationUrl),
      login.waitForCompletion(),
    ]);

    const client = new McpClient({ config, oauthClient: oauth });
    const workflows = new OrganizerWorkflowService(client);

    // 1. Draft chapter event
    const draft = await workflows.draftChapterEvent({
      chapterId: 42,
      title: 'Autumn Builders Meetup',
      startDate: '2026-10-10T17:30:00Z',
      isVirtual: true,
      eventType: 'Virtual',
    });
    assert.equal(draft.status, 'Draft');
    assert.equal(draft.title, 'Autumn Builders Meetup');

    // 2. Look up chapter events (includes draft, strips non-allowlisted raw fields)
    const events = await workflows.lookupChapterEvents({ chapterId: 42 });
    assert.ok(events.some((e) => e.id === draft.id && e.status === 'Draft'));
    for (const ev of events) {
      assert.equal('internalOrganizerSecretNote' in ev, false);
    }

    // 3. Check in attendees & attendance summary (strictly strips attendee PII)
    const checkin = await workflows.checkInAttendee({
      eventId: 101,
      attendeeId: 'att-2',
      checkedIn: true,
    });
    assert.equal(checkin.checkedIn, true);
    assert.equal(checkin.checkedInCount, 2);
    assert.equal(checkin.registeredCount, 3);

    const summary = await workflows.getEventAttendanceSummary(101);
    assert.deepEqual(summary, {
      eventId: 101,
      registeredCount: 3,
      checkedInCount: 2,
      checkInRatePct: 66.7,
    });
    assert.equal('attendees' in summary, false);

    // Undo check-in
    const undo = await workflows.checkInAttendee({
      eventId: 101,
      registrationId: 'reg-2',
      checkedIn: false,
    });
    assert.equal(undo.checkedIn, false);
    assert.equal(undo.checkedInCount, 1);

    // 4. Review moderation queue & resolve item
    const queue = await workflows.reviewModerationQueue({ chapterId: 42, status: 'pending' });
    assert.equal(queue.pendingCount, 2);
    assert.equal(queue.items.length, 2);

    const resolved = await workflows.reviewModerationQueue({
      chapterId: 42,
      itemId: 'mod-1',
      decision: 'approve',
      note: 'Verified sponsor link',
    });
    assert.equal(resolved.pendingCount, 1);
    assert.equal(resolved.resolvedItem?.status, 'approved');

    // 5. Manage chapter info (read & update)
    const chapter = await workflows.getChapterInfo(42);
    assert.equal(chapter.title, 'Seattle Cloud Organizers');
    const updatedChapter = await workflows.updateChapterInfo({
      chapterId: 42,
      city: 'Bellevue',
      timezone: 'America/Los_Angeles',
    });
    assert.equal(updatedChapter.city, 'Bellevue');

    // 6. Search community content
    const searchRes = await workflows.searchCommunityContent({
      query: 'Summit',
      chapterId: 42,
    });
    assert.equal(searchRes.totalCount, 2);
    assert.ok(searchRes.items.every((item) => item.title.toLowerCase().includes('summit')));

    // 7a. Virtual event transcripts via MCP summarizer
    const transcripts = await workflows.listEventTranscripts(101);
    assert.equal(transcripts.length, 1);
    assert.equal(transcripts[0]?.id, 'tr-101');

    const mcpSummary = await workflows.summarizeEventTranscript({
      eventId: 101,
      transcriptId: 'tr-101',
    });
    assert.equal(mcpSummary.source, 'mcp-summarizer');
    assert.ok(mcpSummary.speakers.includes('Maya Chen'));

    // Phase 1-3: get_my_chapters, update_event, get_event_recordings, analytics dashboards, moderation counts & callToolByName
    const myChapters = await workflows.getMyChapters();
    assert.equal(myChapters.length, 1);
    assert.equal(myChapters[0]?.id, 42);
    assert.equal(myChapters[0]?.role, 'Lead Organizer');
    assert.equal(myChapters[0]?.isLead, true);
    assert.ok(!JSON.stringify(myChapters).includes('MUST_BE_STRIPPED'));

    const updatedEvent = await workflows.updateChapterEvent({
      eventId: draft.id,
      title: 'Autumn Builders Meetup v2',
      allowsCohosting: true,
    });
    assert.equal(updatedEvent.title, 'Autumn Builders Meetup v2');
    assert.equal(updatedEvent.allowsCohosting, true);

    const recordings = await workflows.getEventRecordings(101);
    assert.equal(recordings.length, 1);
    assert.equal(recordings[0]?.id, 'rec-1');

    const dashboards = await workflows.listAnalyticsDashboards(42);
    assert.equal(dashboards.length, 1);
    assert.equal(dashboards[0]?.slug, 'event-overview');

    const dashboardData = await workflows.getAnalyticsDashboard('event-overview');
    assert.equal(dashboardData.rows.length, 2);
    assert.deepEqual(dashboardData.columns, ['metric', 'value']);

    const modCounts = await workflows.getModerationCounts();
    assert.deepEqual(modCounts, { flagged: 1, pending: 2, deletionRequests: 0, total: 3 });

    assert.equal(queue.counts?.total, 3);

    const directCall = await workflows.callToolByName('get_forum_moderation_counts', {});
    assert.equal(directCall.isError ?? false, false);

    await assert.rejects(
      () => workflows.callToolByName('nonexistent_tool', {}),
      (err: unknown) => err instanceof McpTransportError && err.code === 'MCP_TOOL_NOT_FOUND',
    );

    // 7b. Deterministic local structured summary fallback when MCP only exposes get_event_transcript
    srv.setExposedTools([
      'list_event_transcripts',
      'get_event_transcript',
    ]);
    // Force workflow service to refresh tool list
    await workflows.listTools(true);

    const fallbackSummary = await workflows.summarizeEventTranscript({
      eventId: 101,
      transcriptId: 'tr-101',
    });
    assert.equal(fallbackSummary.source, 'local-fallback');
    assert.deepEqual(fallbackSummary.speakers, ['Maya Chen', 'Jordan Patel', 'Priya Nair']);
    assert.ok(fallbackSummary.keyTakeaways.length >= 2);
    assert.ok(fallbackSummary.actionItems.length >= 2);
    assert.ok(fallbackSummary.summary.includes('Maya Chen'));

    await client.close();
  });
});
