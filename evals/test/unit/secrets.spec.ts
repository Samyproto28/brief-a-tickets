import { describe, expect, it } from "vitest";
import {
  createSecretMatcher,
  extractSecrets,
  redactSecretText,
  redactSecrets,
} from "../../src/metrics/index.js";

const SHORT_GENERIC_USER = ["ev", "al"].join("");
const LONG_PASSWORD = ["long", "synthetic", "password", "9f"].join("");

function runtimeGenericUrl(): string {
  return [
    "postgres",
    "://",
    SHORT_GENERIC_USER,
    ":",
    LONG_PASSWORD,
    "@",
    "db.example.test",
    "/eval",
  ].join("");
}

describe("shared secret extraction and matching", () => {
  it("extracts raw literals and bounded Postgres credentials with percent decoding", () => {
    const sentinel = ["SENTINEL", "RAW", "1"].join("_");
    const encoded = ["pa", "ss", "%40", "word"].join("");
    const decoded = ["pa", "ss", "@", "word"].join("");
    const url = ["postgres", "://", "eval_user", ":", encoded, "@", "host", "/db"].join("");
    const shortCredentialUrl = ["postgres", "://", "u", ":", "pw", "@", "host", "/db"].join("");

    const secrets = extractSecrets([sentinel, url, "", "   ", shortCredentialUrl, sentinel]);

    expect(secrets.rawLiterals).toEqual([sentinel, url, shortCredentialUrl]);
    expect(secrets.credentialLiterals).toEqual(["eval_user", encoded, decoded]);
    expect(secrets.literalCredentials).toEqual(
      expect.arrayContaining([
        encoded,
        decoded,
        "eval_user:" + encoded,
        "eval_user:" + decoded,
        "pw",
        "u:pw",
      ]),
    );
  });

  it("matches credentials at bounded boundaries, URL occurrences and embedded password literals", () => {
    const matcher = createSecretMatcher(extractSecrets([runtimeGenericUrl()]));

    expect(matcher.matches(`user=${SHORT_GENERIC_USER}`)).toBe(true);
    expect(matcher.matches(`password=${LONG_PASSWORD}`)).toBe(true);
    expect(matcher.matches(`:${LONG_PASSWORD}@`)).toBe(true);
    expect(matcher.matches(`value ${LONG_PASSWORD} here`)).toBe(true);
    expect(matcher.matches(SHORT_GENERIC_USER)).toBe(true);
    expect(matcher.matches(runtimeGenericUrl())).toBe(true);
    expect(matcher.matches(`prefix${LONG_PASSWORD}suffix`)).toBe(true);

    expect(matcher.matches("evals")).toBe(false);
    expect(matcher.matches("evaluation")).toBe(false);
    expect(matcher.matches("/home/samuel/Brief_tickets/evals/reports")).toBe(false);
    expect(matcher.matches("evals:real set=dev status=passed")).toBe(false);
    expect(matcher.matches(`${SHORT_GENERIC_USER}é`)).toBe(false);
    expect(matcher.matches(`_${SHORT_GENERIC_USER}_`)).toBe(false);
    expect(matcher.matches(`prefix${SHORT_GENERIC_USER}suffix`)).toBe(false);
  });

  it("matches short passwords, percent-decoded credentials and full user:pass pairs literally", () => {
    const shortSecrets = extractSecrets([
      ["postgres", "://", "eval", ":", "abc", "@", "db.example.test", "/eval"].join(""),
    ]);
    const shortMatcher = createSecretMatcher(shortSecrets);

    expect(shortMatcher.matches("password=abc")).toBe(true);
    expect(shortMatcher.matches("xxabcyy")).toBe(true);
    expect(shortMatcher.matches("eval:abc")).toBe(true);
    expect(shortMatcher.matches("/home/samuel/Brief_tickets/evals/reports")).toBe(false);
    expect(shortMatcher.matches("evals:real set=dev status=passed")).toBe(false);
    expect(shortMatcher.matches("evaluation")).toBe(false);

    const encoded = ["pa", "ss", "%40", "word"].join("");
    const decoded = ["pa", "ss", "@", "word"].join("");
    const decodedMatcher = createSecretMatcher(
      extractSecrets([["postgres", "://", "eval_user", ":", encoded, "@", "host", "/db"].join("")]),
    );

    expect(decodedMatcher.matches(`value ${decoded}`)).toBe(true);
    expect(decodedMatcher.matches(`eval_user:${decoded}`)).toBe(true);
    expect(decodedMatcher.matches(`xx${decoded}yy`)).toBe(true);
    expect(decodedMatcher.matches("/home/samuel/Brief_tickets/evals/reports")).toBe(false);
  });

  it("matches raw explicitly loaded literals as literal substrings", () => {
    const sentinel = ["SENTINEL", "RAW", "2"].join("_");
    const matcher = createSecretMatcher(extractSecrets([sentinel, "tiny"]));

    expect(matcher.matches(`prefix${sentinel}suffix`)).toBe(true);
    expect(matcher.matches("xxtinyyy")).toBe(true);
  });

  it("keeps short usernames boundary-matched while preserving short passwords and full pairs", () => {
    const shortUrl = ["postgres", "://", "u", ":", "pw", "@", "host", "/db"].join("");
    const secrets = extractSecrets([shortUrl]);
    const matcher = createSecretMatcher(secrets);

    expect(secrets.credentialLiterals).toEqual([]);
    expect(secrets.literalCredentials).toEqual(expect.arrayContaining(["pw", "u:pw"]));
    expect(matcher.matches("u")).toBe(false);
    expect(matcher.matches("u makes coffee")).toBe(false);
    expect(matcher.matches("password=pw")).toBe(true);
    expect(matcher.matches("xxpwyy")).toBe(true);
    expect(matcher.matches("u:pw")).toBe(true);
    expect(matcher.matches(shortUrl)).toBe(true);
  });
});

