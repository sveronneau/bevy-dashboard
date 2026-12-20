import { validateSafeHttpUrl, type AppConfig } from '../config/config.js';
import { McpAuthError, McpTransportError } from '../shared/errors.js';
import { parseWwwAuthenticateHeader, type FetchLike } from './discovery.js';
import { OAuthClient } from './oauth.js';
import type { TokenStore } from './token-store.js';

export const MCP_PROTOCOL_VERSION = '2025-03-26';
const MAX_SAME_ORIGIN_REDIRECTS = 2;

export interface McpToolDefinition {
  name: string;
  description?: string;
  inputSchema?: Record<string, unknown>;
}

export interface McpToolContentItem {
  type: string;
  text?: string;
  [key: string]: unknown;
}

export interface McpToolCallResult {
  content: McpToolContentItem[];
  structuredContent?: unknown;
  isError?: boolean;
  [key: string]: unknown;
}

export interface McpClientOptions {
  config: AppConfig;
  oauthClient?: OAuthClient;
  tokenStore?: TokenStore;
  fetchImpl?: FetchLike;
  clientInfo?: {
    name: string;
    version: string;
  };
}

interface JsonRpcResponse {
  jsonrpc?: string;
  id?: string | number | null;
  result?: unknown;
  error?: {
    code?: number;
    message?: string;
    data?: unknown;
  };
}

function isRedirectStatus(status: number): boolean {
  return status === 301 || status === 302 || status === 307 || status === 308;
}

function extractTextFromToolContent(result: McpToolCallResult): string {
  const parts: string[] = [];
  if (Array.isArray(result.content)) {
    for (const item of result.content) {
      if (item && typeof item === 'object' && typeof item.text === 'string') {
        parts.push(item.text);
      }
    }
  }
  if (result.structuredContent && typeof result.structuredContent === 'object') {
    const sc = result.structuredContent as Record<string, unknown>;
    if (typeof sc.error === 'string') {
      parts.push(sc.error);
    }
    if (typeof sc.message === 'string') {
      parts.push(sc.message);
    }
  }
  return parts.join(' ').trim();
}

function isPermissionDeniedMessage(message: string): boolean {
  return /\b(unauthorized|forbidden|permission denied|insufficient[_\s-]?permission|not authorized|access denied|insufficient[_\s-]?scope)\b/i.test(
    message,
  );
}

export class McpClient {
  private readonly config: AppConfig;
  private readonly oauthClient: OAuthClient;
  private readonly fetchImpl: FetchLike;
  private readonly clientInfo: { name: string; version: string };

  private endpoint?: string;
  private sessionId?: string;
  private initialized = false;
  private initializingPromise?: Promise<void>;
  private reinitPromise?: Promise<void>;
  private nextRequestId = 1;
  private serverCapabilities?: Record<string, unknown>;

  constructor(options: McpClientOptions) {
    this.config = options.config;
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.oauthClient =
      options.oauthClient ??
      new OAuthClient({
        config: options.config,
        tokenStore: options.tokenStore,
        fetchImpl: this.fetchImpl,
      });
    this.clientInfo = options.clientInfo ?? {
      name: 'bevy-community-manager',
      version: '1.0.0',
    };
  }

  getOAuthClient(): OAuthClient {
    return this.oauthClient;
  }

  getSessionId(): string | undefined {
    return this.sessionId;
  }

  isInitialized(): boolean {
    return this.initialized;
  }

  getServerCapabilities(): Record<string, unknown> | undefined {
    return this.serverCapabilities;
  }

  private async getEndpoint(): Promise<string> {
    if (!this.endpoint) {
      this.endpoint = await this.oauthClient.resolveEndpoint();
    }
    return this.endpoint;
  }

