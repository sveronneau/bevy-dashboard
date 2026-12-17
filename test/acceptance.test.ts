import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, it } from 'node:test';
import { promisify } from 'node:util';
import {
  BevyPublicClient,
  buildChapterReport,
  buildEventReport,
  buildTokenStoreKey,
  createWebServer,
  CSV_REPORT_HEADERS,
  formatChapterReport,
  formatEventReport,
  loadConfig,
  MemoryTokenStore,
  runCli,
  type AppConfig,
  type ChapterEventsReport,
  type CliDependencies,
  type EventReport,
  type EventSnapshot,
  type WebServerHandle,
} from '../src/index.js';
import { MockBevyPublicServer } from './mocks/mock-bevy-public-server.js';
import { MockMcpOAuthServer } from './mocks/mock-mcp-oauth-server.js';

const execFileAsync = promisify(execFile);
const CLI_DIST_PATH = path.resolve(process.cwd(), 'dist', 'src', 'cli', 'index.js');

const publicServers: MockBevyPublicServer[] = [];
const mcpServers: MockMcpOAuthServer[] = [];
const webServers: WebServerHandle[] = [];
const tempDirs: string[] = [];

afterEach(async () => {
  while (webServers.length > 0) {
    await webServers.pop()!.stop();
  }
  while (publicServers.length > 0) {
    await publicServers.pop()!.close();
  }
  while (mcpServers.length > 0) {
    await mcpServers.pop()!.stop();
  }
  while (tempDirs.length > 0) {
    await rm(tempDirs.pop()!, { recursive: true, force: true });
  }
});

async function startPublicServer(
  options?: ConstructorParameters<typeof MockBevyPublicServer>[0],
): Promise<MockBevyPublicServer> {
  const srv = new MockBevyPublicServer(options);
  await srv.start();
  publicServers.push(srv);
  return srv;
}

async function startMcpServer(
  options?: ConstructorParameters<typeof MockMcpOAuthServer>[0],
): Promise<MockMcpOAuthServer> {
  const srv = new MockMcpOAuthServer(options);
  await srv.start();
  mcpServers.push(srv);
  return srv;
}

async function startWebServer(
  config: AppConfig,
  deps?: Parameters<typeof createWebServer>[1],
): Promise<{ handle: WebServerHandle; baseUrl: string }> {
  const handle = createWebServer(config, deps);
  await handle.start();
  webServers.push(handle);
  return {
    handle,
    baseUrl: `http://127.0.0.1:${handle.getPort()}`,
  };
}

async function makeTempDir(): Promise<string> {
  const dir = await mkdtemp(path.join(tmpdir(), 'bevy-acceptance-'));
  tempDirs.push(dir);
  return dir;
}

async function invokeCliInProcess(
  argv: string[],
  deps: Omit<CliDependencies, 'io'> = {},
): Promise<{ code: number; stdout: string; stderr: string }> {
  let stdout = '';
  let stderr = '';
  const code = await runCli(argv, {
    ...deps,
    env: deps.env ?? {},
    io: {
      stdout: (chunk) => {
        stdout += chunk;
      },
      stderr: (chunk) => {
        stderr += chunk;
      },
    },
  });
  return { code, stdout, stderr };
}

async function runCliSubprocess(
  argv: string[],
  options: { env?: Record<string, string | undefined>; cwd?: string } = {},
): Promise<{ code: number; stdout: string; stderr: string }> {
  const cleanEnv: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (v !== undefined && !k.startsWith('BEVY_')) {
      cleanEnv[k] = v;
    }
  }
  if (options.env) {
    for (const [k, v] of Object.entries(options.env)) {
      if (v === undefined) {
        delete cleanEnv[k];
      } else {
        cleanEnv[k] = v;
      }
    }
  }

  try {
    const res = await execFileAsync(process.execPath, [CLI_DIST_PATH, ...argv], {
      cwd: options.cwd ?? process.cwd(),
      env: cleanEnv,
    });
    return { code: 0, stdout: res.stdout, stderr: res.stderr };
  } catch (err) {
    const execErr = err as { code?: number; stdout?: string; stderr?: string };
    return {
      code: typeof execErr.code === 'number' ? execErr.code : 1,
      stdout: execErr.stdout ?? '',
      stderr: execErr.stderr ?? '',
    };
  }
}

