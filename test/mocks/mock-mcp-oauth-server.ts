import { createHash, randomUUID } from 'node:crypto';
import http from 'node:http';
import type { BevyChapter, BevyEvent, ModerationItem } from '../../src/shared/types.js';

export interface MockMcpOAuthServerOptions {
  mcpPath?: string;
  issuerPath?: string;
  agentSetupStatus?: number;
  agentSetupMarkdown?: string;
  prmMode?: 'path-inserted' | 'root-only';
  prmResourceOverride?: string;
  asDiscoveryMode?: 'rfc8414' | 'oidc-fallback';
  singleUseRefreshTokens?: boolean;
  responseMode?: 'json' | 'sse';
  exposedTools?: string[];
  requiredScope?: string;
}

interface AuthCodeRecord {
  code: string;
  clientId: string;
  redirectUri: string;
  codeChallenge: string;
  codeChallengeMethod: string;
  resource: string;
  scope: string;
}

interface AccessTokenRecord {
  token: string;
  clientId: string;
  scope: string;
  resource: string;
  expiresAt: number;
}

interface RefreshTokenRecord {
  token: string;
  clientId: string;
  scope: string;
  resource: string;
  used: boolean;
}

const DEFAULT_TOOLS = [
  { name: 'draft_chapter_event', description: 'Draft a new chapter event' },
  { name: 'lookup_chapter_events', description: 'Look up chapter events including drafts' },
  { name: 'check_in_attendee', description: 'Check in or undo check-in for an attendee' },
  { name: 'get_event_attendance', description: 'Get event attendance counts and attendee list' },
  { name: 'list_moderation_queue', description: 'List pending moderation items' },
  { name: 'resolve_moderation_item', description: 'Approve, reject, or flag a moderation item' },
  { name: 'get_chapter_info', description: 'Read chapter metadata' },
  { name: 'update_chapter_info', description: 'Update chapter metadata' },
  { name: 'search_community_content', description: 'Search community posts and discussions' },
  { name: 'list_event_transcripts', description: 'List virtual event transcripts' },
  { name: 'summarize_event_transcript', description: 'Summarize an event transcript' },
  { name: 'get_event_transcript', description: 'Fetch raw virtual event transcript' },
  { name: 'get_my_chapters', description: 'Get chapters the authenticated user organizes', inputSchema: { type: 'object', properties: {} } },
  {
    name: 'update_event',
    description: 'Update an existing chapter event',
    inputSchema: {
      type: 'object',
      required: ['event_id'],
      properties: {
        event_id: { type: 'string', description: 'Target event ID' },
        title: { type: 'string', description: 'Updated title' },
        status: { type: 'string', enum: ['Draft', 'Published', 'Completed'] },
        allows_cohosting: { type: 'boolean' },
      },
    },
  },
  { name: 'get_event_recordings', description: 'List cloud recordings of a virtual event' },
  { name: 'list_analytics_dashboards', description: 'List analytics dashboards by slug' },
  { name: 'get_analytics_dashboard', description: 'Read rows from an analytics dashboard' },
  { name: 'get_forum_moderation_counts', description: 'Get moderation counts across forums' },
];

export class MockMcpOAuthServer {
  private readonly options: Required<
    Pick<
      MockMcpOAuthServerOptions,
      | 'mcpPath'
      | 'issuerPath'
      | 'agentSetupStatus'
      | 'prmMode'
      | 'asDiscoveryMode'
      | 'singleUseRefreshTokens'
      | 'responseMode'
    >
  > &
    MockMcpOAuthServerOptions;

  private server?: http.Server;
  private baseUrlValue = '';

  public authorizeBehavior: 'consent' | 'access_denied' = 'consent';
  public forceNextPost401: 'none' | 'expired' | 'insufficient_scope' = 'none';
  public forceNextPost403: 'none' | 'denied' | 'insufficient_scope' = 'none';
  public forceNextSession404 = false;
  public forcePersistentSession404 = false;
  public nextPostRedirect:
    | 'none'
    | 'same-origin-307'
    | 'same-origin-308'
    | 'cross-origin-307' = 'none';
  public deniedTools = new Set<string>();

  public tokenRefreshCount = 0;
  public sessionInitCount = 0;
  public deleteSessionCount = 0;
  public dcrClients = new Map<string, { redirectUris: string[]; authMethod: string }>();
  public readonly requestLog: Array<{ method: string; path: string; sessionId?: string }> = [];

  private readonly authCodes = new Map<string, AuthCodeRecord>();
  private readonly accessTokens = new Map<string, AccessTokenRecord>();
  private readonly refreshTokens = new Map<string, RefreshTokenRecord>();
  private readonly sessions = new Set<string>();

  private chapters = new Map<string, BevyChapter>();
  private events = new Map<string, BevyEvent>();
  private attendeesByEvent = new Map<
    string,
    Array<{
      attendeeId: string;
      registrationId: string;
      name: string;
      email: string;
      phone: string;
      checkedIn: boolean;
    }>
  >();
  private moderationItems: ModerationItem[] = [];
  private rawTranscripts = new Map<string, { id: string; eventId: string; title: string; text: string }>();

