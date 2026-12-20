import { randomUUID } from 'node:crypto';
import { chmod, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';

export interface TokenRecord {
  communityUrl: string;
  mcpEndpoint: string;
  issuer: string;
  clientId: string;
  accessToken: string;
  refreshToken?: string;
  tokenType: 'Bearer';
  scope?: string;
  expiresAt?: number;
}

export interface TokenStoreKeyInput {
  communityUrl: string;
  mcpEndpoint: string;
  oauthClientId?: string;
  oauthScopes?: string[];
}

export interface TokenStore {
  get(key: string): Promise<TokenRecord | null>;
  set(key: string, record: TokenRecord): Promise<void>;
  delete(key: string): Promise<void>;
  clear?(): Promise<void>;
}

function normalizeUrlForKey(rawUrl: string, isMcpEndpoint: boolean): string {
  const trimmed = rawUrl.trim();
  if (trimmed === '') {
    return '';
  }
  try {
    const parsed = new URL(trimmed);
    parsed.search = '';
    parsed.hash = '';
    if (isMcpEndpoint) {
      if (parsed.pathname === '/mcp/community') {
        parsed.pathname = '/mcp/community/';
      }
      return parsed.toString();
    }
    const strippedPath = parsed.pathname.replace(/\/+$/, '');
    return strippedPath === '' ? parsed.origin : `${parsed.origin}${strippedPath}`;
  } catch {
    return trimmed;
  }
}

export function buildTokenStoreKey(input: TokenStoreKeyInput): string {
  const community = normalizeUrlForKey(input.communityUrl, false);
  const endpoint = normalizeUrlForKey(input.mcpEndpoint, true);
  const clientId = input.oauthClientId?.trim() ? input.oauthClientId.trim() : 'dcr';
  const scopes = Array.from(
    new Set(
      (input.oauthScopes ?? [])
        .map((s) => s.trim())
        .filter((s) => s.length > 0),
    ),
  ).sort();

  return JSON.stringify([community, endpoint, clientId, scopes]);
}

function cloneRecord(record: TokenRecord): TokenRecord {
  return { ...record };
}

export class MemoryTokenStore implements TokenStore {
  private readonly store = new Map<string, TokenRecord>();

  async get(key: string): Promise<TokenRecord | null> {
    const record = this.store.get(key);
    return record ? cloneRecord(record) : null;
  }

  async set(key: string, record: TokenRecord): Promise<void> {
    this.store.set(key, cloneRecord(record));
  }

  async delete(key: string): Promise<void> {
    this.store.delete(key);
  }

  async clear(): Promise<void> {
    this.store.clear();
  }
}

interface StoredFileSchema {
  version: 1;
  tokens: Record<string, TokenRecord>;
}

export class FileTokenStore implements TokenStore {
  private readonly filePath: string;
  private writeQueue: Promise<void> = Promise.resolve();

  constructor(filePath: string) {
    this.filePath = path.resolve(filePath);
  }

  private async readAll(): Promise<Record<string, TokenRecord>> {
    try {
      const content = await readFile(this.filePath, 'utf8');
      const parsed: unknown = JSON.parse(content);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        return {};
      }
      const obj = parsed as Partial<StoredFileSchema> & Record<string, unknown>;
      if (obj.version === 1 && obj.tokens && typeof obj.tokens === 'object' && !Array.isArray(obj.tokens)) {
        return { ...(obj.tokens as Record<string, TokenRecord>) };
      }
      return {};
    } catch (err) {
      if (err && typeof err === 'object' && 'code' in err && err.code === 'ENOENT') {
        return {};
      }
      throw new Error(
        `Failed to read token store "${this.filePath}": ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  private async writeAll(tokens: Record<string, TokenRecord>): Promise<void> {
    const dir = path.dirname(this.filePath);
    await mkdir(dir, { recursive: true, mode: 0o700 });

    const payload: StoredFileSchema = {
      version: 1,
      tokens,
    };
    const serialized = JSON.stringify(payload, null, 2);
    const tmpPath = path.join(
      dir,
      `.${path.basename(this.filePath)}.${process.pid}.${randomUUID()}.tmp`,
    );

    try {
      await writeFile(tmpPath, serialized, { encoding: 'utf8', mode: 0o600 });
      if (process.platform !== 'win32') {
        await chmod(tmpPath, 0o600).catch(() => undefined);
      }
      await rename(tmpPath, this.filePath);
      if (process.platform !== 'win32') {
        await chmod(this.filePath, 0o600).catch(() => undefined);
      }
    } catch (err) {
      await rm(tmpPath, { force: true }).catch(() => undefined);
      throw err;
    }
  }

  private enqueue<T>(task: () => Promise<T>): Promise<T> {
    const next = this.writeQueue.then(task, task);
    this.writeQueue = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }

  async get(key: string): Promise<TokenRecord | null> {
    return this.enqueue(async () => {
      const tokens = await this.readAll();
      const record = tokens[key];
      return record ? cloneRecord(record) : null;
    });
  }

  async set(key: string, record: TokenRecord): Promise<void> {
    await this.enqueue(async () => {
      const tokens = await this.readAll();
      tokens[key] = cloneRecord(record);
      await this.writeAll(tokens);
    });
  }

  async delete(key: string): Promise<void> {
    await this.enqueue(async () => {
      const tokens = await this.readAll();
      if (key in tokens) {
        delete tokens[key];
        await this.writeAll(tokens);
      }
    });
  }

  async clear(): Promise<void> {
    await this.enqueue(async () => {
      await this.writeAll({});
    });
  }
}
