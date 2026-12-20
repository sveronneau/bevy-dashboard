import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, it } from 'node:test';
import {
  DEFAULT_PUBLIC_MAX_PAGES,
  DEFAULT_REQUEST_TIMEOUT_MS,
  DEFAULT_SERVER_HOST,
  DEFAULT_SERVER_PORT,
  type AppConfig,
} from '../src/config/config.js';
import { BevyOrganizerApiClient } from '../src/organizer-api/client.js';

const servers: http.Server[] = [];

afterEach(async () => {
  while (servers.length > 0) {
    const srv = servers.pop()!;
    await new Promise<void>((resolve) => srv.close(() => resolve()));
  }
});

async function startMockServer(
  handler: http.RequestListener,
): Promise<{ baseUrl: string; requests: Array<{ url: string; cookie?: string; auth?: string }> }> {
  const requests: Array<{ url: string; cookie?: string; auth?: string }> = [];
  const srv = http.createServer((req, res) => {
    requests.push({
      url: req.url ?? '/',
      cookie: typeof req.headers.cookie === 'string' ? req.headers.cookie : undefined,
      auth: typeof req.headers.authorization === 'string' ? req.headers.authorization : undefined,
    });
    handler(req, res);
  });
  await new Promise<void>((resolve) => srv.listen(0, '127.0.0.1', () => resolve()));
  servers.push(srv);
  const addr = srv.address() as AddressInfo;
  return { baseUrl: `http://127.0.0.1:${addr.port}`, requests };
}

function makeConfig(communityUrl: string, organizerSessionId?: string): AppConfig {
  return {
    communityUrl,
    organizerSessionId,
    tokenStorePath: './.bevy-manager/tokens.json',
    requestTimeoutMs: DEFAULT_REQUEST_TIMEOUT_MS,
    publicMaxPages: DEFAULT_PUBLIC_MAX_PAGES,
    serverHost: DEFAULT_SERVER_HOST,
    serverPort: DEFAULT_SERVER_PORT,
    allowInsecureHttp: false,
  };
}

