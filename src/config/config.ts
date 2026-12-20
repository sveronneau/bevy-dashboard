import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { ConfigError, McpAuthError } from '../shared/errors.js';

export interface AppConfig {
  communityUrl?: string;
  mcpEndpoint?: string;
  agentSetupUrl?: string;
  oauthClientId?: string;
  oauthRedirectUri?: string;
  oauthScopes?: string[];
  organizerSessionId?: string;
  tokenStorePath: string;
  requestTimeoutMs: number;
  publicMaxPages: number;
  serverHost: string;
  serverPort: number;
  allowInsecureHttp?: boolean;
}

export interface LoadConfigOptions {
  argv?: string[];
  env?: Record<string, string | undefined>;
  configPath?: string;
  cwd?: string;
  requireCommunityUrl?: boolean;
}

export interface ValidateSafeHttpUrlOptions {
  allowInsecureHttp?: boolean;
  fieldName: string;
  errorKind?: 'config' | 'auth';
}

export const DEFAULT_REQUEST_TIMEOUT_MS = 15_000;
export const DEFAULT_PUBLIC_MAX_PAGES = 50;
export const DEFAULT_SERVER_HOST = '127.0.0.1';
export const DEFAULT_SERVER_PORT = 3847;
export const DEFAULT_CONFIG_FILENAME = 'bevy-manager.config.json';

function throwUrlValidationError(
  errorKind: 'config' | 'auth',
  message: string,
  details?: Record<string, unknown>,
): never {
  if (errorKind === 'auth') {
    throw new McpAuthError('AUTH_DISCOVERY_FAILED', message, { details });
  }
  throw new ConfigError('CONFIG_INVALID', message, { details });
}

function isLoopbackHost(hostname: string): boolean {
  const lower = hostname.toLowerCase();
  return lower === 'localhost' || lower === '127.0.0.1' || lower === '[::1]';
}

function parseIpv4Octets(ip: string): [number, number, number, number] | null {
  const parts = ip.split('.');
  if (parts.length !== 4) {
    return null;
  }
  const octets: number[] = [];
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) {
      return null;
    }
    const num = Number(part);
    if (!Number.isInteger(num) || num < 0 || num > 255) {
      return null;
    }
    octets.push(num);
  }
  return [octets[0]!, octets[1]!, octets[2]!, octets[3]!];
}

function parseIpv6Groups(rawIp: string): number[] | null {
  let ip = rawIp;
  if (ip.startsWith('[') && ip.endsWith(']')) {
    ip = ip.slice(1, -1);
  }
  const zoneIdx = ip.indexOf('%');
  if (zoneIdx !== -1) {
    ip = ip.slice(0, zoneIdx);
  }
  if (!ip.includes(':')) {
    return null;
  }

  const doubleColonParts = ip.split('::');
  if (doubleColonParts.length > 2) {
    return null;
  }

  const parseSegmentList = (segment: string): number[] | null => {
    if (segment === '') {
      return [];
    }
    const tokens = segment.split(':');
    const out: number[] = [];
    for (let i = 0; i < tokens.length; i += 1) {
      const token = tokens[i]!;
      if (token.includes('.')) {
        if (i !== tokens.length - 1) {
          return null;
        }
        const ipv4 = parseIpv4Octets(token);
        if (!ipv4) {
          return null;
        }
        out.push((ipv4[0] << 8) | ipv4[1], (ipv4[2] << 8) | ipv4[3]);
      } else {
        if (!/^[0-9a-fA-F]{1,4}$/.test(token)) {
          return null;
        }
        out.push(Number.parseInt(token, 16));
      }
    }
    return out;
  };

  if (doubleColonParts.length === 1) {
    const groups = parseSegmentList(doubleColonParts[0]!);
    return groups && groups.length === 8 ? groups : null;
  }

  const head = parseSegmentList(doubleColonParts[0]!);
  const tail = parseSegmentList(doubleColonParts[1]!);
  if (!head || !tail) {
    return null;
  }
  const missing = 8 - (head.length + tail.length);
  if (missing < 1) {
    return null;
  }
  return [...head, ...new Array<number>(missing).fill(0), ...tail];
}