  constructor(options: MockMcpOAuthServerOptions = {}) {
    this.options = {
      mcpPath: options.mcpPath ?? '/mcp/community/',
      issuerPath: options.issuerPath ?? '',
      agentSetupStatus: options.agentSetupStatus ?? 200,
      prmMode: options.prmMode ?? 'path-inserted',
      asDiscoveryMode: options.asDiscoveryMode ?? 'rfc8414',
      singleUseRefreshTokens: options.singleUseRefreshTokens ?? true,
      responseMode: options.responseMode ?? 'json',
      ...options,
    };

    this.seedDefaultData();
  }

  private seedDefaultData(): void {
    this.chapters.set('42', {
      id: 42,
      title: 'Seattle Cloud Organizers',
      slug: 'seattle-cloud',
      description: 'Monthly cloud native and AI builder meetups.',
      city: 'Seattle',
      state: 'WA',
      country: 'US',
      timezone: 'America/Los_Angeles',
      url: 'https://community.example.com/seattle-cloud/',
      memberCount: 1250,
    });

    this.events.set('101', {
      id: 101,
      title: 'Spring Community Summit',
      slug: 'spring-community-summit',
      status: 'Published',
      eventType: 'Virtual',
      chapterId: 42,
      chapterTitle: 'Seattle Cloud Organizers',
      startDate: '2026-05-15T17:00:00Z',
      endDate: '2026-05-15T19:00:00Z',
      timezone: 'America/Los_Angeles',
      isVirtual: true,
      registrationCount: 3,
      capacity: 100,
      allowsCohosting: true,
      speakers: [],
      agenda: [],
      cohostedEvents: [],
    });

    this.events.set('102', {
      id: 102,
      title: 'Draft Workshop: MCP Agents',
      slug: 'draft-workshop-mcp-agents',
      status: 'Draft',
      eventType: 'Workshop',
      chapterId: 42,
      chapterTitle: 'Seattle Cloud Organizers',
      startDate: '2026-06-01T18:00:00Z',
      isVirtual: true,
      allowsCohosting: false,
      speakers: [],
      agenda: [],
      cohostedEvents: [],
    });

    this.attendeesByEvent.set('101', [
      {
        attendeeId: 'att-1',
        registrationId: 'reg-1',
        name: 'Alice Example',
        email: 'alice@private-pii.example.com',
        phone: '+1-555-0101',
        checkedIn: true,
      },
      {
        attendeeId: 'att-2',
        registrationId: 'reg-2',
        name: 'Bob Example',
        email: 'bob@private-pii.example.com',
        phone: '+1-555-0102',
        checkedIn: false,
      },
      {
        attendeeId: 'att-3',
        registrationId: 'reg-3',
        name: 'Carol Example',
        email: 'carol@private-pii.example.com',
        phone: '+1-555-0103',
        checkedIn: false,
      },
    ]);

    this.moderationItems = [
      {
        id: 'mod-1',
        type: 'forum_post',
        title: 'Sponsor link verification',
        summary: 'Post contains external sponsor links requiring review.',
        status: 'pending',
        chapterId: 42,
        createdAt: '2026-05-01T12:00:00Z',
      },
      {
        id: 'mod-2',
        type: 'comment',
        title: 'Workshop Q&A follow-up',
        summary: 'Flagged for duplicate submission.',
        status: 'pending',
        chapterId: 42,
        createdAt: '2026-05-02T09:30:00Z',
      },
    ];

    this.rawTranscripts.set('101', {
      id: 'tr-101',
      eventId: '101',
      title: 'Spring Community Summit Recording Transcript',
      text: [
        '[00:00:05] Maya Chen: Welcome everyone to the Spring Community Summit on resilient AI tooling.',
        '[00:00:40] Maya Chen: Today we announced our new automated chapter reporting benchmark that cut organizer prep time by 40 percent.',
        '[00:01:15] Jordan Patel: A key takeaway from our pilot is that standardizing speaker bios before publishing boosts event registrations.',
        '[00:02:00] Jordan Patel: Action item: Maya will share the updated speaker intake template with all chapter leads by Friday.',
        '[00:02:45] Maya Chen: We should schedule a follow-up office hours session next Tuesday for new organizers.',
        '[00:03:20] Priya Nair: Remember to upload the slide deck and caption file before publishing the replay.',
      ].join('\n'),
    });
  }

  get baseUrl(): string {
    return this.baseUrlValue;
  }

  get communityUrl(): string {
    return this.baseUrlValue;
  }

  get mcpEndpoint(): string {
    return `${this.baseUrlValue}${this.options.mcpPath}`;
  }

  get issuer(): string {
    return `${this.baseUrlValue}${this.options.issuerPath}`;
  }

  setExposedTools(tools: string[] | undefined): void {
    this.options.exposedTools = tools;
  }

  setResponseMode(mode: 'json' | 'sse'): void {
    this.options.responseMode = mode;
  }

  issueTokenPair(params?: {
    clientId?: string;
    scope?: string;
    expiresInSeconds?: number;
  }): { accessToken: string; refreshToken: string } {
    const clientId = params?.clientId ?? 'test-client';
    const scope = params?.scope ?? 'organizer:read organizer:write';
    const accessToken = `atk_${randomUUID()}`;
    const refreshToken = `rtk_${randomUUID()}`;
    const expiresIn = params?.expiresInSeconds ?? 3600;

    this.accessTokens.set(accessToken, {
      token: accessToken,
      clientId,
      scope,
      resource: this.mcpEndpoint,
      expiresAt: Date.now() + expiresIn * 1000,
    });
    this.refreshTokens.set(refreshToken, {
      token: refreshToken,
      clientId,
      scope,
      resource: this.mcpEndpoint,
      used: false,
    });
    return { accessToken, refreshToken };
  }

