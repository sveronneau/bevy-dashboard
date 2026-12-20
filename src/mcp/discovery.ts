import {
  assertCommunityUrl,
  normalizeMcpEndpoint,
  validateSafeHttpUrl,
  type AppConfig,
} from '../config/config.js';
import { McpAuthError } from '../shared/errors.js';

export type FetchLike = typeof fetch;

export interface ProtectedResourceMetadata {
  resource?: string;
  authorization_servers?: string[];
  scopes_supported?: string[];
  bearer_methods_supported?: string[];
  [key: string]: unknown;
}

export interface AuthorizationServerMetadata {
  issuer?: string;
  authorization_endpoint: string;
  token_endpoint: string;
  registration_endpoint?: string;
  scopes_supported?: string[];
  code_challenge_methods_supported?: string[];
  [key: string]: unknown;
}

export interface DiscoveredOAuthMetadata {
  mcpEndpoint: string;
  resource: string;
  resourceMetadataUrl: string;
  issuer: string;
  authorizationEndpoint: string;
  tokenEndpoint: string;
  registrationEndpoint?: string;
  scopesSupported: string[];
  protectedResourceMetadata: ProtectedResourceMetadata;
  authorizationServerMetadata: AuthorizationServerMetadata;
}

export interface DiscoverOAuthOptions {
  allowInsecureHttp?: boolean;
  requestTimeoutMs?: number;
}

export interface ParsedWwwAuthenticate {
  scheme: string;
  params: Record<string, string>;
}

const DEFAULT_TIMEOUT_MS = 15_000;

export function parseWwwAuthenticateHeader(
  header: string | null | undefined,
): ParsedWwwAuthenticate | null {
  if (!header || typeof header !== 'string') {
    return null;
  }
  const trimmed = header.trim();
  if (trimmed === '') {
    return null;
  }

  const spaceIdx = trimmed.search(/\s+/);
  const scheme = spaceIdx === -1 ? trimmed : trimmed.slice(0, spaceIdx);
  const rest = spaceIdx === -1 ? '' : trimmed.slice(spaceIdx).trim();
  const params: Record<string, string> = {};

  if (rest !== '') {
    const paramRegex = /([a-zA-Z0-9_-]+)\s*=\s*(?:"([^"]*)"|([^,\s]+))/g;
    let match: RegExpExecArray | null;
    while ((match = paramRegex.exec(rest)) !== null) {
      const key = match[1]?.toLowerCase();
      const val = match[2] ?? match[3] ?? '';
      if (key) {
        params[key] = val;
      }
    }
  }

  return { scheme, params };
}

