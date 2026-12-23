import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

async function loadPlaywright() {
  for (const pkg of ['playwright', 'playwright-core']) {
    try {
      return await import(pkg);
    } catch {
      // Try next candidate or global/local fallback
    }
  }
  const req = createRequire(import.meta.url);
  const candidates = [
    path.join(rootDir, 'node_modules', 'playwright'),
    path.join(rootDir, 'node_modules', 'playwright-core'),
  ];
  for (const candidate of candidates) {
    if (existsSync(candidate)) {
      return req(candidate);
    }
  }
  throw new Error(
    'Playwright is not installed. Run `npm install --no-save playwright && npx playwright install chromium` (automated in CI) before running `npm run test:e2e`.',
  );
}

async function main() {
  const optional = process.argv.includes('--optional');
  let pw;
  try {
    pw = await loadPlaywright();
  } catch (err) {
    if (optional) {
      console.log(`SKIP E2E: ${err instanceof Error ? err.message : String(err)}`);
      return;
    }
    throw err;
  }

  const distServerUrl = pathToFileURL(path.join(rootDir, 'dist', 'src', 'web', 'server.js')).href;
  const distConfigUrl = pathToFileURL(path.join(rootDir, 'dist', 'src', 'config', 'config.js')).href;
  const distTokenUrl = pathToFileURL(path.join(rootDir, 'dist', 'src', 'mcp', 'token-store.js')).href;
  const distOAuthUrl = pathToFileURL(path.join(rootDir, 'dist', 'src', 'mcp', 'oauth.js')).href;
  const mockPubUrl = pathToFileURL(path.join(rootDir, 'dist', 'test', 'mocks', 'mock-bevy-public-server.js')).href;
  const mockMcpUrl = pathToFileURL(path.join(rootDir, 'dist', 'test', 'mocks', 'mock-mcp-oauth-server.js')).href;

  const [
    { createWebServer },
    { loadConfig },
    { MemoryTokenStore },
    { OAuthClient },
    { MockBevyPublicServer },
    { MockMcpOAuthServer },
  ] = await Promise.all([
    import(distServerUrl),
    import(distConfigUrl),
    import(distTokenUrl),
    import(distOAuthUrl),
    import(mockPubUrl),
    import(mockMcpUrl),
  ]);

  const pubSrv = new MockBevyPublicServer();
  const mcpSrv = new MockMcpOAuthServer();
  await pubSrv.start();
  await mcpSrv.start();

  // Align mock public chapter events with MockMcpOAuthServer.get_my_chapters ({ id: 42, slug: 'seattle-cloud' })
  const seattleEventsPayload = {
    count: 1,
    next: null,
    previous: null,
    results: [
      {
        id: 5001,
        title: 'Seattle Cloud Meetup',
        status: 'Published',
        event_type_title: 'Meetup',
        start_date: '2026-10-15T18:00:00Z',
        chapter: 42,
      },
    ],
  };
  pubSrv.setRouteOverride('/api/chapter/seattle-cloud/event/', {
    statusCode: 200,
    json: seattleEventsPayload,
  });
  pubSrv.setRouteOverride('/api/chapter/42/event/', {
    statusCode: 200,
    json: seattleEventsPayload,
  });

  const tokenStore = new MemoryTokenStore();
  const unauthConfig = await loadConfig({
    env: {
      BEVY_COMMUNITY_URL: pubSrv.baseUrl,
      BEVY_MCP_ENDPOINT: mcpSrv.mcpEndpoint,
      BEVY_OAUTH_CLIENT_ID: 'e2e-client',
      BEVY_SERVER_HOST: '127.0.0.1',
      BEVY_SERVER_PORT: '0',
    },
  });

  const webSrv = createWebServer(unauthConfig, { tokenStore });
  await webSrv.start();
  const baseUrl = `http://127.0.0.1:${webSrv.getPort()}`;

  const browser = await pw.chromium.launch({ headless: true });
  const pageErrors = [];
  const cspViolations = [];
  const badResponses = [];

  try {
    // 1. Public Mode Flow & Reload Persistence
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();
    page.on('pageerror', (err) => pageErrors.push(err.message));
    page.on('console', (msg) => {
      if (msg.type() === 'error') {
        const text = msg.text();
        if (!text.includes('400') && !text.includes('401')) {
          badResponses.push(`console.error: ${text}`);
        }
      }
    });
    page.on('response', (res) => {
      if (res.status() === 404 || res.status() >= 500) {
        badResponses.push(`${res.status()} ${res.url()}`);
      }
    });
    await page.addInitScript(() => {
      document.addEventListener('securitypolicyviolation', (e) => {
        window.__cspViolations = window.__cspViolations || [];
        window.__cspViolations.push(`${e.violatedDirective}: ${e.blockedURI}`);
      });
    });

    await page.goto(baseUrl, { waitUntil: 'networkidle' });
    assert.equal(await page.locator('#onboarding-gate').isVisible(), true, 'Onboarding gate should show initially');
    assert.equal(await page.locator('#gate-step-auth').isVisible(), true, 'Step 1 auth should show initially');
    assert.equal(await page.getAttribute('html', 'data-theme'), 'dark', 'Dark mode should be the default theme');
    assert.equal(await page.getAttribute('html', 'lang'), 'en', 'English should be the default language');

    // Toggle theme to light and language to French, verify persistence across reload, then restore defaults
    await page.click('#btn-theme-toggle');
    assert.equal(await page.getAttribute('html', 'data-theme'), 'light', 'Theme toggle should switch to light mode');
    await page.click('#btn-lang-fr');
    assert.equal(await page.getAttribute('html', 'lang'), 'fr', 'Language toggle should switch to French');
    assert.equal(await page.locator('#tab-public').textContent().then((s) => s.trim()), 'Explorateur public');
    await page.reload({ waitUntil: 'networkidle' });
    assert.equal(await page.getAttribute('html', 'data-theme'), 'light', 'Light mode should persist across reload');
    assert.equal(await page.getAttribute('html', 'lang'), 'fr', 'French language should persist across reload');
    await page.click('#btn-theme-toggle');
    await page.click('#btn-lang-en');
    assert.equal(await page.getAttribute('html', 'data-theme'), 'dark');
    assert.equal(await page.getAttribute('html', 'lang'), 'en');

    await page.click('#btn-gate-skip-public');
    await page.waitForSelector('#tabs-bar, .tabs-bar', { state: 'visible' });
    assert.equal(await page.locator('#onboarding-gate').isVisible(), false, 'Gate should hide in public mode');

    // Reload preserves public mode skip
    await page.reload({ waitUntil: 'networkidle' });
    assert.equal(await page.locator('#onboarding-gate').isVisible(), false, 'Public mode skip should persist across reload');

    // Keyboard tab navigation & hash sync
    await page.focus('#tab-public');
    await page.keyboard.press('ArrowRight');
    assert.equal(await page.getAttribute('#tab-mcp', 'aria-selected'), 'true');
    assert.match(page.url(), /#tab=mcp/);
    await page.keyboard.press('End');
    assert.equal(await page.getAttribute('#tab-auth', 'aria-selected'), 'true');
    await page.keyboard.press('Home');
    assert.equal(await page.getAttribute('#tab-public', 'aria-selected'), 'true');

    // Header chapter picker Escape close & focus restore
    await page.click('#badge-chapter');
    assert.equal(await page.locator('#chapter-picker-dialog').isVisible(), true);
    await page.keyboard.press('Escape');
    assert.equal(await page.locator('#chapter-picker-dialog').isVisible(), false);

    // Responsive check at 390x844 mobile (Light & Dark)
    for (const colorScheme of ['light', 'dark']) {
      await page.emulateMedia({ colorScheme });
      await page.setViewportSize({ width: 390, height: 844 });
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);
      assert.equal(overflow, false, `Horizontal overflow detected on mobile (${colorScheme})`);
      const bannerPos = await page.evaluate(() => getComputedStyle(document.querySelector('.banner-region')).position);
      assert.equal(bannerPos, 'static', 'Mobile .banner-region must not be sticky');
      await page.click('#tab-reports');
      const cbWidth = await page.locator('#report-include-mcp').evaluate((el) => el.getBoundingClientRect().width);
      assert.ok(cbWidth >= 17, `Checkbox #report-include-mcp shrunk on mobile (${cbWidth}px)`);
    }

    // 2. Authenticated Flow: Seed token, Step 2 get_my_chapters, Tool Runner Raw JSON Override, Confirm Dialog backdrop close, HTML report SVG preview
    const oauth = new OAuthClient({ config: unauthConfig, tokenStore });
    const pair = mcpSrv.issueTokenPair({ clientId: 'e2e-client', scope: 'event:read event:write user:read forum:read forum:moderate' });
    await tokenStore.set(await oauth.getCompositeStoreKey(), {
      communityUrl: pubSrv.baseUrl,
      mcpEndpoint: mcpSrv.mcpEndpoint,
      issuer: mcpSrv.issuer,
      clientId: 'e2e-client',
      accessToken: pair.accessToken,
      refreshToken: pair.refreshToken,
      tokenType: 'Bearer',
      scope: 'event:read event:write user:read forum:read forum:moderate',
    });

    const authPage = await context.newPage();
    authPage.on('pageerror', (err) => pageErrors.push(err.message));
    authPage.on('console', (msg) => {
      if (msg.type() === 'error') {
        const text = msg.text();
        if (!text.includes('400') && !text.includes('401')) {
          badResponses.push(`auth console.error: ${text}`);
        }
      }
    });
    authPage.on('response', (res) => {
      if (res.status() === 404 || res.status() >= 500) {
        badResponses.push(`auth ${res.status()} ${res.url()}`);
      }
    });
    await authPage.addInitScript(() => {
      document.addEventListener('securitypolicyviolation', (e) => {
        window.__cspViolations = window.__cspViolations || [];
        window.__cspViolations.push(`${e.violatedDirective}: ${e.blockedURI}`);
      });
    });
    await authPage.setViewportSize({ width: 1440, height: 900 });
    await authPage.goto(baseUrl, { waitUntil: 'networkidle' });
    await authPage.evaluate(() => window.sessionStorage.clear());
    await authPage.reload({ waitUntil: 'networkidle' });

    // Step 2 displays Your Organized Chapters from get_my_chapters
    await authPage.waitForSelector('#gate-step-chapter:not([hidden])');
    await authPage.waitForSelector('text=Your Organized Chapters');
    await authPage.click('#gate-chapter-results button:has-text("Select")');
    await authPage.waitForSelector('.tabs-bar:not([hidden])');

    // Public Explorer auto-loaded events for the selected chapter
    await authPage.waitForSelector('#public-events-output table');
    const eventsText = await authPage.locator('#public-events-output').textContent();
    assert.match(eventsText || '', /Seattle Cloud Meetup/, 'Expected selected chapter events to auto-load');

    // Tab 2: Discover Tools -> Tool Runner Raw JSON Override bypasses required inputs
    await authPage.click('#tab-mcp');
    await authPage.click('#btn-mcp-tools');
    await authPage.waitForSelector('#mcp-tools-output .tool-scope-strip');
    await authPage.locator('#mcp-tools-output tr', { hasText: 'update_event' }).locator('button:has-text("Run Tool")').click();
    await authPage.waitForSelector('#mcp-tool-runner-dialog[open]');
    await authPage.click('#mcp-tool-runner-dialog summary');
    await authPage.fill('#mcp-tool-runner-raw-json', '{"event_id":"101","title":"E2E Updated"}');
    // Required generated field should no longer block submission
    const requiredLeft = await authPage.locator('#mcp-tool-runner-fields [required]').count();
    assert.equal(requiredLeft, 0, 'Raw JSON override should clear required attributes on generated fields');
    await authPage.click('#btn-tool-runner-close');

    // Confirm dialog backdrop close must settle promise and re-enable trigger button
    await authPage.fill('#update-event-id', '101');
    await authPage.click('#form-mcp-update-event button[type="submit"]');
    await authPage.waitForSelector('#confirm-action-dialog[open]');
    await authPage.mouse.click(10, 10);
    await authPage.waitForTimeout(150);
    const submitDisabled = await authPage.locator('#form-mcp-update-event button[type="submit"]').isDisabled();
    assert.equal(submitDisabled, false, 'Confirm dialog backdrop close must settle promise and re-enable submit button');

    // Reports Tab: auto-checked Include MCP when signed in + HTML preview renders cleanly
    await authPage.click('#tab-reports');
    assert.equal(await authPage.isChecked('#report-include-mcp'), true, 'Include MCP should auto-check when signed in via OAuth');
    await authPage.fill('#report-target', '5001');
    await authPage.selectOption('#report-format', 'html');
    await authPage.click('#form-reports button[type="submit"]');
    await authPage.waitForSelector('#report-output .html-report-preview');

    // Check CSP violations
    const v1 = await page.evaluate(() => window.__cspViolations || []);
    const v2 = await authPage.evaluate(() => window.__cspViolations || []);
    cspViolations.push(...v1, ...v2);

    assert.deepEqual(pageErrors, [], `Page errors detected: ${pageErrors.join('; ')}`);
    assert.deepEqual(cspViolations, [], `CSP violations detected: ${cspViolations.join('; ')}`);
    assert.deepEqual(badResponses, [], `Unexpected HTTP/console errors: ${badResponses.join('; ')}`);

    console.log('E2E Browser Suite PASSED: public mode, reload stickiness, keyboard tabs, dialogs, mobile/dark layout, get_my_chapters, tool runner Raw JSON override, confirm dialog backdrop recovery, and HTML report preview.');
  } finally {
    await Promise.allSettled([
      browser.close(),
      webSrv.stop(),
      pubSrv.close(),
      mcpSrv.stop(),
    ]);
  }
}

main().catch((err) => {
  console.error('E2E failed:', err);
  process.exitCode = 1;
});