  async start(): Promise<{
    baseUrl: string;
    communityUrl: string;
    mcpEndpoint: string;
    issuer: string;
  }> {
    if (this.server) {
      return {
        baseUrl: this.baseUrl,
        communityUrl: this.communityUrl,
        mcpEndpoint: this.mcpEndpoint,
        issuer: this.issuer,
      };
    }

    this.server = http.createServer((req, res) => {
      void this.handleRequest(req, res);
    });

    await new Promise<void>((resolve, reject) => {
      this.server!.once('error', reject);
      this.server!.listen(0, '127.0.0.1', () => {
        resolve();
      });
    });

    const address = this.server.address();
    if (!address || typeof address === 'string') {
      throw new Error('Failed to bind MockMcpOAuthServer port.');
    }
    this.baseUrlValue = `http://127.0.0.1:${address.port}`;

    return {
      baseUrl: this.baseUrl,
      communityUrl: this.communityUrl,
      mcpEndpoint: this.mcpEndpoint,
      issuer: this.issuer,
    };
  }

  async stop(): Promise<void> {
    if (!this.server) {
      return;
    }
    const srv = this.server;
    this.server = undefined;
    await new Promise<void>((resolve) => {
      srv.close(() => resolve());
      srv.closeAllConnections?.();
    });
  }