async function performWebOAuthLogin(
  webBaseUrl: string,
  scopes?: string[],
): Promise<{ status: number; bodyText: string }> {
  const loginRes = await fetch(`${webBaseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(scopes ? { scopes } : {}),
  });
  assert.equal(loginRes.status, 200);
  const setCookie = loginRes.headers.get('set-cookie') ?? '';
  const cookiePair = setCookie.split(';')[0] ?? '';
  assert.ok(cookiePair.startsWith('bevy_oauth_bind='));

  const { authorizationUrl } = (await loginRes.json()) as {
    authorizationUrl: string;
    state: string;
  };
  const authUrlObj = new URL(authorizationUrl);
  assert.equal(authUrlObj.searchParams.get('code_challenge_method'), 'S256');
  assert.ok(authUrlObj.searchParams.get('code_challenge'));

  const authzRes = await fetch(authorizationUrl, { redirect: 'manual' });
  assert.equal(authzRes.status, 302);
  const callbackLocation = authzRes.headers.get('location');
  assert.ok(callbackLocation);

  const cbRes = await fetch(callbackLocation, {
    headers: { Cookie: cookiePair },
  });
  return {
    status: cbRes.status,
    bodyText: await cbRes.text(),
  };
}

function assertNoSecretLeak(text: string, contextLabel: string): void {
  assert.ok(!text.includes('atk_'), `${contextLabel} leaked access token`);
  assert.ok(!text.includes('rtk_'), `${contextLabel} leaked refresh token`);
  assert.ok(!text.includes('code_verifier'), `${contextLabel} leaked PKCE code_verifier`);
  assert.ok(!/Bearer\s+atk_/i.test(text), `${contextLabel} leaked Bearer token`);
}

function assertNoPiiLeak(text: string, contextLabel: string): void {
  const forbiddenPatterns = [
    'chapter-private@example.com',
    'ada-pii@example.com',
    'ada-speaker@example.com',
    'ada-hidden@example.com',
    'alan-private@example.com',
    'attendee@example.com',
    'buyer@example.com',
    'organizer-leak@example.com',
    'cohost-pii@example.com',
    'secret@example.com',
    'SECRET-TICKET-1',
    '999 Private Ave',
    '123 Main St',
    '+1-415-555-0101',
    '+1-555-0199',
    '+1-555-8888',
    '+1-555-7777',
    '+1-555-9999',
    'MUST_BE_STRIPPED_BY_ALLOWLIST',
  ];
  for (const needle of forbiddenPatterns) {
    assert.ok(!text.includes(needle), `${contextLabel} leaked forbidden field/PII: ${needle}`);
  }
}

function parseCsvRow(line: string): string[] {
  const cells: string[] = [];
  let current = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i]!;
    if (inQuotes) {
      if (ch === '"') {
        if (line[i + 1] === '"') {
          current += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        current += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      cells.push(current);
      current = '';
    } else {
      current += ch;
    }
  }
  cells.push(current);
  return cells;
}

describe('Acceptance: Community Assistant MCP Workflows & OAuth 2.1', () => {
  it('completes OAuth 2.1 + PKCE sign-in with DCR and executes all 7 organizer workflows via Web API', async () => {
    const mcpSrv = await startMcpServer();
    const tokenStore = new MemoryTokenStore();
    const config = await loadConfig({
      env: {
        BEVY_COMMUNITY_URL: mcpSrv.communityUrl,
      },
    });
    config.serverPort = 0;

    const { baseUrl } = await startWebServer(config, { tokenStore });

    // Full two-step OAuth 2.1 + PKCE + DCR sign-in via Web API
    const loginResult = await performWebOAuthLogin(baseUrl);
    assert.equal(loginResult.status, 200);
    assert.match(loginResult.bodyText, /Authorization Complete/);
    assert.equal(mcpSrv.dcrClients.size, 1);

    // Health reflects authenticated: true without exposing tokens
    const healthRes = await fetch(`${baseUrl}/api/health`);
    assert.equal(healthRes.status, 200);
    const healthText = await healthRes.text();
    assertNoSecretLeak(healthText, '/api/health');
    const healthJson = JSON.parse(healthText) as { authenticated: boolean; configured: boolean };
    assert.equal(healthJson.configured, true);
    assert.equal(healthJson.authenticated, true);

    // Tools list
    const toolsRes = await fetch(`${baseUrl}/api/mcp/tools`);
    assert.equal(toolsRes.status, 200);
    const toolsJson = (await toolsRes.json()) as { tools: Array<{ name: string }> };
    assert.ok(toolsJson.tools.some((t) => t.name === 'draft_chapter_event'));

    const postWorkflow = (workflow: string, body: Record<string, unknown>) =>
      fetch(`${baseUrl}/api/mcp/workflows/${workflow}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });

    // 1. Draft chapter event
    const draftRes = await postWorkflow('draft-event', {
      chapterId: 42,
      title: 'Acceptance Draft Workshop',
      startDate: '2026-12-20T18:00:00Z',
      isVirtual: true,
    });
    assert.equal(draftRes.status, 200);
    const draftJson = (await draftRes.json()) as { id: number | string; status: string; title: string };
    assert.equal(draftJson.status, 'Draft');
    assert.equal(draftJson.title, 'Acceptance Draft Workshop');

    // 2. Look up chapter events (includes draft, strips internal notes)
    const lookupRes = await postWorkflow('lookup-events', {
      chapterId: 42,
      status: 'Draft',
      query: 'Acceptance Draft',
    });
    assert.equal(lookupRes.status, 200);
    const lookupText = await lookupRes.text();
    assertNoPiiLeak(lookupText, 'POST /api/mcp/workflows/lookup-events');
    const lookupJson = JSON.parse(lookupText) as { events: Array<{ title: string; status?: string }> };
    assert.equal(lookupJson.events.length, 1);
    assert.equal(lookupJson.events[0]?.title, 'Acceptance Draft Workshop');

    // 3. Check in attendee (+ undo + attendance summary)
    const checkinRes = await postWorkflow('checkin', {
      eventId: 101,
      attendeeId: 'att-2',
    });
    assert.equal(checkinRes.status, 200);
    const checkinJson = (await checkinRes.json()) as {
      checkedIn: boolean;
      checkedInCount: number;
      registeredCount: number;
    };
    assert.equal(checkinJson.checkedIn, true);
    assert.equal(checkinJson.checkedInCount, 2);
    assert.equal(checkinJson.registeredCount, 3);

    const attendanceSummaryRes = await postWorkflow('checkin', {
      eventId: 101,
      action: 'summary',
    });
    assert.equal(attendanceSummaryRes.status, 200);
    const attendanceText = await attendanceSummaryRes.text();
    assertNoPiiLeak(attendanceText, 'attendance summary');
    assert.ok(!attendanceText.includes('@private-pii.example.com'));
    const attendanceJson = JSON.parse(attendanceText) as {
      registeredCount: number;
      checkedInCount: number;
      checkInRatePct: number;
    };
    assert.equal(attendanceJson.registeredCount, 3);
    assert.equal(attendanceJson.checkedInCount, 2);
    assert.equal(attendanceJson.checkInRatePct, 66.7);

    // 4. Review moderation queue & resolve item
    const modListRes = await postWorkflow('moderation', { chapterId: 42 });
    assert.equal(modListRes.status, 200);
    const modListJson = (await modListRes.json()) as { pendingCount: number };
    assert.equal(modListJson.pendingCount, 2);

    const modResolveRes = await postWorkflow('moderation', {
      chapterId: 42,
      itemId: 'mod-1',
      decision: 'approve',
      note: 'Verified partner link',
    });
    assert.equal(modResolveRes.status, 200);
    const modResolveJson = (await modResolveRes.json()) as {
      pendingCount: number;
      resolvedItem?: { id: string; status: string };
    };
    assert.equal(modResolveJson.pendingCount, 1);
    assert.equal(modResolveJson.resolvedItem?.status, 'approved');

    // 5. Manage chapter info (read & update)
    const chReadRes = await postWorkflow('chapter-info', { chapterId: 42 });
    assert.equal(chReadRes.status, 200);
    const chReadJson = (await chReadRes.json()) as { title: string };
    assert.equal(chReadJson.title, 'Seattle Cloud Organizers');

    const chUpdateRes = await postWorkflow('chapter-info', {
      chapterId: 42,
      city: 'Bellevue',
      description: 'Updated Pacific Northwest cloud builders.',
    });
    assert.equal(chUpdateRes.status, 200);
    const chUpdateJson = (await chUpdateRes.json()) as { city?: string; description?: string };
    assert.equal(chUpdateJson.city, 'Bellevue');
    assert.equal(chUpdateJson.description, 'Updated Pacific Northwest cloud builders.');

    // 6. Search community content
    const searchRes = await postWorkflow('search', { query: 'Summit', chapterId: 42 });
    assert.equal(searchRes.status, 200);
    const searchJson = (await searchRes.json()) as { totalCount: number; items: Array<{ title: string }> };
    assert.ok(searchJson.totalCount >= 1);
    assert.ok(searchJson.items.some((i) => i.title.includes('Summit')));

    // 7. Summarize virtual event transcripts (MCP summarizer & deterministic local fallback)
    const transcriptListRes = await postWorkflow('transcripts', { eventId: 101 });
    assert.equal(transcriptListRes.status, 200);
    const transcriptListJson = (await transcriptListRes.json()) as {
      transcripts: Array<{ id: string }>;
    };
    assert.equal(transcriptListJson.transcripts[0]?.id, 'tr-101');

    const transcriptSumRes = await postWorkflow('transcripts', {
      eventId: 101,
      summarize: true,
    });
    assert.equal(transcriptSumRes.status, 200);
    const transcriptSumJson = (await transcriptSumRes.json()) as {
      source: string;
      summary: string;
      speakers: string[];
    };
    assert.equal(transcriptSumJson.source, 'mcp-summarizer');
    assert.ok(transcriptSumJson.summary.length > 0);

    // Local fallback when summarize_event_transcript tool is not exposed (fresh MCP + Web instance)
    const fallbackMcpSrv = await startMcpServer({
      exposedTools: ['list_event_transcripts', 'get_event_transcript'],
    });
    const fallbackStore = new MemoryTokenStore();
    const fallbackCfg = await loadConfig({
      env: { BEVY_COMMUNITY_URL: fallbackMcpSrv.communityUrl },
    });
    fallbackCfg.serverPort = 0;
    const { baseUrl: fallbackWebUrl } = await startWebServer(fallbackCfg, {
      tokenStore: fallbackStore,
    });
    const fbLogin = await performWebOAuthLogin(fallbackWebUrl);
    assert.equal(fbLogin.status, 200);

    const fallbackSumRes = await fetch(`${fallbackWebUrl}/api/mcp/workflows/transcripts`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ eventId: 101, summarize: true }),
    });
    assert.equal(fallbackSumRes.status, 200);
    const fallbackJson = (await fallbackSumRes.json()) as {
      source: string;
      summary: string;
      keyTakeaways: string[];
      actionItems: string[];
      speakers: string[];
    };
    assert.equal(fallbackJson.source, 'local-fallback');
    assert.ok(fallbackJson.summary.length > 0);
    assert.ok(fallbackJson.speakers.includes('Maya Chen'));
    assert.ok(fallbackJson.actionItems.length > 0);
  });

  it('enforces permission-scoped requests and clean failure on unauthenticated or denied operations', async () => {
    const mcpSrv = await startMcpServer();
    const tokenStore = new MemoryTokenStore();
    const config = await loadConfig({
      env: {
        BEVY_COMMUNITY_URL: mcpSrv.communityUrl,
        BEVY_OAUTH_CLIENT_ID: 'scoped-client',
      },
    });
    config.serverPort = 0;

    const { baseUrl } = await startWebServer(config, { tokenStore });

    // 1. Unauthenticated MCP workflow fails cleanly with 401 AUTH_REQUIRED
    const unauthRes = await fetch(`${baseUrl}/api/mcp/workflows/lookup-events`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chapterId: 42 }),
    });
    assert.equal(unauthRes.status, 401);
    const unauthJson = (await unauthRes.json()) as { error: { code: string } };
    assert.equal(unauthJson.error.code, 'AUTH_REQUIRED');

    // 2. OAuth user consent denial fails cleanly without storing a token
    mcpSrv.authorizeBehavior = 'access_denied';
    const deniedLogin = await performWebOAuthLogin(baseUrl);
    assert.equal(deniedLogin.status, 403);
    assert.match(deniedLogin.bodyText, /Authorization Failed/);
    mcpSrv.authorizeBehavior = 'consent';

    // 3. Read-only scope allows reads but rejects writes cleanly
    const readOnlyPair = mcpSrv.issueTokenPair({
      clientId: 'scoped-client',
      scope: 'organizer:read',
    });
    const key = buildTokenStoreKey({
      communityUrl: mcpSrv.communityUrl,
      mcpEndpoint: mcpSrv.mcpEndpoint,
      oauthClientId: 'scoped-client',
    });
    await tokenStore.set(key, {
      communityUrl: mcpSrv.communityUrl,
      mcpEndpoint: mcpSrv.mcpEndpoint,
      issuer: mcpSrv.issuer,
      clientId: 'scoped-client',
      accessToken: readOnlyPair.accessToken,
      refreshToken: readOnlyPair.refreshToken,
      tokenType: 'Bearer',
      scope: 'organizer:read',
      expiresAt: Date.now() + 3600_000,
    });

    const readOk = await fetch(`${baseUrl}/api/mcp/workflows/chapter-info`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chapterId: 42 }),
    });
    assert.equal(readOk.status, 200);

    const writeDenied = await fetch(`${baseUrl}/api/mcp/workflows/draft-event`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chapterId: 42,
        title: 'Blocked Draft',
        startDate: '2026-12-25T18:00:00Z',
      }),
    });
    assert.equal(writeDenied.status, 403);
    const writeDeniedJson = (await writeDenied.json()) as { error: { code: string } };
    assert.ok(
      writeDeniedJson.error.code === 'AUTH_DENIED' ||
        writeDeniedJson.error.code === 'INSUFFICIENT_SCOPE' ||
        writeDeniedJson.error.code === 'MCP_TOOL_DENIED',
    );

    // 4. Server 401 insufficient_scope, 403 AUTH_DENIED, and tool-level MCP_TOOL_DENIED
    mcpSrv.forceNextPost401 = 'insufficient_scope';
    const scopeErrRes = await fetch(`${baseUrl}/api/mcp/workflows/search`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: 'Summit' }),
    });
    assert.equal(scopeErrRes.status, 403);
    assert.equal(((await scopeErrRes.json()) as { error: { code: string } }).error.code, 'INSUFFICIENT_SCOPE');

    mcpSrv.forceNextPost403 = 'denied';
    const forbiddenRes = await fetch(`${baseUrl}/api/mcp/workflows/search`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: 'Summit' }),
    });
    assert.equal(forbiddenRes.status, 403);
    assert.equal(((await forbiddenRes.json()) as { error: { code: string } }).error.code, 'AUTH_DENIED');

    mcpSrv.deniedTools.add('search_community_content');
    const toolDeniedRes = await fetch(`${baseUrl}/api/mcp/workflows/search`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: 'Summit' }),
    });
    assert.equal(toolDeniedRes.status, 403);
    const toolDeniedCode = ((await toolDeniedRes.json()) as { error: { code: string } }).error.code;
    assert.ok(toolDeniedCode === 'AUTH_DENIED' || toolDeniedCode === 'MCP_TOOL_DENIED');
  });

  it('runs OAuth login and all 7 MCP organizer workflows via built CLI subprocesses with FileTokenStore', async () => {
    const mcpSrv = await startMcpServer();
    const dir = await makeTempDir();
    const tokenStorePath = path.join(dir, 'tokens.json');
    const commonFlags = [
      '--community-url',
      mcpSrv.communityUrl,
      '--mcp-endpoint',
      mcpSrv.mcpEndpoint,
      '--oauth-client-id',
      'cli-e2e-client',
      '--token-store',
      tokenStorePath,
      '--json',
    ];

    // Interactive loopback login using built runCli + FileTokenStore on disk
    const loginRes = await invokeCliInProcess(['auth', 'login', ...commonFlags], {
      onAuthorizationUrl: async (authUrl) => {
        const res = await fetch(authUrl, { redirect: 'manual' });
        assert.equal(res.status, 302);
        const location = res.headers.get('location');
        assert.ok(location);
        const cb = await fetch(location);
        assert.equal(cb.status, 200);
      },
    });
    assert.equal(loginRes.code, 0);
    assertNoSecretLeak(loginRes.stdout, 'CLI auth login stdout');
    assertNoSecretLeak(loginRes.stderr, 'CLI auth login stderr');

    // Subsequent commands execute as real child processes against dist/src/cli/index.js
    const statusSub = await runCliSubprocess(['auth', 'status', ...commonFlags]);
    assert.equal(statusSub.code, 0);
    assertNoSecretLeak(statusSub.stdout, 'CLI auth status');
    assert.equal((JSON.parse(statusSub.stdout) as { authenticated: boolean }).authenticated, true);

    const draftSub = await runCliSubprocess([
      'mcp',
      'draft-event',
      '--chapter',
      '42',
      '--title',
      'Subprocess CLI Draft',
      '--start',
      '2026-12-22T18:00:00Z',
      '--virtual',
      ...commonFlags,
    ]);
    assert.equal(draftSub.code, 0);
    assert.equal((JSON.parse(draftSub.stdout) as { status: string }).status, 'Draft');

    const lookupSub = await runCliSubprocess([
      'mcp',
      'lookup-events',
      '--chapter',
      '42',
      '--status',
      'Draft',
      ...commonFlags,
    ]);
    assert.equal(lookupSub.code, 0);
    assertNoPiiLeak(lookupSub.stdout, 'CLI lookup-events');
    assert.ok(
      (JSON.parse(lookupSub.stdout) as { events: Array<{ title: string }> }).events.some(
        (e) => e.title === 'Subprocess CLI Draft',
      ),
    );

    const checkinSub = await runCliSubprocess([
      'mcp',
      'checkin',
      '--event',
      '101',
      '--registration',
      'reg-3',
      ...commonFlags,
    ]);
    assert.equal(checkinSub.code, 0);
    assert.equal((JSON.parse(checkinSub.stdout) as { checkedIn: boolean }).checkedIn, true);

    const modSub = await runCliSubprocess([
      'mcp',
      'moderation',
      '--chapter',
      '42',
      '--item',
      'mod-2',
      '--decision',
      'flag',
      '--note',
      'Needs organizer follow-up',
      ...commonFlags,
    ]);
    assert.equal(modSub.code, 0);
    assert.equal(
      (JSON.parse(modSub.stdout) as { resolvedItem?: { status: string } }).resolvedItem?.status,
      'flagged',
    );

    const chInfoSub = await runCliSubprocess([
      'mcp',
      'chapter-info',
      '42',
      '--timezone',
      'America/Los_Angeles',
      '--title',
      'Seattle Cloud & AI Organizers',
      ...commonFlags,
    ]);
    assert.equal(chInfoSub.code, 0);
    assert.equal(
      (JSON.parse(chInfoSub.stdout) as { title: string }).title,
      'Seattle Cloud & AI Organizers',
    );

    const searchSub = await runCliSubprocess([
      'mcp',
      'search',
      'Moderation',
      '--chapter',
      '42',
      ...commonFlags,
    ]);
    assert.equal(searchSub.code, 0);
    assert.ok((JSON.parse(searchSub.stdout) as { totalCount: number }).totalCount >= 1);

    const transcriptSub = await runCliSubprocess([
      'mcp',
      'transcripts',
      '101',
      '--summarize',
      ...commonFlags,
    ]);
    assert.equal(transcriptSub.code, 0);
    assert.ok((JSON.parse(transcriptSub.stdout) as { summary: string }).summary.length > 0);

    const logoutSub = await runCliSubprocess(['auth', 'logout', ...commonFlags]);
    assert.equal(logoutSub.code, 0);

    // After logout, MCP subprocess fails cleanly with AUTH_REQUIRED
    const afterLogoutMcp = await runCliSubprocess(['mcp', 'tools', ...commonFlags]);
    assert.equal(afterLogoutMcp.code, 1);
    assert.equal((JSON.parse(afterLogoutMcp.stdout) as { error: { code: string } }).error.code, 'AUTH_REQUIRED');
  });
});

