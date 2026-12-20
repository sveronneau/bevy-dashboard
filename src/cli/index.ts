#!/usr/bin/env node
import { realpathSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  assertCommunityUrl,
  loadConfig,
  sanitizeConfig,
  type AppConfig,
} from '../config/config.js';
import { McpClient } from '../mcp/client.js';
import { OAuthClient } from '../mcp/oauth.js';
import { FileTokenStore, type TokenStore } from '../mcp/token-store.js';
import { OrganizerWorkflowService } from '../mcp/workflows.js';
import { BevyOrganizerApiClient } from '../organizer-api/client.js';
import { BevyPublicClient } from '../public-api/client.js';
import { buildChapterReport, buildEventReport } from '../reporting/aggregator.js';
import { formatChapterReport, formatEventReport } from '../reporting/formatters.js';
import { BevyManagerError, ConfigError, ReportError } from '../shared/errors.js';
import type { ReportFormat } from '../shared/types.js';
import { createWebServer, type WebServerHandle } from '../web/server.js';

export interface CliIo {
  stdout: (text: string) => void;
  stderr: (text: string) => void;
}

export interface CliDependencies {
  io?: CliIo;
  env?: Record<string, string | undefined>;
  cwd?: string;
  fetchImpl?: typeof fetch;
  tokenStore?: TokenStore;
  publicClient?: BevyPublicClient;
  organizerApiClient?: BevyOrganizerApiClient;
  oauthClient?: OAuthClient;
  mcpClient?: McpClient;
  workflowService?: OrganizerWorkflowService;
  createWebServerFn?: (config: AppConfig) => WebServerHandle;
  onAuthorizationUrl?: (url: string) => void | Promise<void>;
  waitForServer?: boolean;
}

interface ParsedArgs {
  positionals: string[];
  flags: Map<string, string | boolean>;
  json: boolean;
  help: boolean;
}

const GLOBAL_VALUE_FLAGS = new Set([
  '--config',
  '--community-url',
  '--mcp-endpoint',
  '--agent-setup-url',
  '--oauth-client-id',
  '--oauth-redirect-uri',
  '--oauth-scopes',
  '--token-store',
  '--timeout-ms',
  '--max-pages',
  '--host',
  '--port',
]);

const GLOBAL_BOOL_FLAGS = new Set([
  '--allow-insecure-http',
  '--no-allow-insecure-http',
  '--json',
  '--help',
  '-h',
]);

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

const COMMAND_BOOL_FLAGS = new Set([
  '--cohosting',
  '--all',
  '--virtual',
  '--undo',
  '--summarize',
  '--include-mcp',
]);

export function getCliHelpText(): string {
  return [
    'Bevy Community Manager CLI (bevy-manager)',
    '',
    'Usage:',
    '  bevy-manager <command> [subcommand] [options]',
    '',
    'Commands:',
    '  auth login                                       Sign in to Community Assistant MCP via OAuth 2.1 + PKCE',
    '  auth status                                      Show sanitized OAuth authentication status',
    '  auth logout                                      Remove cached OAuth tokens for the active configuration',
    '',
    '  public chapters [--search <q>]                   List public chapters',
    '  public chapter-events <chapter> [--status <s>]   List public events for a chapter',
    '  public events [--search <q>] [--status <s>] [--cohosting]',
    '                                                   List public events',
    '  public event <eventId>                           Fetch full public event snapshot',
    '  public cohosts <eventId>                         List co-hosted chapter events',
    '',
    '  mcp tools                                        List tools exposed by Community Assistant MCP',
    '  mcp draft-event --chapter <id> --title <t> --start <iso> [--end <iso>] [--virtual]',
    '  mcp lookup-events --chapter <id> [--status <s>] [--query <q>] [--limit <n>]',
    '  mcp checkin --event <id> [--attendee <id>] [--registration <id>] [--undo]',
    '  mcp moderation [--chapter <id>] [--status <s>] [--item <id> --decision approve|reject|flag [--note <n>]]',
    '  mcp chapter-info <chapter> [--title <t>] [--description <d>] [--city <c>] [--state <s>] [--country <co>] [--timezone <tz>] [--website <url>]',
    '  mcp search <query> [--chapter <id>] [--types <t1,t2>] [--limit <n>]',
    '  mcp transcripts <eventId> [--summarize] [--transcript-id <id>]',
    '',
    '  report event <eventId> [--format json|markdown|csv|html] [--out <path>] [--include-mcp]',
    '  report chapter <chapter> [--year <YYYY>] [--format json|markdown|csv|html] [--out <path>] [--include-mcp]',
    '',
    '  serve [--host 127.0.0.1] [--port 3847]         Start Web Organizer Dashboard & API server',
    '',
    'Global Options:',
    '  --community-url <url>      Target Bevy community URL (env: BEVY_COMMUNITY_URL)',
    '  --mcp-endpoint <url>       Community Assistant MCP endpoint (env: BEVY_MCP_ENDPOINT)',
    '  --agent-setup-url <url>    Override /agent-setup/prompt.md URL (env: BEVY_AGENT_SETUP_URL)',
    '  --oauth-client-id <id>     OAuth client ID (env: BEVY_OAUTH_CLIENT_ID)',
    '  --oauth-redirect-uri <uri> OAuth redirect URI (env: BEVY_OAUTH_REDIRECT_URI)',
    '  --oauth-scopes <scopes>    Space-delimited OAuth scopes (env: BEVY_OAUTH_SCOPES)',
    '  --token-store <path>       Token cache file path (env: BEVY_TOKEN_STORE_PATH)',
    '  --timeout-ms <ms>          HTTP request timeout in ms (env: BEVY_REQUEST_TIMEOUT_MS)',
    '  --max-pages <n>            Public API pagination page cap (env: BEVY_PUBLIC_MAX_PAGES)',
    '  --allow-insecure-http      Permit http:// for non-loopback local testing',
    '  --config <path>            JSON config file path (env: BEVY_CONFIG_PATH)',
    '  --json                     Output machine-readable JSON',
    '  --help, -h                 Show this help text',
  ].join('\n');
}

