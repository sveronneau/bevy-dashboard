import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import http from 'node:http';
import { assertCommunityUrl, validateSafeHttpUrl, type AppConfig } from '../config/config.js';
import { McpAuthError } from '../shared/errors.js';
import {
  discoverOAuthMetadata,
  resolveMcpEndpoint,
  type DiscoveredOAuthMetadata,
  type FetchLike,
} from './discovery.js';
import {
  buildTokenStoreKey,
  MemoryTokenStore,
  type TokenRecord,
  type TokenStore,
} from './token-store.js';

export interface PkcePair {
  codeVerifier: string;
  codeChallenge: string;
  method: 'S256';
}

export interface AuthorizationRequest {
  authorizationUrl: string;
  state: string;
  codeVerifier: string;
  codeChallenge: string;
  redirectUri: string;
  clientId: string;
  resource: string;
  scopes: string[];
}

export interface WebAuthPendingSession {
  state: string;
  codeVerifier: string;
  redirectUri: string;
  clientId: string;
  tokenEndpoint: string;
  issuer: string;
  mcpEndpoint: string;
  communityUrl: string;
  resource: string;
  storeKey: string;
  scopes: string[];
}

export interface WebAuthCallbackParams {
  code?: string;
  state?: string;
  error?: string;
  errorDescription?: string;
}

export interface InteractiveLoginHandle {
  authorizationUrl: string;
  state: string;
  redirectUri: string;
  waitForCompletion: () => Promise<TokenRecord>;
  cancel: () => Promise<void>;
}

export interface OAuthClientOptions {
  config: AppConfig;
  tokenStore?: TokenStore;
  fetchImpl?: FetchLike;
}

const singleFlightRefreshLocks = new WeakMap<
  TokenStore,
  Map<string, Promise<TokenRecord>>
>();

function getStoreRefreshMap(store: TokenStore): Map<string, Promise<TokenRecord>> {
  let map = singleFlightRefreshLocks.get(store);
  if (!map) {
    map = new Map<string, Promise<TokenRecord>>();
    singleFlightRefreshLocks.set(store, map);
  }
  return map;
}

function constantTimeEquals(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) {
    return false;
  }
  return timingSafeEqual(bufA, bufB);
}

function escapeHtml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

export function generatePkcePair(): PkcePair {
  const codeVerifier = randomBytes(64).toString('base64url');
  const codeChallenge = createHash('sha256').update(codeVerifier).digest('base64url');
  return {
    codeVerifier,
    codeChallenge,
    method: 'S256',
  };
}

export function generateOAuthState(): string {
  return randomBytes(32).toString('base64url');
}

