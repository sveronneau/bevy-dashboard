export interface BevyManagerErrorOptions {
  statusCode?: number;
  retryable?: boolean;
  details?: Record<string, unknown>;
  cause?: unknown;
}

export class BevyManagerError extends Error {
  readonly code: string;
  readonly statusCode?: number;
  readonly retryable: boolean;
  readonly details?: Record<string, unknown>;

  constructor(code: string, message: string, options: BevyManagerErrorOptions = {}) {
    super(message, options.cause !== undefined ? { cause: options.cause } : undefined);
    this.name = new.target.name;
    this.code = code;
    this.statusCode = options.statusCode;
    this.retryable = options.retryable ?? false;
    this.details = options.details;
  }
}

export type ConfigErrorCode = 'CONFIG_INVALID' | 'CONFIG_MISSING_URL';

export class ConfigError extends BevyManagerError {
  declare readonly code: ConfigErrorCode;

  constructor(code: ConfigErrorCode, message: string, options: BevyManagerErrorOptions = {}) {
    super(code, message, options);
  }
}

export type PublicApiErrorCode =
  | 'PUBLIC_API_HTTP_ERROR'
  | 'PUBLIC_API_PARSE_ERROR'
  | 'PUBLIC_API_METHOD_FORBIDDEN'
  | 'PUBLIC_API_PAGINATION_LOOP'
  | 'PUBLIC_API_CROSS_ORIGIN_NEXT';

export class PublicApiError extends BevyManagerError {
  declare readonly code: PublicApiErrorCode;

  constructor(code: PublicApiErrorCode, message: string, options: BevyManagerErrorOptions = {}) {
    super(code, message, options);
  }
}

export type McpAuthErrorCode =
  | 'AUTH_REQUIRED'
  | 'AUTH_DENIED'
  | 'AUTH_STATE_MISMATCH'
  | 'AUTH_DISCOVERY_FAILED'
  | 'TOKEN_EXPIRED'
  | 'INSUFFICIENT_SCOPE';

export class McpAuthError extends BevyManagerError {
  declare readonly code: McpAuthErrorCode;

  constructor(code: McpAuthErrorCode, message: string, options: BevyManagerErrorOptions = {}) {
    super(code, message, options);
  }
}

export type McpTransportErrorCode =
  | 'MCP_HTTP_ERROR'
  | 'MCP_PROTOCOL_ERROR'
  | 'MCP_TOOL_NOT_FOUND'
  | 'MCP_TOOL_DENIED'
  | 'MCP_TOOL_FAILED'
  | 'MCP_SESSION_INVALID';

export class McpTransportError extends BevyManagerError {
  declare readonly code: McpTransportErrorCode;

  constructor(code: McpTransportErrorCode, message: string, options: BevyManagerErrorOptions = {}) {
    super(code, message, options);
  }
}

export type ReportErrorCode = 'REPORT_DATA_UNAVAILABLE' | 'REPORT_FORMAT_INVALID';

export class ReportError extends BevyManagerError {
  declare readonly code: ReportErrorCode;

  constructor(code: ReportErrorCode, message: string, options: BevyManagerErrorOptions = {}) {
    super(code, message, options);
  }
}