function parseCliArgs(argv: string[]): ParsedArgs {
  const positionals: string[] = [];
  const flags = new Map<string, string | boolean>();
  let json = false;
  let help = false;

  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (!token) {
      continue;
    }
    if (token === '--') {
      for (let j = i + 1; j < argv.length; j += 1) {
        const rest = argv[j];
        if (rest !== undefined) {
          positionals.push(rest);
        }
      }
      break;
    }

    if (token === '--help' || token === '-h') {
      help = true;
      continue;
    }
    if (token === '--json') {
      json = true;
      flags.set('--json', true);
      continue;
    }

    if (!token.startsWith('-')) {
      positionals.push(token);
      continue;
    }

    const eqIdx = token.indexOf('=');
    const flagName = eqIdx === -1 ? token : token.slice(0, eqIdx);

    if (GLOBAL_BOOL_FLAGS.has(flagName) || COMMAND_BOOL_FLAGS.has(flagName)) {
      if (eqIdx !== -1) {
        const rawBool = token.slice(eqIdx + 1).trim().toLowerCase();
        flags.set(flagName, rawBool === 'true' || rawBool === '1' || rawBool === 'yes');
      } else {
        flags.set(flagName, true);
      }
      continue;
    }

    if (GLOBAL_VALUE_FLAGS.has(flagName) || COMMAND_VALUE_FLAGS.has(flagName)) {
      let value: string;
      if (eqIdx !== -1) {
        value = token.slice(eqIdx + 1);
      } else {
        const next = argv[i + 1];
        if (next === undefined) {
          throw new ConfigError('CONFIG_INVALID', `CLI flag ${flagName} requires a value.`);
        }
        value = next;
        i += 1;
      }
      flags.set(flagName, value);
      continue;
    }

    throw new ConfigError('CONFIG_INVALID', `Unknown CLI flag: ${flagName}`);
  }

  return { positionals, flags, json, help };
}

function getStringFlag(parsed: ParsedArgs, name: string): string | undefined {
  const val = parsed.flags.get(name);
  return typeof val === 'string' && val.trim() !== '' ? val.trim() : undefined;
}

function getBoolFlag(parsed: ParsedArgs, name: string): boolean {
  return parsed.flags.get(name) === true;
}

function getOptionalIntFlag(parsed: ParsedArgs, name: string): number | undefined {
  const raw = getStringFlag(parsed, name);
  if (raw === undefined) {
    return undefined;
  }
  if (!/^-?\d+$/.test(raw)) {
    throw new ConfigError('CONFIG_INVALID', `Flag ${name} must be an integer.`);
  }
  return Number.parseInt(raw, 10);
}

function requireStringFlag(parsed: ParsedArgs, name: string): string {
  const val = getStringFlag(parsed, name);
  if (!val) {
    throw new ConfigError('CONFIG_INVALID', `Missing required flag ${name}.`);
  }
  return val;
}

function writeJson(io: CliIo, data: unknown): void {
  io.stdout(`${JSON.stringify(data, null, 2)}\n`);
}