describe('Acceptance: Bevy Public APIs (Unauthenticated, Read-Only & Resilient)', () => {
  it('retrieves all public endpoints without auth credentials and strips attendee PII', async () => {
    const pubSrv = await startPublicServer();
    const config = await loadConfig({ env: { BEVY_COMMUNITY_URL: pubSrv.baseUrl } });
    config.serverPort = 0;

    const { baseUrl } = await startWebServer(config, {
      tokenStore: new MemoryTokenStore(),
    });

    // Web API public proxy routes
    const webEndpoints = [
      '/api/public/chapters',
      '/api/public/chapters/sf-cloud-builders/events',
      '/api/public/events',
      '/api/public/events/5001',
      '/api/public/events/5002', // exercises /people/ fallback
      '/api/public/events/5001/cohosts',
    ];
    for (const ep of webEndpoints) {
      const res = await fetch(`${baseUrl}${ep}`);
      assert.equal(res.status, 200, `Expected 200 for ${ep}`);
      const text = await res.text();
      assertNoPiiLeak(text, `GET ${ep}`);
    }

    // Verify 5002 retrieved Alan Turing via /people/ fallback
    const snap5002 = (await (await fetch(`${baseUrl}/api/public/events/5002`)).json()) as EventSnapshot;
    assert.equal(snap5002.speakers.length, 1);
    assert.equal(snap5002.speakers[0]?.name, 'Alan Turing');

    // CLI subprocess public retrieval
    const cliPublicSnap = await runCliSubprocess([
      'public',
      'event',
      '5001',
      '--community-url',
      pubSrv.baseUrl,
      '--json',
    ]);
    assert.equal(cliPublicSnap.code, 0);
    assertNoPiiLeak(cliPublicSnap.stdout, 'CLI public event 5001');
    const cliSnapJson = JSON.parse(cliPublicSnap.stdout) as EventSnapshot;
    assert.equal(cliSnapJson.speakers.length, 2);
    assert.equal(cliSnapJson.agenda.length, 2);
    assert.equal(cliSnapJson.cohostedEvents.length, 2);

    // Library BevyPublicClient direct retrieval
    const client = new BevyPublicClient(config);
    const chapters = await client.listChapters();
    assert.equal(chapters.results.length, 3);
    const chEvents = await client.listChapterEvents('101');
    assert.equal(chEvents.results[0]?.id, 5001);
    const cohosts = await client.listCohostedEvents(5001);
    assert.equal(cohosts.results.length, 2);

    // Inspect EVERY recorded request on MockBevyPublicServer: GET-only + zero auth headers
    assert.ok(pubSrv.requests.length >= 10);
    for (const req of pubSrv.requests) {
      assert.equal(req.method, 'GET', `Public API received non-GET ${req.method} on ${req.pathname}`);
      assert.equal(req.headers.authorization, undefined, `Authorization leaked to ${req.pathname}`);
      assert.equal(req.headers.cookie, undefined, `Cookie leaked to ${req.pathname}`);
      assert.equal(req.headers['x-api-key'], undefined, `X-API-Key leaked to ${req.pathname}`);
      assert.equal(req.headers['proxy-authorization'], undefined, `Proxy-Auth leaked to ${req.pathname}`);
    }

    // Non-GET requests to /api/public/* are rejected with 405 Allow: GET before touching upstream
    const beforeCount = pubSrv.requests.length;
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
      const rejected = await fetch(`${baseUrl}/api/public/events/5001`, { method });
      assert.equal(rejected.status, 405);
      assert.equal(rejected.headers.get('allow'), 'GET');
    }
    assert.equal(pubSrv.requests.length, beforeCount);
  });

  it('handles HTTP errors, malformed JSON, empty results, and missing optional fields gracefully', async () => {
    const pubSrv = await startPublicServer();
    const config = await loadConfig({ env: { BEVY_COMMUNITY_URL: pubSrv.baseUrl } });
    config.serverPort = 0;

    const { baseUrl } = await startWebServer(config, {
      tokenStore: new MemoryTokenStore(),
    });

    // Empty search results
    const emptyEvents = await (await fetch(`${baseUrl}/api/public/events?search=nonexistent-xyz`)).json() as {
      results: unknown[];
    };
    assert.deepEqual(emptyEvents.results, []);

    // Partial failures during event snapshot (404/500 on sub-resources) degrade gracefully with warnings
    pubSrv.setRouteOverride('/api/event/5003/speaker/', { statusCode: 500, json: { detail: 'upstream fail' } });
    pubSrv.setRouteOverride('/api/event/5003/agenda/', { statusCode: 200, rawBody: '{invalid-json' });
    const partialSnapRes = await fetch(`${baseUrl}/api/public/events/5003`);
    assert.equal(partialSnapRes.status, 200);
    const partialSnap = (await partialSnapRes.json()) as EventSnapshot;
    assert.equal(partialSnap.event.id, 5003);
    assert.deepEqual(partialSnap.speakers, []);
    assert.deepEqual(partialSnap.agenda, []);
    assert.ok(partialSnap.warnings.length >= 1);

    // Top-level 500 HTTP error maps cleanly via Web API and CLI
    pubSrv.setRouteOverride('/api/chapter/', { statusCode: 500, json: { detail: 'Server Error' } });
    const web500 = await fetch(`${baseUrl}/api/public/chapters`);
    assert.equal(web500.status, 500);
    assert.equal(((await web500.json()) as { error: { code: string } }).error.code, 'PUBLIC_API_HTTP_ERROR');

    const cli500 = await runCliSubprocess([
      'public',
      'chapters',
      '--community-url',
      pubSrv.baseUrl,
      '--json',
    ]);
    assert.equal(cli500.code, 1);
    assert.equal((JSON.parse(cli500.stdout) as { error: { code: string } }).error.code, 'PUBLIC_API_HTTP_ERROR');
  });
});

