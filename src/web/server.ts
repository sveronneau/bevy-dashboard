import { randomBytes, timingSafeEqual } from 'node:crypto';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  applyRuntimeConfigUpdate,
  assertCommunityUrl,
  sanitizeConfig,
  type AppConfig,
} from '../config/config.js';
import { McpClient } from '../mcp/client.js';
import { OAuthClient, type WebAuthPendingSession } from '../mcp/oauth.js';
import { FileTokenStore, type TokenStore } from '../mcp/token-store.js';
import { OrganizerWorkflowService } from '../mcp/workflows.js';
import { BevyOrganizerApiClient } from '../organizer-api/client.js';
import { BevyPublicClient } from '../public-api/client.js';
import { buildChapterReport, buildEventReport, extractEventYear } from '../reporting/aggregator.js';
import { formatChapterReport, formatEventReport } from '../reporting/formatters.js';
import {
  BevyManagerError,
  ConfigError,
  McpAuthError,
  McpTransportError,
  PublicApiError,
  ReportError,
} from '../shared/errors.js';
import type { BevyEvent, ReportFormat } from '../shared/types.js';

export const STRICT_CSP_HEADER =
  "default-src 'self'; script-src 'self'; style-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'";

export const REPORT_HTML_CSP_HEADER =
  "default-src 'none'; script-src 'none'; style-src 'unsafe-inline'; object-src 'none'; base-uri 'none'; frame-ancestors 'self'";

const OAUTH_BIND_COOKIE = 'bevy_oauth_bind';
const PENDING_AUTH_TTL_MS = 10 * 60 * 1000;
const MAX_JSON_BODY_BYTES = 1024 * 1024;

export interface WebServerDependencies {
  fetchImpl?: typeof fetch;
  tokenStore?: TokenStore;
  publicClient?: BevyPublicClient;
  organizerApiClient?: BevyOrganizerApiClient;
  oauthClient?: OAuthClient;
  mcpClient?: McpClient;
  workflowService?: OrganizerWorkflowService;
  publicDir?: string;
}

export interface WebServerHandle {
  server: http.Server;
  start(): Promise<void>;
  stop(): Promise<void>;
  getPort(): number;
  getEffectiveRedirectUri(): string;
}

interface PendingLoginEntry {
  state: string;
  bindingToken: string;
  pendingAuth: WebAuthPendingSession;
  expiresAt: number;
}

function constantTimeEquals(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) {
    return false;
  }
  return timingSafeEqual(bufA, bufB);
}

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function formatHostForUrl(host: string): string {
  const trimmed = host.trim();
  if (trimmed === '' || trimmed === '0.0.0.0' || trimmed === '::') {
    return '127.0.0.1';
  }
  if (trimmed.includes(':') && !trimmed.startsWith('[')) {
    return `[${trimmed}]`;
  }
  return trimmed;
}

function resolvePublicDir(overrideDir?: string): string {
  if (overrideDir) {
    return path.resolve(overrideDir);
  }
  const currentDir = path.dirname(fileURLToPath(import.meta.url));
  const distCandidate = path.join(currentDir, 'public');
  if (existsSync(path.join(distCandidate, 'index.html'))) {
    return distCandidate;
  }
  const srcCandidate = path.resolve(currentDir, '../../../src/web/public');
  if (existsSync(path.join(srcCandidate, 'index.html'))) {
    return srcCandidate;
  }
  return distCandidate;
}

function parseCookies(cookieHeader: string | undefined): Map<string, string> {
  const cookies = new Map<string, string>();
  if (!cookieHeader) {
    return cookies;
  }
  for (const part of cookieHeader.split(';')) {
    const eqIdx = part.indexOf('=');
    if (eqIdx === -1) {
      continue;
    }
    const name = part.slice(0, eqIdx).trim();
    const val = part.slice(eqIdx + 1).trim();
    if (name !== '') {
      try {
        cookies.set(name, decodeURIComponent(val));
      } catch {
        cookies.set(name, val);
      }
    }
  }
  return cookies;
}

function parsePositiveIntQuery(raw: string | null): number | undefined {
  if (raw === null || raw.trim() === '') {
    return undefined;
  }
  if (!/^\d+$/.test(raw.trim())) {
    throw new ConfigError('CONFIG_INVALID', `Invalid numeric query parameter: ${raw}`);
  }
  const num = Number.parseInt(raw.trim(), 10);
  if (num < 1) {
    throw new ConfigError('CONFIG_INVALID', `Numeric query parameter must be >= 1: ${raw}`);
  }
  return num;
}

function parseOptionalBoolQuery(raw: string | null): boolean | undefined {
  if (raw === null || raw.trim() === '') {
    return undefined;
  }
  const lower = raw.trim().toLowerCase();
  if (lower === 'true' || lower === '1') {
    return true;
  }
  if (lower === 'false' || lower === '0') {
    return false;
  }
  throw new ConfigError('CONFIG_INVALID', `Invalid boolean query parameter: ${raw}`);
}

function parseOptionalYearQuery(raw: string | null): number | undefined {
  if (raw === null) {
    return undefined;
  }
  const trimmed = raw.trim();
  if (trimmed === '' || trimmed.toLowerCase() === 'all') {
    return undefined;
  }
  if (!/^\d{4}$/.test(trimmed)) {
    throw new ConfigError(
      'CONFIG_INVALID',
      `Invalid year query parameter "${raw}". Expected a 4-digit year (1970-2100).`,
    );
  }
  const year = Number.parseInt(trimmed, 10);
  if (year < 1970 || year > 2100) {
    throw new ConfigError(
      'CONFIG_INVALID',
      `Year query parameter must be between 1970 and 2100 (received ${raw}).`,
    );
  }
  return year;
}

function getLocalInterfaceHosts(): Set<string> {
  const hosts = new Set<string>();
  const interfaces = os.networkInterfaces();
  for (const entries of Object.values(interfaces)) {
    if (!entries) continue;
    for (const info of entries) {
      if (info.address) {
        const lower = info.address.toLowerCase();
        hosts.add(lower);
        hosts.add(formatHostForUrl(lower).toLowerCase());
      }
    }
  }
  return hosts;
}

function parseReportFormatQuery(raw: string | null): ReportFormat {
  const normalized = (raw ?? 'json').trim().toLowerCase();
  if (
    normalized === 'json' ||
    normalized === 'markdown' ||
    normalized === 'csv' ||
    normalized === 'html'
  ) {
    return normalized;
  }
  throw new ReportError(
    'REPORT_FORMAT_INVALID',
    `Unsupported report format "${raw ?? ''}". Expected json, markdown, csv, or html.`,
  );
}