function formatErrorPayload(err: unknown): {
  code: string;
  message: string;
  statusCode?: number;
} {
  if (err instanceof BevyManagerError) {
    return {
      code: err.code,
      message: err.message,
      ...(err.statusCode !== undefined ? { statusCode: err.statusCode } : {}),
    };
  }
  if (err instanceof Error) {
    return {
      code: 'CLI_ERROR',
      message: err.message,
    };
  }
  return {
    code: 'CLI_ERROR',
    message: String(err),
  };
}

function createRuntimeClients(
  config: AppConfig,
  deps: CliDependencies,
): {
  tokenStore: TokenStore;
  publicClient: BevyPublicClient;
  organizerApiClient: BevyOrganizerApiClient;
  oauthClient: OAuthClient;
  mcpClient: McpClient;
  workflowService: OrganizerWorkflowService;
  ownsMcpClient: boolean;
} {
  const fetchImpl = deps.fetchImpl ?? globalThis.fetch;
  const tokenStore = deps.tokenStore ?? new FileTokenStore(config.tokenStorePath);
  const publicClient =
    deps.publicClient ?? new BevyPublicClient(config, { fetchImpl });
  const organizerApiClient =
    deps.organizerApiClient ?? new BevyOrganizerApiClient(config, { fetchImpl });
  const oauthClient =
    deps.oauthClient ??
    new OAuthClient({
      config,
      tokenStore,
      fetchImpl,
    });
  const mcpClient =
    deps.mcpClient ??
    new McpClient({
      config,
      oauthClient,
      tokenStore,
      fetchImpl,
    });
  const workflowService =
    deps.workflowService ?? new OrganizerWorkflowService(mcpClient);

  return {
    tokenStore,
    publicClient,
    organizerApiClient,
    oauthClient,
    mcpClient,
    workflowService,
    ownsMcpClient: deps.mcpClient === undefined && deps.workflowService === undefined,
  };
}

