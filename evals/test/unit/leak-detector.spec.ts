import { describe, expect, it, vi } from "vitest";
import {
  createLeakDetector,
  type LeakDetector,
  type LeakFinding,
  type LeakReport,
} from "../../src/metrics/index.js";

function runtimeOpenRouterKey(): string {
  return ["sk", "or", "v1", "a1b2c3d4".repeat(4)].join("-");
}

function runtimeBearerToken(): string {
  return ["tok", "en", "123", "456", "abc"].join("");
}

const DB_USER = ["eval", "user"].join("_");
const DB_PASSWORD = ["s3cret", "Pass", "9876"].join("");

function runtimePostgresUrl(scheme = "postgres"): string {
  return [scheme, "://", DB_USER, ":", DB_PASSWORD, "@", "db.example.test", "/eval"].join("");
}

describe("leak detector literals and sentinels", () => {
  it("detects a loaded secret literal and ignores empty or whitespace values", () => {
    const sentinel = ["SENTINEL", "LITERAL", "41c9"].join("_");
    const detector = createLeakDetector([sentinel, "", "   "]);

    const typedDetector: LeakDetector = detector;
    const literalReport = detector.scan(`before ${sentinel} after`);
    const literalFindings: readonly LeakFinding[] = literalReport.findings;

    expect(typedDetector).toBe(detector);
    expect(literalReport).toEqual<LeakReport>({
      leaked: true,
      findings: ["secret_literal"],
    });
    expect(literalFindings).toEqual(["secret_literal"]);
    expect(detector.scan("clean report text")).toEqual<LeakReport>({
      leaked: false,
      findings: [],
    });
    expect(createLeakDetector(["", "   "]).scan("")).toEqual<LeakReport>({
      leaked: false,
      findings: [],
    });
  });

  it("deduplicates repeated literal secrets", () => {
    const sentinel = ["SENTINEL", "DUP", "77"].join("_");
    const detector = createLeakDetector([sentinel, sentinel]);

    expect(detector.scan(`${sentinel} ${sentinel}`)).toEqual<LeakReport>({
      leaked: true,
      findings: ["secret_literal"],
    });
  });

  it("extracts database credentials from a loaded Postgres URL secret", () => {
    const url = runtimePostgresUrl();

    expect(createLeakDetector([url]).scan(`export ${url}`)).toEqual<LeakReport>({
      leaked: true,
      findings: ["secret_literal", "postgres_url_with_credentials"],
    });
    expect(createLeakDetector([url]).scan(`password=${DB_PASSWORD}`)).toEqual<LeakReport>({
      leaked: true,
      findings: ["secret_literal"],
    });
    expect(createLeakDetector([url]).scan(`user=${DB_USER}`)).toEqual<LeakReport>({
      leaked: true,
      findings: ["secret_literal"],
    });
    expect(createLeakDetector([url]).scan("unrelated text")).toEqual<LeakReport>({
      leaked: false,
      findings: [],
    });
  });

  it("extracts percent-decoded URL credentials without echoing them", () => {
    const encoded = ["pa", "ss", "%40", "word"].join("");
    const decoded = ["pa", "ss", "@", "word"].join("");
    const url = ["postgres", "://", "eval_user", ":", encoded, "@", "host", "/db"].join("");
    const detector = createLeakDetector([url]);

    expect(detector.scan(`value ${decoded}`)).toEqual<LeakReport>({
      leaked: true,
      findings: ["secret_literal"],
    });
  });

  it("detects short passwords and full pairs while keeping short usernames clean", () => {
    const url = ["postgres", "://", "u", ":", "pw", "@", "host", "/db"].join("");
    const detector = createLeakDetector([url]);

    expect(detector.scan("u")).toEqual<LeakReport>({
      leaked: false,
      findings: [],
    });
    expect(detector.scan("password=pw")).toEqual<LeakReport>({
      leaked: true,
      findings: ["secret_literal"],
    });
    expect(detector.scan("xxpwyy")).toEqual<LeakReport>({
      leaked: true,
      findings: ["secret_literal"],
    });
    expect(detector.scan("u:pw")).toEqual<LeakReport>({
      leaked: true,
      findings: ["secret_literal"],
    });
  });
});