describe('BevyOrganizerApiClient', () => {
  it('fetches hidden tiers, promo codes, anonymized velocity, and orders with zero PII retention', async () => {
    const mock = await startMockServer((req, res) => {
      const u = new URL(req.url ?? '/', 'http://127.0.0.1');
      if (req.headers.cookie !== 'sessionid=secret-cookie-value') {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ detail: 'Forbidden' }));
        return;
      }

      const sendJson = (body: unknown) => {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(body));
      };

      if (u.pathname === '/api/ticket/') {
        sendJson({
          results: [
            {
              id: 1,
              title: 'General Admission',
              price: 45,
              total_count: 150,
              available: 50,
              visible: true,
              access_code_required: false,
            },
            {
              id: 2,
              title: 'Students',
              price: 20,
              total_count: 40,
              available: 10,
              visible: false,
              access_code_required: true,
            },
          ],
        });
        return;
      }

      if (u.pathname === '/api/discount/') {
        sendJson({
          results: [
            {
              id: 10,
              code: 'PARTNER25',
              ticket: 1,
              discount_percent: 25,
              total_count: 40,
              available_count: 20,
            },
            {
              id: 11,
              code: 'STUDENTVIP',
              ticket: 2,
              discount_percent: 100,
              total_count: 20,
              available_count: 15,
            },
          ],
        });
        return;
      }

      if (u.pathname === '/api/attendee/') {
        const page = u.searchParams.get('page') ?? '1';
        if (page === '1') {
          sendJson({
            links: { next: `${mock.baseUrl}/api/attendee/?event=128961&page=2` },
            results: [
              {
                id: 1001,
                email: 'alice@secret.example',
                first_name: 'Alice',
                last_name: 'Secret',
                phone_number: '555-0100',
                created_at: '2026-10-01T10:00:00Z',
                checked_in: true,
                ticket_title: 'General Admission',
                discount_code: 'PARTNER25',
              },
            ],
          });
          return;
        }
        sendJson({
          links: { next: null },
          results: [
            {
              id: 1002,
              email: 'bob@secret.example',
              first_name: 'Bob',
              last_name: 'Hidden',
              created_at: '2026-10-02T11:30:00Z',
              checked_in: false,
              ticket_title: 'Students',
              discount_code: 'STUDENTVIP',
            },
          ],
        });
        return;
      }

      if (u.pathname === '/api/order/') {
        const status = u.searchParams.get('status');
        if (status === 'authorized_for_payment') {
          sendJson({
            results: [
              { id: 501, status: 'authorized_for_payment', total_amount: '90.00', buyer_email: 'open@secret.example' },
            ],
          });
          return;
        }
        sendJson({
          results: [
            { id: 500, status: 'paid', total_amount: '180.00', buyer_email: 'paid@secret.example' },
            { id: 501, status: 'authorized_for_payment', total_amount: '90.00', buyer_email: 'open@secret.example' },
          ],
        });
        return;
      }

      res.writeHead(404);
      res.end('{}');
    });

    const client = new BevyOrganizerApiClient(
      makeConfig(mock.baseUrl, 'secret-cookie-value'),
    );
    const data = await client.fetchEventAnalyticsData(128961, { currency: 'CAD' });
    assert.ok(data);
    assert.equal(data.source, 'organizer-session');
    assert.equal(data.tiers.length, 2);
    assert.equal(data.tiers[1]?.visible, false);
    assert.equal(data.tiers[1]?.sold, 30);
    assert.equal(data.discounts.length, 2);
    assert.equal(data.attendees?.totalCount, 2);
    assert.equal(data.attendees?.checkedInCount, 1);
    assert.deepEqual(data.attendees?.registrationDates, [
      { date: '2026-10-01', count: 1 },
      { date: '2026-10-02', count: 1 },
    ]);
    assert.deepEqual(data.orders, {
      paidOrderCount: 1,
      openAbandonedCount: 1,
      grossOrderRevenue: 180,
      openAbandonedValue: 90,
    });

    const serialized = JSON.stringify(data);
    assert.ok(!serialized.includes('secret-cookie-value'));
    assert.ok(!serialized.includes('@secret.example'));
    assert.ok(!serialized.includes('Alice'));
    assert.ok(!serialized.includes('555-0100'));
  });

  it('returns null on HTTP 403 in oauth-api mode and avoids leaking cookie in organizer-session errors', async () => {
    const mock = await startMockServer((_req, res) => {
      res.writeHead(403, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ detail: 'Forbidden' }));
    });

    const client = new BevyOrganizerApiClient(makeConfig(mock.baseUrl));
    const oauthAttempt = await client.fetchEventAnalyticsData(128961, {
      oauthAccessToken: 'oauth-token-123',
    });
    assert.equal(oauthAttempt, null);

    const sessionAttempt = await client.fetchEventAnalyticsData(128961, {
      sessionId: 'super-secret-session-cookie',
    });
    assert.ok(sessionAttempt);
    assert.equal(sessionAttempt.tiers.length, 0);
    assert.equal(sessionAttempt.warnings.length, 1);
    assert.ok(!sessionAttempt.warnings[0]!.includes('super-secret-session-cookie'));
  });

  it('supports standalone tickets, discounts, cohost candidate listing, PATCH allows_cohosting, and POST cohosts', async () => {
    const requests: Array<{ method: string; url: string; body: string }> = [];
    const mock = await startMockServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (chunk) => chunks.push(Buffer.from(chunk)));
      req.on('end', () => {
        const body = Buffer.concat(chunks).toString('utf8');
        requests.push({ method: req.method ?? '', url: req.url ?? '', body });

        res.writeHead(200, { 'Content-Type': 'application/json' });
        if (req.url?.startsWith('/api/chapters_user_can_add_as_cohost/')) {
          res.end(JSON.stringify({ results: [{ id: 102, title: 'GDG Ottawa', slug: 'gdg-ottawa', city: 'Ottawa' }] }));
          return;
        }
        if (req.url?.startsWith('/api/event/128961/') && req.method === 'PATCH') {
          res.end(JSON.stringify({ id: 128961, allows_cohosting: true }));
          return;
        }
        if (req.url?.startsWith('/api/cohosted_event/') && req.method === 'POST') {
          res.end(JSON.stringify({ ok: true, id: 77 }));
          return;
        }
        if (req.url?.startsWith('/api/add_all_chapters_as_event_cohosts/') && req.method === 'POST') {
          res.end(JSON.stringify({ ok: true, added: 15 }));
          return;
        }
        if (req.url?.startsWith('/api/ticket/')) {
          res.end(JSON.stringify({ results: [{ id: 1, title: 'GA', price: 25, total_count: 100, available_count: 60 }] }));
          return;
        }
        if (req.url?.startsWith('/api/discount/')) {
          res.end(JSON.stringify({ results: [{ id: 9, code: 'EARLY20', discount_percent: 20, total_count: 50, available_count: 40 }] }));
          return;
        }
        res.end(JSON.stringify({ results: [] }));
      });
    });

    const client = new BevyOrganizerApiClient(makeConfig(mock.baseUrl));
    const opts = { sessionId: 'secret-sess-id' };

    // Missing auth throws AUTH_REQUIRED
    await assert.rejects(() => client.listCohostCandidateChapters(128961), /requires either/);

    const candidates = await client.listCohostCandidateChapters(128961, opts);
    assert.equal(candidates.length, 1);
    assert.equal(candidates[0]?.slug, 'gdg-ottawa');

    const patchRes = await client.setEventAllowsCohosting(128961, true, opts);
    assert.equal(patchRes.allowsCohosting, true);

    const addRes = await client.addCohostChapters(128961, [102, 205], opts);
    assert.deepEqual(addRes.addedChapters, [102, 205]);
    assert.equal(addRes.results?.length, 2);

    const addAllRes = await client.addAllChaptersAsCohosts(128961, opts);
    assert.equal(addAllRes.addedAll, true);

    const tickets = await client.getEventTickets(128961, opts);
    assert.equal(tickets.length, 1);
    assert.equal(tickets[0]?.title, 'GA');

    const discounts = await client.getEventDiscounts(128961, opts);
    assert.equal(discounts.length, 1);
    assert.equal(discounts[0]?.code, 'EARLY20');

    assert.ok(requests.some((r) => r.method === 'PATCH' && r.body.includes('"allows_cohosting":true')));
    assert.ok(requests.some((r) => r.method === 'POST' && r.url === '/api/cohosted_event/'));
    assert.ok(requests.some((r) => r.method === 'POST' && r.url === '/api/add_all_chapters_as_event_cohosts/'));
  });

  it('rejects login redirects (302) and HTML login pages (200 text/html) with AUTH_REQUIRED instead of JSON SyntaxError', async () => {
    const redirectMock = await startMockServer((_req, res) => {
      res.writeHead(302, { Location: '/accounts/login/?next=/api/ticket/' });
      res.end();
    });
    const htmlMock = await startMockServer((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end('<!doctype html><html><body>Sign in</body></html>');
    });

    const opts = { sessionId: 'expired-cookie' };
    const redirectClient = new BevyOrganizerApiClient(makeConfig(redirectMock.baseUrl));
    await assert.rejects(
      () => redirectClient.getEventTickets(128961, opts),
      /redirected to sign-in/,
    );

    const htmlClient = new BevyOrganizerApiClient(makeConfig(htmlMock.baseUrl));
    await assert.rejects(
      () => htmlClient.getEventTickets(128961, opts),
      /HTML login page/,
    );
  });
});