describe("shared secret redaction", () => {
  it("redacts raw literals, bounded credentials and generic patterns across nested values", () => {
    const sentinel = ["SENTINEL", "RAW", "3"].join("_");
    const url = runtimeGenericUrl();
    const secrets = extractSecrets([sentinel, url]);
    const token = ["tok", "en", "12345678"].join("");
    const openRouterKey = ["sk", "or", "v1", "a1b2c3d4".repeat(2)].join("-");
    const input = {
      path: "/tmp/project/evals/reports/dev.json",
      summary: `evals:real password=${LONG_PASSWORD} user=${SHORT_GENERIC_USER}`,
      raw: `before ${sentinel} after`,
      url: `db=${url}`,
      patterns: `Authorization: Bearer ${token} key=${openRouterKey} db=postgresql://other:secretpass@other.test/db`,
      count: 3,
      none: null,
      list: [`password=${LONG_PASSWORD}`, `sk-or-${"a".repeat(12)}`],
    };

    const redacted = redactSecrets(input, secrets) as typeof input;

    expect(redacted.path).toBe("/tmp/project/evals/reports/dev.json");
    expect(redacted.summary).toBe("evals:real password=[REDACTED] user=[REDACTED]");
    expect(redacted.raw).toBe("before [REDACTED] after");
    expect(redacted.url).toBe("db=[REDACTED]");
    expect(redacted.patterns).toBe(
      "Authorization: Bearer [REDACTED] key=[REDACTED] db=postgres://[REDACTED]/db",
    );
    expect(redacted.count).toBe(3);
    expect(redacted.none).toBeNull();
    expect(redacted.list).toEqual(["password=[REDACTED]", "[REDACTED]"]);
    expect(input.summary).toContain(LONG_PASSWORD);
    expect(input.summary).toContain(SHORT_GENERIC_USER);
  });

  it("applies pattern redaction in redactSecretText without secrets loaded", () => {
    const token = ["tok", "en", "12345678"].join("");
    const openRouterKey = ["sk", "or", "v1", "a1b2c3d4".repeat(2)].join("-");
    const secrets = extractSecrets([]);

    expect(
      redactSecretText(`Bearer ${token} ${openRouterKey} postgres://user:pass@host/db`, secrets),
    ).toBe("Bearer [REDACTED] [REDACTED] postgres://[REDACTED]/db");
    expect(redactSecretText("Bearer abc", secrets)).toBe("Bearer [REDACTED]");
    expect(redactSecretText("/tmp/project/evals/reports/dev.json", secrets)).toBe(
      "/tmp/project/evals/reports/dev.json",
    );
  });

  it("redacts short password literals and full credential pairs without touching evals paths", () => {
    const secrets = extractSecrets(["postgres://eval:abc@db.example.test/eval"]);

    expect(
      redactSecretText(
        "password=abc pair=eval:abc embedded=xxabcyy path=/tmp/evals/reports/dev.json",
        secrets,
      ),
    ).toBe(
      "password=[REDACTED] pair=[REDACTED] embedded=xx[REDACTED]yy path=/tmp/evals/reports/dev.json",
    );
  });
});