function extractMcpUrlFromMarkdown(
  markdown: string,
  communityOrigin: string,
  allowInsecureHttp?: boolean,
): string | null {
  // Match absolute URLs containing /mcp/community or /mcp/community/
  const absoluteRegex = /https?:\/\/[^\s"'`)<>]+\/mcp\/community\/?(?=[)\s"'`<>]|$)/gi;
  let match: RegExpExecArray | null;
  while ((match = absoluteRegex.exec(markdown)) !== null) {
    const candidate = match[0];
    try {
      const parsed = validateSafeHttpUrl(candidate, {
        allowInsecureHttp,
        fieldName: 'mcpEndpoint',
        errorKind: 'config',
      });
      if (parsed.origin === communityOrigin) {
        return normalizeMcpEndpoint(parsed.toString(), { allowInsecureHttp });
      }
    } catch {
      // Ignore invalid or foreign candidates
    }
  }

  // Match relative /mcp/community/ or /mcp/community paths in markdown
  const relativeRegex = /(?:^|[\s(`"'])\/mcp\/community\/?(?=[)\s"'`]|$)/gi;
  if (relativeRegex.test(markdown)) {
    return normalizeMcpEndpoint(`${communityOrigin}/mcp/community/`, {
      allowInsecureHttp,
    });
  }

  return null;
}

export async function resolveMcpEndpoint(
  config: AppConfig,
  fetchImpl: FetchLike = fetch,
): Promise<string> {
  if (config.mcpEndpoint && config.mcpEndpoint.trim() !== '') {
    return normalizeMcpEndpoint(config.mcpEndpoint, {
      allowInsecureHttp: config.allowInsecureHttp,
    });
  }

  const communityUrl = assertCommunityUrl(config);
  const communityOrigin = new URL(communityUrl).origin;
  const fallbackEndpoint = normalizeMcpEndpoint(`${communityUrl}/mcp/community/`, {
    allowInsecureHttp: config.allowInsecureHttp,
  });

  const setupUrlRaw = config.agentSetupUrl ?? `${communityUrl}/agent-setup/prompt.md`;
  const setupUrl = validateSafeHttpUrl(setupUrlRaw, {
    allowInsecureHttp: config.allowInsecureHttp,
    fieldName: 'agentSetupUrl',
    errorKind: 'config',
  });

  try {
    let currentUrl = setupUrl.toString();
    const initialOrigin = setupUrl.origin;
    let response!: Response;
    for (let hop = 0; hop <= 2; hop += 1) {
      response = await fetchImpl(currentUrl, {
        method: 'GET',
        redirect: 'manual',
        headers: { Accept: 'text/markdown, text/plain;q=0.9, */*;q=0.1' },
        signal: AbortSignal.timeout(config.requestTimeoutMs ?? DEFAULT_TIMEOUT_MS),
      });
      if (response.status >= 300 && response.status < 400) {
        const loc = response.headers.get('location');
        if (!loc || hop === 2) {
          return fallbackEndpoint;
        }
        const nextUrl = validateSafeHttpUrl(new URL(loc, currentUrl).toString(), {
          allowInsecureHttp: config.allowInsecureHttp,
          fieldName: 'agentSetupUrl',
          errorKind: 'config',
        });
        if (nextUrl.origin !== initialOrigin) {
          return fallbackEndpoint;
        }
        currentUrl = nextUrl.toString();
        continue;
      }
      break;
    }
    if (!response.ok) {
      return fallbackEndpoint;
    }
    const markdown = await response.text();
    const extracted = extractMcpUrlFromMarkdown(
      markdown,
      communityOrigin,
      config.allowInsecureHttp,
    );
    return extracted ?? fallbackEndpoint;
  } catch {
    // Non-fatal on 404 / network errors per spec §6.1
    return fallbackEndpoint;
  }
}

async function fetchJsonMetadata(
  url: string,
  fetchImpl: FetchLike,
  timeoutMs: number,
): Promise<{ status: number; ok: boolean; json: Record<string, unknown> | null }> {
  let response!: Response;
  try {
    let currentUrl = url;
    const initialOrigin = new URL(url).origin;
    for (let hop = 0; hop <= 2; hop += 1) {
      response = await fetchImpl(currentUrl, {
        method: 'GET',
        redirect: 'manual',
        headers: { Accept: 'application/json' },
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (response.status >= 300 && response.status < 400) {
        const loc = response.headers.get('location');
        if (!loc || hop === 2) {
          throw new McpAuthError(
            'AUTH_DISCOVERY_FAILED',
            `OAuth metadata endpoint ${currentUrl} returned redirect HTTP ${response.status}.`,
            { statusCode: response.status, details: { url: currentUrl } },
          );
        }
        const nextParsed = new URL(loc, currentUrl);
        if (nextParsed.origin !== initialOrigin) {
          throw new McpAuthError(
            'AUTH_DISCOVERY_FAILED',
            `OAuth metadata endpoint ${currentUrl} redirected cross-origin to ${nextParsed.origin}.`,
            { statusCode: response.status, details: { url: currentUrl } },
          );
        }
        currentUrl = nextParsed.toString();
        continue;
      }
      break;
    }
  } catch (cause) {
    if (cause instanceof McpAuthError) {
      throw cause;
    }
    throw new McpAuthError(
      'AUTH_DISCOVERY_FAILED',
      `Failed to fetch OAuth metadata from ${url}.`,
      { cause, details: { url } },
    );
  }

  if (response.status === 404 || response.status === 403 || response.status === 405) {
    return { status: response.status, ok: false, json: null };
  }

  if (!response.ok) {
    throw new McpAuthError(
      'AUTH_DISCOVERY_FAILED',
      `OAuth metadata endpoint ${url} returned HTTP ${response.status}.`,
      { statusCode: response.status, details: { url } },
    );
  }

  let parsed: unknown;
  try {
    parsed = await response.json();
  } catch (cause) {
    throw new McpAuthError(
      'AUTH_DISCOVERY_FAILED',
      `OAuth metadata endpoint ${url} returned invalid JSON.`,
      { cause, details: { url } },
    );
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new McpAuthError(
      'AUTH_DISCOVERY_FAILED',
      `OAuth metadata at ${url} must be a JSON object.`,
      { details: { url } },
    );
  }

  return { status: response.status, ok: true, json: parsed as Record<string, unknown> };
}

function buildProtectedResourceCandidateUrls(
  endpointUrl: URL,
  wwwAuthenticateHeader: string | undefined,
  allowInsecureHttp: boolean | undefined,
): string[] {
  const parsedHeader = parseWwwAuthenticateHeader(wwwAuthenticateHeader);
  const headerResourceMetadata = parsedHeader?.params['resource_metadata'];
  if (headerResourceMetadata) {
    const validated = validateSafeHttpUrl(headerResourceMetadata, {
      allowInsecureHttp,
      fieldName: 'resource_metadata',
      errorKind: 'auth',
    });
    return [validated.toString()];
  }

  const candidates: string[] = [];
  const pathname = endpointUrl.pathname;
  if (pathname && pathname !== '/') {
    const pathInserted = `${endpointUrl.origin}/.well-known/oauth-protected-resource${pathname}`;
    candidates.push(pathInserted);
    const trimmedPath = pathname.replace(/\/+$/, '');
    const pathAppended = `${endpointUrl.origin}${trimmedPath}/.well-known/oauth-protected-resource/`;
    if (!candidates.includes(pathAppended)) {
      candidates.push(pathAppended);
    }
  }
  const rootUrl = `${endpointUrl.origin}/.well-known/oauth-protected-resource`;
  if (!candidates.includes(rootUrl)) {
    candidates.push(rootUrl);
  }
  const rootTrailingUrl = `${endpointUrl.origin}/.well-known/oauth-protected-resource/`;
  if (!candidates.includes(rootTrailingUrl)) {
    candidates.push(rootTrailingUrl);
  }
  return candidates;
}

function buildAuthorizationServerCandidateUrls(issuerUrl: URL): string[] {
  const cleanPath = issuerUrl.pathname.replace(/\/+$/, '');
  const candidates: string[] = [];

  if (cleanPath && cleanPath !== '/') {
    candidates.push(
      `${issuerUrl.origin}/.well-known/oauth-authorization-server${cleanPath}`,
    );
    candidates.push(`${issuerUrl.origin}${cleanPath}/.well-known/openid-configuration`);
  } else {
    candidates.push(`${issuerUrl.origin}/.well-known/oauth-authorization-server`);
    candidates.push(`${issuerUrl.origin}/.well-known/openid-configuration`);
  }

  return candidates;
}

export async function discoverOAuthMetadata(
  mcpEndpoint: string,
  wwwAuthenticateHeader?: string,
  fetchImpl: FetchLike = fetch,
  options: DiscoverOAuthOptions = {},
): Promise<DiscoveredOAuthMetadata> {
  const allowInsecureHttp = options.allowInsecureHttp;
  const timeoutMs = options.requestTimeoutMs ?? DEFAULT_TIMEOUT_MS;

  const canonicalEndpoint = normalizeMcpEndpoint(mcpEndpoint, {
    allowInsecureHttp,
    errorKind: 'auth',
  });
  const endpointUrl = new URL(canonicalEndpoint);

  const prmCandidates = buildProtectedResourceCandidateUrls(
    endpointUrl,
    wwwAuthenticateHeader,
    allowInsecureHttp,
  );

  let prmJson: Record<string, unknown> | null = null;
  let usedPrmUrl = prmCandidates[0]!;

  for (const candidate of prmCandidates) {
    const res = await fetchJsonMetadata(candidate, fetchImpl, timeoutMs);
    if (res.ok && res.json) {
      prmJson = res.json;
      usedPrmUrl = candidate;
      break;
    }
  }

  if (!prmJson) {
    throw new McpAuthError(
      'AUTH_DISCOVERY_FAILED',
      `Protected Resource Metadata not found for ${canonicalEndpoint}.`,
      { details: { candidates: prmCandidates } },
    );
  }

  const prm = prmJson as ProtectedResourceMetadata;

  let resource = canonicalEndpoint;
  if (prm.resource !== undefined) {
    if (typeof prm.resource !== 'string' || prm.resource.trim() === '') {
      throw new McpAuthError(
        'AUTH_DISCOVERY_FAILED',
        'Protected Resource Metadata "resource" must be a non-empty string.',
        { details: { url: usedPrmUrl } },
      );
    }
    const normalizedPrmResource = normalizeMcpEndpoint(prm.resource, {
      allowInsecureHttp,
      errorKind: 'auth',
    });
    if (normalizedPrmResource !== canonicalEndpoint) {
      throw new McpAuthError(
        'AUTH_DISCOVERY_FAILED',
        `Protected Resource Metadata resource mismatch: expected "${canonicalEndpoint}", received "${normalizedPrmResource}".`,
        {
          details: {
            expectedResource: canonicalEndpoint,
            receivedResource: normalizedPrmResource,
          },
        },
      );
    }
    resource = prm.resource.trim();
  }

  let rawIssuer = endpointUrl.origin;
  if (prm.authorization_servers !== undefined) {
    if (!Array.isArray(prm.authorization_servers) || prm.authorization_servers.length === 0) {
      throw new McpAuthError(
        'AUTH_DISCOVERY_FAILED',
        'Protected Resource Metadata "authorization_servers" must be a non-empty array when provided.',
        { details: { url: usedPrmUrl } },
      );
    }
    const firstServer = prm.authorization_servers[0];
    if (typeof firstServer !== 'string' || firstServer.trim() === '') {
      throw new McpAuthError(
        'AUTH_DISCOVERY_FAILED',
        'Protected Resource Metadata "authorization_servers[0]" must be a non-empty URL.',
        { details: { url: usedPrmUrl } },
      );
    }
    rawIssuer = firstServer;
  }

  const issuerUrl = validateSafeHttpUrl(rawIssuer, {
    allowInsecureHttp,
    fieldName: 'authorization_servers[0]',
    errorKind: 'auth',
  });
  const issuer = issuerUrl.toString().replace(/\/+$/, '');

  const asCandidates = buildAuthorizationServerCandidateUrls(issuerUrl);
  let asJson: Record<string, unknown> | null = null;
  let usedAsUrl = asCandidates[0]!;

  for (const candidate of asCandidates) {
    const res = await fetchJsonMetadata(candidate, fetchImpl, timeoutMs);
    if (res.ok && res.json) {
      asJson = res.json;
      usedAsUrl = candidate;
      break;
    }
  }

  if (!asJson) {
    throw new McpAuthError(
      'AUTH_DISCOVERY_FAILED',
      `OAuth Authorization Server Metadata not found for issuer ${issuer}.`,
      { details: { issuer, candidates: asCandidates } },
    );
  }

  const rawAuthEndpoint = asJson.authorization_endpoint;
  const rawTokenEndpoint = asJson.token_endpoint;
  const rawRegEndpoint = asJson.registration_endpoint;

  if (typeof rawAuthEndpoint !== 'string' || rawAuthEndpoint.trim() === '') {
    throw new McpAuthError(
      'AUTH_DISCOVERY_FAILED',
      'Authorization Server Metadata is missing required "authorization_endpoint".',
      { details: { url: usedAsUrl } },
    );
  }
  if (typeof rawTokenEndpoint !== 'string' || rawTokenEndpoint.trim() === '') {
    throw new McpAuthError(
      'AUTH_DISCOVERY_FAILED',
      'Authorization Server Metadata is missing required "token_endpoint".',
      { details: { url: usedAsUrl } },
    );
  }

  const authorizationEndpoint = validateSafeHttpUrl(rawAuthEndpoint, {
    allowInsecureHttp,
    fieldName: 'authorization_endpoint',
    errorKind: 'auth',
  }).toString();

  const tokenEndpoint = validateSafeHttpUrl(rawTokenEndpoint, {
    allowInsecureHttp,
    fieldName: 'token_endpoint',
    errorKind: 'auth',
  }).toString();

  let registrationEndpoint: string | undefined;
  if (rawRegEndpoint !== undefined && rawRegEndpoint !== null) {
    if (typeof rawRegEndpoint !== 'string' || rawRegEndpoint.trim() === '') {
      throw new McpAuthError(
        'AUTH_DISCOVERY_FAILED',
        'Authorization Server Metadata "registration_endpoint" must be a non-empty URL when provided.',
        { details: { url: usedAsUrl } },
      );
    }
    registrationEndpoint = validateSafeHttpUrl(rawRegEndpoint, {
      allowInsecureHttp,
      fieldName: 'registration_endpoint',
      errorKind: 'auth',
    }).toString();
  }

  const prmScopes = Array.isArray(prm.scopes_supported)
    ? prm.scopes_supported.filter((s): s is string => typeof s === 'string' && s.trim() !== '')
    : [];
  const asScopes = Array.isArray(asJson.scopes_supported)
    ? asJson.scopes_supported.filter((s): s is string => typeof s === 'string' && s.trim() !== '')
    : [];
  const scopesSupported = Array.from(new Set(prmScopes.length > 0 ? prmScopes : asScopes));

  return {
    mcpEndpoint: canonicalEndpoint,
    resource,
    resourceMetadataUrl: usedPrmUrl,
    issuer,
    authorizationEndpoint,
    tokenEndpoint,
    registrationEndpoint,
    scopesSupported,
    protectedResourceMetadata: prm,
    authorizationServerMetadata: asJson as AuthorizationServerMetadata,
  };
}