export async function ensureClientRegistration(
  authMeta: DiscoveredOAuthMetadata,
  config: AppConfig,
  redirectUri: string,
  fetchImpl: FetchLike = fetch,
): Promise<string> {
  if (config.oauthClientId && config.oauthClientId.trim() !== '') {
    return config.oauthClientId.trim();
  }

  if (!authMeta.registrationEndpoint) {
    throw new McpAuthError(
      'AUTH_DISCOVERY_FAILED',
      'OAuth Authorization Server does not provide a registration_endpoint and no oauthClientId is configured.',
      { details: { issuer: authMeta.issuer } },
    );
  }

  const registrationUrl = validateSafeHttpUrl(authMeta.registrationEndpoint, {
    allowInsecureHttp: config.allowInsecureHttp,
    fieldName: 'registration_endpoint',
    errorKind: 'auth',
  }).toString();

  const body = {
    client_name: 'Chapter Organizer Dashboard',
    redirect_uris: [redirectUri],
    grant_types: ['authorization_code', 'refresh_token'],
    response_types: ['code'],
    token_endpoint_auth_method: 'none',
    scope:
      config.oauthScopes && config.oauthScopes.length > 0
        ? config.oauthScopes.join(' ')
        : authMeta.scopesSupported.join(' ') || undefined,
  };

  let response: Response;
  try {
    response = await fetchImpl(registrationUrl, {
      method: 'POST',
      redirect: 'manual',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(config.requestTimeoutMs),
    });
    if (response.status >= 300 && response.status < 400) {
      throw new McpAuthError(
        'AUTH_DISCOVERY_FAILED',
        `Dynamic Client Registration endpoint returned unexpected redirect HTTP ${response.status}.`,
        { statusCode: response.status },
      );
    }
  } catch (cause) {
    throw new McpAuthError(
      'AUTH_DISCOVERY_FAILED',
      `Dynamic Client Registration request to ${registrationUrl} failed.`,
      { cause, details: { registrationEndpoint: registrationUrl } },
    );
  }

  let parsed: unknown = null;
  try {
    parsed = await response.json();
  } catch {
    parsed = null;
  }

  if (!response.ok) {
    let detailSuffix = '';
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      const errRec = parsed as Record<string, unknown>;
      const desc =
        typeof errRec.error_description === 'string'
          ? errRec.error_description.trim()
          : typeof errRec.error === 'string'
            ? errRec.error.trim()
            : '';
      if (desc) {
        detailSuffix = `: ${desc}`;
      }
    }
    throw new McpAuthError(
      'AUTH_DISCOVERY_FAILED',
      `Dynamic Client Registration failed with HTTP ${response.status}${detailSuffix}.`,
      { statusCode: response.status, details: { registrationEndpoint: registrationUrl, body: parsed } },
    );
  }

  if (
    !parsed ||
    typeof parsed !== 'object' ||
    Array.isArray(parsed) ||
    typeof (parsed as Record<string, unknown>).client_id !== 'string' ||
    ((parsed as Record<string, unknown>).client_id as string).trim() === ''
  ) {
    throw new McpAuthError(
      'AUTH_DISCOVERY_FAILED',
      'Dynamic Client Registration response did not include a valid client_id.',
      { details: { registrationEndpoint: registrationUrl } },
    );
  }

  return ((parsed as Record<string, unknown>).client_id as string).trim();
}

export function createAuthorizationRequest(params: {
  authMeta: DiscoveredOAuthMetadata;
  clientId: string;
  redirectUri: string;
  scopes?: string[];
  state?: string;
  pkce?: PkcePair;
  allowInsecureHttp?: boolean;
}): AuthorizationRequest {
  const authUrl = validateSafeHttpUrl(params.authMeta.authorizationEndpoint, {
    allowInsecureHttp: params.allowInsecureHttp,
    fieldName: 'authorization_endpoint',
    errorKind: 'auth',
  });

  const pkce = params.pkce ?? generatePkcePair();
  const state = params.state ?? generateOAuthState();
  const scopes = Array.from(
    new Set(
      (params.scopes ?? params.authMeta.scopesSupported)
        .map((s) => s.trim())
        .filter((s) => s.length > 0),
    ),
  );

  authUrl.searchParams.set('response_type', 'code');
  authUrl.searchParams.set('client_id', params.clientId);
  authUrl.searchParams.set('redirect_uri', params.redirectUri);
  authUrl.searchParams.set('code_challenge', pkce.codeChallenge);
  authUrl.searchParams.set('code_challenge_method', pkce.method);
  authUrl.searchParams.set('state', state);
  authUrl.searchParams.set('resource', params.authMeta.resource);
  if (scopes.length > 0) {
    authUrl.searchParams.set('scope', scopes.join(' '));
  }

  return {
    authorizationUrl: authUrl.toString(),
    state,
    codeVerifier: pkce.codeVerifier,
    codeChallenge: pkce.codeChallenge,
    redirectUri: params.redirectUri,
    clientId: params.clientId,
    resource: params.authMeta.resource,
    scopes,
  };
}

interface TokenEndpointResponse {
  access_token: string;
  token_type?: string;
  refresh_token?: string;
  expires_in?: number;
  scope?: string;
  error?: string;
  error_description?: string;
}