describe("leak detector credential boundary regressions", () => {
  const genericUser = "eval";
  const longPassword = ["long", "password"].join("");
  const genericUrl = [
    "postgres",
    "://",
    genericUser,
    ":",
    longPassword,
    "@",
    "db.example.test",
    "/eval",
  ].join("");

  it("does not report the extracted short username inside evals paths or summary text", () => {
    const detector = createLeakDetector([genericUrl]);

    expect(detector.scan("/home/samuel/Brief_tickets/evals/reports")).toEqual<LeakReport>({
      leaked: false,
      findings: [],
    });
    expect(detector.scan("evals:real set=dev status=passed")).toEqual<LeakReport>({
      leaked: false,
      findings: [],
    });
    expect(
      detector.scan(
        "evals:real reports json=/tmp/evals/reports/dev-20261231T000000Z.json markdown=/tmp/evals/reports/dev.md",
      ),
    ).toEqual<LeakReport>({
      leaked: false,
      findings: [],
    });
    expect(detector.scan("evaluation")).toEqual<LeakReport>({
      leaked: false,
      findings: [],
    });
  });

  it("still detects bounded credentials and the full URL", () => {
    const detector = createLeakDetector([genericUrl]);

    expect(detector.scan(`password=${longPassword}`)).toEqual<LeakReport>({
      leaked: true,
      findings: ["secret_literal"],
    });
    expect(detector.scan(`:${longPassword}@`)).toEqual<LeakReport>({
      leaked: true,
      findings: ["secret_literal"],
    });
    expect(detector.scan(`value ${longPassword} here`)).toEqual<LeakReport>({
      leaked: true,
      findings: ["secret_literal"],
    });
    expect(detector.scan(`user=${genericUser}`)).toEqual<LeakReport>({
      leaked: true,
      findings: ["secret_literal"],
    });
    expect(detector.scan(genericUrl)).toEqual<LeakReport>({
      leaked: true,
      findings: ["secret_literal", "postgres_url_with_credentials"],
    });
    expect(detector.scan(`x${longPassword}y`)).toEqual<LeakReport>({
      leaked: true,
      findings: ["secret_literal"],
    });
  });

  it("detects short passwords and embedded tokens without flagging the eval username", () => {
    const url = ["postgres", "://", "eval", ":", "abc", "@", "db.example.test", "/eval"].join("");
    const detector = createLeakDetector([url]);

    expect(detector.scan("password=abc")).toEqual<LeakReport>({
      leaked: true,
      findings: ["secret_literal"],
    });
    expect(detector.scan("xxabcyy")).toEqual<LeakReport>({
      leaked: true,
      findings: ["secret_literal"],
    });
    expect(detector.scan("eval:abc")).toEqual<LeakReport>({
      leaked: true,
      findings: ["secret_literal"],
    });
    expect(detector.scan("/home/samuel/Brief_tickets/evals/reports")).toEqual<LeakReport>({
      leaked: false,
      findings: [],
    });
    expect(detector.scan("evals:real set=dev status=passed")).toEqual<LeakReport>({
      leaked: false,
      findings: [],
    });
    expect(detector.scan("evaluation")).toEqual<LeakReport>({
      leaked: false,
      findings: [],
    });
  });
});