function isBlockedLinkLocalOrMetadataHost(hostname: string): boolean {
  const ipv4 = parseIpv4Octets(hostname);
  if (ipv4) {
    // 169.254.0.0/16 (link-local & cloud metadata 169.254.169.254)
    return ipv4[0] === 169 && ipv4[1] === 254;
  }

  const ipv6 = parseIpv6Groups(hostname);
  if (ipv6) {
    // fe80::/10 link-local
    if ((ipv6[0]! & 0xffc0) === 0xfe80) {
      return true;
    }
    // IPv4-mapped ::ffff:0:0/96 -> 169.254.0.0/16 (0xa9fe)
    const isIpv4Mapped =
      ipv6[0] === 0 &&
      ipv6[1] === 0 &&
      ipv6[2] === 0 &&
      ipv6[3] === 0 &&
      ipv6[4] === 0 &&
      ipv6[5] === 0xffff;
    if (isIpv4Mapped && ipv6[6] === 0xa9fe) {
      return true;
    }
    // IPv4-compatible ::/96 -> 169.254.0.0/16
    const isIpv4Compat =
      ipv6[0] === 0 &&
      ipv6[1] === 0 &&
      ipv6[2] === 0 &&
      ipv6[3] === 0 &&
      ipv6[4] === 0 &&
      ipv6[5] === 0;
    if (isIpv4Compat && ipv6[6] === 0xa9fe) {
      return true;
    }
  }

  return false;
}

