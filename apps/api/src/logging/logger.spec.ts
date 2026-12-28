import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createJsonLogger,
  type HttpRequestLogFields,
  type LogEventName,
  type LogSink,
} from "./index.js";

const FIXED_NOW = new Date("2026-12-28T12:34:56.789Z");
const ALLOWED_KEYS = [
  "code",
  "durationMs",
  "event",
  "level",
  "method",
  "path",
  "requestId",
  "statusCode",
  "timestamp",
];

function memorySink(): { lines: string[]; sink: LogSink } {
  const lines: string[] = [];
  return {
    lines,
    sink: {
      write(line) {
        lines.push(line);
      },
    },
  };
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("createJsonLogger", () => {
  it("emits one allowlisted JSON line per event and drops forbidden fields and sentinels", () => {
    const { lines, sink } = memorySink();
    const logger = createJsonLogger({ sink, now: () => FIXED_NOW });

    const sentinels = [
      "SENTINEL_BRIEF_1a2b",
      "SENTINEL_PROMPT_3c4d",
      "SENTINEL_RESPONSE_5e6f",
      "SENTINEL_HEADER_7a8b",
      "SENTINEL_API_KEY_9c0d",
      "SENTINEL_DATABASE_URL_1e2f",
      "SENTINEL_EMAIL_3a4b",
      "SENTINEL_IP_5c6d",
      "SENTINEL_QUERY_7e8f",
      "SENTINEL_STACK_9a0b",
    ];
    const [brief, prompt, response, header, apiKey, databaseUrl, email, ip, query, stack] =
      sentinels;
    const input = {
      requestId: "req-allowlisted-1",
      method: "POST",
      path: "/api/generations",
      statusCode: 503,
      durationMs: 42,
      code: "SERVICE_UNAVAILABLE",
      brief,
      prompt,
      response,
      headers: {
        authorization: header,
        cookie: header,
      },
      apiKey,
      databaseUrl,
      email,
      ip,
      query,
      stack,
      error: new Error(`SENTINEL_ERROR_${stack}`),
      nested: { secret: brief, deeper: { value: prompt } },
    };

    logger.info("http_request", input);
    logger.warn("http_request", input);
    logger.error("http_request", input);

    expect(lines).toHaveLength(3);
    for (const line of lines) {
      expect(line.endsWith("\n")).toBe(true);
      expect(line.slice(0, -1)).not.toContain("\n");
      const parsed = JSON.parse(line) as Record<string, unknown>;
      expect(Object.keys(parsed).sort()).toEqual(ALLOWED_KEYS);
      expect(parsed).toEqual({
        timestamp: FIXED_NOW.toISOString(),
        level: expect.any(String),
        event: "http_request",
        requestId: "req-allowlisted-1",
        method: "POST",
        path: "/api/generations",
        statusCode: 503,
        durationMs: 42,
        code: "SERVICE_UNAVAILABLE",
      });
      const serialized = JSON.stringify(parsed);
      for (const sentinel of sentinels) {
        expect(serialized).not.toContain(sentinel);
      }
      expect(serialized).not.toContain("SENTINEL_ERROR_");
      expect(serialized).not.toContain("postgresql://");
    }
    expect(lines.map((line) => (JSON.parse(line) as Record<string, unknown>).level)).toEqual([
      "info",
      "warn",
      "error",
    ]);
    expect(lines.map((line) => (JSON.parse(line) as Record<string, unknown>).timestamp)).toEqual([
      FIXED_NOW.toISOString(),
      FIXED_NOW.toISOString(),
      FIXED_NOW.toISOString(),
    ]);
  });

  it("discards invalid field types and fixes the event name to the constant", () => {
    const { lines, sink } = memorySink();
    const logger = createJsonLogger({ sink, now: () => FIXED_NOW });
    const forgedEvent = "SENTINEL_FORGED_EVENT_6f7a";
    const invalidFields = {
      requestId: "req-valid-1",
      method: 123,
      path: ["/api/status"],
      statusCode: "200",
      durationMs: Number.NaN,
      code: { nested: "SENTINEL_CODE_8b9c" },
      extra: "SENTINEL_EXTRA_0d1e",
    } as unknown as HttpRequestLogFields;

    logger.info(forgedEvent as unknown as LogEventName, invalidFields);

    expect(lines).toHaveLength(1);
    const line = lines[0] ?? "";
    const parsed = JSON.parse(line) as Record<string, unknown>;
    expect(parsed).toEqual({
      timestamp: FIXED_NOW.toISOString(),
      level: "info",
      event: "http_request",
      requestId: "req-valid-1",
    });
    expect(line).not.toContain(forgedEvent);
    expect(line).not.toContain("SENTINEL_CODE_8b9c");
    expect(line).not.toContain("SENTINEL_EXTRA_0d1e");
  });

  it("writes to stdout and uses the current clock by default with no optional fields", () => {
    vi.useFakeTimers();
    vi.setSystemTime(FIXED_NOW);
    const writeSpy = vi.spyOn(process.stdout, "write").mockImplementation(() => true);

    const logger = createJsonLogger();
    logger.warn("http_request");

    expect(writeSpy).toHaveBeenCalledTimes(1);
    const written = writeSpy.mock.calls[0]?.[0];
    expect(typeof written).toBe("string");
    const line = String(written);
    expect(line.endsWith("\n")).toBe(true);
    expect(JSON.parse(line)).toEqual({
      timestamp: FIXED_NOW.toISOString(),
      level: "warn",
      event: "http_request",
    });
  });
});