export async function runCli(
  argv: string[],
  deps: CliDependencies = {},
): Promise<number> {
  const io: CliIo = deps.io ?? {
    stdout: (text: string) => {
      process.stdout.write(text);
    },
    stderr: (text: string) => {
      process.stderr.write(text);
    },
  };

  let parsed: ParsedArgs;
  try {
    parsed = parseCliArgs(argv);
  } catch (err) {
    const errInfo = formatErrorPayload(err);
    if (argv.includes('--json')) {
      writeJson(io, { error: errInfo });
    } else {
      io.stderr(`Error [${errInfo.code}]: ${errInfo.message}\n`);
    }
    return 2;
  }

  if (parsed.help || parsed.positionals.length === 0 || parsed.positionals[0] === 'help') {
    io.stdout(`${getCliHelpText()}\n`);
    return 0;
  }

  let config: AppConfig;
  try {
    config = await loadConfig({
      argv,
      env: deps.env,
      cwd: deps.cwd,
      requireCommunityUrl: false,
    });
  } catch (err) {
    const errInfo = formatErrorPayload(err);
    if (parsed.json) {
      writeJson(io, { error: errInfo });
    } else {
      io.stderr(`Error [${errInfo.code}]: ${errInfo.message}\n`);
    }
    return 1;
  }

  const [group, subcommand, ...rest] = parsed.positionals;
  const runtime = createRuntimeClients(config, deps);

  try {
    // --- AUTH COMMANDS ---
    if (group === 'auth') {
      if (subcommand === 'login') {
        assertCommunityUrl(config);
        const scopesRaw = getStringFlag(parsed, '--scopes');
        const scopes = scopesRaw
          ? scopesRaw.split(/\s+/).filter((s) => s.length > 0)
          : undefined;
        const handle = await runtime.oauthClient.runInteractiveLoopbackLogin({
          scopes,
        });

        if (deps.onAuthorizationUrl) {
          await deps.onAuthorizationUrl(handle.authorizationUrl);
        } else if (!parsed.json) {
          io.stdout(`Open this URL in your browser to authorize:\n${handle.authorizationUrl}\n`);
        }

        const tokenRecord = await handle.waitForCompletion();
        const sanitizedStatus = {
          authenticated: true,
          communityUrl: tokenRecord.communityUrl,
          mcpEndpoint: tokenRecord.mcpEndpoint,
          issuer: tokenRecord.issuer,
          clientId: tokenRecord.clientId,
          scope: tokenRecord.scope ?? null,
          expiresAt: tokenRecord.expiresAt ?? null,
        };
        if (parsed.json) {
          writeJson(io, sanitizedStatus);
        } else {
          io.stdout(
            `Authenticated to ${sanitizedStatus.mcpEndpoint} (client: ${sanitizedStatus.clientId}, scope: ${sanitizedStatus.scope ?? 'default'}).\n`,
          );
        }
        return 0;
      }

      if (subcommand === 'status') {
        if (!config.communityUrl && !config.mcpEndpoint) {
          const unconfigured = {
            configured: false,
            authenticated: false,
            config: sanitizeConfig(config),
          };
          if (parsed.json) {
            writeJson(io, unconfigured);
          } else {
            io.stdout('Not configured: set BEVY_COMMUNITY_URL or --community-url.\n');
          }
          return 0;
        }

        const stored = await runtime.oauthClient.getStoredToken();
        const now = Date.now();
        const isValid = stored
          ? stored.expiresAt === undefined || now < stored.expiresAt - 15_000
          : false;

        const status = {
          configured: true,
          authenticated: Boolean(stored && (isValid || stored.refreshToken)),
          hasRefreshToken: Boolean(stored?.refreshToken),
          communityUrl: stored?.communityUrl ?? config.communityUrl ?? null,
          mcpEndpoint: stored?.mcpEndpoint ?? config.mcpEndpoint ?? null,
          issuer: stored?.issuer ?? null,
          clientId: stored?.clientId ?? config.oauthClientId ?? null,
          scope: stored?.scope ?? null,
          expiresAt: stored?.expiresAt ?? null,
        };
        if (parsed.json) {
          writeJson(io, status);
        } else {
          io.stdout(
            `Auth Status: ${status.authenticated ? 'Authenticated' : 'Not authenticated'}\n` +
              `Community URL: ${status.communityUrl ?? 'N/A'}\n` +
              `MCP Endpoint: ${status.mcpEndpoint ?? 'auto-discovered'}\n` +
              `Client ID: ${status.clientId ?? 'DCR'}\n` +
              `Scope: ${status.scope ?? 'default'}\n`,
          );
        }
        return 0;
      }

      if (subcommand === 'logout') {
        if (config.communityUrl || config.mcpEndpoint) {
          await runtime.oauthClient.clearStoredToken();
        }
        if (deps.mcpClient) {
          await deps.mcpClient.close();
        }
        if (parsed.json) {
          writeJson(io, { ok: true, authenticated: false });
        } else {
          io.stdout('Cleared stored Community Assistant OAuth tokens.\n');
        }
        return 0;
      }

      throw new ConfigError(
        'CONFIG_INVALID',
        `Unknown auth subcommand "${subcommand ?? ''}". Expected: login, status, logout.`,
      );
    }

    // --- PUBLIC API COMMANDS ---
    if (group === 'public') {
      assertCommunityUrl(config);

      if (subcommand === 'chapters') {
        const result = await runtime.publicClient.listChapters({
          search: getStringFlag(parsed, '--search'),
          page: getOptionalIntFlag(parsed, '--page'),
          pageSize: getOptionalIntFlag(parsed, '--page-size'),
          allPages: getBoolFlag(parsed, '--all'),
        });
        if (parsed.json) {
          writeJson(io, result);
        } else {
          io.stdout(`Found ${result.results.length} chapter(s):\n`);
          for (const ch of result.results) {
            const loc = [ch.city, ch.country].filter(Boolean).join(', ');
            io.stdout(`- [${ch.id}] ${ch.title}${loc ? ` (${loc})` : ''}\n`);
          }
        }
        return 0;
      }

      if (subcommand === 'chapter-events') {
        const chapter = rest[0] ?? getStringFlag(parsed, '--chapter');
        if (!chapter) {
          throw new ConfigError(
            'CONFIG_INVALID',
            'Usage: bevy-manager public chapter-events <chapter>',
          );
        }
        const result = await runtime.publicClient.listChapterEvents(chapter, {
          status: getStringFlag(parsed, '--status'),
          page: getOptionalIntFlag(parsed, '--page'),
          pageSize: getOptionalIntFlag(parsed, '--page-size'),
          allPages: getBoolFlag(parsed, '--all'),
        });
        if (parsed.json) {
          writeJson(io, result);
        } else {
          io.stdout(`Found ${result.results.length} event(s) for chapter "${chapter}":\n`);
          for (const ev of result.results) {
            io.stdout(
              `- [${ev.id}] ${ev.title} (${ev.status ?? 'unknown'}, ${ev.startDate ?? 'TBD'})\n`,
            );
          }
        }
        return 0;
      }

      if (subcommand === 'events') {
        const result = await runtime.publicClient.listEvents({
          search: getStringFlag(parsed, '--search'),
          status: getStringFlag(parsed, '--status'),
          allowsCohosting: getBoolFlag(parsed, '--cohosting') ? true : undefined,
          page: getOptionalIntFlag(parsed, '--page'),
          pageSize: getOptionalIntFlag(parsed, '--page-size'),
          allPages: getBoolFlag(parsed, '--all'),
        });
        if (parsed.json) {
          writeJson(io, result);
        } else {
          io.stdout(`Found ${result.results.length} event(s):\n`);
          for (const ev of result.results) {
            io.stdout(
              `- [${ev.id}] ${ev.title} (${ev.status ?? 'unknown'}, ${ev.startDate ?? 'TBD'})\n`,
            );
          }
        }
        return 0;
      }

      if (subcommand === 'event') {
        const eventId = rest[0] ?? getStringFlag(parsed, '--event');
        if (!eventId) {
          throw new ConfigError(
            'CONFIG_INVALID',
            'Usage: bevy-manager public event <eventId>',
          );
        }
        const snapshot = await runtime.publicClient.getFullEventSnapshot(eventId);
        if (parsed.json) {
          writeJson(io, snapshot);
        } else {
          io.stdout(
            `Event [${snapshot.event.id}] ${snapshot.event.title}\n` +
              `Chapter: ${snapshot.chapter?.title ?? snapshot.event.chapterTitle ?? 'N/A'}\n` +
              `Status: ${snapshot.event.status ?? 'N/A'} | Starts: ${snapshot.event.startDate ?? 'N/A'}\n` +
              `Speakers: ${snapshot.speakers.length} | Agenda sessions: ${snapshot.agenda.length} | Co-hosts: ${snapshot.cohostedEvents.length}\n`,
          );
        }
        return 0;
      }

      if (subcommand === 'cohosts') {
        const eventId = rest[0] ?? getStringFlag(parsed, '--event');
        if (!eventId) {
          throw new ConfigError(
            'CONFIG_INVALID',
            'Usage: bevy-manager public cohosts <eventId>',
          );
        }
        const result = await runtime.publicClient.listCohostedEvents(eventId, {
          allPages: true,
        });
        if (parsed.json) {
          writeJson(io, result);
        } else {
          io.stdout(`Found ${result.results.length} co-hosted chapter record(s) for event ${eventId}:\n`);
          for (const ch of result.results) {
            io.stdout(
              `- [${ch.id}] Chapter ${ch.chapterTitle ?? ch.chapterId} (registrations: ${ch.registrationCount ?? 'N/A'})\n`,
            );
          }
        }
        return 0;
      }

      throw new ConfigError(
        'CONFIG_INVALID',
        `Unknown public subcommand "${subcommand ?? ''}". Expected: chapters, chapter-events, events, event, cohosts.`,
      );
    }

    // --- MCP WORKFLOW COMMANDS ---
    if (group === 'mcp') {
      assertCommunityUrl(config);

      if (subcommand === 'tools') {
        const tools = await runtime.workflowService.listTools(true);
        if (parsed.json) {
          writeJson(io, { tools });
        } else {
          io.stdout(`Available MCP tools (${tools.length}):\n`);
          for (const tool of tools) {
            io.stdout(`- ${tool.name}${tool.description ? `: ${tool.description}` : ''}\n`);
          }
        }
        return 0;
      }

      if (subcommand === 'draft-event') {
        const chapterId = requireStringFlag(parsed, '--chapter');
        const title = requireStringFlag(parsed, '--title');
        const startDate = requireStringFlag(parsed, '--start');
        const endDate = getStringFlag(parsed, '--end');
        const description = getStringFlag(parsed, '--description');
        const eventType = getStringFlag(parsed, '--event-type');
        const isVirtual = parsed.flags.has('--virtual')
          ? getBoolFlag(parsed, '--virtual')
          : undefined;

        const draft = await runtime.workflowService.draftChapterEvent({
          chapterId,
          title,
          startDate,
          endDate,
          description,
          eventType,
          isVirtual,
        });
        if (parsed.json) {
          writeJson(io, draft);
        } else {
          io.stdout(`Drafted event [${draft.id}] "${draft.title}" (status: ${draft.status}).\n`);
        }
        return 0;
      }

      if (subcommand === 'lookup-events') {
        const chapterId = requireStringFlag(parsed, '--chapter');
        const events = await runtime.workflowService.lookupChapterEvents({
          chapterId,
          status: getStringFlag(parsed, '--status'),
          query: getStringFlag(parsed, '--query'),
          limit: getOptionalIntFlag(parsed, '--limit'),
        });
        if (parsed.json) {
          writeJson(io, { events });
        } else {
          io.stdout(`Found ${events.length} chapter event(s):\n`);
          for (const ev of events) {
            io.stdout(`- [${ev.id}] ${ev.title} (${ev.status ?? 'unknown'})\n`);
          }
        }
        return 0;
      }

      if (subcommand === 'checkin') {
        const eventId = requireStringFlag(parsed, '--event');
        const attendeeId = getStringFlag(parsed, '--attendee');
        const registrationId = getStringFlag(parsed, '--registration');
        if (!attendeeId && !registrationId) {
          throw new ConfigError(
            'CONFIG_INVALID',
            'checkin requires --attendee <id> or --registration <id>.',
          );
        }
        const undo = getBoolFlag(parsed, '--undo');
        const result = await runtime.workflowService.checkInAttendee({
          eventId,
          attendeeId,
          registrationId,
          checkedIn: !undo,
        });
        if (parsed.json) {
          writeJson(io, result);
        } else {
          io.stdout(
            `Event ${result.eventId}: checkedIn=${String(result.checkedIn)}` +
              (result.checkedInCount !== undefined && result.checkedInCount !== null
                ? ` (${result.checkedInCount}/${result.registeredCount ?? '?'} checked in)`
                : '') +
              '\n',
          );
        }
        return 0;
      }

      if (subcommand === 'moderation') {
        const itemId = getStringFlag(parsed, '--item');
        const rawDecision = getStringFlag(parsed, '--decision');
        if (rawDecision && rawDecision !== 'approve' && rawDecision !== 'reject' && rawDecision !== 'flag') {
          throw new ConfigError(
            'CONFIG_INVALID',
            'Flag --decision must be one of: approve, reject, flag.',
          );
        }
        if ((itemId && !rawDecision) || (!itemId && rawDecision)) {
          throw new ConfigError(
            'CONFIG_INVALID',
            'Both --item and --decision must be provided together to resolve a moderation item.',
          );
        }
        const result = await runtime.workflowService.reviewModerationQueue({
          chapterId: getStringFlag(parsed, '--chapter'),
          status: getStringFlag(parsed, '--status'),
          itemId,
          decision: rawDecision as 'approve' | 'reject' | 'flag' | undefined,
          note: getStringFlag(parsed, '--note'),
        });
        if (parsed.json) {
          writeJson(io, result);
        } else {
          io.stdout(`Moderation queue: ${result.pendingCount} pending, ${result.items.length} item(s) returned.\n`);
          for (const item of result.items) {
            io.stdout(`- [${item.id}] ${item.title ?? item.type ?? 'item'} (${item.status})\n`);
          }
        }
        return 0;
      }

      if (subcommand === 'chapter-info') {
        const chapterId = rest[0] ?? getStringFlag(parsed, '--chapter');
        if (!chapterId) {
          throw new ConfigError(
            'CONFIG_INVALID',
            'Usage: bevy-manager mcp chapter-info <chapter> [update flags]',
          );
        }
        const title = getStringFlag(parsed, '--title');
        const description = getStringFlag(parsed, '--description');
        const city = getStringFlag(parsed, '--city');
        const state = getStringFlag(parsed, '--state');
        const country = getStringFlag(parsed, '--country');
        const timezone = getStringFlag(parsed, '--timezone');
        const website = getStringFlag(parsed, '--website');

        const hasUpdates =
          title !== undefined ||
          description !== undefined ||
          city !== undefined ||
          state !== undefined ||
          country !== undefined ||
          timezone !== undefined ||
          website !== undefined;

        const chapter = hasUpdates
          ? await runtime.workflowService.updateChapterInfo({
              chapterId,
              title,
              description,
              city,
              state,
              country,
              timezone,
              website,
            })
          : await runtime.workflowService.getChapterInfo(chapterId);

        if (parsed.json) {
          writeJson(io, chapter);
        } else {
          io.stdout(
            `Chapter [${chapter.id}] ${chapter.title}\n` +
              `Location: ${[chapter.city, chapter.state, chapter.country].filter(Boolean).join(', ') || 'N/A'}\n` +
              `Timezone: ${chapter.timezone ?? 'N/A'}\n`,
          );
        }
        return 0;
      }

      if (subcommand === 'search') {
        const query = rest[0] ?? getStringFlag(parsed, '--query');
        if (!query) {
          throw new ConfigError(
            'CONFIG_INVALID',
            'Usage: bevy-manager mcp search <query> [--chapter <id>] [--limit <n>]',
          );
        }
        const typesRaw = getStringFlag(parsed, '--types');
        const types = typesRaw
          ? typesRaw
              .split(',')
              .map((t) => t.trim())
              .filter(Boolean)
          : undefined;
        const result = await runtime.workflowService.searchCommunityContent({
          query,
          types,
          chapterId: getStringFlag(parsed, '--chapter'),
          limit: getOptionalIntFlag(parsed, '--limit'),
        });
        if (parsed.json) {
          writeJson(io, result);
        } else {
          io.stdout(`Search "${result.query}": ${result.totalCount} hit(s):\n`);
          for (const hit of result.items) {
            io.stdout(`- [${hit.type}] ${hit.title}${hit.snippet ? ` — ${hit.snippet}` : ''}\n`);
          }
        }
        return 0;
      }

      if (subcommand === 'transcripts') {
        const eventId = rest[0] ?? getStringFlag(parsed, '--event');
        if (!eventId) {
          throw new ConfigError(
            'CONFIG_INVALID',
            'Usage: bevy-manager mcp transcripts <eventId> [--summarize] [--transcript-id <id>]',
          );
        }
        const transcriptId = getStringFlag(parsed, '--transcript-id');
        const summarize = getBoolFlag(parsed, '--summarize') || transcriptId !== undefined;
        if (summarize) {
          const summary = await runtime.workflowService.summarizeEventTranscript({
            eventId,
            transcriptId,
          });
          if (parsed.json) {
            writeJson(io, summary);
          } else {
            io.stdout(
              `Transcript Summary (event ${summary.eventId}, source: ${summary.source}):\n` +
                `${summary.summary}\n`,
            );
            if (summary.keyTakeaways.length > 0) {
              io.stdout('Key Takeaways:\n');
              for (const item of summary.keyTakeaways) {
                io.stdout(`- ${item}\n`);
              }
            }
            if (summary.actionItems.length > 0) {
              io.stdout('Action Items:\n');
              for (const item of summary.actionItems) {
                io.stdout(`- ${item}\n`);
              }
            }
          }
        } else {
          const listings = await runtime.workflowService.listEventTranscripts(eventId);
          if (parsed.json) {
            writeJson(io, { eventId, transcripts: listings });
          } else {
            io.stdout(`Transcripts for event ${eventId} (${listings.length}):\n`);
            for (const item of listings) {
              io.stdout(
                `- [${item.id}] ${item.title ?? 'Transcript'} (${item.durationMinutes ?? '?'} min)\n`,
              );
            }
          }
        }
        return 0;
      }

      throw new ConfigError(
        'CONFIG_INVALID',
        `Unknown mcp subcommand "${subcommand ?? ''}". Expected: tools, draft-event, lookup-events, checkin, moderation, chapter-info, search, transcripts.`,
      );
    }

    // --- REPORT COMMANDS ---
    if (group === 'report') {
      assertCommunityUrl(config);
      const rawFormat = getStringFlag(parsed, '--format');
      const normalizedFormat = (rawFormat ?? (parsed.json ? 'json' : 'markdown')).trim().toLowerCase();
      if (
        normalizedFormat !== 'json' &&
        normalizedFormat !== 'markdown' &&
        normalizedFormat !== 'csv' &&
        normalizedFormat !== 'html'
      ) {
        throw new ReportError(
          'REPORT_FORMAT_INVALID',
          `Unsupported report format "${rawFormat ?? normalizedFormat}". Expected json, markdown, csv, or html.`,
        );
      }
      const format: ReportFormat = normalizedFormat;
      const outPath = getStringFlag(parsed, '--out');
      const includeMcp = getBoolFlag(parsed, '--include-mcp');

      if (subcommand === 'event') {
        const eventId = rest[0] ?? getStringFlag(parsed, '--event');
        if (!eventId) {
          throw new ConfigError(
            'CONFIG_INVALID',
            'Usage: bevy-manager report event <eventId> [--format json|markdown|csv|html] [--out <path>] [--include-mcp]',
          );
        }
        const oauthAccessToken = includeMcp
          ? await runtime.oauthClient.getValidAccessToken().catch(() => null)
          : null;
        const report = await buildEventReport({
          config,
          eventId,
          publicClient: runtime.publicClient,
          workflowService: includeMcp ? runtime.workflowService : undefined,
          organizerApiClient: runtime.organizerApiClient,
          oauthAccessToken,
          includeMcp,
        });
        const formatted = formatEventReport(report, format);
        if (outPath) {
          const resolvedOut = path.resolve(deps.cwd ?? process.cwd(), outPath);
          await mkdir(path.dirname(resolvedOut), { recursive: true });
          await writeFile(resolvedOut, formatted, 'utf8');
          if (parsed.json) {
            writeJson(io, { ok: true, target: 'event', eventId: report.event.id, format, outPath: resolvedOut });
          } else {
            io.stdout(`Wrote ${format} event report to ${resolvedOut}\n`);
          }
        } else {
          io.stdout(`${formatted}${formatted.endsWith('\n') ? '' : '\n'}`);
        }
        return 0;
      }

      if (subcommand === 'chapter') {
        const chapter = rest[0] ?? getStringFlag(parsed, '--chapter');
        if (!chapter) {
          throw new ConfigError(
            'CONFIG_INVALID',
            'Usage: bevy-manager report chapter <chapter> [--year <YYYY>] [--format json|markdown|csv|html] [--out <path>] [--include-mcp]',
          );
        }
        const year = getOptionalIntFlag(parsed, '--year');
        if (year !== undefined && (year < 1970 || year > 2100)) {
          throw new ConfigError(
            'CONFIG_INVALID',
            `--year must be a 4-digit year between 1970 and 2100 (received ${year}).`,
          );
        }
        const oauthAccessToken = includeMcp
          ? await runtime.oauthClient.getValidAccessToken().catch(() => null)
          : null;
        const report = await buildChapterReport({
          config,
          chapterRef: chapter,
          publicClient: runtime.publicClient,
          workflowService: includeMcp ? runtime.workflowService : undefined,
          organizerApiClient: runtime.organizerApiClient,
          oauthAccessToken,
          includeMcp,
          year,
        });
        const formatted = formatChapterReport(report, format);
        if (outPath) {
          const resolvedOut = path.resolve(deps.cwd ?? process.cwd(), outPath);
          await mkdir(path.dirname(resolvedOut), { recursive: true });
          await writeFile(resolvedOut, formatted, 'utf8');
          if (parsed.json) {
            writeJson(io, {
              ok: true,
              target: 'chapter',
              chapterRef: report.metadata.chapterRef,
              format,
              outPath: resolvedOut,
            });
          } else {
            io.stdout(`Wrote ${format} chapter report to ${resolvedOut}\n`);
          }
        } else {
          io.stdout(`${formatted}${formatted.endsWith('\n') ? '' : '\n'}`);
        }
        return 0;
      }

      throw new ConfigError(
        'CONFIG_INVALID',
        `Unknown report subcommand "${subcommand ?? ''}". Expected: event, chapter.`,
      );
    }

    // --- SERVE COMMAND ---
    if (group === 'serve') {
      const serverHandle = deps.createWebServerFn
        ? deps.createWebServerFn(config)
        : createWebServer(config, {
            fetchImpl: deps.fetchImpl,
            tokenStore: runtime.tokenStore,
            publicClient: deps.publicClient,
            oauthClient: runtime.oauthClient,
            mcpClient: deps.mcpClient,
            workflowService: deps.workflowService,
          });

      await serverHandle.start();
      const port = serverHandle.getPort();
      const displayHost =
        config.serverHost === '0.0.0.0' || config.serverHost === '::'
          ? '127.0.0.1'
          : config.serverHost.includes(':') && !config.serverHost.startsWith('[')
            ? `[${config.serverHost}]`
            : config.serverHost;
      const serverUrl = `http://${displayHost}:${port}`;
      const redirectUri = serverHandle.getEffectiveRedirectUri();

      if (parsed.json) {
        writeJson(io, {
          ok: true,
          url: serverUrl,
          host: config.serverHost,
          port,
          oauthRedirectUri: redirectUri,
        });
      } else {
        io.stdout(
          `Bevy Community Manager dashboard listening at ${serverUrl}\n` +
            `OAuth callback URI: ${redirectUri}\n`,
        );
      }

      if (deps.waitForServer === false) {
        await serverHandle.stop();
        return 0;
      }

      await new Promise<void>((resolve) => {
        const shutdown = (): void => {
          process.off('SIGINT', shutdown);
          process.off('SIGTERM', shutdown);
          void serverHandle.stop().finally(resolve);
        };
        process.on('SIGINT', shutdown);
        process.on('SIGTERM', shutdown);
      });
      return 0;
    }

    throw new ConfigError('CONFIG_INVALID', `Unknown command "${group}". Run with --help for usage.`);
  } catch (err) {
    const errInfo = formatErrorPayload(err);
    if (parsed.json) {
      writeJson(io, { error: errInfo });
    } else {
      io.stderr(`Error [${errInfo.code}]: ${errInfo.message}\n`);
    }
    return 1;
  } finally {
    if (runtime.ownsMcpClient && group === 'mcp') {
      await runtime.mcpClient.close().catch(() => undefined);
    }
    if (runtime.ownsMcpClient && group === 'report') {
      await runtime.mcpClient.close().catch(() => undefined);
    }
  }
}

function isExecutedAsMain(): boolean {
  const entry = process.argv[1];
  if (!entry) {
    return false;
  }
  try {
    return pathToFileURL(realpathSync(entry)).href === import.meta.url;
  } catch {
    return pathToFileURL(path.resolve(entry)).href === import.meta.url;
  }
}

if (isExecutedAsMain()) {
  runCli(process.argv.slice(2))
    .then((exitCode) => {
      process.exitCode = exitCode;
    })
    .catch((err) => {
      const msg = err instanceof Error ? err.message : String(err);
      process.stderr.write(`Fatal error: ${msg}\n`);
      process.exitCode = 1;
    });
}