function hasAuthorityAtSign(rawUrl: string): boolean {
  const schemeIdx = rawUrl.indexOf('://');
  if (schemeIdx === -1) {
    return false;
  }
  const rest = rawUrl.slice(schemeIdx + 3);
  const authorityEnd = rest.search(/[/?#]/);
  const authority = authorityEnd === -1 ? rest : rest.slice(0, authorityEnd);
  return authority.includes('@');
}

export function validateSafeHttpUrl(
  rawUrl: string,
  options: ValidateSafeHttpUrlOptions,
): URL {
  const errorKind = options.errorKind ?? 'config';
  const fieldName = options.fieldName;

  if (typeof rawUrl !== 'string' || rawUrl.trim() === '') {
    throwUrlValidationError(errorKind, `${fieldName} must be a non-empty URL.`, { fieldName });
  }

  const trimmed = rawUrl.trim();
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch (cause) {
    throwUrlValidationError(errorKind, `${fieldName} is not a valid URL: ${trimmed}`, {
      fieldName,
      cause: cause instanceof Error ? cause.message : String(cause),
    });
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throwUrlValidationError(
      errorKind,
      `${fieldName} must use https: or http: (received ${parsed.protocol}).`,
      { fieldName, protocol: parsed.protocol },
    );
  }

  if (parsed.username !== '' || parsed.password !== '' || hasAuthorityAtSign(trimmed)) {
    throwUrlValidationError(
      errorKind,
      `${fieldName} must not contain embedded URL credentials.`,
      { fieldName },
    );
  }

  if (!parsed.hostname) {
    throwUrlValidationError(errorKind, `${fieldName} must include a valid hostname.`, {
      fieldName,
    });
  }

  if (isBlockedLinkLocalOrMetadataHost(parsed.hostname)) {
    throwUrlValidationError(
      errorKind,
      `${fieldName} cannot target link-local or cloud metadata address "${parsed.hostname}".`,
      { fieldName, hostname: parsed.hostname },
    );
  }

  if (
    parsed.protocol === 'http:' &&
    !isLoopbackHost(parsed.hostname) &&
    options.allowInsecureHttp !== true
  ) {
    throwUrlValidationError(
      errorKind,
      `${fieldName} requires https:// for non-loopback hosts unless allowInsecureHttp is enabled.`,
      { fieldName, hostname: parsed.hostname },
    );
  }

  return parsed;
}

export function normalizeMcpEndpoint(
  rawUrl: string,
  options?: { allowInsecureHttp?: boolean; errorKind?: 'config' | 'auth' },
): string {
  const parsed = validateSafeHttpUrl(rawUrl, {
    allowInsecureHttp: options?.allowInsecureHttp,
    fieldName: 'mcpEndpoint',
    errorKind: options?.errorKind ?? 'config',
  });
  parsed.search = '';
  parsed.hash = '';
  if (parsed.pathname === '/mcp/community') {
    parsed.pathname = '/mcp/community/';
  }
  return parsed.toString();
}

function normalizeCommunityUrl(
  rawUrl: string,
  options?: { allowInsecureHttp?: boolean },
): string {
  const parsed = validateSafeHttpUrl(rawUrl, {
    allowInsecureHttp: options?.allowInsecureHttp,
    fieldName: 'communityUrl',
    errorKind: 'config',
  });
  parsed.search = '';
  parsed.hash = '';
  const strippedPath = parsed.pathname.replace(/\/+$/, '');
  return strippedPath === '' ? parsed.origin : `${parsed.origin}${strippedPath}`;
}

export function assertCommunityUrl(config: AppConfig): string {
  if (typeof config.communityUrl !== 'string' || config.communityUrl.trim() === '') {
    throw new ConfigError(
      'CONFIG_MISSING_URL',
      'Missing required Bevy community URL. Set BEVY_COMMUNITY_URL or pass --community-url.',
    );
  }
  return normalizeCommunityUrl(config.communityUrl, {
    allowInsecureHttp: config.allowInsecureHttp,
  });
}

function stripCredentialsFromUrl(rawUrl: string | undefined): string | null {
  if (!rawUrl) {
    return null;
  }
  try {
    const parsed = new URL(rawUrl);
    parsed.username = '';
    parsed.password = '';
    if (parsed.pathname === '/' && !rawUrl.endsWith('/')) {
      return parsed.origin;
    }
    return parsed.toString();
  } catch {
    return '[invalid-url]';
  }
}

export function sanitizeConfig(config: AppConfig): Record<string, unknown> {
  return {
    communityUrl: stripCredentialsFromUrl(config.communityUrl),
    mcpEndpoint: stripCredentialsFromUrl(config.mcpEndpoint),
    agentSetupUrl: stripCredentialsFromUrl(config.agentSetupUrl),
    oauthClientId: config.oauthClientId ?? null,
    oauthRedirectUri: stripCredentialsFromUrl(config.oauthRedirectUri),
    oauthScopes: config.oauthScopes ? [...config.oauthScopes] : null,
    hasOrganizerSession: Boolean(config.organizerSessionId),
    tokenStorePath: config.tokenStorePath ? path.basename(config.tokenStorePath) : null,
    requestTimeoutMs: config.requestTimeoutMs,
    publicMaxPages: config.publicMaxPages,
    serverHost: config.serverHost,
    serverPort: config.serverPort,
    allowInsecureHttp: Boolean(config.allowInsecureHttp),
  };
}

interface ParsedCliConfigFlags {
  configPath?: string;
  communityUrl?: string;
  mcpEndpoint?: string;
  agentSetupUrl?: string;
  oauthClientId?: string;
  oauthRedirectUri?: string;
  oauthScopes?: string;
  tokenStorePath?: string;
  requestTimeoutMs?: string;
  publicMaxPages?: string;
  serverHost?: string;
  serverPort?: string;
  allowInsecureHttp?: boolean;
}

const VALUE_CLI_FLAGS = new Map<string, keyof Omit<ParsedCliConfigFlags, 'allowInsecureHttp'>>([
  ['--config', 'configPath'],
  ['--community-url', 'communityUrl'],
  ['--mcp-endpoint', 'mcpEndpoint'],
  ['--agent-setup-url', 'agentSetupUrl'],
  ['--oauth-client-id', 'oauthClientId'],
  ['--oauth-redirect-uri', 'oauthRedirectUri'],
  ['--oauth-scopes', 'oauthScopes'],
  ['--token-store', 'tokenStorePath'],
  ['--timeout-ms', 'requestTimeoutMs'],
  ['--max-pages', 'publicMaxPages'],
  ['--host', 'serverHost'],
  ['--port', 'serverPort'],
]);

function parseBooleanInput(raw: unknown, fieldName: string): boolean {
  if (typeof raw === 'boolean') {
    return raw;
  }
  if (typeof raw === 'string') {
    const normalized = raw.trim().toLowerCase();
    if (normalized === 'true' || normalized === '1' || normalized === 'yes') {
      return true;
    }
    if (normalized === 'false' || normalized === '0' || normalized === 'no') {
      return false;
    }
  }
  throw new ConfigError('CONFIG_INVALID', `${fieldName} must be a boolean value.`);
}

function parseIntInRange(
  raw: unknown,
  fieldName: string,
  min: number,
  max: number,
): number {
  let num: number;
  if (typeof raw === 'number') {
    num = raw;
  } else if (typeof raw === 'string' && /^-?\d+$/.test(raw.trim())) {
    num = Number.parseInt(raw.trim(), 10);
  } else {
    throw new ConfigError(
      'CONFIG_INVALID',
      `${fieldName} must be an integer between ${min} and ${max}.`,
    );
  }

  if (!Number.isInteger(num) || num < min || num > max) {
    throw new ConfigError(
      'CONFIG_INVALID',
      `${fieldName} must be an integer between ${min} and ${max} (received ${String(raw)}).`,
    );
  }
  return num;
}

function parseScopes(raw: unknown, fieldName: string): string[] | undefined {
  if (raw === undefined || raw === null) {
    return undefined;
  }
  if (typeof raw === 'string') {
    const scopes = raw
      .trim()
      .split(/\s+/)
      .filter((item) => item.length > 0);
    return scopes.length > 0 ? Array.from(new Set(scopes)) : undefined;
  }
  if (Array.isArray(raw)) {
    const scopes: string[] = [];
    for (const item of raw) {
      if (typeof item !== 'string' || item.trim() === '') {
        throw new ConfigError(
          'CONFIG_INVALID',
          `${fieldName} array must contain only non-empty strings.`,
        );
      }
      scopes.push(item.trim());
    }
    return scopes.length > 0 ? Array.from(new Set(scopes)) : undefined;
  }
  throw new ConfigError(
    'CONFIG_INVALID',
    `${fieldName} must be a space-delimited string or string array.`,
  );
}

const COMMAND_VALUE_FLAGS = new Set([
  '--search',
  '--status',
  '--page',
  '--page-size',
  '--chapter',
  '--title',
  '--start',
  '--end',
  '--description',
  '--event-type',
  '--query',
  '--limit',
  '--event',
  '--attendee',
  '--registration',
  '--item',
  '--decision',
  '--note',
  '--city',
  '--state',
  '--country',
  '--timezone',
  '--website',
  '--types',
  '--transcript-id',
  '--format',
  '--out',
  '--scopes',
  '--year',
]);

function parseCliFlags(argv: string[]): ParsedCliConfigFlags {
  const parsed: ParsedCliConfigFlags = {};

  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (!token) {
      continue;
    }
    if (token === '--') {
      break;
    }

    if (token === '--allow-insecure-http') {
      parsed.allowInsecureHttp = true;
      continue;
    }
    if (token === '--no-allow-insecure-http') {
      parsed.allowInsecureHttp = false;
      continue;
    }
    if (token.startsWith('--allow-insecure-http=')) {
      const value = token.slice('--allow-insecure-http='.length);
      parsed.allowInsecureHttp = parseBooleanInput(value, '--allow-insecure-http');
      continue;
    }

    const eqIdx = token.indexOf('=');
    const flagName = eqIdx === -1 ? token : token.slice(0, eqIdx);
    const targetKey = VALUE_CLI_FLAGS.get(flagName);
    if (!targetKey) {
      if (eqIdx === -1 && COMMAND_VALUE_FLAGS.has(flagName)) {
        i += 1;
      }
      continue;
    }

    let rawValue: string;
    if (eqIdx !== -1) {
      rawValue = token.slice(eqIdx + 1);
    } else {
      const next = argv[i + 1];
      if (next === undefined) {
        throw new ConfigError('CONFIG_INVALID', `CLI flag ${flagName} requires a value.`);
      }
      rawValue = next;
      i += 1;
    }

    if (rawValue.trim() === '') {
      throw new ConfigError('CONFIG_INVALID', `CLI flag ${flagName} cannot be empty.`);
    }
    parsed[targetKey] = rawValue;
  }

  return parsed;
}

async function readJsonConfigFile(
  filePath: string,
  required: boolean,
): Promise<Record<string, unknown>> {
  let content: string;
  try {
    content = await readFile(filePath, 'utf8');
  } catch (err) {
    if (
      !required &&
      err &&
      typeof err === 'object' &&
      'code' in err &&
      err.code === 'ENOENT'
    ) {
      return {};
    }
    throw new ConfigError('CONFIG_INVALID', `Failed to read config file at ${filePath}.`, {
      cause: err,
      details: { configPath: filePath },
    });
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(content);
  } catch (err) {
    throw new ConfigError('CONFIG_INVALID', `Invalid JSON in config file at ${filePath}.`, {
      cause: err,
      details: { configPath: filePath },
    });
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new ConfigError(
      'CONFIG_INVALID',
      `Config file at ${filePath} must contain a JSON object.`,
      { details: { configPath: filePath } },
    );
  }

  return parsed as Record<string, unknown>;
}

function nonEmptyEnv(env: Record<string, string | undefined>, key: string): string | undefined {
  const val = env[key];
  if (typeof val !== 'string') {
    return undefined;
  }
  const trimmed = val.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function optionalJsonString(
  json: Record<string, unknown>,
  key: string,
): string | undefined {
  const val = json[key];
  if (val === undefined || val === null) {
    return undefined;
  }
  if (typeof val !== 'string') {
    throw new ConfigError('CONFIG_INVALID', `Config field "${key}" must be a string.`);
  }
  const trimmed = val.trim();
  if (trimmed.length === 0) {
    throw new ConfigError('CONFIG_INVALID', `Config field "${key}" cannot be empty.`);
  }
  return trimmed;
}

export async function loadConfig(
  argvOrOptions?: string[] | LoadConfigOptions,
  optionsArg?: Omit<LoadConfigOptions, 'argv'>,
): Promise<AppConfig> {
  const options: LoadConfigOptions = Array.isArray(argvOrOptions)
    ? { ...(optionsArg ?? {}), argv: argvOrOptions }
    : (argvOrOptions ?? {});

  const argv = options.argv ?? [];
  const env = options.env ?? process.env;
  const cwd = options.cwd ?? process.cwd();
  const requireCommunityUrl = options.requireCommunityUrl ?? false;

  const cli = parseCliFlags(argv);

  const explicitConfigPath =
    options.configPath ?? cli.configPath ?? nonEmptyEnv(env, 'BEVY_CONFIG_PATH');
  const resolvedConfigPath = explicitConfigPath
    ? path.resolve(cwd, explicitConfigPath)
    : path.join(cwd, DEFAULT_CONFIG_FILENAME);

  const fileCfg = await readJsonConfigFile(resolvedConfigPath, Boolean(explicitConfigPath));

  // Precedence: CLI > Env > JSON file > Defaults
  let allowInsecureHttp = false;
  if (cli.allowInsecureHttp !== undefined) {
    allowInsecureHttp = cli.allowInsecureHttp;
  } else if (nonEmptyEnv(env, 'BEVY_ALLOW_INSECURE_HTTP') !== undefined) {
    allowInsecureHttp = parseBooleanInput(
      nonEmptyEnv(env, 'BEVY_ALLOW_INSECURE_HTTP'),
      'BEVY_ALLOW_INSECURE_HTTP',
    );
  } else if (fileCfg.allowInsecureHttp !== undefined) {
    allowInsecureHttp = parseBooleanInput(fileCfg.allowInsecureHttp, 'allowInsecureHttp');
  }

  const rawCommunityUrl =
    cli.communityUrl ??
    nonEmptyEnv(env, 'BEVY_COMMUNITY_URL') ??
    optionalJsonString(fileCfg, 'communityUrl');

  const communityUrl = rawCommunityUrl
    ? normalizeCommunityUrl(rawCommunityUrl, { allowInsecureHttp })
    : undefined;

  if (requireCommunityUrl && !communityUrl) {
    throw new ConfigError(
      'CONFIG_MISSING_URL',
      'Missing required Bevy community URL. Set BEVY_COMMUNITY_URL or pass --community-url.',
    );
  }

  const rawMcpEndpoint =
    cli.mcpEndpoint ??
    nonEmptyEnv(env, 'BEVY_MCP_ENDPOINT') ??
    optionalJsonString(fileCfg, 'mcpEndpoint');

  const mcpEndpoint = rawMcpEndpoint
    ? normalizeMcpEndpoint(rawMcpEndpoint, { allowInsecureHttp })
    : undefined;

  const rawAgentSetupUrl =
    cli.agentSetupUrl ??
    nonEmptyEnv(env, 'BEVY_AGENT_SETUP_URL') ??
    optionalJsonString(fileCfg, 'agentSetupUrl');

  const agentSetupUrl = rawAgentSetupUrl
    ? validateSafeHttpUrl(rawAgentSetupUrl, {
        allowInsecureHttp,
        fieldName: 'agentSetupUrl',
      }).toString()
    : communityUrl
      ? `${communityUrl}/agent-setup/prompt.md`
      : undefined;

  const oauthClientId =
    cli.oauthClientId ??
    nonEmptyEnv(env, 'BEVY_OAUTH_CLIENT_ID') ??
    optionalJsonString(fileCfg, 'oauthClientId');

  const rawOauthRedirectUri =
    cli.oauthRedirectUri ??
    nonEmptyEnv(env, 'BEVY_OAUTH_REDIRECT_URI') ??
    optionalJsonString(fileCfg, 'oauthRedirectUri');

  const oauthRedirectUri = rawOauthRedirectUri
    ? validateSafeHttpUrl(rawOauthRedirectUri, {
        allowInsecureHttp,
        fieldName: 'oauthRedirectUri',
      }).toString()
    : undefined;

  let oauthScopes: string[] | undefined;
  if (cli.oauthScopes !== undefined) {
    oauthScopes = parseScopes(cli.oauthScopes, '--oauth-scopes');
  } else if (nonEmptyEnv(env, 'BEVY_OAUTH_SCOPES') !== undefined) {
    oauthScopes = parseScopes(nonEmptyEnv(env, 'BEVY_OAUTH_SCOPES'), 'BEVY_OAUTH_SCOPES');
  } else if (fileCfg.oauthScopes !== undefined) {
    oauthScopes = parseScopes(fileCfg.oauthScopes, 'oauthScopes');
  }

  const rawTokenStorePath =
    cli.tokenStorePath ??
    nonEmptyEnv(env, 'BEVY_TOKEN_STORE_PATH') ??
    optionalJsonString(fileCfg, 'tokenStorePath');

  const tokenStorePath = rawTokenStorePath
    ? path.resolve(cwd, rawTokenStorePath)
    : path.join(cwd, '.bevy-manager', 'tokens.json');

  let requestTimeoutMs = DEFAULT_REQUEST_TIMEOUT_MS;
  if (cli.requestTimeoutMs !== undefined) {
    requestTimeoutMs = parseIntInRange(cli.requestTimeoutMs, '--timeout-ms', 1_000, 120_000);
  } else if (nonEmptyEnv(env, 'BEVY_REQUEST_TIMEOUT_MS') !== undefined) {
    requestTimeoutMs = parseIntInRange(
      nonEmptyEnv(env, 'BEVY_REQUEST_TIMEOUT_MS'),
      'BEVY_REQUEST_TIMEOUT_MS',
      1_000,
      120_000,
    );
  } else if (fileCfg.requestTimeoutMs !== undefined) {
    requestTimeoutMs = parseIntInRange(
      fileCfg.requestTimeoutMs,
      'requestTimeoutMs',
      1_000,
      120_000,
    );
  }

  let publicMaxPages = DEFAULT_PUBLIC_MAX_PAGES;
  if (cli.publicMaxPages !== undefined) {
    publicMaxPages = parseIntInRange(cli.publicMaxPages, '--max-pages', 1, 500);
  } else if (nonEmptyEnv(env, 'BEVY_PUBLIC_MAX_PAGES') !== undefined) {
    publicMaxPages = parseIntInRange(
      nonEmptyEnv(env, 'BEVY_PUBLIC_MAX_PAGES'),
      'BEVY_PUBLIC_MAX_PAGES',
      1,
      500,
    );
  } else if (fileCfg.publicMaxPages !== undefined) {
    publicMaxPages = parseIntInRange(fileCfg.publicMaxPages, 'publicMaxPages', 1, 500);
  }

  const serverHost =
    cli.serverHost ??
    nonEmptyEnv(env, 'BEVY_SERVER_HOST') ??
    optionalJsonString(fileCfg, 'serverHost') ??
    DEFAULT_SERVER_HOST;

  let serverPort = DEFAULT_SERVER_PORT;
  if (cli.serverPort !== undefined) {
    serverPort = parseIntInRange(cli.serverPort, '--port', 0, 65_535);
  } else if (nonEmptyEnv(env, 'BEVY_SERVER_PORT') !== undefined) {
    serverPort = parseIntInRange(
      nonEmptyEnv(env, 'BEVY_SERVER_PORT'),
      'BEVY_SERVER_PORT',
      0,
      65_535,
    );
  } else if (fileCfg.serverPort !== undefined) {
    serverPort = parseIntInRange(fileCfg.serverPort, 'serverPort', 0, 65_535);
  }

  const organizerSessionId = nonEmptyEnv(env, 'BEVY_SESSION_ID');

  return {
    communityUrl,
    mcpEndpoint,
    agentSetupUrl,
    oauthClientId,
    oauthRedirectUri,
    oauthScopes,
    ...(organizerSessionId !== undefined ? { organizerSessionId } : {}),
    tokenStorePath,
    requestTimeoutMs,
    publicMaxPages,
    serverHost,
    serverPort,
    allowInsecureHttp,
  };
}

export interface RuntimeConfigPatch {
  communityUrl?: string | null;
  mcpEndpoint?: string | null;
  agentSetupUrl?: string | null;
  oauthClientId?: string | null;
  oauthRedirectUri?: string | null;
  oauthScopes?: string | string[] | null;
  organizerSessionId?: string | null;
  requestTimeoutMs?: number | string;
  publicMaxPages?: number | string;
  allowInsecureHttp?: boolean | string;
}

const IMMUTABLE_RUNTIME_CONFIG_KEYS = ['tokenStorePath', 'serverHost', 'serverPort'] as const;

function resolvePatchOptionalString(
  patch: Record<string, unknown>,
  key: string,
  currentValue: string | undefined,
): string | undefined {
  if (!Object.prototype.hasOwnProperty.call(patch, key) || patch[key] === undefined) {
    return currentValue;
  }
  const raw = patch[key];
  if (raw === null) {
    return undefined;
  }
  if (typeof raw !== 'string') {
    throw new ConfigError('CONFIG_INVALID', `Config field "${key}" must be a string or null.`);
  }
  const trimmed = raw.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

export function applyRuntimeConfigUpdate(
  current: AppConfig,
  patch: Record<string, unknown>,
): AppConfig {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) {
    throw new ConfigError('CONFIG_INVALID', 'Runtime config update must be a JSON object.');
  }

  for (const immutableKey of IMMUTABLE_RUNTIME_CONFIG_KEYS) {
    if (
      Object.prototype.hasOwnProperty.call(patch, immutableKey) &&
      patch[immutableKey] !== undefined
    ) {
      throw new ConfigError(
        'CONFIG_INVALID',
        `Config field "${immutableKey}" cannot be modified at runtime.`,
      );
    }
  }

  let allowInsecureHttp = Boolean(current.allowInsecureHttp);
  if (
    Object.prototype.hasOwnProperty.call(patch, 'allowInsecureHttp') &&
    patch.allowInsecureHttp !== undefined
  ) {
    allowInsecureHttp = parseBooleanInput(patch.allowInsecureHttp, 'allowInsecureHttp');
  }

  const rawCommunityUrl = resolvePatchOptionalString(patch, 'communityUrl', current.communityUrl);
  const communityUrl = rawCommunityUrl
    ? normalizeCommunityUrl(rawCommunityUrl, { allowInsecureHttp })
    : undefined;

  const rawMcpEndpoint = resolvePatchOptionalString(patch, 'mcpEndpoint', current.mcpEndpoint);
  const mcpEndpoint = rawMcpEndpoint
    ? normalizeMcpEndpoint(rawMcpEndpoint, { allowInsecureHttp })
    : undefined;

  const defaultAgentSetupForCurrent = current.communityUrl
    ? `${current.communityUrl}/agent-setup/prompt.md`
    : undefined;
  const defaultAgentSetupForNext = communityUrl ? `${communityUrl}/agent-setup/prompt.md` : undefined;

  let agentSetupUrl: string | undefined;
  if (
    Object.prototype.hasOwnProperty.call(patch, 'agentSetupUrl') &&
    patch.agentSetupUrl !== undefined
  ) {
    const rawAgentSetupUrl = resolvePatchOptionalString(patch, 'agentSetupUrl', undefined);
    agentSetupUrl = rawAgentSetupUrl
      ? validateSafeHttpUrl(rawAgentSetupUrl, {
          allowInsecureHttp,
          fieldName: 'agentSetupUrl',
        }).toString()
      : defaultAgentSetupForNext;
  } else if (
    communityUrl !== current.communityUrl &&
    (!current.agentSetupUrl || current.agentSetupUrl === defaultAgentSetupForCurrent)
  ) {
    agentSetupUrl = defaultAgentSetupForNext;
  } else if (current.agentSetupUrl) {
    agentSetupUrl = validateSafeHttpUrl(current.agentSetupUrl, {
      allowInsecureHttp,
      fieldName: 'agentSetupUrl',
    }).toString();
  }

  const oauthClientId = resolvePatchOptionalString(patch, 'oauthClientId', current.oauthClientId);

  const rawOauthRedirectUri = resolvePatchOptionalString(
    patch,
    'oauthRedirectUri',
    current.oauthRedirectUri,
  );
  const oauthRedirectUri = rawOauthRedirectUri
    ? validateSafeHttpUrl(rawOauthRedirectUri, {
        allowInsecureHttp,
        fieldName: 'oauthRedirectUri',
      }).toString()
    : undefined;

  let oauthScopes: string[] | undefined = current.oauthScopes ? [...current.oauthScopes] : undefined;
  if (
    Object.prototype.hasOwnProperty.call(patch, 'oauthScopes') &&
    patch.oauthScopes !== undefined
  ) {
    const rawScopes = patch.oauthScopes;
    if (
      rawScopes === null ||
      (typeof rawScopes === 'string' && rawScopes.trim() === '') ||
      (Array.isArray(rawScopes) && rawScopes.length === 0)
    ) {
      oauthScopes = undefined;
    } else {
      oauthScopes = parseScopes(rawScopes, 'oauthScopes');
    }
  }

  let requestTimeoutMs = current.requestTimeoutMs;
  if (
    Object.prototype.hasOwnProperty.call(patch, 'requestTimeoutMs') &&
    patch.requestTimeoutMs !== undefined &&
    patch.requestTimeoutMs !== null &&
    !(typeof patch.requestTimeoutMs === 'string' && patch.requestTimeoutMs.trim() === '')
  ) {
    requestTimeoutMs = parseIntInRange(patch.requestTimeoutMs, 'requestTimeoutMs', 1_000, 120_000);
  }

  let publicMaxPages = current.publicMaxPages;
  if (
    Object.prototype.hasOwnProperty.call(patch, 'publicMaxPages') &&
    patch.publicMaxPages !== undefined &&
    patch.publicMaxPages !== null &&
    !(typeof patch.publicMaxPages === 'string' && patch.publicMaxPages.trim() === '')
  ) {
    publicMaxPages = parseIntInRange(patch.publicMaxPages, 'publicMaxPages', 1, 500);
  }

  const organizerSessionId = resolvePatchOptionalString(
    patch,
    'organizerSessionId',
    current.organizerSessionId,
  );

  return {
    communityUrl,
    mcpEndpoint,
    agentSetupUrl,
    oauthClientId,
    oauthRedirectUri,
    oauthScopes,
    ...(organizerSessionId !== undefined ? { organizerSessionId } : {}),
    tokenStorePath: current.tokenStorePath,
    requestTimeoutMs,
    publicMaxPages,
    serverHost: current.serverHost,
    serverPort: current.serverPort,
    allowInsecureHttp,
  };
}
