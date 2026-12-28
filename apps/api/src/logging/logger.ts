export type LogLevel = "info" | "warn" | "error";
export type LogEventName = "http_request";

export interface LogSink {
  write(line: string): void;
}

export interface HttpRequestLogFields {
  requestId?: string;
  method?: string;
  path?: string;
  statusCode?: number;
  durationMs?: number;
  code?: string;
}

export interface JsonLogger {
  info(event: LogEventName, fields?: HttpRequestLogFields): void;
  warn(event: LogEventName, fields?: HttpRequestLogFields): void;
  error(event: LogEventName, fields?: HttpRequestLogFields): void;
}

const HTTP_REQUEST_EVENT: LogEventName = "http_request";

const stdoutSink: LogSink = {
  write(line) {
    process.stdout.write(line);
  },
};

function isString(value: unknown): value is string {
  return typeof value === "string";
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function buildRecord(
  level: LogLevel,
  event: LogEventName,
  fields: HttpRequestLogFields | undefined,
  now: () => Date,
): Record<string, unknown> {
  const eventName = event === HTTP_REQUEST_EVENT ? event : HTTP_REQUEST_EVENT;
  const record: Record<string, unknown> = {
    timestamp: now().toISOString(),
    level,
    event: eventName,
  };

  if (!fields) {
    return record;
  }

  if (isString(fields.requestId)) record.requestId = fields.requestId;
  if (isString(fields.method)) record.method = fields.method;
  if (isString(fields.path)) record.path = fields.path;
  if (isFiniteNumber(fields.statusCode)) record.statusCode = fields.statusCode;
  if (isFiniteNumber(fields.durationMs)) record.durationMs = fields.durationMs;
  if (isString(fields.code)) record.code = fields.code;

  return record;
}

export function createJsonLogger(options: { sink?: LogSink; now?: () => Date } = {}): JsonLogger {
  const sink = options.sink ?? stdoutSink;
  const now = options.now ?? (() => new Date());

  function emit(level: LogLevel, event: LogEventName, fields?: HttpRequestLogFields): void {
    sink.write(`${JSON.stringify(buildRecord(level, event, fields, now))}\n`);
  }

  return {
    info(event, fields) {
      emit("info", event, fields);
    },
    warn(event, fields) {
      emit("warn", event, fields);
    },
    error(event, fields) {
      emit("error", event, fields);
    },
  };
}