function sendFormattedReport(
  res: http.ServerResponse,
  format: ReportFormat,
  filenameStem: string,
  formatted: string,
  download: boolean,
): void {
  const extMap: Record<ReportFormat, { type: string; ext: string }> = {
    json: { type: 'application/json; charset=utf-8', ext: 'json' },
    markdown: { type: 'text/markdown; charset=utf-8', ext: 'md' },
    csv: { type: 'text/csv; charset=utf-8', ext: 'csv' },
    html: { type: 'text/html; charset=utf-8', ext: 'html' },
  };
  const meta = extMap[format];
  const filename = `${filenameStem}.${meta.ext}`;

  setSecurityHeaders(res, false);
  if (format === 'html') {
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    res.setHeader('Content-Security-Policy', REPORT_HTML_CSP_HEADER);
  }
  res.setHeader('Content-Type', meta.type);
  res.setHeader('Cache-Control', 'no-store');
  if (download || format === 'csv' || format === 'markdown') {
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  } else {
    res.setHeader('Content-Disposition', `inline; filename="${filename}"`);
  }
  res.writeHead(200);
  res.end(formatted);
}

function isAllowedHostHeader(
  rawHostHeader: string | undefined,
  configuredHost: string,
  boundPort: number,
): { ok: boolean; parsedHost?: URL } {
  if (!rawHostHeader || rawHostHeader.trim() === '') {
    return { ok: false };
  }
  let parsed: URL;
  try {
    parsed = new URL(`http://${rawHostHeader.trim()}`);
  } catch {
    return { ok: false };
  }

  const reqHostname = parsed.hostname.toLowerCase();
  const normalizedConfigured = configuredHost.trim().toLowerCase();
  const allowedHosts = new Set(['127.0.0.1', 'localhost', '[::1]', '::1']);
  if (normalizedConfigured === '0.0.0.0' || normalizedConfigured === '::') {
    for (const ifaceHost of getLocalInterfaceHosts()) {
      allowedHosts.add(ifaceHost);
    }
  } else if (normalizedConfigured !== '') {
    allowedHosts.add(normalizedConfigured);
    allowedHosts.add(formatHostForUrl(normalizedConfigured).toLowerCase());
  }

  if (!allowedHosts.has(reqHostname)) {
    return { ok: false };
  }

  if (boundPort > 0 && parsed.port !== '' && parsed.port !== String(boundPort)) {
    return { ok: false };
  }

  return { ok: true, parsedHost: parsed };
}

function filterPublicEvents(
  events: BevyEvent[],
  search: string | undefined,
  year: number | undefined,
): BevyEvent[] {
  let out = events;
  if (year !== undefined) {
    out = out.filter((ev) => extractEventYear(ev) === year);
  }
  if (search !== undefined && search.trim() !== '') {
    const q = search.trim().toLowerCase();
    out = out.filter(
      (ev) =>
        ev.title.toLowerCase().includes(q) ||
        String(ev.id).toLowerCase().includes(q) ||
        (ev.slug ?? '').toLowerCase().includes(q) ||
        (ev.descriptionShort ?? '').toLowerCase().includes(q),
    );
  }
  return out;
}

function sanitizeFilenameSegment(raw: string): string {
  const clean = raw.replace(/[^a-zA-Z0-9._-]+/g, '-').replace(/^-+|-+$/g, '');
  return clean || 'report';
}

function mapErrorToStatus(err: unknown): {
  status: number;
  code: string;
  message: string;
} {
  if (err instanceof ConfigError) {
    return { status: 400, code: err.code, message: err.message };
  }
  if (err instanceof ReportError) {
    return {
      status: err.code === 'REPORT_DATA_UNAVAILABLE' ? 404 : 400,
      code: err.code,
      message: err.message,
    };
  }
  if (err instanceof PublicApiError) {
    if (err.code === 'PUBLIC_API_METHOD_FORBIDDEN') {
      return { status: 405, code: err.code, message: err.message };
    }
    const status =
      typeof err.statusCode === 'number' && err.statusCode >= 400 && err.statusCode < 600
        ? err.statusCode
        : 502;
    return { status, code: err.code, message: err.message };
  }
  if (err instanceof McpAuthError) {
    const status =
      err.code === 'AUTH_REQUIRED' || err.code === 'TOKEN_EXPIRED'
        ? 401
        : err.code === 'AUTH_DISCOVERY_FAILED'
          ? 502
          : 403;
    return { status, code: err.code, message: err.message };
  }
  if (err instanceof McpTransportError) {
    if (err.code === 'MCP_TOOL_NOT_FOUND') {
      return { status: 404, code: err.code, message: err.message };
    }
    if (err.code === 'MCP_TOOL_DENIED') {
      return { status: 403, code: err.code, message: err.message };
    }
    const status =
      typeof err.statusCode === 'number' && err.statusCode >= 400 && err.statusCode < 600
        ? err.statusCode
        : 502;
    return { status, code: err.code, message: err.message };
  }
  if (err instanceof BevyManagerError) {
    return {
      status: err.statusCode ?? 400,
      code: err.code,
      message: err.message,
    };
  }
  return {
    status: 500,
    code: 'INTERNAL_ERROR',
    message: err instanceof Error ? err.message : 'Internal server error.',
  };
}

function setSecurityHeaders(res: http.ServerResponse, includeCsp: boolean): void {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin-allow-popups');
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
  res.setHeader('Permissions-Policy', 'camera=(), geolocation=(), microphone=()');
  if (includeCsp) {
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Content-Security-Policy', STRICT_CSP_HEADER);
  }
}

function sendJsonResponse(
  res: http.ServerResponse,
  status: number,
  payload: unknown,
  extraHeaders?: Record<string, string | string[]>,
): void {
  setSecurityHeaders(res, false);
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  if (extraHeaders) {
    for (const [k, v] of Object.entries(extraHeaders)) {
      res.setHeader(k, v);
    }
  }
  res.writeHead(status);
  res.end(JSON.stringify(payload));
}

function sendHtmlResponse(
  res: http.ServerResponse,
  status: number,
  html: string,
  extraHeaders?: Record<string, string | string[]>,
): void {
  setSecurityHeaders(res, true);
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  if (extraHeaders) {
    for (const [k, v] of Object.entries(extraHeaders)) {
      res.setHeader(k, v);
    }
  }
  res.writeHead(status);
  res.end(html);
}