describe('Acceptance: Detailed Event Reporting & Partial Data Resilience', () => {
  it('generates accurate event and chapter reports across all 4 formats combining public and MCP data', async () => {
    const pubSrv = await startPublicServer();
    const mcpSrv = await startMcpServer();
    const dir = await makeTempDir();

    // Seed matching chapter 42 and event 101 in MockBevyPublicServer so public + MCP unify on event 101
    pubSrv.setChapters([
      {
        id: 42,
        title: 'Seattle Cloud Organizers',
        slug: 'seattle-cloud',
        city: 'Seattle',
        state: 'WA',
        country: 'US',
        timezone: 'America/Los_Angeles',
        url: 'https://community.example.com/seattle-cloud/',
      },
    ]);
    pubSrv.setEvents([
      {
        id: 101,
        title: 'Spring Community Summit',
        slug: 'spring-community-summit',
        status: 'Published',
        event_type: { title: 'Hybrid Summit', slug: 'hybrid' },
        chapter_id: 42,
        chapter_title: 'Seattle Cloud Organizers',
        chapter_slug: 'seattle-cloud',
        start_date: '2026-05-15T17:00:00Z',
        end_date: '2026-05-15T19:00:00Z',
        timezone: 'America/Los_Angeles',
        is_virtual: true,
        venue_name: 'Seattle Center',
        city: 'Seattle',
        country: 'US',
        url: 'https://community.example.com/events/101/',
        registration_count: 3,
        capacity: 10,
        allows_cohosting: true,
      },
      {
        id: 102,
        title: '=SUM(A1:A2) Minimal Draft Session',
        status: 'Draft',
        chapter_id: 42,
        start_date: '2026-06-01T18:00:00Z',
        is_virtual: true,
        allows_cohosting: false,
      },
    ]);
    pubSrv.setSpeakersForEvent(101, [
      { id: 1, name: 'Maya Chen', company: 'CloudOne', bio: 'Staff engineer' },
      { id: 2, name: 'Jordan Patel', company: 'SystemsInc', bio: 'Principal SRE' },
    ]);
    pubSrv.setAgendaForEvent(101, [
      { id: 1, title: 'Keynote', start_time: '17:00', end_time: '17:45', stage: 'Main' },
      { id: 2, title: 'Deep Dive', duration_minutes: 45, stage: 'Track B' },
    ]);
    pubSrv.setCohostedEvents([
      { id: 901, source_event: 101, chapter_id: 102, chapter_title: 'NYC Chapter', registration_count: 25 },
      { id: 902, source_event: 101, chapter_id: 103, chapter_title: 'London Chapter', registration_count: 15 },
    ]);

    const tokenStore = new MemoryTokenStore();
    const pair = mcpSrv.issueTokenPair({ clientId: 'report-client' });
    const storeKey = buildTokenStoreKey({
      communityUrl: pubSrv.baseUrl,
      mcpEndpoint: mcpSrv.mcpEndpoint,
      oauthClientId: 'report-client',
    });
    await tokenStore.set(storeKey, {
      communityUrl: pubSrv.baseUrl,
      mcpEndpoint: mcpSrv.mcpEndpoint,
      issuer: mcpSrv.issuer,
      clientId: 'report-client',
      accessToken: pair.accessToken,
      refreshToken: pair.refreshToken,
      tokenType: 'Bearer',
      scope: 'organizer:read organizer:write',
      expiresAt: Date.now() + 3600_000,
    });

    const config = await loadConfig({
      env: {
        BEVY_COMMUNITY_URL: pubSrv.baseUrl,
        BEVY_MCP_ENDPOINT: mcpSrv.mcpEndpoint,
        BEVY_OAUTH_CLIENT_ID: 'report-client',
      },
    });
    config.serverPort = 0;

    const { baseUrl } = await startWebServer(config, { tokenStore });

    // Fetch JSON report via Web API with MCP enrichment
    const evJsonRes = await fetch(`${baseUrl}/api/reports/event/101?format=json&includeMcp=true`);
    assert.equal(evJsonRes.status, 200);
    const evJsonText = await evJsonRes.text();
    assertNoSecretLeak(evJsonText, 'Event JSON report');
    assertNoPiiLeak(evJsonText, 'Event JSON report');

    const evReport = JSON.parse(evJsonText) as EventReport;
    assert.deepEqual(evReport.metadata.sourcesUsed, ['public-api', 'community-assistant-mcp']);
    assert.equal(evReport.event.format, 'hybrid');
    assert.equal(evReport.event.durationMinutes, 120);
    assert.equal(evReport.speakers.totalCount, 2);
    assert.equal(evReport.speakers.withBioCount, 2);
    assert.deepEqual(evReport.speakers.companiesRepresented, ['CloudOne', 'SystemsInc']);
    assert.equal(evReport.agenda.totalSessions, 2);
    assert.equal(evReport.agenda.totalScheduledMinutes, 90);
    assert.deepEqual(evReport.agenda.stages, ['Main', 'Track B']);
    assert.equal(evReport.cohosting.cohostCount, 2);
    assert.equal(evReport.cohosting.totalCohostRegistrations, 40);
    assert.equal(evReport.attendance.source, 'mcp');
    assert.equal(evReport.attendance.registeredCount, 3);
    assert.equal(evReport.attendance.capacity, 10);
    assert.equal(evReport.attendance.capacityUtilizationPct, 30);
    assert.equal(evReport.attendance.checkedInCount, 1);
    assert.equal(evReport.attendance.checkInRatePct, 33.3);
    assert.equal(evReport.attendance.noShowCount, 2);
    assert.equal(evReport.engagement.moderationPendingCount, 2);
    assert.equal(evReport.engagement.transcriptAvailable, true);
    assert.equal(evReport.summary.completenessScorePct, 100);
    assert.deepEqual(evReport.summary.missingSections, []);

    // Verify Markdown, CSV (31-column + formula neutralization), and HTML formats via Web API
    const chMdRes = await fetch(`${baseUrl}/api/reports/chapter/42?format=markdown&includeMcp=true`);
    assert.equal(chMdRes.status, 200);
    const chMdText = await chMdRes.text();
    assertNoSecretLeak(chMdText, 'Chapter Markdown report');
    assert.match(chMdText, /# Chapter Events Report: Seattle Cloud Organizers/);

    const chCsvRes = await fetch(`${baseUrl}/api/reports/chapter/42?format=csv&includeMcp=true`);
    assert.equal(chCsvRes.status, 200);
    const chCsvText = await chCsvRes.text();
    assertNoSecretLeak(chCsvText, 'Chapter CSV report');
    const csvLines = chCsvText.trim().split(/\r?\n/);
    assert.equal(csvLines.length, 3);
    assert.deepEqual(parseCsvRow(csvLines[0]!), [...CSV_REPORT_HEADERS]);
    const secondEventRow = parseCsvRow(csvLines[2]!);
    assert.equal(secondEventRow[1], "'=SUM(A1:A2) Minimal Draft Session");

    const chHtmlRes = await fetch(`${baseUrl}/api/reports/chapter/42?format=html&includeMcp=true`);
    assert.equal(chHtmlRes.status, 200);
    const chHtmlText = await chHtmlRes.text();
    assertNoSecretLeak(chHtmlText, 'Chapter HTML report');
    assert.match(chHtmlText, /^<!DOCTYPE html>/i);
    assert.match(chHtmlText, /Seattle Cloud Organizers/);

    // Also verify CLI subprocess report generation to --out file
    const outCsvPath = path.join(dir, 'chapter-report.csv');
    const cliReportSub = await runCliSubprocess([
      'report',
      'chapter',
      '42',
      '--community-url',
      pubSrv.baseUrl,
      '--format',
      'csv',
      '--out',
      outCsvPath,
    ]);
    assert.equal(cliReportSub.code, 0);
    const writtenCsv = await readFile(outCsvPath, 'utf8');
    assert.equal(writtenCsv.trim().split(/\r?\n/).length, 3);

    // Library chapter rollup reference check
    const libClient = new BevyPublicClient(config);
    const libChapterReport: ChapterEventsReport = await buildChapterReport({
      config,
      chapterRef: 42,
      publicClient: libClient,
    });
    assert.equal(libChapterReport.metrics.totalEvents, 2);
    assert.equal(libChapterReport.metrics.totalUniqueSpeakers, 2);
    assert.equal(libChapterReport.metrics.totalCohostCollaborations, 2);
    assert.equal(formatChapterReport(libChapterReport, 'json').length > 0, true);
  });

  it('produces valid reports across all 4 formats when event has partial/missing data and unauthenticated MCP', async () => {
    const pubSrv = await startPublicServer();
    const mcpSrv = await startMcpServer();
    const config = await loadConfig({
      env: {
        BEVY_COMMUNITY_URL: pubSrv.baseUrl,
        BEVY_MCP_ENDPOINT: mcpSrv.mcpEndpoint,
      },
    });

    const publicClient = new BevyPublicClient(config);
    // Event 5003 has no speakers, no agenda, no co-hosts, no registration count, no capacity, and MCP is unauthenticated
    const report = await buildEventReport({
      config,
      eventId: 5003,
      publicClient,
      includeMcp: false,
    });

    assert.equal(report.event.id, '5003');
    assert.equal(report.event.format, 'virtual');
    assert.equal(report.speakers.totalCount, 0);
    assert.equal(report.agenda.totalSessions, 0);
    assert.equal(report.agenda.totalScheduledMinutes, null);
    assert.equal(report.cohosting.cohostCount, 0);
    assert.equal(report.cohosting.totalCohostRegistrations, null);
    assert.equal(report.attendance.registeredCount, null);
    assert.equal(report.attendance.checkedInCount, null);
    assert.equal(report.attendance.source, 'unavailable');
    assert.equal(report.engagement.transcriptAvailable, false);
    assert.deepEqual(report.summary.missingSections, [
      'speakers',
      'agenda',
      'cohosting',
      'attendance',
      'transcript',
    ]);
    assert.equal(report.summary.completenessScorePct, 29);

    for (const fmt of ['json', 'markdown', 'csv', 'html'] as const) {
      const rendered = formatEventReport(report, fmt);
      assert.ok(rendered.length > 0, `Expected non-empty ${fmt} output for partial event`);
      assertNoSecretLeak(rendered, `partial ${fmt} report`);
    }
  });
});

describe('Acceptance: Production Readiness (Configurable Setup & Zero Secret Leaks)', () => {
  it('configures target community URL and MCP/OAuth settings via JSON file, env vars, and CLI flags with zero hardcoded credentials', async () => {
    const pubSrv = await startPublicServer();
    const dir = await makeTempDir();
    const configPath = path.join(dir, 'bevy.config.json');

    await writeFile(
      configPath,
      JSON.stringify({
        communityUrl: 'https://from-file.example.com',
        mcpEndpoint: 'https://from-file.example.com/mcp/community/',
        oauthClientId: 'file-client-id',
      }),
      'utf8',
    );

    // 1. Missing URL fails cleanly via built CLI subprocess
    const missingRes = await runCliSubprocess(['public', 'chapters', '--json'], { cwd: dir });
    assert.equal(missingRes.code, 1);
    assert.equal((JSON.parse(missingRes.stdout) as { error: { code: string } }).error.code, 'CONFIG_MISSING_URL');

    // 2. CLI flags override env vars which override JSON config file
    const overriddenRes = await runCliSubprocess(
      [
        'public',
        'chapters',
        '--community-url',
        pubSrv.baseUrl,
        '--json',
      ],
      {
        cwd: dir,
        env: {
          BEVY_CONFIG_PATH: configPath,
          BEVY_COMMUNITY_URL: 'https://from-env.example.com',
        },
      },
    );
    assert.equal(overriddenRes.code, 0);
    const chapters = JSON.parse(overriddenRes.stdout) as { results: Array<{ id: number }> };
    assert.equal(chapters.results.length, 3);

    // 3. Env var configures CLI subprocess cleanly without CLI flag
    const envConfiguredRes = await runCliSubprocess(['public', 'chapters', '--json'], {
      cwd: dir,
      env: {
        BEVY_COMMUNITY_URL: pubSrv.baseUrl,
      },
    });
    assert.equal(envConfiguredRes.code, 0);
    assert.equal((JSON.parse(envConfiguredRes.stdout) as { results: unknown[] }).results.length, 3);

    // 4. Web /api/config & /api/health redact/omit sensitive fields
    const mcpSrv = await startMcpServer();
    const tokenStore = new MemoryTokenStore();
    const pair = mcpSrv.issueTokenPair({ clientId: 'prod-client' });
    const storeKey = buildTokenStoreKey({
      communityUrl: pubSrv.baseUrl,
      mcpEndpoint: mcpSrv.mcpEndpoint,
      oauthClientId: 'prod-client',
    });
    await tokenStore.set(storeKey, {
      communityUrl: pubSrv.baseUrl,
      mcpEndpoint: mcpSrv.mcpEndpoint,
      issuer: mcpSrv.issuer,
      clientId: 'prod-client',
      accessToken: pair.accessToken,
      refreshToken: pair.refreshToken,
      tokenType: 'Bearer',
      scope: 'organizer:read organizer:write',
      expiresAt: Date.now() + 3600_000,
    });

    const cfg = await loadConfig({
      env: {
        BEVY_COMMUNITY_URL: pubSrv.baseUrl,
        BEVY_MCP_ENDPOINT: mcpSrv.mcpEndpoint,
        BEVY_OAUTH_CLIENT_ID: 'prod-client',
      },
    });
    cfg.serverPort = 0;
    const { baseUrl } = await startWebServer(cfg, { tokenStore });

    const cfgText = await (await fetch(`${baseUrl}/api/config`)).text();
    const healthText = await (await fetch(`${baseUrl}/api/health`)).text();
    assertNoSecretLeak(cfgText, '/api/config');
    assertNoSecretLeak(healthText, '/api/health');
    assert.ok(!cfgText.includes(pair.accessToken));
    assert.ok(!cfgText.includes(pair.refreshToken));
    assert.ok(!healthText.includes(pair.accessToken));
    assert.ok(!healthText.includes(pair.refreshToken));
  });
});