  private async readBody(req: http.IncomingMessage): Promise<string> {
    const chunks: Buffer[] = [];
    for await (const chunk of req) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    }
    return Buffer.concat(chunks).toString('utf8');
  }

  private sendJson(res: http.ServerResponse, status: number, body: unknown, headers?: Record<string, string>): void {
    res.writeHead(status, {
      'Content-Type': 'application/json',
      ...(headers ?? {}),
    });
    res.end(JSON.stringify(body));
  }

  private async handleRequest(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    const url = new URL(req.url ?? '/', this.baseUrlValue);
    const pathname = url.pathname;
    const method = req.method ?? 'GET';
    const sessionHeader = req.headers['mcp-session-id'];
    this.requestLog.push({
      method,
      path: pathname,
      sessionId: typeof sessionHeader === 'string' ? sessionHeader : undefined,
    });

    // 1. Agent setup markdown
    if (method === 'GET' && pathname === '/agent-setup/prompt.md') {
      if (this.options.agentSetupStatus !== 200) {
        res.writeHead(this.options.agentSetupStatus, { 'Content-Type': 'text/plain' });
        res.end('Not Found');
        return;
      }
      const md =
        this.options.agentSetupMarkdown ??
        `# Community Assistant Setup\n\nConnect your MCP client to \`${this.mcpEndpoint}\`.\n`;
      res.writeHead(200, { 'Content-Type': 'text/markdown; charset=utf-8' });
      res.end(md);
      return;
    }

    // 2. OAuth Protected Resource Metadata (RFC 9728)
    const pathInsertedPrm = `/.well-known/oauth-protected-resource${this.options.mcpPath}`;
    const rootPrm = '/.well-known/oauth-protected-resource';
    if (method === 'GET' && (pathname === pathInsertedPrm || pathname === rootPrm)) {
      if (this.options.prmMode === 'root-only' && pathname === pathInsertedPrm) {
        res.writeHead(404);
        res.end();
        return;
      }
      this.sendJson(res, 200, {
        resource: this.options.prmResourceOverride ?? this.mcpEndpoint,
        authorization_servers: [this.issuer],
        scopes_supported: ['organizer:read', 'organizer:write'],
        bearer_methods_supported: ['header'],
      });
      return;
    }

    // 3. OAuth Authorization Server Metadata (RFC 8414 & OIDC fallback)
    const rfc8414Path = this.options.issuerPath
      ? `/.well-known/oauth-authorization-server${this.options.issuerPath}`
      : '/.well-known/oauth-authorization-server';
    const oidcPath = this.options.issuerPath
      ? `${this.options.issuerPath}/.well-known/openid-configuration`
      : '/.well-known/openid-configuration';

    if (method === 'GET' && (pathname === rfc8414Path || pathname === oidcPath)) {
      if (this.options.asDiscoveryMode === 'oidc-fallback' && pathname === rfc8414Path) {
        res.writeHead(404);
        res.end();
        return;
      }
      this.sendJson(res, 200, {
        issuer: this.issuer,
        authorization_endpoint: `${this.baseUrlValue}/oauth/authorize`,
        token_endpoint: `${this.baseUrlValue}/oauth/token`,
        registration_endpoint: `${this.baseUrlValue}/oauth/register`,
        scopes_supported: ['organizer:read', 'organizer:write'],
        response_types_supported: ['code'],
        grant_types_supported: ['authorization_code', 'refresh_token'],
        code_challenge_methods_supported: ['S256'],
        token_endpoint_auth_methods_supported: ['none'],
      });
      return;
    }

    // 4. Dynamic Client Registration (RFC 7591)
    if (method === 'POST' && pathname === '/oauth/register') {
      const bodyStr = await this.readBody(req);
      let parsed: Record<string, unknown> = {};
      try {
        parsed = JSON.parse(bodyStr) as Record<string, unknown>;
      } catch {
        this.sendJson(res, 400, { error: 'invalid_client_metadata' });
        return;
      }
      const authMethod = String(parsed.token_endpoint_auth_method ?? 'none');
      const redirectUris = Array.isArray(parsed.redirect_uris)
        ? parsed.redirect_uris.map(String)
        : [];
      const clientId = `dcr_${randomUUID().slice(0, 8)}`;
      this.dcrClients.set(clientId, { redirectUris, authMethod });
      this.sendJson(res, 201, {
        client_id: clientId,
        token_endpoint_auth_method: authMethod,
        redirect_uris: redirectUris,
      });
      return;
    }

    // 5. Authorization Endpoint
    if (method === 'GET' && pathname === '/oauth/authorize') {
      const redirectUri = url.searchParams.get('redirect_uri') ?? '';
      const state = url.searchParams.get('state') ?? '';
      const clientId = url.searchParams.get('client_id') ?? '';
      const codeChallenge = url.searchParams.get('code_challenge') ?? '';
      const codeChallengeMethod = url.searchParams.get('code_challenge_method') ?? '';
      const resource = url.searchParams.get('resource') ?? '';
      const scope = url.searchParams.get('scope') ?? 'organizer:read organizer:write';

      if (!redirectUri) {
        this.sendJson(res, 400, { error: 'invalid_request', error_description: 'Missing redirect_uri' });
        return;
      }

      const target = new URL(redirectUri);
      if (this.authorizeBehavior === 'access_denied') {
        target.searchParams.set('error', 'access_denied');
        target.searchParams.set('error_description', 'Organizer declined consent.');
        if (state) {
          target.searchParams.set('state', state);
        }
        res.writeHead(302, { Location: target.toString() });
        res.end();
        return;
      }

      if (codeChallengeMethod !== 'S256' || !codeChallenge) {
        target.searchParams.set('error', 'invalid_request');
        target.searchParams.set('error_description', 'PKCE S256 required');
        if (state) {
          target.searchParams.set('state', state);
        }
        res.writeHead(302, { Location: target.toString() });
        res.end();
        return;
      }

      const code = `code_${randomUUID()}`;
      this.authCodes.set(code, {
        code,
        clientId,
        redirectUri,
        codeChallenge,
        codeChallengeMethod,
        resource,
        scope,
      });

      target.searchParams.set('code', code);
      if (state) {
        target.searchParams.set('state', state);
      }
      res.writeHead(302, { Location: target.toString() });
      res.end();
      return;
    }

    // 6. Token Endpoint
    if (method === 'POST' && pathname === '/oauth/token') {
      const bodyStr = await this.readBody(req);
      const form = new URLSearchParams(bodyStr);
      const grantType = form.get('grant_type');

      if (grantType === 'authorization_code') {
        const code = form.get('code') ?? '';
        const redirectUri = form.get('redirect_uri') ?? '';
        const clientId = form.get('client_id') ?? '';
        const codeVerifier = form.get('code_verifier') ?? '';
        const resource = form.get('resource') ?? '';

        const authCode = this.authCodes.get(code);
        this.authCodes.delete(code);
        if (!authCode) {
          this.sendJson(res, 400, { error: 'invalid_grant', error_description: 'Unknown authorization code.' });
          return;
        }
        if (authCode.clientId !== clientId || authCode.redirectUri !== redirectUri) {
          this.sendJson(res, 400, { error: 'invalid_grant', error_description: 'Client or redirect mismatch.' });
          return;
        }
        if (authCode.resource && resource && authCode.resource !== resource) {
          this.sendJson(res, 400, { error: 'invalid_target', error_description: 'Resource mismatch.' });
          return;
        }
        const computedChallenge = createHash('sha256').update(codeVerifier).digest('base64url');
        if (computedChallenge !== authCode.codeChallenge) {
          this.sendJson(res, 400, { error: 'invalid_grant', error_description: 'PKCE code_verifier mismatch.' });
          return;
        }

        const accessToken = `atk_${randomUUID()}`;
        const refreshToken = `rtk_${randomUUID()}`;
        this.accessTokens.set(accessToken, {
          token: accessToken,
          clientId,
          scope: authCode.scope,
          resource: resource || this.mcpEndpoint,
          expiresAt: Date.now() + 3600_000,
        });
        this.refreshTokens.set(refreshToken, {
          token: refreshToken,
          clientId,
          scope: authCode.scope,
          resource: resource || this.mcpEndpoint,
          used: false,
        });

        this.sendJson(res, 200, {
          access_token: accessToken,
          token_type: 'Bearer',
          expires_in: 3600,
          refresh_token: refreshToken,
          scope: authCode.scope,
        });
        return;
      }

      if (grantType === 'refresh_token') {
        const refreshToken = form.get('refresh_token') ?? '';
        const clientId = form.get('client_id') ?? '';
        const rec = this.refreshTokens.get(refreshToken);
        if (!rec || rec.clientId !== clientId) {
          this.sendJson(res, 400, { error: 'invalid_grant', error_description: 'Invalid refresh token.' });
          return;
        }
        if (this.options.singleUseRefreshTokens && rec.used) {
          this.sendJson(res, 400, {
            error: 'invalid_grant',
            error_description: 'Refresh token has already been used.',
          });
          return;
        }
        rec.used = true;
        this.tokenRefreshCount += 1;

        const newAccessToken = `atk_${randomUUID()}`;
        const newRefreshToken = `rtk_${randomUUID()}`;
        this.accessTokens.set(newAccessToken, {
          token: newAccessToken,
          clientId,
          scope: rec.scope,
          resource: rec.resource,
          expiresAt: Date.now() + 3600_000,
        });
        this.refreshTokens.set(newRefreshToken, {
          token: newRefreshToken,
          clientId,
          scope: rec.scope,
          resource: rec.resource,
          used: false,
        });

        this.sendJson(res, 200, {
          access_token: newAccessToken,
          token_type: 'Bearer',
          expires_in: 3600,
          refresh_token: newRefreshToken,
          scope: rec.scope,
        });
        return;
      }

      this.sendJson(res, 400, { error: 'unsupported_grant_type' });
      return;
    }

    // 7. MCP Streamable HTTP Endpoint (+ redirect target)
    const redirectTargetPath = `${this.options.mcpPath}redirected/`;
    if (pathname === this.options.mcpPath || pathname === redirectTargetPath) {
      if (pathname === this.options.mcpPath && this.nextPostRedirect !== 'none') {
        const mode = this.nextPostRedirect;
        this.nextPostRedirect = 'none';
        if (mode === 'same-origin-307') {
          res.writeHead(307, { Location: redirectTargetPath });
          res.end();
          return;
        }
        if (mode === 'same-origin-308') {
          res.writeHead(308, { Location: `${this.baseUrlValue}${redirectTargetPath}` });
          res.end();
          return;
        }
        if (mode === 'cross-origin-307') {
          res.writeHead(307, { Location: 'https://evil.example.com/mcp/community/' });
          res.end();
          return;
        }
      }

      if (method === 'DELETE') {
        const sid = typeof req.headers['mcp-session-id'] === 'string' ? req.headers['mcp-session-id'] : '';
        if (sid && this.sessions.has(sid)) {
          this.sessions.delete(sid);
          this.deleteSessionCount += 1;
        }
        res.writeHead(204);
        res.end();
        return;
      }

      if (method !== 'POST') {
        res.writeHead(405, { Allow: 'POST, DELETE' });
        res.end();
        return;
      }

      // Check forced 401/403
      if (this.forceNextPost401 !== 'none') {
        const mode = this.forceNextPost401;
        this.forceNextPost401 = 'none';
        const wwwAuth =
          mode === 'insufficient_scope'
            ? `Bearer error="insufficient_scope", scope="organizer:admin", resource_metadata="${this.baseUrlValue}${pathInsertedPrm}"`
            : `Bearer error="invalid_token", resource_metadata="${this.baseUrlValue}${pathInsertedPrm}"`;
        res.writeHead(401, { 'WWW-Authenticate': wwwAuth, 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: mode }));
        return;
      }

      if (this.forceNextPost403 !== 'none') {
        const mode = this.forceNextPost403;
        this.forceNextPost403 = 'none';
        const headers: Record<string, string> = { 'Content-Type': 'application/json' };
        if (mode === 'insufficient_scope') {
          headers['WWW-Authenticate'] = 'Bearer error="insufficient_scope", scope="organizer:admin"';
        }
        res.writeHead(403, headers);
        res.end(JSON.stringify({ error: mode }));
        return;
      }

      const authHeader = req.headers.authorization;
      if (typeof authHeader !== 'string' || !authHeader.startsWith('Bearer ')) {
        res.writeHead(401, {
          'WWW-Authenticate': `Bearer resource_metadata="${this.baseUrlValue}${pathInsertedPrm}"`,
          'Content-Type': 'application/json',
        });
        res.end(JSON.stringify({ error: 'unauthorized' }));
        return;
      }

      const bearerToken = authHeader.slice('Bearer '.length).trim();
      const tokenRec = this.accessTokens.get(bearerToken);
      if (!tokenRec || Date.now() >= tokenRec.expiresAt) {
        res.writeHead(401, {
          'WWW-Authenticate': `Bearer error="invalid_token", resource_metadata="${this.baseUrlValue}${pathInsertedPrm}"`,
          'Content-Type': 'application/json',
        });
        res.end(JSON.stringify({ error: 'invalid_token' }));
        return;
      }

      if (this.options.requiredScope) {
        const tokenScopes = new Set(tokenRec.scope.split(/\s+/).filter(Boolean));
        if (!tokenScopes.has(this.options.requiredScope)) {
          res.writeHead(401, {
            'WWW-Authenticate': `Bearer error="insufficient_scope", scope="${this.options.requiredScope}"`,
            'Content-Type': 'application/json',
          });
          res.end(JSON.stringify({ error: 'insufficient_scope' }));
          return;
        }
      }

      const bodyStr = await this.readBody(req);
      let rpcReq: { jsonrpc?: string; id?: string | number; method?: string; params?: Record<string, unknown> };
      try {
        rpcReq = JSON.parse(bodyStr) as typeof rpcReq;
      } catch {
        this.sendJson(res, 400, { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } });
        return;
      }

      // Handle session expiration 404
      const incomingSessionId =
        typeof req.headers['mcp-session-id'] === 'string' ? req.headers['mcp-session-id'] : undefined;

      if (this.forcePersistentSession404 && incomingSessionId) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'session_not_found' }));
        return;
      }

      if (this.forceNextSession404 && incomingSessionId && rpcReq.method !== 'initialize') {
        this.forceNextSession404 = false;
        this.sessions.delete(incomingSessionId);
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'session_expired' }));
        return;
      }

      if (rpcReq.method === 'initialize') {
        if (this.forcePersistentSession404) {
          res.writeHead(404, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'session_not_found' }));
          return;
        }
        const sid = `sess_${randomUUID()}`;
        this.sessions.add(sid);
        this.sessionInitCount += 1;
        this.sendRpcResult(
          res,
          rpcReq.id ?? 1,
          {
            protocolVersion: '2025-03-26',
            capabilities: { tools: { listChanged: false } },
            serverInfo: { name: 'mock-bevy-community-assistant', version: '1.0.0' },
          },
          { 'Mcp-Session-Id': sid },
        );
        return;
      }

      if (rpcReq.method === 'notifications/initialized') {
        res.writeHead(202);
        res.end();
        return;
      }

      if (!incomingSessionId || !this.sessions.has(incomingSessionId)) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid_session' }));
        return;
      }

      if (rpcReq.method === 'tools/list') {
        const exposed = this.options.exposedTools
          ? DEFAULT_TOOLS.filter((t) => this.options.exposedTools!.includes(t.name))
          : DEFAULT_TOOLS;
        this.sendRpcResult(res, rpcReq.id ?? 1, { tools: exposed });
        return;
      }

      if (rpcReq.method === 'tools/call') {
        const params = rpcReq.params ?? {};
        const toolName = String(params.name ?? '');
        const args = (params.arguments ?? {}) as Record<string, unknown>;
        const toolResult = this.executeTool(toolName, args, tokenRec);
        this.sendRpcResult(res, rpcReq.id ?? 1, toolResult);
        return;
      }

      this.sendJson(res, 200, {
        jsonrpc: '2.0',
        id: rpcReq.id ?? null,
        error: { code: -32601, message: `Method not found: ${String(rpcReq.method)}` },
      });
      return;
    }

    res.writeHead(404);
    res.end('Not Found');
  }

  private sendRpcResult(
    res: http.ServerResponse,
    id: string | number,
    result: unknown,
    extraHeaders?: Record<string, string>,
  ): void {
    const payload = { jsonrpc: '2.0', id, result };
    if (this.options.responseMode === 'sse') {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache',
        ...(extraHeaders ?? {}),
      });
      const prettyLines = JSON.stringify(payload, null, 2).split('\n');
      const multiLineData = prettyLines.map((line) => `data: ${line}`).join('\r\n');

      const sseBody =
        `: keepalive comment\r\n\r\n` +
        `event: message\r\n` +
        `data: ${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/progress', params: { progress: 50 } })}\r\n\r\n` +
        `event: message\n` +
        `data: ${JSON.stringify({ jsonrpc: '2.0', id: 999999, result: { ignored: true } })}\n\n` +
        `event: message\r\n` +
        `${multiLineData}\r\n\r\n`;

      res.end(sseBody);
      return;
    }

    this.sendJson(res, 200, payload, extraHeaders);
  }

  private executeTool(
    toolName: string,
    args: Record<string, unknown>,
    tokenRec: AccessTokenRecord,
  ): Record<string, unknown> {
    if (this.deniedTools.has(toolName)) {
      return {
        isError: true,
        content: [
          {
            type: 'text',
            text: `Permission denied: organizer does not have authorization for ${toolName}.`,
          },
        ],
      };
    }

    const tokenScopes = new Set(tokenRec.scope.split(/\s+/).filter(Boolean));
    const writeTools = new Set([
      'draft_chapter_event',
      'check_in_attendee',
      'resolve_moderation_item',
      'update_chapter_info',
      'update_event',
    ]);
    if (writeTools.has(toolName) && !tokenScopes.has('organizer:write')) {
      return {
        isError: true,
        content: [
          {
            type: 'text',
            text: `Unauthorized: insufficient_scope for write tool ${toolName}.`,
          },
        ],
      };
    }

    const wrap = (obj: unknown) => ({
      content: [{ type: 'text', text: JSON.stringify(obj) }],
      structuredContent: obj,
    });

    switch (toolName) {
      case 'draft_chapter_event': {
        const chapterId = args.chapterId ?? args.chapter_id ?? 42;
        const id = 200 + this.events.size;
        const created: BevyEvent = {
          id,
          chapterId: chapterId as string | number,
          title: String(args.title ?? 'Untitled Draft'),
          status: 'Draft',
          startDate: typeof args.startDate === 'string' ? args.startDate : undefined,
          endDate: typeof args.endDate === 'string' ? args.endDate : undefined,
          description: typeof args.description === 'string' ? args.description : undefined,
          isVirtual: typeof args.isVirtual === 'boolean' ? args.isVirtual : undefined,
          eventType: typeof args.eventType === 'string' ? args.eventType : undefined,
          url: `${this.baseUrlValue}/events/${id}/`,
          allowsCohosting: false,
          speakers: [],
          agenda: [],
          cohostedEvents: [],
        };
        this.events.set(String(id), created);
        return wrap(created);
      }

      case 'lookup_chapter_events': {
        const chapterId = String(args.chapterId ?? args.chapter_id ?? '');
        const statusFilter = typeof args.status === 'string' ? args.status.toLowerCase() : undefined;
        const queryFilter = typeof args.query === 'string' ? args.query.toLowerCase() : undefined;
        const limit = typeof args.limit === 'number' ? args.limit : 50;

        const matching = Array.from(this.events.values())
          .filter((e) => !chapterId || String(e.chapterId) === chapterId)
          .filter((e) => !statusFilter || (e.status ?? '').toLowerCase() === statusFilter)
          .filter((e) => !queryFilter || e.title.toLowerCase().includes(queryFilter))
          .slice(0, limit)
          .map((e) => ({
            ...e,
            internalOrganizerSecretNote: 'MUST_BE_STRIPPED_BY_ALLOWLIST',
          }));
        return wrap({ events: matching });
      }

      case 'check_in_attendee': {
        const eventId = String(args.eventId ?? args.event_id ?? '101');
        const list = this.attendeesByEvent.get(eventId) ?? [];
        const checkedIn = typeof args.checkedIn === 'boolean' ? args.checkedIn : true;
        const attendeeId = args.attendeeId ? String(args.attendeeId) : undefined;
        const registrationId = args.registrationId ? String(args.registrationId) : undefined;

        const target = list.find(
          (a) =>
            (attendeeId && a.attendeeId === attendeeId) ||
            (registrationId && a.registrationId === registrationId),
        );
        if (!target) {
          return {
            isError: true,
            content: [{ type: 'text', text: `Attendee not found for event ${eventId}.` }],
          };
        }
        target.checkedIn = checkedIn;
        const checkedInCount = list.filter((a) => a.checkedIn).length;
        return wrap({
          eventId: Number(eventId) || eventId,
          attendeeId: target.attendeeId,
          registrationId: target.registrationId,
          checkedIn: target.checkedIn,
          checkedInCount,
          registeredCount: list.length,
          message: target.checkedIn ? 'Checked in' : 'Check-in reverted',
        });
      }

      case 'get_event_attendance': {
        const eventId = String(args.eventId ?? args.event_id ?? '101');
        const list = this.attendeesByEvent.get(eventId) ?? [];
        return wrap({
          eventId: Number(eventId) || eventId,
          attendees: list,
        });
      }

      case 'list_moderation_queue': {
        const statusFilter = typeof args.status === 'string' ? args.status.toLowerCase() : undefined;
        const filtered = statusFilter
          ? this.moderationItems.filter((item) => item.status.toLowerCase() === statusFilter)
          : [...this.moderationItems];
        const pendingCount = this.moderationItems.filter(
          (item) => item.status.toLowerCase() === 'pending',
        ).length;
        return wrap({ pendingCount, items: filtered });
      }

      case 'resolve_moderation_item': {
        const itemId = String(args.itemId ?? args.item_id ?? '');
        const decision = String(args.decision ?? 'approve');
        const item = this.moderationItems.find((m) => String(m.id) === itemId);
        if (!item) {
          return {
            isError: true,
            content: [{ type: 'text', text: `Moderation item ${itemId} not found.` }],
          };
        }
        item.status =
          decision === 'approve'
            ? 'approved'
            : decision === 'reject'
              ? 'rejected'
              : 'flagged';
        const pendingCount = this.moderationItems.filter(
          (m) => m.status.toLowerCase() === 'pending',
        ).length;
        return wrap({
          pendingCount,
          items: this.moderationItems,
          resolvedItem: item,
        });
      }

      case 'get_chapter_info': {
        const chapterId = String(args.chapterId ?? args.chapter_id ?? '42');
        const ch = this.chapters.get(chapterId);
        if (!ch) {
          return {
            isError: true,
            content: [{ type: 'text', text: `Chapter ${chapterId} not found.` }],
          };
        }
        return wrap({ chapter: ch });
      }

      case 'update_chapter_info': {
        const chapterId = String(args.chapterId ?? args.chapter_id ?? '42');
        const ch = this.chapters.get(chapterId);
        if (!ch) {
          return {
            isError: true,
            content: [{ type: 'text', text: `Chapter ${chapterId} not found.` }],
          };
        }
        const updated: BevyChapter = {
          ...ch,
          title: typeof args.title === 'string' ? args.title : ch.title,
          description: typeof args.description === 'string' ? args.description : ch.description,
          city: typeof args.city === 'string' ? args.city : ch.city,
          state: typeof args.state === 'string' ? args.state : ch.state,
          country: typeof args.country === 'string' ? args.country : ch.country,
          timezone: typeof args.timezone === 'string' ? args.timezone : ch.timezone,
          url: typeof args.website === 'string' ? args.website : ch.url,
        };
        this.chapters.set(chapterId, updated);
        return wrap({ chapter: updated });
      }

      case 'search_community_content': {
        const query = String(args.query ?? '').toLowerCase();
        const allItems = [
          {
            id: 'post-1',
            type: 'discussion',
            title: 'Spring Community Summit Speaker Guide',
            snippet: 'Guidelines for virtual speaker onboarding and rehearsals.',
            url: `${this.baseUrlValue}/discussions/1`,
            chapterId: 42,
          },
          {
            id: 'post-2',
            type: 'event',
            title: 'Spring Community Summit',
            snippet: 'Annual cloud native virtual gathering.',
            url: `${this.baseUrlValue}/events/101`,
            chapterId: 42,
          },
          {
            id: 'post-3',
            type: 'doc',
            title: 'Chapter Moderation Policy',
            snippet: 'How organizers review flagged discussions.',
            url: `${this.baseUrlValue}/docs/moderation`,
            chapterId: 42,
          },
        ];
        const items = allItems.filter(
          (i) =>
            i.title.toLowerCase().includes(query) ||
            i.snippet.toLowerCase().includes(query),
        );
        return wrap({
          query: String(args.query ?? ''),
          totalCount: items.length,
          items,
        });
      }

      case 'list_event_transcripts': {
        const eventId = String(args.eventId ?? args.event_id ?? '101');
        const tr = this.rawTranscripts.get(eventId);
        return wrap({
          transcripts: tr
            ? [
                {
                  id: tr.id,
                  eventId: Number(eventId) || eventId,
                  title: tr.title,
                  durationMinutes: 45,
                  language: 'en',
                  createdAt: '2026-05-15T19:30:00Z',
                },
              ]
            : [],
        });
      }

      case 'summarize_event_transcript': {
        const eventId = String(args.eventId ?? args.event_id ?? '101');
        const tr = this.rawTranscripts.get(eventId);
        if (!tr) {
          return {
            isError: true,
            content: [{ type: 'text', text: `No transcript for event ${eventId}.` }],
          };
        }
        return wrap({
          eventId: Number(eventId) || eventId,
          transcriptId: tr.id,
          summary: 'MCP summarizer overview of the Spring Community Summit.',
          keyTakeaways: ['Automated chapter reporting reduced prep time by 40%.'],
          actionItems: ['Share updated speaker intake template by Friday.'],
          speakers: ['Maya Chen', 'Jordan Patel', 'Priya Nair'],
        });
      }

      case 'get_event_transcript': {
        const eventId = String(args.eventId ?? args.event_id ?? '101');
        const tr = this.rawTranscripts.get(eventId);
        if (!tr) {
          return {
            isError: true,
            content: [{ type: 'text', text: `No transcript for event ${eventId}.` }],
          };
        }
        return wrap({
          transcriptId: tr.id,
          eventId: Number(eventId) || eventId,
          transcript: tr.text,
        });
      }

      case 'get_my_chapters': {
        return wrap({
          chapters: [
            {
              id: 42,
              title: 'Seattle Cloud Organizers',
              slug: 'seattle-cloud',
              role: 'Lead Organizer',
              city: 'Seattle',
              state: 'WA',
              country: 'US',
              email: 'MUST_BE_STRIPPED@example.com',
            },
          ],
        });
      }

      case 'update_event': {
        const eventId = String(args.eventId ?? args.event_id ?? '101');
        const existing = this.events.get(eventId);
        const updated: BevyEvent = {
          ...(existing ?? {
            id: Number(eventId) || eventId,
            title: 'Updated Event',
            allowsCohosting: false,
            speakers: [],
            agenda: [],
            cohostedEvents: [],
          }),
          title: typeof args.title === 'string' ? args.title : (existing?.title ?? 'Updated Event'),
          status: typeof args.status === 'string' ? args.status : existing?.status,
          allowsCohosting:
            typeof args.allowsCohosting === 'boolean'
              ? args.allowsCohosting
              : typeof args.allows_cohosting === 'boolean'
                ? args.allows_cohosting
                : Boolean(existing?.allowsCohosting),
        };
        this.events.set(eventId, updated);
        return wrap({ event: updated });
      }

      case 'get_event_recordings': {
        const eventId = String(args.eventId ?? args.event_id ?? '101');
        return wrap({
          recordings: [
            {
              id: 'rec-1',
              event_id: Number(eventId) || eventId,
              title: 'Opening Keynote Recording',
              url: `${this.baseUrlValue}/recordings/rec-1`,
              duration_minutes: 42,
              status: 'ready',
              created_at: '2026-05-15T20:00:00Z',
            },
          ],
        });
      }

      case 'list_analytics_dashboards': {
        return wrap({
          dashboards: [
            {
              id: 'dash-1',
              slug: 'event-overview',
              title: 'Event Overview',
              summary: 'Attendance and RSVP overview metrics',
            },
          ],
        });
      }

      case 'get_analytics_dashboard': {
        const slug = String(args.slug ?? args.dashboard ?? args.id ?? 'event-overview');
        return wrap({
          title: 'Event Overview',
          columns: ['metric', 'value'],
          rows: [
            { metric: 'Total RSVPs', value: 120, dashboard: slug },
            { metric: 'Check-ins', value: 84, dashboard: slug },
          ],
        });
      }

      case 'get_forum_moderation_counts': {
        return wrap({
          flagged: 1,
          pending: 2,
          deletion_requests: 0,
        });
      }

      default:
        return {
          isError: true,
          content: [{ type: 'text', text: `Unknown tool: ${toolName}` }],
        };
    }
  }
}