async function postTokenEndpoint(params: {
  tokenEndpoint: string;
  form: Record<string, string>;
  timeoutMs: number;
  allowInsecureHttp?: boolean;
  fetchImpl: FetchLike;
  mode: 'authorization_code' | 'refresh_token';
}): Promise<TokenEndpointResponse> {
  const tokenUrl = validateSafeHttpUrl(params.tokenEndpoint, {
    allowInsecureHttp: params.allowInsecureHttp,
    fieldName: 'token_endpoint',
    errorKind: 'auth',
  }).toString();

  const encoded = new URLSearchParams(params.form);
  let response: Response;
  try {
    response = await params.fetchImpl(tokenUrl, {
      method: 'POST',
      redirect: 'manual',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Accept: 'application/json',
      },
      body: encoded.toString(),
      signal: AbortSignal.timeout(params.timeoutMs),
    });
    if (response.status >= 300 && response.status < 400) {
      throw new McpAuthError(
        'AUTH_DISCOVERY_FAILED',
        `OAuth token endpoint returned unexpected redirect HTTP ${response.status}.`,
        { statusCode: response.status },
      );
    }
  } catch (cause) {
    throw new McpAuthError(
      'AUTH_DISCOVERY_FAILED',
      `OAuth token request to ${tokenUrl} failed.`,
      { cause, retryable: true, details: { tokenEndpoint: tokenUrl, grantType: params.mode } },
    );
  }

  let parsed: unknown = null;
  try {
    parsed = await response.json();
  } catch {
    parsed = null;
  }

  const payload: Partial<TokenEndpointResponse> =
    parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Partial<TokenEndpointResponse>)
      : {};

  if (!response.ok) {
    const errCode = payload.error;
    const errDesc = payload.error_description ?? `Token endpoint returned HTTP ${response.status}.`;
    if (errCode === 'insufficient_scope') {
      throw new McpAuthError('INSUFFICIENT_SCOPE', errDesc, {
        statusCode: response.status,
        details: { error: errCode },
      });
    }
    if (errCode === 'access_denied') {
      throw new McpAuthError('AUTH_DENIED', errDesc, {
        statusCode: response.status,
        details: { error: errCode },
      });
    }
    const isTransient = response.status === 429 || response.status >= 500;
    const isPermanentGrantFailure =
      !isTransient &&
      (response.status === 400 || response.status === 401) &&
      (errCode === 'invalid_grant' ||
        errCode === 'invalid_token' ||
        errCode === 'unauthorized_client' ||
        errCode === undefined);
    throw new McpAuthError(
      isTransient
        ? 'AUTH_DISCOVERY_FAILED'
        : params.mode === 'refresh_token' && isPermanentGrantFailure
          ? 'TOKEN_EXPIRED'
          : 'AUTH_DENIED',
      errDesc,
      {
        statusCode: response.status,
        retryable: isTransient,
        details: { error: errCode },
      },
    );
  }

  if (typeof payload.access_token !== 'string' || payload.access_token.trim() === '') {
    throw new McpAuthError(
      'AUTH_DISCOVERY_FAILED',
      'OAuth token response is missing access_token.',
      { statusCode: response.status, retryable: true },
    );
  }

  return {
    ...payload,
    access_token: payload.access_token,
  };
}

export async function exchangeAuthorizationCode(params: {
  tokenEndpoint: string;
  code: string;
  redirectUri: string;
  clientId: string;
  codeVerifier: string;
  resource: string;
  requestTimeoutMs?: number;
  allowInsecureHttp?: boolean;
  fetchImpl?: FetchLike;
}): Promise<TokenEndpointResponse> {
  return postTokenEndpoint({
    tokenEndpoint: params.tokenEndpoint,
    form: {
      grant_type: 'authorization_code',
      code: params.code,
      redirect_uri: params.redirectUri,
      client_id: params.clientId,
      code_verifier: params.codeVerifier,
      resource: params.resource,
    },
    timeoutMs: params.requestTimeoutMs ?? 15_000,
    allowInsecureHttp: params.allowInsecureHttp,
    fetchImpl: params.fetchImpl ?? fetch,
    mode: 'authorization_code',
  });
}