function renderCallbackHtml(title: string, message: string, isError: boolean): string {
  const safeTitle = escapeHtml(title);
  const safeMsg = escapeHtml(message);
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="color-scheme" content="light dark">
  <meta name="text-scale" content="scale">
  <title>${safeTitle} — Bevy Community Manager</title>
  <link rel="stylesheet" href="/styles.css">
</head>
<body>
  <main class="callback-page">
    <section class="panel" aria-live="polite">
      <h1>${safeTitle}</h1>
      <p class="${isError ? 'status-error' : 'status-ok'}">${safeMsg}</p>
      <p><a href="/">Return to Bevy Community Manager Dashboard</a></p>
    </section>
  </main>
</body>
</html>`;
}

async function readJsonBody(req: http.IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let totalBytes = 0;

  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    totalBytes += buf.length;
    if (totalBytes > MAX_JSON_BODY_BYTES) {
      throw new BevyManagerError('PAYLOAD_TOO_LARGE', 'Request JSON body exceeds 1 MB limit.', {
        statusCode: 413,
      });
    }
    chunks.push(buf);
  }

  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (raw === '') {
    return {};
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new BevyManagerError('INVALID_JSON', 'Request body must be valid JSON.', {
      statusCode: 400,
    });
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new BevyManagerError('INVALID_JSON', 'Request JSON body must be an object.', {
      statusCode: 400,
    });
  }

  return parsed as Record<string, unknown>;
}

function asOptionalString(value: unknown): string | undefined {
  if (typeof value === 'string') {
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : undefined;
  }
  return undefined;
}

function asOptionalId(value: unknown): string | number | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value;
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : undefined;
  }
  return undefined;
}

function asOptionalNumber(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value;
  }
  if (typeof value === 'string' && value.trim() !== '') {
    const n = Number(value.trim());
    if (Number.isFinite(n)) {
      return n;
    }
  }
  return undefined;
}

function asOptionalBoolean(value: unknown): boolean | undefined {
  if (typeof value === 'boolean') {
    return value;
  }
  return undefined;
}

function cloneAppConfig(cfg: AppConfig): AppConfig {
  return {
    ...cfg,
    oauthScopes: cfg.oauthScopes ? [...cfg.oauthScopes] : undefined,
  };
}

export function createWebServer(
  config: AppConfig,
  deps: WebServerDependencies = {},
): WebServerHandle {
  const initialConfig = cloneAppConfig(config);
  let activeConfig = cloneAppConfig(initialConfig);

  const fetchImpl = deps.fetchImpl ?? globalThis.fetch;
  const tokenStore = deps.tokenStore ?? new FileTokenStore(activeConfig.tokenStorePath);
  let publicClient =
    deps.publicClient ?? new BevyPublicClient(activeConfig, { fetchImpl });
  let organizerApiClient =
    deps.organizerApiClient ?? new BevyOrganizerApiClient(activeConfig, { fetchImpl });
  let oauthClient =
    deps.oauthClient ??
    new OAuthClient({
      config: activeConfig,
      tokenStore,
      fetchImpl,
    });
  let mcpClient =
    deps.mcpClient ??
    new McpClient({
      config: activeConfig,
      oauthClient,
      tokenStore,
      fetchImpl,
    });
  let workflowService =
    deps.workflowService ?? new OrganizerWorkflowService(mcpClient);
  const ownsMcpClient = deps.mcpClient === undefined && deps.workflowService === undefined;

  const publicDir = resolvePublicDir(deps.publicDir);
  const pendingLogins = new Map<string, PendingLoginEntry>();
  let actualPort = 0;

  const applyActiveConfig = async (nextConfig: AppConfig): Promise<void> => {
    if (ownsMcpClient) {
      await mcpClient.close().catch(() => undefined);
    }
    pendingLogins.clear();
    activeConfig = cloneAppConfig(nextConfig);
    if (!deps.publicClient) {
      publicClient = new BevyPublicClient(activeConfig, { fetchImpl });
    }
    if (!deps.organizerApiClient) {
      organizerApiClient = new BevyOrganizerApiClient(activeConfig, { fetchImpl });
    }
    if (!deps.oauthClient) {
      oauthClient = new OAuthClient({
        config: activeConfig,
        tokenStore,
        fetchImpl,
      });
    }
    if (!deps.mcpClient) {
      mcpClient = new McpClient({
        config: activeConfig,
        oauthClient,
        tokenStore,
        fetchImpl,
      });
    }
    if (!deps.workflowService) {
      workflowService = new OrganizerWorkflowService(mcpClient);
    }
  };

  const cleanupExpiredLogins = (): void => {
    const now = Date.now();
    for (const [key, entry] of pendingLogins.entries()) {
      if (now > entry.expiresAt) {
        pendingLogins.delete(key);
      }
    }
  };

  const getPort = (): number => {
    if (actualPort > 0) {
      return actualPort;
    }
    const addr = server.address();
    if (addr && typeof addr === 'object') {
      return addr.port;
    }
    return activeConfig.serverPort;
  };

  const getEffectiveRedirectUri = (): string => {
    if (activeConfig.oauthRedirectUri && activeConfig.oauthRedirectUri.trim() !== '') {
      return activeConfig.oauthRedirectUri.trim();
    }
    const port = getPort();
    // RFC 8252 / Bevy OAuth DCR rejects non-loopback http:// redirect URIs (e.g. LAN IPs).
    // Always default to 127.0.0.1 unless the user configured an explicit oauthRedirectUri (e.g. https://).
    return `http://127.0.0.1:${port}/api/auth/callback`;
  };

  const buildHealthPayload = async (): Promise<{
    ok: true;
    configured: boolean;
    communityUrl: string | null;
    mcpEndpoint: string | null;
    authenticated: boolean;
    hasOrganizerSession: boolean;
    grantedScopes: string[];
    redirectUri: string;
  }> => {
    let authenticated = false;
    let resolvedMcpEndpoint = activeConfig.mcpEndpoint ?? null;
    let grantedScopes: string[] = [];
    if (activeConfig.communityUrl || activeConfig.mcpEndpoint) {
      try {
        const token = await oauthClient.getValidAccessToken();
        authenticated = Boolean(token);
        if (authenticated) {
          const stored = await oauthClient.getStoredToken().catch(() => null);
          if (stored && typeof stored.scope === 'string' && stored.scope.trim() !== '') {
            grantedScopes = Array.from(
              new Set(stored.scope.split(/\s+/).map((s) => s.trim()).filter(Boolean)),
            ).sort();
          }
        }
        if (!resolvedMcpEndpoint) {
          resolvedMcpEndpoint = await oauthClient.resolveEndpoint().catch(() => null);
        }
      } catch {
        authenticated = false;
      }
    }
    return {
      ok: true,
      configured: Boolean(activeConfig.communityUrl),
      communityUrl: activeConfig.communityUrl ?? null,
      mcpEndpoint: resolvedMcpEndpoint,
      authenticated,
      hasOrganizerSession: Boolean(activeConfig.organizerSessionId),
      grantedScopes,
      redirectUri: getEffectiveRedirectUri(),
    };
  };

  const requireOrganizerAuth = async (): Promise<{
    sessionId?: string;
    oauthAccessToken?: string | null;
  }> => {
    const sessionId = activeConfig.organizerSessionId?.trim() || undefined;
    const oauthAccessToken = await oauthClient.getValidAccessToken().catch(() => null);
    if (!sessionId && !oauthAccessToken) {
      throw new McpAuthError(
        'AUTH_REQUIRED',
        'Organizer REST endpoint requires either a Bevy OAuth sign-in token or an organizer sessionid cookie.',
      );
    }
    return {
      ...(sessionId ? { sessionId } : {}),
      ...(oauthAccessToken ? { oauthAccessToken } : {}),
    };
  };

  const validatePostCsrf = (req: http.IncomingMessage): { ok: true } | { ok: false; status: number; code: string; message: string } => {
    const hostCheck = isAllowedHostHeader(
      req.headers.host,
      activeConfig.serverHost,
      getPort(),
    );
    if (!hostCheck.ok || !hostCheck.parsedHost) {
      return {
        ok: false,
        status: 403,
        code: 'CSRF_INVALID_HOST',
        message: 'Rejected request due to untrusted Host header.',
      };
    }

    const secFetchSiteRaw = req.headers['sec-fetch-site'];
    const secFetchSite = Array.isArray(secFetchSiteRaw)
      ? secFetchSiteRaw[0]?.toLowerCase()
      : secFetchSiteRaw?.toLowerCase();
    if (secFetchSite === 'cross-site' || secFetchSite === 'same-site') {
      return {
        ok: false,
        status: 403,
        code: 'CSRF_SEC_FETCH_SITE',
        message: `Rejected cross-context request (Sec-Fetch-Site: ${secFetchSite}).`,
      };
    }

    const originRaw = req.headers.origin;
    const originHeader = Array.isArray(originRaw) ? originRaw[0] : originRaw;
    if (originHeader !== undefined) {
      let parsedOrigin: URL;
      try {
        parsedOrigin = new URL(originHeader);
      } catch {
        return {
          ok: false,
          status: 403,
          code: 'CSRF_INVALID_ORIGIN',
          message: 'Rejected request with malformed Origin header.',
        };
      }
      if (parsedOrigin.origin !== hostCheck.parsedHost.origin) {
        return {
          ok: false,
          status: 403,
          code: 'CSRF_CROSS_ORIGIN',
          message: `Rejected cross-origin request from ${parsedOrigin.origin}.`,
        };
      }
    }

    const contentTypeRaw = req.headers['content-type'];
    const contentType = Array.isArray(contentTypeRaw) ? contentTypeRaw[0] : contentTypeRaw;
    if (!contentType || !contentType.toLowerCase().split(';')[0]?.trim().startsWith('application/json')) {
      return {
        ok: false,
        status: 415,
        code: 'UNSUPPORTED_MEDIA_TYPE',
        message: 'Mutating POST endpoints require Content-Type: application/json.',
      };
    }

    return { ok: true };
  };

  const serveStaticFile = async (
    res: http.ServerResponse,
    filename: string,
    contentType: string,
  ): Promise<void> => {
    const targetPath = path.join(publicDir, filename);
    try {
      const content = await readFile(targetPath, 'utf8');
      setSecurityHeaders(res, true);
      res.setHeader('Content-Type', contentType);
      res.setHeader('Cache-Control', 'no-cache');
      res.writeHead(200);
      res.end(content);
    } catch {
      sendJsonResponse(res, 404, {
        error: { code: 'NOT_FOUND', message: `Asset ${filename} not found.` },
      });
    }
  };

  const handleRequest = async (
    req: http.IncomingMessage,
    res: http.ServerResponse,
  ): Promise<void> => {
    const method = (req.method ?? 'GET').toUpperCase();
    const hostHeader = req.headers.host ?? `${formatHostForUrl(activeConfig.serverHost)}:${getPort()}`;
    let reqUrl: URL;
    try {
      reqUrl = new URL(req.url ?? '/', `http://${hostHeader}`);
    } catch {
      sendJsonResponse(res, 400, {
        error: { code: 'INVALID_URL', message: 'Malformed request URL.' },
      });
      return;
    }

    const pathname = reqUrl.pathname;

    try {
      // Static assets
      if (method === 'GET' && (pathname === '/' || pathname === '/index.html')) {
        await serveStaticFile(res, 'index.html', 'text/html; charset=utf-8');
        return;
      }
      if (method === 'GET' && pathname === '/styles.css') {
        await serveStaticFile(res, 'styles.css', 'text/css; charset=utf-8');
        return;
      }
      if (method === 'GET' && pathname === '/app.js') {
        await serveStaticFile(res, 'app.js', 'application/javascript; charset=utf-8');
        return;
      }
      const allowedModules = new Map<string, string>([
        ['/modules/dom.js', 'modules/dom.js'],
        ['/modules/svg-charts.js', 'modules/svg-charts.js'],
        ['/modules/mcp-catalog.js', 'modules/mcp-catalog.js'],
        ['/modules/i18n.js', 'modules/i18n.js'],
        ['/modules/validation.js', 'modules/validation.js'],
        ['/modules/report-views.js', 'modules/report-views.js'],
        ['/modules/share-summary.js', 'modules/share-summary.js'],
        ['/modules/public-explorer.js', 'modules/public-explorer.js'],
        ['/modules/mcp-results.js', 'modules/mcp-results.js'],
        ['/modules/tool-runner.js', 'modules/tool-runner.js'],
      ]);
      const moduleRelPath = allowedModules.get(pathname);
      if (method === 'GET' && moduleRelPath) {
        await serveStaticFile(res, moduleRelPath, 'application/javascript; charset=utf-8');
        return;
      }
      if (method === 'GET' && pathname === '/favicon.ico') {
        setSecurityHeaders(res, false);
        res.writeHead(204);
        res.end();
        return;
      }

      // Enforce strictly read-only GET on /api/public/*
      if (pathname === '/api/public' || pathname.startsWith('/api/public/')) {
        if (method !== 'GET') {
          sendJsonResponse(
            res,
            405,
            {
              error: {
                code: 'METHOD_NOT_ALLOWED',
                message: `Public API proxy endpoints only permit GET requests (received ${method}).`,
              },
            },
            { Allow: 'GET' },
          );
          return;
        }
      }

      // Health & Config
      if (method === 'GET' && pathname === '/api/health') {
        sendJsonResponse(res, 200, await buildHealthPayload());
        return;
      }

      if (method === 'GET' && pathname === '/api/config') {
        sendJsonResponse(res, 200, sanitizeConfig(activeConfig));
        return;
      }

      if (method === 'POST' && pathname === '/api/config') {
        const csrf = validatePostCsrf(req);
        if (!csrf.ok) {
          sendJsonResponse(res, csrf.status, {
            error: { code: csrf.code, message: csrf.message },
          });
          return;
        }
        const body = await readJsonBody(req);
        const nextConfig = applyRuntimeConfigUpdate(activeConfig, body);
        await applyActiveConfig(nextConfig);
        sendJsonResponse(res, 200, {
          ok: true,
          config: sanitizeConfig(activeConfig),
          health: await buildHealthPayload(),
        });
        return;
      }

      if (method === 'POST' && pathname === '/api/config/reset') {
        const csrf = validatePostCsrf(req);
        if (!csrf.ok) {
          sendJsonResponse(res, csrf.status, {
            error: { code: csrf.code, message: csrf.message },
          });
          return;
        }
        await readJsonBody(req);
        await applyActiveConfig(initialConfig);
        sendJsonResponse(res, 200, {
          ok: true,
          config: sanitizeConfig(activeConfig),
          health: await buildHealthPayload(),
        });
        return;
      }

      // Auth Routes
      if (method === 'POST' && pathname === '/api/auth/login') {
        const csrf = validatePostCsrf(req);
        if (!csrf.ok) {
          sendJsonResponse(res, csrf.status, {
            error: { code: csrf.code, message: csrf.message },
          });
          return;
        }

        assertCommunityUrl(activeConfig);
        const body = await readJsonBody(req);
        let scopes: string[] | undefined;
        if (Array.isArray(body.scopes)) {
          scopes = body.scopes
            .filter((s): s is string => typeof s === 'string' && s.trim() !== '')
            .map((s) => s.trim());
        } else if (typeof body.scopes === 'string' && body.scopes.trim() !== '') {
          scopes = body.scopes.trim().split(/\s+/).filter(Boolean);
        }

        cleanupExpiredLogins();
        const redirectUri = getEffectiveRedirectUri();
        const started = await oauthClient.startWebAuth({
          redirectUri,
          scopes,
        });

        const bindingToken = randomBytes(32).toString('base64url');
        pendingLogins.set(started.state, {
          state: started.state,
          bindingToken,
          pendingAuth: started.pendingAuth,
          expiresAt: Date.now() + PENDING_AUTH_TTL_MS,
        });

        sendJsonResponse(
          res,
          200,
          {
            authorizationUrl: started.authorizationUrl,
            state: started.state,
          },
          {
            'Set-Cookie': `${OAUTH_BIND_COOKIE}=${encodeURIComponent(bindingToken)}; HttpOnly; SameSite=Lax; Path=/; Max-Age=600`,
          },
        );
        return;
      }

      if (method === 'GET' && pathname === '/api/auth/callback') {
        cleanupExpiredLogins();
        const state = reqUrl.searchParams.get('state') ?? '';
        const code = reqUrl.searchParams.get('code') ?? undefined;
        const errorParam = reqUrl.searchParams.get('error') ?? undefined;
        const errorDescription = reqUrl.searchParams.get('error_description') ?? undefined;

        const cookies = parseCookies(req.headers.cookie);
        const cookieBinding = cookies.get(OAUTH_BIND_COOKIE) ?? '';
        const clearCookieHeader = `${OAUTH_BIND_COOKIE}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0`;

        if (!state) {
          sendHtmlResponse(
            res,
            400,
            renderCallbackHtml('Authorization Failed', 'Missing OAuth state parameter.', true),
            { 'Set-Cookie': clearCookieHeader },
          );
          return;
        }

        const entry = pendingLogins.get(state);
        // Single-use state consumption
        pendingLogins.delete(state);

        if (!entry || Date.now() > entry.expiresAt) {
          sendHtmlResponse(
            res,
            403,
            renderCallbackHtml(
              'Authorization Rejected',
              'OAuth state is invalid, expired, or already consumed.',
              true,
            ),
            { 'Set-Cookie': clearCookieHeader },
          );
          return;
        }

        if (!cookieBinding || !constantTimeEquals(cookieBinding, entry.bindingToken)) {
          sendHtmlResponse(
            res,
            403,
            renderCallbackHtml(
              'Authorization Rejected',
              'Browser login session binding cookie is missing or invalid.',
              true,
            ),
            { 'Set-Cookie': clearCookieHeader },
          );
          return;
        }

        try {
          const tokenRecord = await oauthClient.completeWebAuth(entry.pendingAuth, {
            code,
            state,
            error: errorParam,
            errorDescription,
          });
          workflowService.clearToolCache?.();
          sendHtmlResponse(
            res,
            200,
            renderCallbackHtml(
              'Authorization Complete',
              `Signed in to ${tokenRecord.mcpEndpoint} (client ${tokenRecord.clientId}). You may return to the dashboard.`,
              false,
            ),
            { 'Set-Cookie': clearCookieHeader },
          );
        } catch (err) {
          const mapped = mapErrorToStatus(err);
          sendHtmlResponse(
            res,
            mapped.status >= 400 && mapped.status < 500 ? mapped.status : 400,
            renderCallbackHtml('Authorization Failed', mapped.message, true),
            { 'Set-Cookie': clearCookieHeader },
          );
        }
        return;
      }

      if (method === 'POST' && pathname === '/api/auth/complete') {
        const csrf = validatePostCsrf(req);
        if (!csrf.ok) {
          sendJsonResponse(res, csrf.status, {
            error: { code: csrf.code, message: csrf.message },
          });
          return;
        }
        cleanupExpiredLogins();
        const body = await readJsonBody(req);
        const rawCallback = typeof body.callbackUrl === 'string' ? body.callbackUrl.trim() : '';
        if (!rawCallback) {
          sendJsonResponse(res, 400, {
            error: { code: 'CONFIG_INVALID', message: 'Paste the full OAuth callback URL to complete sign-in.' },
          });
          return;
        }
        let parsedCb: URL;
        try {
          parsedCb = new URL(rawCallback);
        } catch {
          sendJsonResponse(res, 400, {
            error: { code: 'CONFIG_INVALID', message: 'Invalid callback URL. Paste the entire URL from the browser address bar.' },
          });
          return;
        }
        const state = parsedCb.searchParams.get('state') ?? '';
        const code = parsedCb.searchParams.get('code') ?? undefined;
        const errorParam = parsedCb.searchParams.get('error') ?? undefined;
        const errorDescription = parsedCb.searchParams.get('error_description') ?? undefined;

        const cookies = parseCookies(req.headers.cookie);
        const cookieBinding = cookies.get(OAUTH_BIND_COOKIE) ?? '';
        const clearCookieHeader = `${OAUTH_BIND_COOKIE}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0`;

        if (!state) {
          sendJsonResponse(
            res,
            400,
            { error: { code: 'AUTH_STATE_MISMATCH', message: 'Callback URL is missing the OAuth state parameter.' } },
            { 'Set-Cookie': clearCookieHeader },
          );
          return;
        }

        const entry = pendingLogins.get(state);
        pendingLogins.delete(state);

        if (!entry || Date.now() > entry.expiresAt) {
          sendJsonResponse(
            res,
            403,
            { error: { code: 'AUTH_STATE_MISMATCH', message: 'OAuth state is invalid, expired, or already consumed. Start sign-in again.' } },
            { 'Set-Cookie': clearCookieHeader },
          );
          return;
        }

        if (!cookieBinding || !constantTimeEquals(cookieBinding, entry.bindingToken)) {
          sendJsonResponse(
            res,
            403,
            { error: { code: 'AUTH_STATE_MISMATCH', message: 'Browser login session binding cookie is missing or invalid. Start sign-in from this browser tab.' } },
            { 'Set-Cookie': clearCookieHeader },
          );
          return;
        }

        try {
          const tokenRecord = await oauthClient.completeWebAuth(entry.pendingAuth, {
            code,
            state,
            error: errorParam,
            errorDescription,
          });
          workflowService.clearToolCache?.();
          sendJsonResponse(
            res,
            200,
            {
              ok: true,
              authenticated: true,
              mcpEndpoint: tokenRecord.mcpEndpoint,
              health: await buildHealthPayload(),
            },
            { 'Set-Cookie': clearCookieHeader },
          );
        } catch (err) {
          const mapped = mapErrorToStatus(err);
          sendJsonResponse(
            res,
            mapped.status,
            { error: { code: mapped.code, message: mapped.message } },
            { 'Set-Cookie': clearCookieHeader },
          );
        }
        return;
      }

      if (method === 'POST' && pathname === '/api/auth/logout') {
        const csrf = validatePostCsrf(req);
        if (!csrf.ok) {
          sendJsonResponse(res, csrf.status, {
            error: { code: csrf.code, message: csrf.message },
          });
          return;
        }
        await readJsonBody(req);
        if (activeConfig.communityUrl || activeConfig.mcpEndpoint) {
          await oauthClient.clearStoredToken();
        }
        await mcpClient.close().catch(() => undefined);
        workflowService.clearToolCache?.();
        sendJsonResponse(res, 200, { ok: true, authenticated: false });
        return;
      }

      // Public API Proxy Routes (GET only)
      if (method === 'GET' && pathname === '/api/public/chapters') {
        assertCommunityUrl(activeConfig);
        const result = await publicClient.listChapters({
          search: reqUrl.searchParams.get('search') ?? undefined,
          page: parsePositiveIntQuery(reqUrl.searchParams.get('page')),
          pageSize: parsePositiveIntQuery(reqUrl.searchParams.get('pageSize')),
          allPages: parseOptionalBoolQuery(reqUrl.searchParams.get('allPages')),
        });
        sendJsonResponse(res, 200, result);
        return;
      }

      const chapterEventsMatch = /^\/api\/public\/chapters\/([^/]+)\/events$/.exec(pathname);
      if (method === 'GET' && chapterEventsMatch) {
        assertCommunityUrl(activeConfig);
        const chapter = decodeURIComponent(chapterEventsMatch[1]!);
        const searchParam = reqUrl.searchParams.get('search')?.trim() || undefined;
        const yearParam = parseOptionalYearQuery(reqUrl.searchParams.get('year'));
        const explicitAllPages = parseOptionalBoolQuery(reqUrl.searchParams.get('allPages'));
        const shouldFetchAll =
          explicitAllPages !== undefined
            ? explicitAllPages
            : searchParam !== undefined || yearParam !== undefined;

        const result = await publicClient.listChapterEvents(chapter, {
          status: reqUrl.searchParams.get('status') ?? undefined,
          page: parsePositiveIntQuery(reqUrl.searchParams.get('page')),
          pageSize: parsePositiveIntQuery(reqUrl.searchParams.get('pageSize')),
          allPages: shouldFetchAll,
        });
        if (searchParam !== undefined || yearParam !== undefined) {
          const filtered = filterPublicEvents(result.results, searchParam, yearParam);
          sendJsonResponse(res, 200, {
            ...result,
            count: filtered.length,
            results: filtered,
          });
        } else {
          sendJsonResponse(res, 200, result);
        }
        return;
      }

      if (method === 'GET' && pathname === '/api/public/events') {
        assertCommunityUrl(activeConfig);
        const yearParam = parseOptionalYearQuery(reqUrl.searchParams.get('year'));
        const result = await publicClient.listEvents({
          search: reqUrl.searchParams.get('search') ?? undefined,
          status: reqUrl.searchParams.get('status') ?? undefined,
          allowsCohosting: parseOptionalBoolQuery(
            reqUrl.searchParams.get('allowsCohosting'),
          ),
          page: parsePositiveIntQuery(reqUrl.searchParams.get('page')),
          pageSize: parsePositiveIntQuery(reqUrl.searchParams.get('pageSize')),
          allPages: parseOptionalBoolQuery(reqUrl.searchParams.get('allPages')),
        });
        if (yearParam !== undefined) {
          const filtered = filterPublicEvents(result.results, undefined, yearParam);
          sendJsonResponse(res, 200, {
            ...result,
            count: filtered.length,
            results: filtered,
          });
        } else {
          sendJsonResponse(res, 200, result);
        }
        return;
      }

      const eventCohostsMatch = /^\/api\/public\/events\/([^/]+)\/cohosts$/.exec(pathname);
      if (method === 'GET' && eventCohostsMatch) {
        assertCommunityUrl(activeConfig);
        const eventId = decodeURIComponent(eventCohostsMatch[1]!);
        const result = await publicClient.listCohostedEvents(eventId, {
          allPages: true,
        });
        sendJsonResponse(res, 200, result);
        return;
      }

      const singleEventMatch = /^\/api\/public\/events\/([^/]+)$/.exec(pathname);
      if (method === 'GET' && singleEventMatch) {
        assertCommunityUrl(activeConfig);
        const eventId = decodeURIComponent(singleEventMatch[1]!);
        const snapshot = await publicClient.getFullEventSnapshot(eventId);
        sendJsonResponse(res, 200, snapshot);
        return;
      }

      // Authenticated Organizer REST Routes (/api/organizer/*)
      const orgTicketsMatch = /^\/api\/organizer\/events\/([^/]+)\/tickets$/.exec(pathname);
      if (method === 'GET' && orgTicketsMatch) {
        assertCommunityUrl(activeConfig);
        const eventId = decodeURIComponent(orgTicketsMatch[1]!);
        const auth = await requireOrganizerAuth();
        const tickets = await organizerApiClient.getEventTickets(eventId, auth);
        sendJsonResponse(res, 200, { eventId, tickets });
        return;
      }

      const orgDiscountsMatch = /^\/api\/organizer\/events\/([^/]+)\/discounts$/.exec(pathname);
      if (method === 'GET' && orgDiscountsMatch) {
        assertCommunityUrl(activeConfig);
        const eventId = decodeURIComponent(orgDiscountsMatch[1]!);
        const auth = await requireOrganizerAuth();
        const discounts = await organizerApiClient.getEventDiscounts(eventId, auth);
        sendJsonResponse(res, 200, { eventId, discounts });
        return;
      }

      const orgCohostCandidatesMatch =
        /^\/api\/organizer\/events\/([^/]+)\/cohost-candidates$/.exec(pathname);
      if (method === 'GET' && orgCohostCandidatesMatch) {
        assertCommunityUrl(activeConfig);
        const eventId = decodeURIComponent(orgCohostCandidatesMatch[1]!);
        const auth = await requireOrganizerAuth();
        const chapters = await organizerApiClient.listCohostCandidateChapters(eventId, auth);
        sendJsonResponse(res, 200, { eventId, chapters });
        return;
      }

      const orgCohostingMatch = /^\/api\/organizer\/events\/([^/]+)\/cohosting$/.exec(pathname);
      if (method === 'POST' && orgCohostingMatch) {
        const csrf = validatePostCsrf(req);
        if (!csrf.ok) {
          sendJsonResponse(res, csrf.status, {
            error: { code: csrf.code, message: csrf.message },
          });
          return;
        }
        assertCommunityUrl(activeConfig);
        const eventId = decodeURIComponent(orgCohostingMatch[1]!);
        const body = await readJsonBody(req);
        const allowsCohosting = asOptionalBoolean(body.allowsCohosting);
        if (allowsCohosting === undefined) {
          throw new ConfigError(
            'CONFIG_INVALID',
            'cohosting requires boolean allowsCohosting.',
          );
        }
        const auth = await requireOrganizerAuth();
        const result = await organizerApiClient.setEventAllowsCohosting(
          eventId,
          allowsCohosting,
          auth,
        );
        sendJsonResponse(res, 200, result);
        return;
      }

      const orgCohostsMatch = /^\/api\/organizer\/events\/([^/]+)\/cohosts$/.exec(pathname);
      if (method === 'POST' && orgCohostsMatch) {
        const csrf = validatePostCsrf(req);
        if (!csrf.ok) {
          sendJsonResponse(res, csrf.status, {
            error: { code: csrf.code, message: csrf.message },
          });
          return;
        }
        assertCommunityUrl(activeConfig);
        const eventId = decodeURIComponent(orgCohostsMatch[1]!);
        const body = await readJsonBody(req);
        const auth = await requireOrganizerAuth();

        if (body.addAll === true) {
          const result = await organizerApiClient.addAllChaptersAsCohosts(eventId, auth);
          sendJsonResponse(res, 200, result);
          return;
        }

        const rawChapterIds = Array.isArray(body.chapterIds) ? body.chapterIds : [];
        const chapterIds = rawChapterIds
          .map((item) => asOptionalId(item))
          .filter((item): item is string | number => item !== undefined);
        if (chapterIds.length === 0) {
          throw new ConfigError(
            'CONFIG_INVALID',
            'cohosts requires chapterIds (non-empty array) or addAll: true.',
          );
        }
        const result = await organizerApiClient.addCohostChapters(eventId, chapterIds, auth);
        sendJsonResponse(res, 200, result);
        return;
      }

      // MCP Routes
      if (method === 'GET' && pathname === '/api/mcp/tools') {
        assertCommunityUrl(activeConfig);
        const tools = await workflowService.listTools(true);
        sendJsonResponse(res, 200, { tools });
        return;
      }

      if (method === 'GET' && pathname === '/api/mcp/my-chapters') {
        assertCommunityUrl(activeConfig);
        const chapters = await workflowService.getMyChapters();
        sendJsonResponse(res, 200, { chapters, source: 'mcp' });
        return;
      }

      const mcpToolCallMatch = /^\/api\/mcp\/tools\/([^/]+)\/call$/.exec(pathname);
      if (method === 'POST' && mcpToolCallMatch) {
        const csrf = validatePostCsrf(req);
        if (!csrf.ok) {
          sendJsonResponse(res, csrf.status, {
            error: { code: csrf.code, message: csrf.message },
          });
          return;
        }
        assertCommunityUrl(activeConfig);
        const toolName = decodeURIComponent(mcpToolCallMatch[1]!);
        const body = await readJsonBody(req);
        let args: Record<string, unknown> = {};
        if (body.args !== undefined) {
          if (!body.args || typeof body.args !== 'object' || Array.isArray(body.args)) {
            throw new ConfigError(
              'CONFIG_INVALID',
              'Tool call "args" must be a JSON object.',
            );
          }
          args = body.args as Record<string, unknown>;
        }
        const result = await workflowService.callToolByName(toolName, args);
        sendJsonResponse(res, 200, { toolName, result });
        return;
      }

      const mcpWorkflowMatch = /^\/api\/mcp\/workflows\/([^/]+)$/.exec(pathname);
      if (method === 'POST' && mcpWorkflowMatch) {
        const csrf = validatePostCsrf(req);
        if (!csrf.ok) {
          sendJsonResponse(res, csrf.status, {
            error: { code: csrf.code, message: csrf.message },
          });
          return;
        }

        assertCommunityUrl(activeConfig);
        const workflow = decodeURIComponent(mcpWorkflowMatch[1]!);
        const body = await readJsonBody(req);

        if (workflow === 'draft-event') {
          const chapterId = asOptionalId(body.chapterId);
          const title = asOptionalString(body.title);
          const startDate = asOptionalString(body.startDate);
          if (chapterId === undefined || !title || !startDate) {
            throw new ConfigError(
              'CONFIG_INVALID',
              'draft-event requires chapterId, title, and startDate.',
            );
          }
          const result = await workflowService.draftChapterEvent({
            chapterId,
            title,
            startDate,
            endDate: asOptionalString(body.endDate),
            description: asOptionalString(body.description),
            isVirtual: asOptionalBoolean(body.isVirtual),
            eventType: asOptionalString(body.eventType),
          });
          sendJsonResponse(res, 200, result);
          return;
        }

        if (workflow === 'lookup-events') {
          const chapterId = asOptionalId(body.chapterId);
          if (chapterId === undefined) {
            throw new ConfigError('CONFIG_INVALID', 'lookup-events requires chapterId.');
          }
          const events = await workflowService.lookupChapterEvents({
            chapterId,
            status: asOptionalString(body.status),
            query: asOptionalString(body.query),
            limit: asOptionalNumber(body.limit),
          });
          sendJsonResponse(res, 200, { events });
          return;
        }

        if (workflow === 'checkin') {
          const eventId = asOptionalId(body.eventId);
          if (eventId === undefined) {
            throw new ConfigError('CONFIG_INVALID', 'checkin requires eventId.');
          }
          if (body.action === 'summary' || body.summaryOnly === true) {
            const summary = await workflowService.getEventAttendanceSummary(eventId);
            sendJsonResponse(res, 200, summary);
            return;
          }
          const attendeeId = asOptionalId(body.attendeeId);
          const registrationId = asOptionalId(body.registrationId);
          if (attendeeId === undefined && registrationId === undefined) {
            throw new ConfigError(
              'CONFIG_INVALID',
              'checkin requires attendeeId or registrationId (or action="summary").',
            );
          }
          const result = await workflowService.checkInAttendee({
            eventId,
            attendeeId,
            registrationId,
            checkedIn: asOptionalBoolean(body.checkedIn) ?? true,
          });
          sendJsonResponse(res, 200, result);
          return;
        }

        if (workflow === 'moderation') {
          const rawDecision = asOptionalString(body.decision);
          if (
            rawDecision !== undefined &&
            rawDecision !== 'approve' &&
            rawDecision !== 'reject' &&
            rawDecision !== 'flag'
          ) {
            throw new ConfigError(
              'CONFIG_INVALID',
              'moderation decision must be approve, reject, or flag.',
            );
          }
          const result = await workflowService.reviewModerationQueue({
            chapterId: asOptionalId(body.chapterId),
            status: asOptionalString(body.status),
            itemId: asOptionalId(body.itemId),
            decision: rawDecision as 'approve' | 'reject' | 'flag' | undefined,
            note: asOptionalString(body.note),
          });
          sendJsonResponse(res, 200, result);
          return;
        }

        if (workflow === 'chapter-info') {
          const chapterId = asOptionalId(body.chapterId);
          if (chapterId === undefined) {
            throw new ConfigError('CONFIG_INVALID', 'chapter-info requires chapterId.');
          }
          const title = asOptionalString(body.title);
          const description = asOptionalString(body.description);
          const city = asOptionalString(body.city);
          const state = asOptionalString(body.state);
          const country = asOptionalString(body.country);
          const timezone = asOptionalString(body.timezone);
          const website = asOptionalString(body.website);

          const hasUpdates =
            title !== undefined ||
            description !== undefined ||
            city !== undefined ||
            state !== undefined ||
            country !== undefined ||
            timezone !== undefined ||
            website !== undefined;

          const chapter = hasUpdates
            ? await workflowService.updateChapterInfo({
                chapterId,
                title,
                description,
                city,
                state,
                country,
                timezone,
                website,
              })
            : await workflowService.getChapterInfo(chapterId);

          sendJsonResponse(res, 200, chapter);
          return;
        }

        if (workflow === 'search') {
          const query = asOptionalString(body.query);
          if (!query) {
            throw new ConfigError('CONFIG_INVALID', 'search requires query.');
          }
          let types: string[] | undefined;
          if (Array.isArray(body.types)) {
            types = body.types
              .filter((t): t is string => typeof t === 'string' && t.trim() !== '')
              .map((t) => t.trim());
          } else if (typeof body.types === 'string' && body.types.trim() !== '') {
            types = body.types
              .split(',')
              .map((t) => t.trim())
              .filter(Boolean);
          }
          const result = await workflowService.searchCommunityContent({
            query,
            types,
            chapterId: asOptionalId(body.chapterId),
            limit: asOptionalNumber(body.limit),
          });
          sendJsonResponse(res, 200, result);
          return;
        }

        if (workflow === 'transcripts') {
          const eventId = asOptionalId(body.eventId);
          if (eventId === undefined) {
            throw new ConfigError('CONFIG_INVALID', 'transcripts requires eventId.');
          }
          const transcriptId = asOptionalId(body.transcriptId);
          const summarize =
            body.summarize === true ||
            body.action === 'summarize' ||
            transcriptId !== undefined;
          if (summarize) {
            const summary = await workflowService.summarizeEventTranscript({
              eventId,
              transcriptId,
            });
            sendJsonResponse(res, 200, summary);
          } else {
            const transcripts = await workflowService.listEventTranscripts(eventId);
            sendJsonResponse(res, 200, { eventId, transcripts });
          }
          return;
        }

        if (workflow === 'my-chapters') {
          const chapters = await workflowService.getMyChapters();
          sendJsonResponse(res, 200, { chapters, source: 'mcp' });
          return;
        }

        if (workflow === 'update-event') {
          const eventId = asOptionalId(body.eventId);
          if (eventId === undefined) {
            throw new ConfigError('CONFIG_INVALID', 'update-event requires eventId.');
          }
          const updated = await workflowService.updateChapterEvent({
            eventId,
            title: asOptionalString(body.title),
            description: asOptionalString(body.description),
            startDate: asOptionalString(body.startDate),
            endDate: asOptionalString(body.endDate),
            status: asOptionalString(body.status),
            isVirtual: asOptionalBoolean(body.isVirtual),
            allowsCohosting: asOptionalBoolean(body.allowsCohosting),
            eventType: asOptionalString(body.eventType),
          });
          sendJsonResponse(res, 200, updated);
          return;
        }

        if (workflow === 'recordings') {
          const eventId = asOptionalId(body.eventId);
          if (eventId === undefined) {
            throw new ConfigError('CONFIG_INVALID', 'recordings requires eventId.');
          }
          const recordings = await workflowService.getEventRecordings(eventId);
          sendJsonResponse(res, 200, { eventId, recordings });
          return;
        }

        if (workflow === 'analytics-dashboard') {
          const dashboard = asOptionalId(body.dashboard ?? body.slug ?? body.id);
          if (dashboard === undefined) {
            const dashboards = await workflowService.listAnalyticsDashboards(
              asOptionalId(body.chapterId),
            );
            sendJsonResponse(res, 200, { dashboards });
            return;
          }
          const data = await workflowService.getAnalyticsDashboard(dashboard);
          sendJsonResponse(res, 200, data);
          return;
        }

        if (workflow === 'moderation-counts') {
          const counts = await workflowService.getModerationCounts();
          sendJsonResponse(res, 200, counts);
          return;
        }

        sendJsonResponse(res, 404, {
          error: {
            code: 'UNKNOWN_WORKFLOW',
            message: `Unknown MCP workflow "${workflow}".`,
          },
        });
        return;
      }

      // Report Routes
      const eventReportMatch = /^\/api\/reports\/event\/([^/]+)$/.exec(pathname);
      if (method === 'GET' && eventReportMatch) {
        assertCommunityUrl(activeConfig);
        const eventId = decodeURIComponent(eventReportMatch[1]!);
        const format = parseReportFormatQuery(reqUrl.searchParams.get('format'));
        const includeMcp = parseOptionalBoolQuery(reqUrl.searchParams.get('includeMcp')) ?? false;
        const download = parseOptionalBoolQuery(reqUrl.searchParams.get('download')) ?? false;

        const oauthAccessToken = includeMcp
          ? await oauthClient.getValidAccessToken().catch(() => null)
          : null;
        const report = await buildEventReport({
          config: activeConfig,
          eventId,
          publicClient,
          workflowService: includeMcp ? workflowService : undefined,
          organizerApiClient,
          oauthAccessToken,
          includeMcp,
        });
        const formatted = formatEventReport(report, format);
        sendFormattedReport(
          res,
          format,
          `event-${sanitizeFilenameSegment(eventId)}-report`,
          formatted,
          download,
        );
        return;
      }

      const chapterReportMatch = /^\/api\/reports\/chapter\/([^/]+)$/.exec(pathname);
      if (method === 'GET' && chapterReportMatch) {
        assertCommunityUrl(activeConfig);
        const chapter = decodeURIComponent(chapterReportMatch[1]!);
        const format = parseReportFormatQuery(reqUrl.searchParams.get('format'));
        const includeMcp = parseOptionalBoolQuery(reqUrl.searchParams.get('includeMcp')) ?? false;
        const download = parseOptionalBoolQuery(reqUrl.searchParams.get('download')) ?? false;
        const year = parseOptionalYearQuery(reqUrl.searchParams.get('year'));

        const oauthAccessToken = includeMcp
          ? await oauthClient.getValidAccessToken().catch(() => null)
          : null;
        const report = await buildChapterReport({
          config: activeConfig,
          chapterRef: chapter,
          publicClient,
          workflowService: includeMcp ? workflowService : undefined,
          organizerApiClient,
          oauthAccessToken,
          includeMcp,
          year,
        });
        const formatted = formatChapterReport(report, format);
        const yearSuffix = year !== undefined ? `-${year}` : '';
        sendFormattedReport(
          res,
          format,
          `chapter-${sanitizeFilenameSegment(chapter)}${yearSuffix}-report`,
          formatted,
          download,
        );
        return;
      }

      sendJsonResponse(res, 404, {
        error: { code: 'NOT_FOUND', message: `Route ${method} ${pathname} not found.` },
      });
    } catch (err) {
      const mapped = mapErrorToStatus(err);
      sendJsonResponse(res, mapped.status, {
        error: { code: mapped.code, message: mapped.message },
      });
    }
  };

  const server = http.createServer((req, res) => {
    void handleRequest(req, res);
  });

  const start = async (): Promise<void> => {
    if (server.listening) {
      return;
    }
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(activeConfig.serverPort, activeConfig.serverHost, () => {
        server.off('error', reject);
        const addr = server.address() as AddressInfo | null;
        if (addr) {
          actualPort = addr.port;
        }
        resolve();
      });
    });
  };

  const stop = async (): Promise<void> => {
    if (ownsMcpClient) {
      await mcpClient.close().catch(() => undefined);
    }
    if (!server.listening) {
      return;
    }
    await new Promise<void>((resolve, reject) => {
      server.close((err) => {
        actualPort = 0;
        if (err) {
          reject(err);
        } else {
          resolve();
        }
      });
      server.closeAllConnections?.();
    });
  };

  return {
    server,
    start,
    stop,
    getPort,
    getEffectiveRedirectUri,
  };
}
