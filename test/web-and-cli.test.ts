import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import http from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, it } from 'node:test';
import { promisify } from 'node:util';
import * as libraryRoot from '../src/index.js';
import { runCli, type CliDependencies } from '../src/cli/index.js';
import { applyRuntimeConfigUpdate, loadConfig, type AppConfig } from '../src/config/config.js';
import { buildTokenStoreKey, MemoryTokenStore } from '../src/mcp/token-store.js';
import {
  createWebServer,
  REPORT_HTML_CSP_HEADER,
  STRICT_CSP_HEADER,
  type WebServerHandle,
} from '../src/web/server.js';
import { MockBevyPublicServer } from './mocks/mock-bevy-public-server.js';
import { MockMcpOAuthServer } from './mocks/mock-mcp-oauth-server.js';

const execFileAsync = promisify(execFile);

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
  const dir = await mkdtemp(path.join(tmpdir(), 'bevy-m5-test-'));
  tempDirs.push(dir);
  return dir;
}

async function invokeCli(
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

async function seedMcpToken(
  tokenStore: MemoryTokenStore,
  mcpSrv: MockMcpOAuthServer,
  communityUrl: string,
  oauthClientId = 'test-client',
): Promise<{ accessToken: string; refreshToken: string }> {
  const pair = mcpSrv.issueTokenPair({ clientId: oauthClientId });
  const key = buildTokenStoreKey({
    communityUrl,
    mcpEndpoint: mcpSrv.mcpEndpoint,
    oauthClientId,
  });
  await tokenStore.set(key, {
    communityUrl,
    mcpEndpoint: mcpSrv.mcpEndpoint,
    issuer: mcpSrv.issuer,
    clientId: oauthClientId,
    accessToken: pair.accessToken,
    refreshToken: pair.refreshToken,
    tokenType: 'Bearer',
    scope: 'organizer:read organizer:write',
    expiresAt: Date.now() + 3600_000,
  });
  return pair;
}

function sendRawHttpPost(params: {
  port: number;
  path: string;
  headers: Record<string, string>;
  body: string;
}): Promise<{ statusCode: number; body: string }> {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        host: '127.0.0.1',
        port: params.port,
        method: 'POST',
        path: params.path,
        headers: params.headers,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk) => chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)));
        res.on('end', () => {
          resolve({
            statusCode: res.statusCode ?? 0,
            body: Buffer.concat(chunks).toString('utf8'),
          });
        });
      },
    );
    req.on('error', reject);
    req.write(params.body);
    req.end();
  });
}