  private async fetchWithManualSameOriginRedirects(
    url: string,
    method: 'POST' | 'DELETE',
    headers: Record<string, string>,
    body?: string,
  ): Promise<Response> {
    const initialOrigin = new URL(url).origin;
    let currentUrl = url;

    for (let hop = 0; hop <= MAX_SAME_ORIGIN_REDIRECTS; hop += 1) {
      let response: Response;
      try {
        response = await this.fetchImpl(currentUrl, {
          method,
          headers,
          body,
          redirect: 'manual',
          signal: AbortSignal.timeout(this.config.requestTimeoutMs),
        });
      } catch (cause) {
        throw new McpTransportError(
          'MCP_HTTP_ERROR',
          `MCP ${method} request to ${currentUrl} failed.`,
          { cause, retryable: true, details: { url: currentUrl } },
        );
      }

      if (!isRedirectStatus(response.status)) {
        return response;
      }

      if (hop === MAX_SAME_ORIGIN_REDIRECTS) {
        throw new McpTransportError(
          'MCP_HTTP_ERROR',
          `MCP ${method} exceeded maximum redirect limit (${MAX_SAME_ORIGIN_REDIRECTS}).`,
          { statusCode: response.status, details: { url: currentUrl } },
        );
      }

      const location = response.headers.get('location');
      if (!location) {
        throw new McpTransportError(
          'MCP_HTTP_ERROR',
          `MCP ${method} received ${response.status} redirect without a Location header.`,
          { statusCode: response.status, details: { url: currentUrl } },
        );
      }

      let resolvedTarget: URL;
      try {
        resolvedTarget = new URL(location, currentUrl);
      } catch (cause) {
        throw new McpTransportError(
          'MCP_HTTP_ERROR',
          `MCP ${method} received invalid redirect Location "${location}".`,
          { statusCode: response.status, cause, details: { location } },
        );
      }

      let validatedTarget: URL;
      try {
        validatedTarget = validateSafeHttpUrl(resolvedTarget.toString(), {
          allowInsecureHttp: this.config.allowInsecureHttp,
          fieldName: 'mcpRedirectLocation',
          errorKind: 'config',
        });
      } catch (cause) {
        throw new McpTransportError(
          'MCP_HTTP_ERROR',
          `MCP ${method} redirect target failed URL safety validation.`,
          { statusCode: response.status, cause, details: { location } },
        );
      }

      if (validatedTarget.origin !== initialOrigin) {
        throw new McpTransportError(
          'MCP_HTTP_ERROR',
          `Refusing cross-origin MCP ${method} redirect from ${initialOrigin} to ${validatedTarget.origin}.`,
          {
            statusCode: response.status,
            details: { fromOrigin: initialOrigin, toOrigin: validatedTarget.origin },
          },
        );
      }

      currentUrl = validatedTarget.toString();
    }

    throw new McpTransportError('MCP_HTTP_ERROR', `MCP ${method} redirect loop detected.`);
  }