export class OAuthClient {
  private readonly config: AppConfig;
  private readonly tokenStore: TokenStore;
  private readonly fetchImpl: FetchLike;
  private cachedMcpEndpoint?: string;
  private cachedMetadata?: DiscoveredOAuthMetadata;
  private cachedDcrClientId?: string;

  constructor(options: OAuthClientOptions) {
    this.config = options.config;
    this.tokenStore = options.tokenStore ?? new MemoryTokenStore();
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  getTokenStore(): TokenStore {
    return this.tokenStore;
  }

  async resolveEndpoint(): Promise<string> {
    if (!this.cachedMcpEndpoint) {
      this.cachedMcpEndpoint = await resolveMcpEndpoint(this.config, this.fetchImpl);
    }
    return this.cachedMcpEndpoint;
  }

  async discover(wwwAuthenticateHeader?: string): Promise<DiscoveredOAuthMetadata> {
    const endpoint = await this.resolveEndpoint();
    if (!this.cachedMetadata || wwwAuthenticateHeader) {
      this.cachedMetadata = await discoverOAuthMetadata(
        endpoint,
        wwwAuthenticateHeader,
        this.fetchImpl,
        {
          allowInsecureHttp: this.config.allowInsecureHttp,
          requestTimeoutMs: this.config.requestTimeoutMs,
        },
      );
    }
    return this.cachedMetadata;
  }

  private getCommunityUrlForKey(mcpEndpoint: string): string {
    if (this.config.communityUrl) {
      return assertCommunityUrl(this.config);
    }
    return new URL(mcpEndpoint).origin;
  }

  async getCompositeStoreKey(scopesOverride?: string[]): Promise<string> {
    const mcpEndpoint = await this.resolveEndpoint();
    const communityUrl = this.getCommunityUrlForKey(mcpEndpoint);
    const scopes = scopesOverride ?? this.config.oauthScopes;
    return buildTokenStoreKey({
      communityUrl,
      mcpEndpoint,
      oauthClientId: this.config.oauthClientId,
      oauthScopes: scopes,
    });
  }

  async getStoredToken(scopesOverride?: string[]): Promise<TokenRecord | null> {
    const key = await this.getCompositeStoreKey(scopesOverride);
    return this.tokenStore.get(key);
  }

  async clearStoredToken(scopesOverride?: string[]): Promise<void> {
    const key = await this.getCompositeStoreKey(scopesOverride);
    await this.tokenStore.delete(key);
  }

  async ensureClientRegistration(
    authMeta: DiscoveredOAuthMetadata,
    redirectUri: string,
  ): Promise<string> {
    if (this.config.oauthClientId && this.config.oauthClientId.trim() !== '') {
      return this.config.oauthClientId.trim();
    }
    if (this.cachedDcrClientId) {
      return this.cachedDcrClientId;
    }
    const clientId = await ensureClientRegistration(
      authMeta,
      this.config,
      redirectUri,
      this.fetchImpl,
    );
    this.cachedDcrClientId = clientId;
    return clientId;
  }

  async startWebAuth(options: {
    redirectUri: string;
    scopes?: string[];
    wwwAuthenticateHeader?: string;
  }): Promise<{
    authorizationUrl: string;
    state: string;
    pendingAuth: WebAuthPendingSession;
  }> {
    const redirectUri = validateSafeHttpUrl(options.redirectUri, {
      allowInsecureHttp: this.config.allowInsecureHttp,
      fieldName: 'oauthRedirectUri',
      errorKind: 'auth',
    }).toString();

    const authMeta = await this.discover(options.wwwAuthenticateHeader);
    const requestedScopes =
      options.scopes ?? this.config.oauthScopes ?? authMeta.scopesSupported;
    const clientId = await this.ensureClientRegistration(authMeta, redirectUri);
    const pkce = generatePkcePair();
    const state = generateOAuthState();

    const authReq = createAuthorizationRequest({
      authMeta,
      clientId,
      redirectUri,
      scopes: requestedScopes,
      state,
      pkce,
      allowInsecureHttp: this.config.allowInsecureHttp,
    });

    const communityUrl = this.getCommunityUrlForKey(authMeta.mcpEndpoint);
    const storeKey = buildTokenStoreKey({
      communityUrl,
      mcpEndpoint: authMeta.mcpEndpoint,
      oauthClientId: this.config.oauthClientId,
      oauthScopes: options.scopes ?? this.config.oauthScopes,
    });

    const pendingAuth: WebAuthPendingSession = {
      state: authReq.state,
      codeVerifier: authReq.codeVerifier,
      redirectUri: authReq.redirectUri,
      clientId: authReq.clientId,
      tokenEndpoint: authMeta.tokenEndpoint,
      issuer: authMeta.issuer,
      mcpEndpoint: authMeta.mcpEndpoint,
      communityUrl,
      resource: authMeta.resource,
      storeKey,
      scopes: authReq.scopes,
    };

    return {
      authorizationUrl: authReq.authorizationUrl,
      state: authReq.state,
      pendingAuth,
    };
  }

  async completeWebAuth(
    pendingAuth: WebAuthPendingSession,
    callbackParams: WebAuthCallbackParams,
  ): Promise<TokenRecord> {
    if (!callbackParams.state || !constantTimeEquals(callbackParams.state, pendingAuth.state)) {
      throw new McpAuthError(
        'AUTH_STATE_MISMATCH',
        'OAuth callback state did not match the pending authorization request.',
      );
    }

    if (callbackParams.error) {
      const desc =
        callbackParams.errorDescription ??
        `OAuth authorization failed with error "${callbackParams.error}".`;
      if (callbackParams.error === 'insufficient_scope') {
        throw new McpAuthError('INSUFFICIENT_SCOPE', desc, {
          details: { oauthError: callbackParams.error },
        });
      }
      throw new McpAuthError('AUTH_DENIED', desc, {
        details: { oauthError: callbackParams.error },
      });
    }

    if (!callbackParams.code || callbackParams.code.trim() === '') {
      throw new McpAuthError(
        'AUTH_DENIED',
        'OAuth callback did not include an authorization code.',
      );
    }

    const tokenRes = await exchangeAuthorizationCode({
      tokenEndpoint: pendingAuth.tokenEndpoint,
      code: callbackParams.code,
      redirectUri: pendingAuth.redirectUri,
      clientId: pendingAuth.clientId,
      codeVerifier: pendingAuth.codeVerifier,
      resource: pendingAuth.resource,
      requestTimeoutMs: this.config.requestTimeoutMs,
      allowInsecureHttp: this.config.allowInsecureHttp,
      fetchImpl: this.fetchImpl,
    });

    const expiresAt =
      typeof tokenRes.expires_in === 'number' && Number.isFinite(tokenRes.expires_in) && tokenRes.expires_in > 0
        ? Date.now() + tokenRes.expires_in * 1000
        : undefined;

    const record: TokenRecord = {
      communityUrl: pendingAuth.communityUrl,
      mcpEndpoint: pendingAuth.mcpEndpoint,
      issuer: pendingAuth.issuer,
      clientId: pendingAuth.clientId,
      accessToken: tokenRes.access_token,
      refreshToken: tokenRes.refresh_token,
      tokenType: 'Bearer',
      scope:
        tokenRes.scope ??
        (pendingAuth.scopes.length > 0 ? pendingAuth.scopes.join(' ') : undefined),
      expiresAt,
    };

    await this.tokenStore.set(pendingAuth.storeKey, record);
    return record;
  }

  async refreshAccessToken(options?: {
    scopes?: string[];
    wwwAuthenticateHeader?: string;
  }): Promise<TokenRecord> {
    const storeKey = await this.getCompositeStoreKey(options?.scopes);
    const refreshMap = getStoreRefreshMap(this.tokenStore);
    const existingInFlight = refreshMap.get(storeKey);
    if (existingInFlight) {
      return existingInFlight;
    }

    const refreshPromise = (async (): Promise<TokenRecord> => {
      const current = await this.tokenStore.get(storeKey);
      if (!current || !current.refreshToken) {
        throw new McpAuthError(
          'AUTH_REQUIRED',
          'No refresh token is available; interactive OAuth sign-in is required.',
        );
      }

      const authMeta = await this.discover(options?.wwwAuthenticateHeader);
      const clientId = current.clientId || this.config.oauthClientId;
      if (!clientId) {
        throw new McpAuthError(
          'AUTH_REQUIRED',
          'Missing OAuth client_id for token refresh.',
        );
      }

      try {
        const tokenRes = await postTokenEndpoint({
          tokenEndpoint: authMeta.tokenEndpoint,
          form: {
            grant_type: 'refresh_token',
            refresh_token: current.refreshToken,
            client_id: clientId,
            resource: authMeta.resource,
          },
          timeoutMs: this.config.requestTimeoutMs,
          allowInsecureHttp: this.config.allowInsecureHttp,
          fetchImpl: this.fetchImpl,
          mode: 'refresh_token',
        });

        const expiresAt =
          typeof tokenRes.expires_in === 'number' &&
          Number.isFinite(tokenRes.expires_in) &&
          tokenRes.expires_in > 0
            ? Date.now() + tokenRes.expires_in * 1000
            : undefined;

        const updated: TokenRecord = {
          communityUrl: current.communityUrl,
          mcpEndpoint: current.mcpEndpoint,
          issuer: authMeta.issuer,
          clientId,
          accessToken: tokenRes.access_token,
          refreshToken: tokenRes.refresh_token ?? current.refreshToken,
          tokenType: 'Bearer',
          scope: tokenRes.scope ?? current.scope,
          expiresAt,
        };

        await this.tokenStore.set(storeKey, updated);
        return updated;
      } catch (err) {
        if (
          err instanceof McpAuthError &&
          !err.retryable &&
          (err.code === 'TOKEN_EXPIRED' || err.code === 'AUTH_DENIED') &&
          (err.statusCode === 400 || err.statusCode === 401)
        ) {
          await this.tokenStore.delete(storeKey);
        }
        throw err;
      }
    })();

    refreshMap.set(storeKey, refreshPromise);
    try {
      return await refreshPromise;
    } finally {
      if (refreshMap.get(storeKey) === refreshPromise) {
        refreshMap.delete(storeKey);
      }
    }
  }

  async getValidAccessToken(options?: {
    scopes?: string[];
    wwwAuthenticateHeader?: string;
  }): Promise<string | null> {
    const token = await this.getStoredToken(options?.scopes);
    if (!token) {
      return null;
    }

    const skewMs = 15_000;
    if (token.expiresAt !== undefined && Date.now() >= token.expiresAt - skewMs) {
      if (!token.refreshToken) {
        return null;
      }
      try {
        const refreshed = await this.refreshAccessToken(options);
        return refreshed.accessToken;
      } catch {
        return null;
      }
    }

    return token.accessToken;
  }

  async runInteractiveLoopbackLogin(options?: {
    scopes?: string[];
    timeoutMs?: number;
    wwwAuthenticateHeader?: string;
  }): Promise<InteractiveLoginHandle> {
    let configuredPort = 0;
    let callbackPath = '/oauth/callback';
    if (this.config.oauthRedirectUri) {
      const parsedRedirect = validateSafeHttpUrl(this.config.oauthRedirectUri, {
        allowInsecureHttp: this.config.allowInsecureHttp,
        fieldName: 'oauthRedirectUri',
        errorKind: 'auth',
      });
      if (
        parsedRedirect.hostname === '127.0.0.1' ||
        parsedRedirect.hostname === 'localhost' ||
        parsedRedirect.hostname === '[::1]'
      ) {
        configuredPort = parsedRedirect.port ? Number.parseInt(parsedRedirect.port, 10) : 0;
        callbackPath = parsedRedirect.pathname || '/oauth/callback';
      }
    }

    let resolveCallback!: (params: WebAuthCallbackParams) => void;
    let rejectCallback!: (err: unknown) => void;
    const callbackPromise = new Promise<WebAuthCallbackParams>((resolve, reject) => {
      resolveCallback = resolve;
      rejectCallback = reject;
    });

    let settled = false;
    const server = http.createServer((req, res) => {
      const reqUrl = new URL(req.url ?? '/', 'http://127.0.0.1');
      if (reqUrl.pathname !== callbackPath) {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Not Found');
        return;
      }

      const params: WebAuthCallbackParams = {
        code: reqUrl.searchParams.get('code') ?? undefined,
        state: reqUrl.searchParams.get('state') ?? undefined,
        error: reqUrl.searchParams.get('error') ?? undefined,
        errorDescription: reqUrl.searchParams.get('error_description') ?? undefined,
      };

      const hasError = Boolean(params.error);
      res.writeHead(hasError ? 400 : 200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-store',
      });
      const heading = hasError ? 'Authorization Failed' : 'Authorization Complete';
      const detail = hasError
        ? escapeHtml(params.errorDescription ?? params.error ?? 'Access denied.')
        : 'You may close this window and return to Bevy Community Manager.';
      res.end(
        `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${heading}</title></head><body><h1>${heading}</h1><p>${detail}</p></body></html>`,
      );

      if (!settled) {
        settled = true;
        resolveCallback(params);
      }
    });

    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(configuredPort, '127.0.0.1', () => {
        server.off('error', reject);
        resolve();
      });
    });

    const address = server.address();
    const actualPort =
      address && typeof address === 'object' ? address.port : configuredPort;
    const redirectUri = `http://127.0.0.1:${actualPort}${callbackPath}`;

    let webAuth: Awaited<ReturnType<OAuthClient['startWebAuth']>>;
    try {
      webAuth = await this.startWebAuth({
        redirectUri,
        scopes: options?.scopes,
        wwwAuthenticateHeader: options?.wwwAuthenticateHeader,
      });
    } catch (err) {
      server.close();
      server.closeAllConnections?.();
      throw err;
    }

    const closeServer = async (): Promise<void> => {
      await new Promise<void>((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections?.();
      });
    };

    const timeoutMs = options?.timeoutMs ?? 120_000;
    const waitForCompletion = async (): Promise<TokenRecord> => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        const params = await Promise.race([
          callbackPromise,
          new Promise<never>((_resolve, reject) => {
            timer = setTimeout(() => {
              if (!settled) {
                settled = true;
                reject(
                  new McpAuthError(
                    'AUTH_REQUIRED',
                    'Timed out waiting for OAuth loopback callback.',
                  ),
                );
              }
            }, timeoutMs);
            timer.unref?.();
          }),
        ]);
        return await this.completeWebAuth(webAuth.pendingAuth, params);
      } finally {
        if (timer) {
          clearTimeout(timer);
        }
        await closeServer();
      }
    };

    const cancel = async (): Promise<void> => {
      if (!settled) {
        settled = true;
        rejectCallback(new McpAuthError('AUTH_DENIED', 'OAuth login cancelled.'));
      }
      await closeServer();
    };

    return {
      authorizationUrl: webAuth.authorizationUrl,
      state: webAuth.state,
      redirectUri,
      waitForCompletion,
      cancel,
    };
  }
}