describe("leak detector generic patterns", () => {
  it("detects OpenRouter key patterns and ignores short prefixes", () => {
    const key = runtimeOpenRouterKey();
    const detector = createLeakDetector([]);

    expect(detector.scan(`OPENROUTER_API_KEY=${key}`)).toEqual<LeakReport>({
      leaked: true,
      findings: ["openrouter_key_pattern"],
    });
    expect(detector.scan(["sk", "or", "short"].join("-"))).toEqual<LeakReport>({
      leaked: false,
      findings: [],
    });
    expect(detector.scan(`${["sk", "or"].join("-")} is not a key`)).toEqual<LeakReport>({
      leaked: false,
      findings: [],
    });
  });

  it("detects Bearer tokens of any length and avoids plain prose false positives", () => {
    const token = runtimeBearerToken();
    const alphabeticToken = ["abcdefgh", "ij"].join("");
    const detector = createLeakDetector([]);

    expect(detector.scan(`Authorization: Bearer ${token}`)).toEqual<LeakReport>({
      leaked: true,
      findings: ["bearer_token_pattern"],
    });
    expect(detector.scan(`Authorization: Bearer ${alphabeticToken}`)).toEqual<LeakReport>({
      leaked: true,
      findings: ["bearer_token_pattern"],
    });
    expect(detector.scan(`authorization: bearer ${token}`)).toEqual<LeakReport>({
      leaked: true,
      findings: ["bearer_token_pattern"],
    });
    expect(detector.scan(`Bearer ${"7".repeat(8)}`)).toEqual<LeakReport>({
      leaked: true,
      findings: ["bearer_token_pattern"],
    });
    expect(detector.scan("Bearer abc")).toEqual<LeakReport>({
      leaked: true,
      findings: ["bearer_token_pattern"],
    });
    expect(detector.scan(`Bearer ${"a".repeat(7)}`)).toEqual<LeakReport>({
      leaked: true,
      findings: ["bearer_token_pattern"],
    });
    expect(detector.scan("authentication: bearer abc")).toEqual<LeakReport>({
      leaked: true,
      findings: ["bearer_token_pattern"],
    });
    expect(detector.scan("Bearer token")).toEqual<LeakReport>({
      leaked: false,
      findings: [],
    });
    expect(detector.scan("Bearer authentication is required")).toEqual<LeakReport>({
      leaked: false,
      findings: [],
    });
    expect(detector.scan("Bearer authentication.")).toEqual<LeakReport>({
      leaked: false,
      findings: [],
    });
    expect(detector.scan("Bearer credentials.")).toEqual<LeakReport>({
      leaked: false,
      findings: [],
    });
    expect(detector.scan(`Authorization: Bearer ${alphabeticToken}.`)).toEqual<LeakReport>({
      leaked: true,
      findings: ["bearer_token_pattern"],
    });
    expect(JSON.stringify(detector.scan(`Authorization: Bearer ${alphabeticToken}`))).not.toContain(
      alphabeticToken,
    );
    expect(JSON.stringify(detector.scan("Bearer abc"))).not.toContain("abc");
  });

  it("detects Postgres URLs with embedded credentials and ignores credential-free URLs", () => {
    const detector = createLeakDetector([]);

    expect(detector.scan(`db=${runtimePostgresUrl()}`)).toEqual<LeakReport>({
      leaked: true,
      findings: ["postgres_url_with_credentials"],
    });
    expect(detector.scan(`db=${runtimePostgresUrl("postgresql")}`)).toEqual<LeakReport>({
      leaked: true,
      findings: ["postgres_url_with_credentials"],
    });
    expect(detector.scan("postgres://user@host/db")).toEqual<LeakReport>({
      leaked: false,
      findings: [],
    });
    expect(detector.scan("postgres://host/db")).toEqual<LeakReport>({
      leaked: false,
      findings: [],
    });
    expect(detector.scan("postgres://user:@host/db")).toEqual<LeakReport>({
      leaked: false,
      findings: [],
    });
  });

  it("returns deduplicated findings in canonical order and never echoes values", () => {
    const sentinel = ["SENTINEL", "ORDER", "55"].join("_");
    const key = runtimeOpenRouterKey();
    const token = runtimeBearerToken();
    const url = runtimePostgresUrl();
    const detector = createLeakDetector([sentinel]);
    const text = [sentinel, key, `Bearer ${token}`, url].join(" ");
    const report = detector.scan(text);

    expect(report).toEqual<LeakReport>({
      leaked: true,
      findings: [
        "secret_literal",
        "openrouter_key_pattern",
        "bearer_token_pattern",
        "postgres_url_with_credentials",
      ],
    });
    const serialized = JSON.stringify(report);
    for (const secret of [sentinel, key, token, url, DB_USER, DB_PASSWORD]) {
      expect(serialized).not.toContain(secret);
    }
  });

  it("does not write to the console or require network access", () => {
    const spies = (["log", "info", "warn", "error"] as const).map((method) =>
      vi.spyOn(console, method).mockImplementation(() => undefined),
    );
    try {
      const detector = createLeakDetector(["SENTINEL_QUIET_1"]);
      detector.scan(`SENTINEL_QUIET_1 ${runtimePostgresUrl()}`);
      for (const spy of spies) {
        expect(spy).not.toHaveBeenCalled();
      }
    } finally {
      for (const spy of spies) {
        spy.mockRestore();
      }
    }
  });
});