  private async parseSseResponse(
    response: Response,
    expectedId: string | number,
  ): Promise<JsonRpcResponse> {
    const matchJsonRpc = (payloadText: string): JsonRpcResponse | null => {
      const trimmed = payloadText.trim();
      if (trimmed === '') {
        return null;
      }
      let parsed: unknown;
      try {
        parsed = JSON.parse(trimmed);
      } catch (cause) {
        throw new McpTransportError(
          'MCP_PROTOCOL_ERROR',
          'MCP SSE stream emitted invalid JSON-RPC payload.',
          { cause },
        );
      }

      const items = Array.isArray(parsed) ? parsed : [parsed];
      for (const item of items) {
        if (!item || typeof item !== 'object') {
          continue;
        }
        const msg = item as JsonRpcResponse;
        if (msg.id === expectedId) {
          return msg;
        }
      }
      return null;
    };

    if (!response.body) {
      const text = await response.text();
      const lines = text.split(/\r?\n/);
      let dataLines: string[] = [];
      for (const line of lines) {
        if (line === '') {
          if (dataLines.length > 0) {
            const matched = matchJsonRpc(dataLines.join('\n'));
            dataLines = [];
            if (matched) {
              return matched;
            }
          }
          continue;
        }
        if (line.startsWith(':')) {
          continue;
        }
        if (line.startsWith('data:')) {
          const val = line.slice(5);
          dataLines.push(val.startsWith(' ') ? val.slice(1) : val);
        }
      }
      if (dataLines.length > 0) {
        const matched = matchJsonRpc(dataLines.join('\n'));
        if (matched) {
          return matched;
        }
      }
      throw new McpTransportError(
        'MCP_PROTOCOL_ERROR',
        `MCP SSE stream ended without a response for request id ${String(expectedId)}.`,
      );
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let dataLines: string[] = [];

    try {
      while (true) {
        const { value, done } = await reader.read();
        if (value) {
          buffer += decoder.decode(value, { stream: !done });
        } else if (done) {
          buffer += decoder.decode();
        }

        let newlineIdx: number;
        while ((newlineIdx = buffer.indexOf('\n')) !== -1) {
          let line = buffer.slice(0, newlineIdx);
          buffer = buffer.slice(newlineIdx + 1);
          if (line.endsWith('\r')) {
            line = line.slice(0, -1);
          }

          if (line === '') {
            if (dataLines.length > 0) {
              const matched = matchJsonRpc(dataLines.join('\n'));
              dataLines = [];
              if (matched) {
                await reader.cancel().catch(() => undefined);
                return matched;
              }
            }
            continue;
          }

          if (line.startsWith(':')) {
            continue;
          }

          if (line.startsWith('data:')) {
            const val = line.slice(5);
            dataLines.push(val.startsWith(' ') ? val.slice(1) : val);
          }
        }

        if (done) {
          if (buffer.length > 0) {
            const tailLine = buffer.endsWith('\r') ? buffer.slice(0, -1) : buffer;
            if (tailLine.startsWith('data:')) {
              const val = tailLine.slice(5);
              dataLines.push(val.startsWith(' ') ? val.slice(1) : val);
            }
          }
          if (dataLines.length > 0) {
            const matched = matchJsonRpc(dataLines.join('\n'));
            if (matched) {
              return matched;
            }
          }
          break;
        }
      }
    } finally {
      reader.releaseLock();
    }

    throw new McpTransportError(
      'MCP_PROTOCOL_ERROR',
      `MCP SSE stream ended without a response for request id ${String(expectedId)}.`,
    );
  }

  private async parseJsonRpcResponse(
    response: Response,
    expectedId: string | number,
  ): Promise<JsonRpcResponse> {
    const contentType = (response.headers.get('content-type') ?? '').toLowerCase();
    if (contentType.includes('text/event-stream')) {
      return this.parseSseResponse(response, expectedId);
    }

    let parsed: unknown;
    try {
      parsed = await response.json();
    } catch (cause) {
      throw new McpTransportError(
        'MCP_PROTOCOL_ERROR',
        'MCP server returned invalid JSON response.',
        { statusCode: response.status, cause },
      );
    }

    if (Array.isArray(parsed)) {
      const match = parsed.find(
        (item): item is JsonRpcResponse =>
          Boolean(item) && typeof item === 'object' && (item as JsonRpcResponse).id === expectedId,
      );
      if (!match) {
        throw new McpTransportError(
          'MCP_PROTOCOL_ERROR',
          `MCP batch response did not include id ${String(expectedId)}.`,
          { statusCode: response.status },
        );
      }
      return match;
    }

    if (!parsed || typeof parsed !== 'object') {
      throw new McpTransportError(
        'MCP_PROTOCOL_ERROR',
        'MCP server returned non-object JSON-RPC response.',
        { statusCode: response.status },
      );
    }

    return parsed as JsonRpcResponse;
  }

  private async sendPostWithAuthAndSession(params: {
    payload: Record<string, unknown>;
    requestId: string | number | null;
    isNotification: boolean;
    allowSessionReinit: boolean;
    allowAuthRefresh: boolean;
  }): Promise<{ response: Response; rpc?: JsonRpcResponse }> {
    const endpoint = await this.getEndpoint();
    let accessToken = await this.oauthClient.getValidAccessToken();
    if (!accessToken) {
      throw new McpAuthError(
        'AUTH_REQUIRED',
        'Authentication required to access the Community Assistant MCP server.',
      );
    }

    const buildHeaders = (token: string): Record<string, string> => {
      const headers: Record<string, string> = {
        Accept: 'application/json, text/event-stream',
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
        'MCP-Protocol-Version': MCP_PROTOCOL_VERSION,
      };
      if (this.sessionId) {
        headers['Mcp-Session-Id'] = this.sessionId;
      }
      return headers;
    };

    const body = JSON.stringify(params.payload);
    const hadSessionId = Boolean(this.sessionId);
    const response = await this.fetchWithManualSameOriginRedirects(
      endpoint,
      'POST',
      buildHeaders(accessToken),
      body,
    );

    if (response.status === 401) {
      const wwwAuth = response.headers.get('www-authenticate') ?? undefined;
      const parsedAuth = parseWwwAuthenticateHeader(wwwAuth);
      if (parsedAuth?.params['error'] === 'insufficient_scope') {
        throw new McpAuthError(
          'INSUFFICIENT_SCOPE',
          parsedAuth.params['error_description'] ??
            'Organizer token lacks required scope for this MCP operation.',
          { statusCode: 401, details: { scope: parsedAuth.params['scope'] } },
        );
      }

      if (params.allowAuthRefresh) {
        try {
          const refreshed = await this.oauthClient.refreshAccessToken({
            wwwAuthenticateHeader: wwwAuth,
          });
          accessToken = refreshed.accessToken;
        } catch (err) {
          if (err instanceof McpAuthError && (err.code === 'INSUFFICIENT_SCOPE' || err.code === 'AUTH_DENIED')) {
            throw err;
          }
          throw new McpAuthError(
            'AUTH_REQUIRED',
            'MCP access token expired or was rejected and could not be refreshed.',
            { statusCode: 401, cause: err },
          );
        }

        const retryParams = { ...params, allowAuthRefresh: false };
        return this.sendPostWithAuthAndSession(retryParams);
      }

      throw new McpAuthError(
        'AUTH_REQUIRED',
        'MCP server rejected authorization token (401 Unauthorized).',
        { statusCode: 401 },
      );
    }

    if (response.status === 403) {
      const wwwAuth = response.headers.get('www-authenticate') ?? undefined;
      const parsedAuth = parseWwwAuthenticateHeader(wwwAuth);
      if (parsedAuth?.params['error'] === 'insufficient_scope') {
        throw new McpAuthError(
          'INSUFFICIENT_SCOPE',
          parsedAuth.params['error_description'] ??
            'Insufficient OAuth scope for this organizer operation.',
          { statusCode: 403 },
        );
      }
      throw new McpAuthError(
        'AUTH_DENIED',
        'Organizer account does not have permission for this MCP operation (403 Forbidden).',
        { statusCode: 403 },
      );
    }

    if (response.status === 404 && hadSessionId) {
      if (params.allowSessionReinit) {
        if (!this.reinitPromise) {
          this.reinitPromise = (async () => {
            this.sessionId = undefined;
            this.initialized = false;
            await this.performInitialize(false);
          })().finally(() => {
            this.reinitPromise = undefined;
          });
        }
        await this.reinitPromise;
        return this.sendPostWithAuthAndSession({
          ...params,
          allowSessionReinit: false,
        });
      }

      throw new McpTransportError(
        'MCP_SESSION_INVALID',
        'MCP session expired or was rejected with HTTP 404 after re-initialization.',
        { statusCode: 404 },
      );
    }

    if (!response.ok) {
      throw new McpTransportError(
        'MCP_HTTP_ERROR',
        `MCP server returned HTTP ${response.status}.`,
        {
          statusCode: response.status,
          retryable: response.status >= 500,
        },
      );
    }

    const returnedSessionId = response.headers.get('mcp-session-id');
    if (returnedSessionId && returnedSessionId.trim() !== '') {
      this.sessionId = returnedSessionId.trim();
    }

    if (params.isNotification) {
      return { response };
    }

    if (params.requestId === null) {
      throw new McpTransportError('MCP_PROTOCOL_ERROR', 'Missing JSON-RPC request id.');
    }

    const rpc = await this.parseJsonRpcResponse(response, params.requestId);
    return { response, rpc };
  }

  private async performInitialize(allow404SessionInvalidMapping = true): Promise<void> {
    this.sessionId = undefined;
    this.initialized = false;

    const initId = this.nextRequestId++;
    let initRes: { response: Response; rpc?: JsonRpcResponse };
    try {
      initRes = await this.sendPostWithAuthAndSession({
        payload: {
          jsonrpc: '2.0',
          id: initId,
          method: 'initialize',
          params: {
            protocolVersion: MCP_PROTOCOL_VERSION,
            capabilities: {},
            clientInfo: this.clientInfo,
          },
        },
        requestId: initId,
        isNotification: false,
        allowSessionReinit: false,
        allowAuthRefresh: true,
      });
    } catch (err) {
      if (
        !allow404SessionInvalidMapping &&
        err instanceof McpTransportError &&
        err.statusCode === 404
      ) {
        throw new McpTransportError(
          'MCP_SESSION_INVALID',
          'MCP session re-initialization failed with HTTP 404.',
          { statusCode: 404, cause: err },
        );
      }
      throw err;
    }

    const rpc = initRes.rpc;
    if (!rpc) {
      throw new McpTransportError(
        'MCP_PROTOCOL_ERROR',
        'MCP initialize response did not contain a JSON-RPC payload.',
      );
    }
    if (rpc.error) {
      throw new McpTransportError(
        'MCP_PROTOCOL_ERROR',
        rpc.error.message ?? 'MCP initialize returned a JSON-RPC error.',
        { details: { code: rpc.error.code, data: rpc.error.data } },
      );
    }

    if (rpc.result && typeof rpc.result === 'object') {
      const resultObj = rpc.result as Record<string, unknown>;
      if (resultObj.capabilities && typeof resultObj.capabilities === 'object') {
        this.serverCapabilities = resultObj.capabilities as Record<string, unknown>;
      }
    }

    await this.sendPostWithAuthAndSession({
      payload: {
        jsonrpc: '2.0',
        method: 'notifications/initialized',
      },
      requestId: null,
      isNotification: true,
      allowSessionReinit: false,
      allowAuthRefresh: true,
    });

    this.initialized = true;
  }

  async initialize(): Promise<void> {
    if (this.initializingPromise) {
      return this.initializingPromise;
    }
    const promise = this.performInitialize(true);
    this.initializingPromise = promise;
    try {
      await promise;
    } finally {
      if (this.initializingPromise === promise) {
        this.initializingPromise = undefined;
      }
    }
  }

  private async ensureInitialized(): Promise<void> {
    if (this.initialized) {
      return;
    }
    await this.initialize();
  }

  async request<T = unknown>(method: string, params?: Record<string, unknown>): Promise<T> {
    await this.ensureInitialized();
    const requestId = this.nextRequestId++;
    const { rpc } = await this.sendPostWithAuthAndSession({
      payload: {
        jsonrpc: '2.0',
        id: requestId,
        method,
        ...(params !== undefined ? { params } : {}),
      },
      requestId,
      isNotification: false,
      allowSessionReinit: true,
      allowAuthRefresh: true,
    });

    if (!rpc) {
      throw new McpTransportError(
        'MCP_PROTOCOL_ERROR',
        `MCP method "${method}" returned an empty JSON-RPC response.`,
      );
    }

    if (rpc.error) {
      const errMsg = rpc.error.message ?? `MCP method "${method}" failed.`;
      if (rpc.error.code === -32601) {
        throw new McpTransportError('MCP_TOOL_NOT_FOUND', errMsg, {
          details: { rpcCode: rpc.error.code, data: rpc.error.data },
        });
      }
      if (isPermissionDeniedMessage(errMsg)) {
        throw new McpAuthError('AUTH_DENIED', errMsg, {
          details: { rpcCode: rpc.error.code, data: rpc.error.data },
        });
      }
      throw new McpTransportError('MCP_PROTOCOL_ERROR', errMsg, {
        details: { rpcCode: rpc.error.code, data: rpc.error.data },
      });
    }

    return rpc.result as T;
  }

  async listTools(): Promise<McpToolDefinition[]> {
    const tools: McpToolDefinition[] = [];
    let cursor: string | undefined;
    const seenCursors = new Set<string>();

    for (let page = 0; page < 20; page += 1) {
      const res = await this.request<{
        tools?: McpToolDefinition[];
        nextCursor?: string;
      }>('tools/list', cursor ? { cursor } : undefined);

      if (Array.isArray(res?.tools)) {
        for (const tool of res.tools) {
          if (tool && typeof tool.name === 'string') {
            tools.push(tool);
          }
        }
      }

      if (!res?.nextCursor || seenCursors.has(res.nextCursor)) {
        break;
      }
      seenCursors.add(res.nextCursor);
      cursor = res.nextCursor;
    }

    return tools;
  }

  async callTool(
    name: string,
    args: Record<string, unknown> = {},
  ): Promise<McpToolCallResult> {
    let result: McpToolCallResult;
    try {
      result = await this.request<McpToolCallResult>('tools/call', {
        name,
        arguments: args,
      });
    } catch (err) {
      if (err instanceof McpAuthError) {
        throw err;
      }
      if (err instanceof McpTransportError) {
        if (err.code === 'MCP_TOOL_NOT_FOUND') {
          throw err;
        }
        if (
          err.code === 'MCP_PROTOCOL_ERROR' &&
          /unknown tool|tool not found/i.test(err.message)
        ) {
          throw new McpTransportError('MCP_TOOL_NOT_FOUND', err.message, {
            cause: err,
            details: err.details,
          });
        }
        throw err;
      }
      throw err;
    }

    if (!result || typeof result !== 'object') {
      throw new McpTransportError(
        'MCP_PROTOCOL_ERROR',
        `Tool "${name}" returned a non-object response.`,
      );
    }

    if (result.isError === true) {
      const errorText =
        extractTextFromToolContent(result) || `MCP tool "${name}" reported an error.`;
      if (/insufficient[_\s-]?scope/i.test(errorText)) {
        throw new McpAuthError('INSUFFICIENT_SCOPE', errorText, {
          details: { tool: name },
        });
      }
      if (isPermissionDeniedMessage(errorText)) {
        throw new McpAuthError('AUTH_DENIED', errorText, {
          details: { tool: name },
        });
      }
      if (/\bdenied\b/i.test(errorText)) {
        throw new McpTransportError('MCP_TOOL_DENIED', errorText, {
          details: { tool: name },
        });
      }
      throw new McpTransportError('MCP_TOOL_FAILED', errorText, {
        details: { tool: name },
      });
    }

    return result;
  }

  async close(): Promise<void> {
    const activeSessionId = this.sessionId;
    this.sessionId = undefined;
    this.initialized = false;
    this.serverCapabilities = undefined;

    if (!activeSessionId) {
      return;
    }

    try {
      const endpoint = await this.getEndpoint();
      const accessToken = await this.oauthClient.getValidAccessToken().catch(() => null);
      const headers: Record<string, string> = {
        'MCP-Protocol-Version': MCP_PROTOCOL_VERSION,
        'Mcp-Session-Id': activeSessionId,
      };
      if (accessToken) {
        headers.Authorization = `Bearer ${accessToken}`;
      }
      await this.fetchWithManualSameOriginRedirects(endpoint, 'DELETE', headers);
    } catch {
      // Teardown DELETE is best-effort
    }
  }
}