describe('M5 Library Exports & CLI', () => {
  it('exposes barrel exports from src/index.ts', () => {
    assert.equal(typeof libraryRoot.loadConfig, 'function');
    assert.equal(typeof libraryRoot.BevyPublicClient, 'function');
    assert.equal(typeof libraryRoot.McpClient, 'function');
    assert.equal(typeof libraryRoot.OrganizerWorkflowService, 'function');
    assert.equal(typeof libraryRoot.buildEventReport, 'function');
    assert.equal(typeof libraryRoot.formatEventReport, 'function');
    assert.equal(typeof libraryRoot.runCli, 'function');
    assert.equal(typeof libraryRoot.createWebServer, 'function');
  });

  it('supports --help without BEVY_COMMUNITY_URL and executes directly as main module', async () => {
    const res = await invokeCli(['--help']);
    assert.equal(res.code, 0);
    assert.match(res.stdout, /Bevy Community Manager CLI/);
    assert.match(res.stdout, /report event/);
    assert.equal(res.stderr, '');

    const cliDistPath = path.resolve(process.cwd(), 'dist', 'src', 'cli', 'index.js');
    const child = await execFileAsync(process.execPath, [cliDistPath, '--help'], {
      env: { ...process.env, BEVY_COMMUNITY_URL: '' },
    });
    assert.match(child.stdout, /Bevy Community Manager CLI/);
  });

  it('returns non-zero exit codes on missing URL, invalid flags, and denied MCP ops', async () => {
    const emptyCwd = await makeTempDir();
    const missingUrl = await invokeCli(['public', 'chapters', '--json'], { cwd: emptyCwd });
    assert.equal(missingUrl.code, 1);
    const missingErr = JSON.parse(missingUrl.stdout) as { error: { code: string } };
    assert.equal(missingErr.error.code, 'CONFIG_MISSING_URL');

    const badFlag = await invokeCli(['--unknown-flag']);
    assert.equal(badFlag.code, 2);
    assert.match(badFlag.stderr, /CONFIG_INVALID/);

    const mcpSrv = await startMcpServer();
    const tokenStore = new MemoryTokenStore();
    await seedMcpToken(tokenStore, mcpSrv, mcpSrv.communityUrl);
    mcpSrv.deniedTools.add('draft_chapter_event');

    const denied = await invokeCli(
      [
        'mcp',
        'draft-event',
        '--community-url',
        mcpSrv.communityUrl,
        '--oauth-client-id',
        'test-client',
        '--chapter',
        '42',
        '--title',
        'Unauthorized Draft',
        '--start',
        '2026-12-01T18:00:00Z',
        '--json',
      ],
      { tokenStore },
    );
    assert.equal(denied.code, 1);
    const deniedErr = JSON.parse(denied.stdout) as { error: { code: string } };
    assert.ok(deniedErr.error.code === 'AUTH_DENIED' || deniedErr.error.code === 'MCP_TOOL_DENIED');
  });

  it('executes public chapters, chapter-events, events, event, and cohosts commands', async () => {
    const pubSrv = await startPublicServer();

    const chaptersRes = await invokeCli([
      'public',
      'chapters',
      '--community-url',
      pubSrv.baseUrl,
      '--search',
      'San Francisco',
      '--json',
    ]);
    assert.equal(chaptersRes.code, 0);
    const chaptersJson = JSON.parse(chaptersRes.stdout) as { results: Array<{ id: number }> };
    assert.equal(chaptersJson.results.length, 1);
    assert.equal(chaptersJson.results[0]?.id, 101);

    const chapterEventsRes = await invokeCli([
      'public',
      'chapter-events',
      'sf-cloud-builders',
      '--community-url',
      pubSrv.baseUrl,
      '--json',
    ]);
    assert.equal(chapterEventsRes.code, 0);
    const chapterEventsJson = JSON.parse(chapterEventsRes.stdout) as {
      results: Array<{ id: number }>;
    };
    assert.equal(chapterEventsJson.results[0]?.id, 5001);

    const eventsRes = await invokeCli([
      'public',
      'events',
      '--community-url',
      pubSrv.baseUrl,
      '--cohosting',
      '--json',
    ]);
    assert.equal(eventsRes.code, 0);
    const eventsJson = JSON.parse(eventsRes.stdout) as { results: Array<{ id: number }> };
    assert.ok(eventsJson.results.some((ev) => ev.id === 5001));

    const eventRes = await invokeCli([
      'public',
      'event',
      '5001',
      '--community-url',
      pubSrv.baseUrl,
      '--json',
    ]);
    assert.equal(eventRes.code, 0);
    const snapshotJson = JSON.parse(eventRes.stdout) as {
      event: { id: number };
      speakers: unknown[];
      agenda: unknown[];
      cohostedEvents: unknown[];
    };
    assert.equal(snapshotJson.event.id, 5001);
    assert.equal(snapshotJson.speakers.length, 2);
    assert.equal(snapshotJson.agenda.length, 2);
    assert.equal(snapshotJson.cohostedEvents.length, 2);

    const cohostsRes = await invokeCli([
      'public',
      'cohosts',
      '5001',
      '--community-url',
      pubSrv.baseUrl,
      '--json',
    ]);
    assert.equal(cohostsRes.code, 0);
    const cohostsJson = JSON.parse(cohostsRes.stdout) as { results: Array<{ id: number }> };
    assert.equal(cohostsJson.results.length, 2);
  });

  it('executes auth login, status, logout without leaking secrets, and runs all MCP CLI workflows', async () => {
    const mcpSrv = await startMcpServer();
    const tokenStore = new MemoryTokenStore();
    const baseFlags = [
      '--community-url',
      mcpSrv.communityUrl,
      '--oauth-client-id',
      'cli-client',
      '--json',
    ];

    const loginRes = await invokeCli(['auth', 'login', ...baseFlags], {
      tokenStore,
      onAuthorizationUrl: async (authUrl) => {
        const authorizeResponse = await fetch(authUrl, { redirect: 'manual' });
        assert.equal(authorizeResponse.status, 302);
        const callbackUrl = authorizeResponse.headers.get('location');
        assert.ok(callbackUrl);
        const callbackResponse = await fetch(callbackUrl);
        assert.equal(callbackResponse.status, 200);
      },
    });
    assert.equal(loginRes.code, 0);
    const loginPayload = JSON.parse(loginRes.stdout) as { authenticated: boolean; clientId: string };
    assert.equal(loginPayload.authenticated, true);
    assert.equal(loginPayload.clientId, 'cli-client');
    assert.ok(!loginRes.stdout.includes('atk_'));
    assert.ok(!loginRes.stdout.includes('rtk_'));

    const statusRes = await invokeCli(['auth', 'status', ...baseFlags], { tokenStore });
    assert.equal(statusRes.code, 0);
    const statusJson = JSON.parse(statusRes.stdout) as { authenticated: boolean };
    assert.equal(statusJson.authenticated, true);
    assert.ok(!statusRes.stdout.includes('atk_'));
    assert.ok(!statusRes.stdout.includes('rtk_'));

    const toolsRes = await invokeCli(['mcp', 'tools', ...baseFlags], { tokenStore });
    assert.equal(toolsRes.code, 0);
    assert.match(toolsRes.stdout, /draft_chapter_event/);

    const draftRes = await invokeCli(
      [
        'mcp',
        'draft-event',
        '--chapter',
        '42',
        '--title',
        'CLI Draft Event',
        '--start',
        '2026-12-10T18:00:00Z',
        '--virtual',
        ...baseFlags,
      ],
      { tokenStore },
    );
    assert.equal(draftRes.code, 0);
    assert.match(draftRes.stdout, /"status": "Draft"/);

    const lookupRes = await invokeCli(
      ['mcp', 'lookup-events', '--chapter', '42', '--status', 'Draft', ...baseFlags],
      { tokenStore },
    );
    assert.equal(lookupRes.code, 0);
    assert.match(lookupRes.stdout, /CLI Draft Event/);

    const checkinRes = await invokeCli(
      ['mcp', 'checkin', '--event', '101', '--attendee', 'att-2', ...baseFlags],
      { tokenStore },
    );
    assert.equal(checkinRes.code, 0);
    assert.match(checkinRes.stdout, /"checkedIn": true/);

    const modRes = await invokeCli(
      [
        'mcp',
        'moderation',
        '--chapter',
        '42',
        '--item',
        'mod-1',
        '--decision',
        'approve',
        '--note',
        'Verified sponsor',
        ...baseFlags,
      ],
      { tokenStore },
    );
    assert.equal(modRes.code, 0);
    assert.match(modRes.stdout, /"status": "approved"/);

    const chInfoRes = await invokeCli(
      [
        'mcp',
        'chapter-info',
        '42',
        '--city',
        'Bellevue',
        ...baseFlags,
      ],
      { tokenStore },
    );
    assert.equal(chInfoRes.code, 0);
    assert.match(chInfoRes.stdout, /Bellevue/);

    const searchRes = await invokeCli(
      ['mcp', 'search', 'MCP', '--chapter', '42', ...baseFlags],
      { tokenStore },
    );
    assert.equal(searchRes.code, 0);
    assert.match(searchRes.stdout, /Spring Community Summit|MCP/);

    const transcriptsRes = await invokeCli(
      ['mcp', 'transcripts', '101', '--summarize', ...baseFlags],
      { tokenStore },
    );
    assert.equal(transcriptsRes.code, 0);
    assert.match(transcriptsRes.stdout, /keyTakeaways/);

    const logoutRes = await invokeCli(['auth', 'logout', ...baseFlags], { tokenStore });
    assert.equal(logoutRes.code, 0);
    const statusAfterLogout = await invokeCli(['auth', 'status', ...baseFlags], { tokenStore });
    assert.equal(
      (JSON.parse(statusAfterLogout.stdout) as { authenticated: boolean }).authenticated,
      false,
    );
  });

  it('generates event and chapter reports via CLI including --out file writes and serve dry start', async () => {
    const pubSrv = await startPublicServer();
    const outDir = await makeTempDir();
    const eventMdPath = path.join(outDir, 'event-5001.md');
    const chapterHtmlPath = path.join(outDir, 'chapter-101.html');

    const evReportRes = await invokeCli([
      'report',
      'event',
      '5001',
      '--community-url',
      pubSrv.baseUrl,
      '--format',
      'markdown',
      '--out',
      eventMdPath,
    ]);
    assert.equal(evReportRes.code, 0);
    const mdContent = await readFile(eventMdPath, 'utf8');
    assert.match(mdContent, /# Event Report: Zero Trust & Streamable MCP Workshop/);

    const chReportRes = await invokeCli([
      'report',
      'chapter',
      '101',
      '--year',
      '2026',
      '--community-url',
      pubSrv.baseUrl,
      '--format',
      'html',
      '--out',
      chapterHtmlPath,
    ]);
    assert.equal(chReportRes.code, 0);
    const htmlContent = await readFile(chapterHtmlPath, 'utf8');
    assert.match(htmlContent, /<!DOCTYPE html>/);
    assert.match(htmlContent, /San Francisco Cloud Builders/);
    assert.match(htmlContent, /Year: 2026/);

    const serveRes = await invokeCli(
      ['serve', '--host', '127.0.0.1', '--port', '0', '--json'],
      { waitForServer: false },
    );
    assert.equal(serveRes.code, 0);
    const serveJson = JSON.parse(serveRes.stdout) as {
      ok: boolean;
      port: number;
      oauthRedirectUri: string;
    };
    assert.equal(serveJson.ok, true);
    assert.ok(serveJson.port > 0);
    assert.equal(
      serveJson.oauthRedirectUri,
      `http://127.0.0.1:${serveJson.port}/api/auth/callback`,
    );
  });
});

describe('M5 Web Server, Security & Organizer Dashboard', () => {
  it('serves static assets with strict CSP, security headers, and zero unsafe DOM sinks', async () => {
    const config = await loadConfig({ cwd: await makeTempDir(), env: {} });
    config.serverPort = 0;
    const { baseUrl } = await startWebServer(config, {
      tokenStore: new MemoryTokenStore(),
    });

    const htmlRes = await fetch(`${baseUrl}/`);
    assert.equal(htmlRes.status, 200);
    assert.equal(htmlRes.headers.get('content-security-policy'), STRICT_CSP_HEADER);
    assert.equal(htmlRes.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(htmlRes.headers.get('referrer-policy'), 'no-referrer');
    assert.equal(htmlRes.headers.get('x-frame-options'), 'DENY');
    assert.equal(htmlRes.headers.get('cross-origin-opener-policy'), 'same-origin-allow-popups');
    assert.equal(htmlRes.headers.get('cross-origin-resource-policy'), 'same-origin');
    assert.equal(
      htmlRes.headers.get('permissions-policy'),
      'camera=(), geolocation=(), microphone=()',
    );
    const htmlText = await htmlRes.text();
    assert.match(htmlText, /<meta name="color-scheme" content="light dark">/);
    assert.match(htmlText, /<meta name="text-scale" content="scale">/);
    assert.match(htmlText, /role="tablist"/);
    assert.match(htmlText, /id="badge-chapter"/);
    assert.match(htmlText, /id="cfg-default-chapter"/);
    assert.match(htmlText, /id="form-adhoc-config"/);
    assert.ok(!/id="report-year"|id="report-event-search-year"/.test(htmlText));
    assert.match(htmlText, /id="report-event-finder"/);
    assert.match(htmlText, /id="btn-report-event-search"/);
    assert.match(htmlText, /id="report-event-search-results"/);
    const reportsFormMatch = /<form id="form-reports"[\s\S]*?<\/form>/.exec(htmlText);
    assert.ok(reportsFormMatch);
    assert.ok(!/<form\b/i.test(reportsFormMatch[0].slice('<form id="form-reports"'.length)));
    assert.match(htmlText, /<dialog id="detail-dialog" closedby="any"/);
    assert.match(htmlText, /<dialog id="chapter-picker-dialog" closedby="any"/);
    assert.match(htmlText, /<dialog id="mcp-tool-runner-dialog" closedby="any"/);
    assert.match(htmlText, /<dialog id="confirm-action-dialog" closedby="any"/);
    assert.match(htmlText, /id="form-mcp-update-event"/);
    assert.match(htmlText, /id="form-mcp-recordings"/);
    assert.match(htmlText, /id="form-mcp-analytics-dashboard"/);
    assert.match(htmlText, /id="btn-mcp-moderation-counts"/);
    assert.match(htmlText, /id="btn-mcp-my-chapters"/);
    assert.match(htmlText, /id="form-org-rest"/);
    assert.match(htmlText, /class="banner-region"/);
    assert.match(htmlText, /id="onboarding-gate"/);
    assert.match(htmlText, /id="gate-step-auth"/);
    assert.match(htmlText, /id="gate-step-chapter"/);
    assert.match(htmlText, /id="btn-gate-oauth-login"/);
    assert.match(htmlText, /id="gate-chapter-input"/);
    assert.match(htmlText, /id="mcp-auth-callout"/);
    assert.match(htmlText, /id="report-event-search-status"/);
    assert.match(htmlText, /id="btn-report-clear-selection"/);
    assert.match(htmlText, /id="cfg-session-hint"/);
    assert.match(htmlText, /id="btn-hero-toggle"/);
    assert.ok(!/role="dialog"|aria-modal/i.test(htmlText));

    const cssRes = await fetch(`${baseUrl}/styles.css`);
    assert.equal(cssRes.status, 200);
    assert.equal(cssRes.headers.get('x-content-type-options'), 'nosniff');
    const cssText = await cssRes.text();
    assert.match(cssText, /color-scheme:\s*light dark/);
    assert.match(cssText, /dialog:modal[\s\S]*overscroll-behavior:\s*contain/);
    assert.match(cssText, /dialog::backdrop[\s\S]*overflow:\s*hidden[\s\S]*overscroll-behavior:\s*contain/);
    assert.match(cssText, /100dvh/);
    assert.match(cssText, /\.banner\[hidden\]/);
    assert.match(cssText, /\.badge-err/);
    assert.match(cssText, /input\[type="checkbox"\][\s\S]*flex:\s*none/);
    assert.match(cssText, /\.svg-series-history/);
    assert.match(cssText, /:user-invalid/);
    assert.ok(!/body:has\(dialog\[open\]\)/.test(cssText));
    assert.ok(!/html\s*\{\s*font-size:/.test(cssText));

    const jsRes = await fetch(`${baseUrl}/app.js`);
    assert.equal(jsRes.status, 200);
    assert.equal(jsRes.headers.get('x-content-type-options'), 'nosniff');
    const jsText = await jsRes.text();
    assert.match(jsText, /from '\.\/modules\/dom\.js'/);
    assert.match(jsText, /from '\.\/modules\/svg-charts\.js'/);
    assert.match(jsText, /from '\.\/modules\/mcp-catalog\.js'/);
    assert.match(jsText, /from '\.\/modules\/i18n\.js'/);
    assert.match(jsText, /from '\.\/modules\/report-views\.js'/);
    assert.match(jsText, /from '\.\/modules\/validation\.js'/);

    const moduleTexts: string[] = [jsText];
    for (const modPath of [
      '/modules/dom.js',
      '/modules/svg-charts.js',
      '/modules/mcp-catalog.js',
      '/modules/i18n.js',
      '/modules/report-views.js',
      '/modules/validation.js',
      '/modules/share-summary.js',
      '/modules/public-explorer.js',
      '/modules/mcp-results.js',
      '/modules/tool-runner.js',
    ]) {
      const modRes = await fetch(`${baseUrl}${modPath}`);
      assert.equal(modRes.status, 200, `Expected 200 for ${modPath}`);
      assert.equal(modRes.headers.get('x-content-type-options'), 'nosniff');
      assert.match(modRes.headers.get('content-type') ?? '', /application\/javascript/);
      moduleTexts.push(await modRes.text());
    }
    const combinedJs = moduleTexts.join('\n');
    assert.match(combinedJs, /renderSafeHtmlReport/);
    assert.match(combinedJs, /new DOMParser\(\)/);
    assert.match(combinedJs, /createNestedReportTabs/);
    assert.match(combinedJs, /Interactive What-If Simulator/);
    assert.match(combinedJs, /withBusyAction/);
    assert.match(combinedJs, /URL\.createObjectURL/);
    assert.match(combinedJs, /SAFE_SVG_CLASSES/);
    assert.match(combinedJs, /resolveSessionChapterMetadata/);
    assert.match(combinedJs, /closedBy/);
    assert.match(combinedJs, /confirmActionDialog\.addEventListener\('close'/);
    assert.match(combinedJs, /safeSvgChild\.nodeType === Node\.ELEMENT_NODE/);
    assert.match(combinedJs, /const hasMore = Boolean\(data\.next\);/);
    assert.match(combinedJs, /event\.isComposing/);
    assert.match(combinedJs, /aria-invalid/);
    assert.ok(!/\b(innerHTML|outerHTML|insertAdjacentHTML|document\.write)\b/.test(combinedJs));
    assert.ok(!/setAttribute\(\s*['"]style['"]/.test(combinedJs));
    assert.ok(!/\.style\.[a-zA-Z_$]/.test(combinedJs));
  });

  it('serves /api/health without communityUrl, sanitizes /api/config, and resolves dynamic oauthRedirectUri', async () => {
    const config = await loadConfig({ cwd: await makeTempDir(), env: {} });
    config.serverPort = 0;
    const { handle, baseUrl } = await startWebServer(config, {
      tokenStore: new MemoryTokenStore(),
    });

    const port = handle.getPort();
    assert.ok(port > 0);
    assert.equal(
      handle.getEffectiveRedirectUri(),
      `http://127.0.0.1:${port}/api/auth/callback`,
    );

    const healthRes = await fetch(`${baseUrl}/api/health`);
    assert.equal(healthRes.status, 200);
    const health = (await healthRes.json()) as {
      ok: boolean;
      configured: boolean;
      authenticated: boolean;
      redirectUri: string;
    };
    assert.equal(health.ok, true);
    assert.equal(health.configured, false);
    assert.equal(health.authenticated, false);
    assert.equal(health.redirectUri, `http://127.0.0.1:${port}/api/auth/callback`);

    const cfgRes = await fetch(`${baseUrl}/api/config`);
    assert.equal(cfgRes.status, 200);
    const cfgBody = await cfgRes.text();
    assert.ok(!cfgBody.includes('accessToken'));
    assert.ok(!cfgBody.includes('refreshToken'));
  });

  it('proxies /api/public/* GET routes and rejects non-GET methods with 405 Allow: GET', async () => {
    const pubSrv = await startPublicServer();
    const config = await loadConfig({ env: { BEVY_COMMUNITY_URL: pubSrv.baseUrl } });
    config.serverPort = 0;
    const { baseUrl } = await startWebServer(config, {
      tokenStore: new MemoryTokenStore(),
    });

    const chaptersRes = await fetch(`${baseUrl}/api/public/chapters`);
    assert.equal(chaptersRes.status, 200);
    const chapters = (await chaptersRes.json()) as { results: unknown[] };
    assert.equal(chapters.results.length, 3);

    const chEventsRes = await fetch(`${baseUrl}/api/public/chapters/101/events`);
    assert.equal(chEventsRes.status, 200);

    const eventsRes = await fetch(`${baseUrl}/api/public/events?allowsCohosting=true`);
    assert.equal(eventsRes.status, 200);

    const snapshotRes = await fetch(`${baseUrl}/api/public/events/5001`);
    assert.equal(snapshotRes.status, 200);
    const snapshot = (await snapshotRes.json()) as {
      event: { id: number };
      speakers: unknown[];
    };
    assert.equal(snapshot.event.id, 5001);
    assert.equal(snapshot.speakers.length, 2);

    const cohostsRes = await fetch(`${baseUrl}/api/public/events/5001/cohosts`);
    assert.equal(cohostsRes.status, 200);

    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
      const rejected = await fetch(`${baseUrl}/api/public/events/5001`, { method });
      assert.equal(rejected.status, 405);
      assert.equal(rejected.headers.get('allow'), 'GET');
    }
  });

  it('enforces Login-CSRF binding cookie, single-use state, and POST CSRF checks', async () => {
    const mcpSrv = await startMcpServer();
    const tokenStore = new MemoryTokenStore();
    const config = await loadConfig({
      env: {
        BEVY_COMMUNITY_URL: mcpSrv.communityUrl,
        BEVY_OAUTH_CLIENT_ID: 'web-client',
      },
    });
    config.serverPort = 0;

    const { handle, baseUrl } = await startWebServer(config, { tokenStore });
    const port = handle.getPort();

    // 1. POST CSRF rejections
    const wrongContentType = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain' },
      body: '{}',
    });
    assert.equal(wrongContentType.status, 415);

    const crossOrigin = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: 'https://evil.example',
      },
      body: '{}',
    });
    assert.equal(crossOrigin.status, 403);

    const secFetchCrossSite = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Sec-Fetch-Site': 'cross-site',
      },
      body: '{}',
    });
    assert.equal(secFetchCrossSite.status, 403);

    const secFetchSameSite = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Sec-Fetch-Site': 'same-site',
      },
      body: '{}',
    });
    assert.equal(secFetchSameSite.status, 403);

    const badHost = await sendRawHttpPost({
      port,
      path: '/api/auth/login',
      headers: {
        Host: 'evil.example:80',
        'Content-Type': 'application/json',
        'Content-Length': '2',
      },
      body: '{}',
    });
    assert.equal(badHost.statusCode, 403);

    // 2. Valid POST /api/auth/login sets HttpOnly SameSite=Lax cookie
    const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: baseUrl,
        'Sec-Fetch-Site': 'same-origin',
      },
      body: '{}',
    });
    assert.equal(loginRes.status, 200);
    const setCookie = loginRes.headers.get('set-cookie') ?? '';
    assert.match(setCookie, /bevy_oauth_bind=/);
    assert.match(setCookie, /HttpOnly/i);
    assert.match(setCookie, /SameSite=Lax/i);
    const cookiePair = setCookie.split(';')[0]!;

    const loginJson = (await loginRes.json()) as {
      authorizationUrl: string;
      state: string;
    };
    assert.ok(loginJson.state.length > 10);

    // Authorize against mock OAuth server
    const authzRes = await fetch(loginJson.authorizationUrl, { redirect: 'manual' });
    assert.equal(authzRes.status, 302);
    const callbackLocation = authzRes.headers.get('location')!;
    const callbackUrl = new URL(callbackLocation);

    // 3. Mismatched state -> 403 (note: keep first login state intact by sending wrong state!)
    const badStateUrl = new URL(callbackUrl.toString());
    badStateUrl.searchParams.set('state', 'wrong-state');
    const badStateRes = await fetch(badStateUrl.toString(), {
      headers: { Cookie: cookiePair },
    });
    assert.equal(badStateRes.status, 403);

    // 4. Missing binding cookie -> 403 (and consumes state on attempt)
    const noCookieRes = await fetch(callbackUrl.toString());
    assert.equal(noCookieRes.status, 403);

    // Replay same state even WITH cookie -> 403 because single-use state was consumed
    const replayAfterNoCookie = await fetch(callbackUrl.toString(), {
      headers: { Cookie: cookiePair },
    });
    assert.equal(replayAfterNoCookie.status, 403);

    // 5. Fresh valid login + callback WITH cookie -> 200 and stores token
    const login2Res = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
    });
    const cookie2 = (login2Res.headers.get('set-cookie') ?? '').split(';')[0]!;
    const login2Json = (await login2Res.json()) as { authorizationUrl: string };
    const authz2 = await fetch(login2Json.authorizationUrl, { redirect: 'manual' });
    const cb2Location = authz2.headers.get('location')!;

    const cb2Res = await fetch(cb2Location, { headers: { Cookie: cookie2 } });
    assert.equal(cb2Res.status, 200);
    assert.match(await cb2Res.text(), /Authorization Complete/);

    // Replay consumed state -> 403
    const replay2 = await fetch(cb2Location, { headers: { Cookie: cookie2 } });
    assert.equal(replay2.status, 403);

    // Health reflects authenticated: true
    const healthAfter = (await (await fetch(`${baseUrl}/api/health`)).json()) as {
      authenticated: boolean;
    };
    assert.equal(healthAfter.authenticated, true);

    // 6. Logout clears token
    const logoutRes = await fetch(`${baseUrl}/api/auth/logout`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
    });
    assert.equal(logoutRes.status, 200);
    const healthAfterLogout = (await (await fetch(`${baseUrl}/api/health`)).json()) as {
      authenticated: boolean;
    };
    assert.equal(healthAfterLogout.authenticated, false);
  });

  it('executes /api/mcp/tools, all 7 /api/mcp/workflows/* routes, and /api/reports/* formats', async () => {
    const pubSrv = await startPublicServer();
    const mcpSrv = await startMcpServer();
    const tokenStore = new MemoryTokenStore();
    await seedMcpToken(tokenStore, mcpSrv, pubSrv.baseUrl, 'combo-client');

    const config = await loadConfig({
      env: {
        BEVY_COMMUNITY_URL: pubSrv.baseUrl,
        BEVY_MCP_ENDPOINT: mcpSrv.mcpEndpoint,
        BEVY_OAUTH_CLIENT_ID: 'combo-client',
      },
    });
    config.serverPort = 0;

    const { baseUrl } = await startWebServer(config, { tokenStore });

    // MCP tools
    const toolsRes = await fetch(`${baseUrl}/api/mcp/tools`);
    assert.equal(toolsRes.status, 200);
    const toolsJson = (await toolsRes.json()) as { tools: Array<{ name: string }> };
    assert.ok(toolsJson.tools.length >= 10);

    // All 7 workflows
    const postWorkflow = (name: string, body: Record<string, unknown>) =>
      fetch(`${baseUrl}/api/mcp/workflows/${name}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });

    assert.equal(
      (await postWorkflow('draft-event', {
        chapterId: 42,
        title: 'Web Draft Event',
        startDate: '2026-12-12T18:00:00Z',
        isVirtual: true,
      })).status,
      200,
    );
    assert.equal(
      (await postWorkflow('lookup-events', { chapterId: 42, status: 'Draft' })).status,
      200,
    );
    assert.equal(
      (await postWorkflow('checkin', { eventId: 101, attendeeId: 'att-2' })).status,
      200,
    );
    assert.equal(
      (await postWorkflow('moderation', { chapterId: 42 })).status,
      200,
    );
    assert.equal(
      (await postWorkflow('chapter-info', { chapterId: 42 })).status,
      200,
    );
    assert.equal(
      (await postWorkflow('search', { query: 'Summit' })).status,
      200,
    );
    const transcriptRes = await postWorkflow('transcripts', {
      eventId: 101,
      summarize: true,
    });
    assert.equal(transcriptRes.status, 200);
    const transcriptJson = (await transcriptRes.json()) as { summary: string };
    assert.ok(transcriptJson.summary.length > 0);

    // Reports across all 4 formats
    for (const [format, expectedType] of [
      ['json', 'application/json'],
      ['markdown', 'text/markdown'],
      ['csv', 'text/csv'],
      ['html', 'text/html'],
    ] as const) {
      const evRes = await fetch(
        `${baseUrl}/api/reports/event/5001?format=${format}&includeMcp=true&download=true`,
      );
      assert.equal(evRes.status, 200);
      assert.ok((evRes.headers.get('content-type') ?? '').includes(expectedType));
      if (format === 'html') {
        assert.equal(evRes.headers.get('content-security-policy'), REPORT_HTML_CSP_HEADER);
      }
      assert.match(evRes.headers.get('content-disposition') ?? '', /^attachment; filename="event-5001-report\./);
      const evText = await evRes.text();
      assert.ok(evText.length > 50);

      const chRes = await fetch(
        `${baseUrl}/api/reports/chapter/101?format=${format}&includeMcp=false`,
      );
      assert.equal(chRes.status, 200);
      assert.ok((chRes.headers.get('content-type') ?? '').includes(expectedType));
    }

    const invalidFormatRes = await fetch(`${baseUrl}/api/reports/event/5001?format=xml`);
    assert.equal(invalidFormatRes.status, 400);
  });

  it('validates applyRuntimeConfigUpdate for SSRF, HTTPS, immutable fields, and re-validation', async () => {
    const base = await loadConfig({ cwd: await makeTempDir(), env: {} });

    const updated = applyRuntimeConfigUpdate(base, {
      communityUrl: 'https://community.example.com/',
      oauthClientId: '  adhoc-client  ',
      oauthScopes: 'organizer:read organizer:write',
      requestTimeoutMs: 20_000,
      publicMaxPages: '12',
    });
    assert.equal(updated.communityUrl, 'https://community.example.com');
    assert.equal(
      updated.agentSetupUrl,
      'https://community.example.com/agent-setup/prompt.md',
    );
    assert.equal(updated.oauthClientId, 'adhoc-client');
    assert.deepEqual(updated.oauthScopes, ['organizer:read', 'organizer:write']);
    assert.equal(updated.requestTimeoutMs, 20_000);
    assert.equal(updated.publicMaxPages, 12);
    assert.equal(base.communityUrl, undefined);

    const switched = applyRuntimeConfigUpdate(updated, {
      communityUrl: 'https://second.example.com',
    });
    assert.equal(
      switched.agentSetupUrl,
      'https://second.example.com/agent-setup/prompt.md',
    );

    assert.throws(
      () =>
        applyRuntimeConfigUpdate(base, {
          communityUrl: 'http://169.254.169.254',
          allowInsecureHttp: true,
        }),
      /link-local or cloud metadata/,
    );

    assert.throws(
      () =>
        applyRuntimeConfigUpdate(base, {
          communityUrl: 'http://remote.example.com',
          allowInsecureHttp: false,
        }),
      /requires https:\/\//,
    );

    for (const immutableField of ['tokenStorePath', 'serverHost', 'serverPort'] as const) {
      assert.throws(
        () => applyRuntimeConfigUpdate(base, { [immutableField]: 'override' }),
        /cannot be modified at runtime/,
      );
    }

    const insecureAllowed = applyRuntimeConfigUpdate(base, {
      communityUrl: 'http://remote.example.com',
      allowInsecureHttp: true,
    });
    assert.equal(insecureAllowed.communityUrl, 'http://remote.example.com');
    assert.throws(
      () => applyRuntimeConfigUpdate(insecureAllowed, { allowInsecureHttp: false }),
      /requires https:\/\//,
    );
  });

  it('enforces CSRF on POST /api/config and supports ad-hoc runtime config & reset in web UI', async () => {
    const pubSrv = await startPublicServer();
    const mcpSrv = await startMcpServer();
    const tokenStore = new MemoryTokenStore();
    const startupConfig = await loadConfig({ cwd: await makeTempDir(), env: {} });
    startupConfig.serverPort = 0;

    const { baseUrl } = await startWebServer(startupConfig, { tokenStore });

    // Initial unconfigured state
    const initialHealth = (await (await fetch(`${baseUrl}/api/health`)).json()) as {
      configured: boolean;
      communityUrl: string | null;
    };
    assert.equal(initialHealth.configured, false);
    assert.equal(initialHealth.communityUrl, null);

    // CSRF checks on POST /api/config and /api/config/reset
    const wrongCt = await fetch(`${baseUrl}/api/config`, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain' },
      body: '{}',
    });
    assert.equal(wrongCt.status, 415);

    const crossOrigin = await fetch(`${baseUrl}/api/config`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: 'https://evil.example',
      },
      body: JSON.stringify({ communityUrl: pubSrv.baseUrl }),
    });
    assert.equal(crossOrigin.status, 403);

    const crossSite = await fetch(`${baseUrl}/api/config/reset`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Sec-Fetch-Site': 'cross-site',
      },
      body: '{}',
    });
    assert.equal(crossSite.status, 403);

    // Apply ad-hoc config pointing to mock public & MCP servers
    const applyRes = await fetch(`${baseUrl}/api/config`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: baseUrl,
        'Sec-Fetch-Site': 'same-origin',
      },
      body: JSON.stringify({
        communityUrl: pubSrv.baseUrl,
        mcpEndpoint: mcpSrv.mcpEndpoint,
        oauthClientId: 'adhoc-web-client',
        oauthScopes: 'organizer:read organizer:write',
      }),
    });
    assert.equal(applyRes.status, 200);
    const applyJson = (await applyRes.json()) as {
      ok: boolean;
      config: { communityUrl: string; mcpEndpoint: string; oauthClientId: string };
      health: { configured: boolean; communityUrl: string; mcpEndpoint: string };
    };
    assert.equal(applyJson.ok, true);
    assert.equal(applyJson.health.configured, true);
    assert.equal(applyJson.health.communityUrl, pubSrv.baseUrl);
    assert.equal(applyJson.config.oauthClientId, 'adhoc-web-client');

    // Public API proxy now works with the ad-hoc community URL
    const chaptersRes = await fetch(`${baseUrl}/api/public/chapters`);
    assert.equal(chaptersRes.status, 200);
    const chaptersJson = (await chaptersRes.json()) as { results: unknown[] };
    assert.equal(chaptersJson.results.length, 3);

    // OAuth login uses the newly configured MCP endpoint and clientId
    const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
    });
    assert.equal(loginRes.status, 200);
    const loginJson = (await loginRes.json()) as { authorizationUrl: string; state: string };
    const authUrl = new URL(loginJson.authorizationUrl);
    assert.equal(authUrl.searchParams.get('client_id'), 'adhoc-web-client');

    const authzRes = await fetch(loginJson.authorizationUrl, { redirect: 'manual' });
    const oldCallbackUrl = authzRes.headers.get('location')!;
    const cookiePair = (loginRes.headers.get('set-cookie') ?? '').split(';')[0]!;

    // Reconfiguring clears pending OAuth states
    const reconfigRes = await fetch(`${baseUrl}/api/config`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        communityUrl: mcpSrv.communityUrl,
        mcpEndpoint: null,
        oauthClientId: 'second-client',
      }),
    });
    assert.equal(reconfigRes.status, 200);

    const staleCallbackRes = await fetch(oldCallbackUrl, {
      headers: { Cookie: cookiePair },
    });
    assert.equal(staleCallbackRes.status, 403);

    // Reset restores startup defaults
    const resetRes = await fetch(`${baseUrl}/api/config/reset`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
    });
    assert.equal(resetRes.status, 200);
    const resetJson = (await resetRes.json()) as {
      ok: boolean;
      health: { configured: boolean; communityUrl: string | null };
    };
    assert.equal(resetJson.ok, true);
    assert.equal(resetJson.health.configured, false);
    assert.equal(resetJson.health.communityUrl, null);
  });

  it('supports year filtering and validation on GET /api/reports/chapter/:chapter', async () => {
    const pubSrv = await startPublicServer();
    const config = await loadConfig({
      env: { BEVY_COMMUNITY_URL: pubSrv.baseUrl },
    });
    config.serverPort = 0;

    const { baseUrl } = await startWebServer(config, {
      tokenStore: new MemoryTokenStore(),
    });

    const filteredRes = await fetch(
      `${baseUrl}/api/reports/chapter/101?format=json&year=2026&download=true`,
    );
    assert.equal(filteredRes.status, 200);
    assert.match(
      filteredRes.headers.get('content-disposition') ?? '',
      /chapter-101-2026-report\.json/,
    );
    const filteredJson = (await filteredRes.json()) as {
      metadata: { year: number | null; availableYears: number[] };
      events: Array<{ event: { startDate: string | null } }>;
    };
    assert.equal(filteredJson.metadata.year, 2026);
    assert.ok(filteredJson.metadata.availableYears.includes(2026));
    assert.ok(filteredJson.events.length >= 1);

    const emptyYearRes = await fetch(
      `${baseUrl}/api/reports/chapter/101?format=json&year=2019`,
    );
    assert.equal(emptyYearRes.status, 200);
    const emptyYearJson = (await emptyYearRes.json()) as {
      metadata: { year: number | null };
      metrics: { totalEvents: number };
    };
    assert.equal(emptyYearJson.metadata.year, 2019);
    assert.equal(emptyYearJson.metrics.totalEvents, 0);

    const invalidYearRes = await fetch(
      `${baseUrl}/api/reports/chapter/101?format=json&year=abcd`,
    );
    assert.equal(invalidYearRes.status, 400);
  });

  it('filters chapter public events by search keyword and year on GET /api/public/chapters/:chapter/events', async () => {
    const pubSrv = await startPublicServer({
      chapters: [{ id: 101, title: 'SF Cloud', slug: 'sf-cloud' }],
      events: [
        {
          id: 5001,
          title: 'Zero Trust & Streamable MCP Workshop',
          chapter_id: 101,
          start_date: '2026-10-15T17:00:00Z',
        },
        {
          id: 5002,
          title: 'DevFest 2025 Keynote',
          chapter_id: 101,
          start_date: '2025-11-01T17:00:00Z',
        },
      ],
    });
    const config = await loadConfig({
      env: { BEVY_COMMUNITY_URL: pubSrv.baseUrl },
    });
    config.serverPort = 0;

    const { baseUrl } = await startWebServer(config, {
      tokenStore: new MemoryTokenStore(),
    });

    const searchRes = await fetch(
      `${baseUrl}/api/public/chapters/101/events?search=Workshop&year=2026`,
    );
    assert.equal(searchRes.status, 200);
    const searchJson = (await searchRes.json()) as {
      count: number;
      results: Array<{ id: number; title: string }>;
    };
    assert.equal(searchJson.count, 1);
    assert.equal(searchJson.results.length, 1);
    assert.equal(searchJson.results[0]?.id, 5001);

    const yearOnlyRes = await fetch(`${baseUrl}/api/public/chapters/101/events?year=2025`);
    assert.equal(yearOnlyRes.status, 200);
    const yearOnlyJson = (await yearOnlyRes.json()) as {
      results: Array<{ id: number }>;
    };
    assert.equal(yearOnlyJson.results.length, 1);
    assert.equal(yearOnlyJson.results[0]?.id, 5002);
  });

  it('stores organizerSessionId in RAM only without leaking via /api/config or /api/health', async () => {
    const config = await loadConfig({ cwd: await makeTempDir(), env: {} });
    config.serverPort = 0;
    const { baseUrl } = await startWebServer(config, {
      tokenStore: new MemoryTokenStore(),
    });

    const secretCookie = 'bevy-super-secret-session-token-999';
    const setRes = await fetch(`${baseUrl}/api/config`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ organizerSessionId: secretCookie }),
    });
    assert.equal(setRes.status, 200);
    const setText = await setRes.text();
    assert.ok(!setText.includes(secretCookie));
    const setJson = JSON.parse(setText) as {
      config: { hasOrganizerSession: boolean };
      health: { hasOrganizerSession: boolean };
    };
    assert.equal(setJson.config.hasOrganizerSession, true);
    assert.equal(setJson.health.hasOrganizerSession, true);

    const cfgText = await (await fetch(`${baseUrl}/api/config`)).text();
    assert.ok(!cfgText.includes(secretCookie));
    assert.equal((JSON.parse(cfgText) as { hasOrganizerSession: boolean }).hasOrganizerSession, true);

    const clearRes = await fetch(`${baseUrl}/api/config`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ organizerSessionId: null }),
    });
    assert.equal(clearRes.status, 200);
    const clearJson = (await clearRes.json()) as {
      config: { hasOrganizerSession: boolean };
      health: { hasOrganizerSession: boolean };
    };
    assert.equal(clearJson.config.hasOrganizerSession, false);
    assert.equal(clearJson.health.hasOrganizerSession, false);
  });

  it('defaults oauthRedirectUri to 127.0.0.1 for LAN hosts and supports POST /api/auth/complete with Login-CSRF checks', async () => {
    const mcpSrv = await startMcpServer();
    const tokenStore = new MemoryTokenStore();
    const config = await loadConfig({
      cwd: await makeTempDir(),
      env: {
        BEVY_COMMUNITY_URL: mcpSrv.communityUrl,
        BEVY_OAUTH_CLIENT_ID: 'lan-client',
      },
    });
    config.serverPort = 0;

    // 1. Verify getEffectiveRedirectUri() falls back to 127.0.0.1 even when serverHost is a LAN IP
    const lanHandle = createWebServer(
      { ...config, serverHost: '192.0.2.10', serverPort: 3847 },
      { tokenStore: new MemoryTokenStore() },
    );
    assert.equal(
      lanHandle.getEffectiveRedirectUri(),
      'http://127.0.0.1:3847/api/auth/callback',
    );

    // 2. Verify POST /api/auth/complete enforces binding cookie, single-use state, and completes OAuth
    const { baseUrl } = await startWebServer(config, { tokenStore });

    const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
    });
    assert.equal(loginRes.status, 200);
    const cookiePair = (loginRes.headers.get('set-cookie') ?? '').split(';')[0]!;
    const loginJson = (await loginRes.json()) as { authorizationUrl: string };
    const authzRes = await fetch(loginJson.authorizationUrl, { redirect: 'manual' });
    const callbackUrl = authzRes.headers.get('location')!;

    // Reject missing binding cookie (and consume state)
    const missingCookieRes = await fetch(`${baseUrl}/api/auth/complete`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ callbackUrl }),
    });
    assert.equal(missingCookieRes.status, 403);

    // Fresh login + valid binding cookie -> 200 and authenticated: true
    const login2Res = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
    });
    const cookie2 = (login2Res.headers.get('set-cookie') ?? '').split(';')[0]!;
    const login2Json = (await login2Res.json()) as { authorizationUrl: string };
    const authz2 = await fetch(login2Json.authorizationUrl, { redirect: 'manual' });
    const callback2Url = authz2.headers.get('location')!;

    const completeRes = await fetch(`${baseUrl}/api/auth/complete`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: cookie2,
      },
      body: JSON.stringify({ callbackUrl: callback2Url }),
    });
    assert.equal(completeRes.status, 200);
    const completeJson = (await completeRes.json()) as {
      ok: boolean;
      authenticated: boolean;
      health: { authenticated: boolean };
    };
    assert.equal(completeJson.ok, true);
    assert.equal(completeJson.authenticated, true);
    assert.equal(completeJson.health.authenticated, true);

    // Replay consumed state -> 403
    const replayRes = await fetch(`${baseUrl}/api/auth/complete`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie2 },
      body: JSON.stringify({ callbackUrl: callback2Url }),
    });
    assert.equal(replayRes.status, 403);
    assert.ok(cookiePair.startsWith('bevy_oauth_bind='));
  });

  it('exposes grantedScopes on /api/health, GET /api/mcp/my-chapters, generic MCP tool runner, new workflows, and /api/organizer/* routes', async () => {
    const pubSrv = await startPublicServer();
    const mcpSrv = await startMcpServer();
    const tokenStore = new MemoryTokenStore();
    await seedMcpToken(tokenStore, mcpSrv, pubSrv.baseUrl, 'full-client');

    const config = await loadConfig({
      env: {
        BEVY_COMMUNITY_URL: pubSrv.baseUrl,
        BEVY_MCP_ENDPOINT: mcpSrv.mcpEndpoint,
        BEVY_OAUTH_CLIENT_ID: 'full-client',
      },
    });
    config.serverPort = 0;

    // 1. Authenticated web server with stubbed organizer client
    const stubOrganizer = {
      fetchEventAnalyticsData: async () => null,
      listCohostCandidateChapters: async () => [{ id: 102, title: 'GDG Ottawa', slug: 'gdg-ottawa' }],
      setEventAllowsCohosting: async (eventId: string | number, allowsCohosting: boolean) => ({
        eventId,
        allowsCohosting,
      }),
      addCohostChapters: async (eventId: string | number, chapterIds: Array<string | number>) => ({
        eventId,
        addedChapters: chapterIds,
      }),
      addAllChaptersAsCohosts: async (eventId: string | number) => ({
        eventId,
        addedAll: true,
      }),
      getEventTickets: async () => [{ id: 1, title: 'GA', price: 0, capacity: 100, available: 50, sold: 50, visible: true, accessCodeRequired: false }],
      getEventDiscounts: async () => [{ id: 9, code: 'FREE100', discountPct: 100, totalCount: 10, availableCount: 5, usedCount: 5 }],
    };

    const { baseUrl } = await startWebServer(config, {
      tokenStore,
      organizerApiClient: stubOrganizer as never,
    });

    // /api/health includes grantedScopes without leaking tokens
    const healthRes = await fetch(`${baseUrl}/api/health`);
    assert.equal(healthRes.status, 200);
    const healthBody = await healthRes.text();
    assert.ok(!healthBody.includes('atk_'));
    const health = JSON.parse(healthBody) as { authenticated: boolean; grantedScopes: string[] };
    assert.equal(health.authenticated, true);
    assert.ok(Array.isArray(health.grantedScopes));
    assert.ok(health.grantedScopes.length > 0);

    // GET /api/mcp/my-chapters
    const myChRes = await fetch(`${baseUrl}/api/mcp/my-chapters`);
    assert.equal(myChRes.status, 200);
    const myChJson = (await myChRes.json()) as { chapters: Array<{ id: number; role?: string }>; source: string };
    assert.equal(myChJson.source, 'mcp');
    assert.equal(myChJson.chapters[0]?.id, 42);

    // Generic tool runner CSRF + unknown tool + valid tool
    const badCsrf = await fetch(`${baseUrl}/api/mcp/tools/get_forum_moderation_counts/call`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: 'https://evil.example' },
      body: JSON.stringify({ args: {} }),
    });
    assert.equal(badCsrf.status, 403);

    const unknownTool = await fetch(`${baseUrl}/api/mcp/tools/not_a_real_tool/call`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ args: {} }),
    });
    assert.equal(unknownTool.status, 404);

    const validTool = await fetch(`${baseUrl}/api/mcp/tools/get_forum_moderation_counts/call`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ args: {} }),
    });
    assert.equal(validTool.status, 200);

    // New dedicated workflows
    const postWorkflow = (name: string, body: Record<string, unknown>) =>
      fetch(`${baseUrl}/api/mcp/workflows/${name}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });

    assert.equal((await postWorkflow('my-chapters', {})).status, 200);
    assert.equal((await postWorkflow('update-event', { eventId: 101, title: 'Updated' })).status, 200);
    assert.equal((await postWorkflow('recordings', { eventId: 101 })).status, 200);
    assert.equal((await postWorkflow('analytics-dashboard', {})).status, 200);
    assert.equal((await postWorkflow('analytics-dashboard', { dashboard: 'event-overview' })).status, 200);
    assert.equal((await postWorkflow('moderation-counts', {})).status, 200);

    // /api/organizer/* authenticated routes
    assert.equal((await fetch(`${baseUrl}/api/organizer/events/5001/tickets`)).status, 200);
    assert.equal((await fetch(`${baseUrl}/api/organizer/events/5001/discounts`)).status, 200);
    assert.equal((await fetch(`${baseUrl}/api/organizer/events/5001/cohost-candidates`)).status, 200);
    assert.equal(
      (await fetch(`${baseUrl}/api/organizer/events/5001/cohosting`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ allowsCohosting: true }),
      })).status,
      200,
    );
    assert.equal(
      (await fetch(`${baseUrl}/api/organizer/events/5001/cohosts`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ chapterIds: [102] }),
      })).status,
      200,
    );
    assert.equal(
      (await fetch(`${baseUrl}/api/organizer/events/5001/cohosts`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ addAll: true }),
      })).status,
      200,
    );
    // CSRF rejection on organizer POST
    assert.equal(
      (await fetch(`${baseUrl}/api/organizer/events/5001/cohosting`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Sec-Fetch-Site': 'cross-site' },
        body: JSON.stringify({ allowsCohosting: false }),
      })).status,
      403,
    );

    // 2. Unauthenticated server rejects /api/organizer/* with 401
    const unauthCfg = await loadConfig({
      cwd: await makeTempDir(),
      env: { BEVY_COMMUNITY_URL: pubSrv.baseUrl },
    });
    unauthCfg.serverPort = 0;
    const unauthSrv = await startWebServer(unauthCfg, { tokenStore: new MemoryTokenStore() });
    assert.equal((await fetch(`${unauthSrv.baseUrl}/api/organizer/events/5001/tickets`)).status, 401);
    assert.equal((await fetch(`${unauthSrv.baseUrl}/favicon.ico`)).status, 204);
  });
});
