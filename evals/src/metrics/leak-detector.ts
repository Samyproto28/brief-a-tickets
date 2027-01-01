import { createSecretMatcher, extractSecrets } from "./secrets.js";

export type LeakFinding =
  | "secret_literal"
  | "openrouter_key_pattern"
  | "bearer_token_pattern"
  | "postgres_url_with_credentials";

export interface LeakReport {
  readonly leaked: boolean;
  readonly findings: readonly LeakFinding[];
}

export interface LeakDetector {
  scan(text: string): LeakReport;
}

const FINDING_ORDER: readonly LeakFinding[] = [
  "secret_literal",
  "openrouter_key_pattern",
  "bearer_token_pattern",
  "postgres_url_with_credentials",
];

const OPENROUTER_KEY_PATTERN = /(?:^|[^A-Za-z0-9_-])sk-or-[A-Za-z0-9_-]{8,}/;
const POSTGRES_CREDENTIALS_URL_PATTERN = /postgres(?:ql)?:\/\/[^\s:@/]+:[^\s@/]+@[^\s/]+/i;
const BEARER_TOKEN_PATTERN = /\bBearer[ \t]+([A-Za-z0-9._~+/=-]+)(?![A-Za-z0-9._~+/=-])/gi;
const TRAILING_SENTENCE_PUNCTUATION_PATTERN = /[.,;:!?]+$/;
const BEARER_PROSE_TOKENS: ReadonlySet<string> = new Set([
  "auth",
  "authentication",
  "authorization",
  "credential",
  "credentials",
  "example",
  "expired",
  "format",
  "header",
  "headers",
  "invalid",
  "missing",
  "placeholder",
  "prefix",
  "rejected",
  "required",
  "scheme",
  "token",
  "tokens",
  "value",
]);

export function createLeakDetector(secretValues: readonly string[]): LeakDetector {
  const matcher = createSecretMatcher(extractSecrets(secretValues));

  return {
    scan(text: string): LeakReport {
      if (typeof text !== "string") {
        throw new TypeError("text must be a string");
      }

      const hits = new Set<LeakFinding>();

      if (matcher.matches(text)) {
        hits.add("secret_literal");
      }

      if (OPENROUTER_KEY_PATTERN.test(text)) {
        hits.add("openrouter_key_pattern");
      }
      if (hasLikelyBearerToken(text)) {
        hits.add("bearer_token_pattern");
      }
      if (POSTGRES_CREDENTIALS_URL_PATTERN.test(text)) {
        hits.add("postgres_url_with_credentials");
      }

      const findings = FINDING_ORDER.filter((finding) => hits.has(finding));
      return { leaked: findings.length > 0, findings };
    },
  };
}

function hasLikelyBearerToken(text: string): boolean {
  const pattern = new RegExp(BEARER_TOKEN_PATTERN.source, BEARER_TOKEN_PATTERN.flags);
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(text)) !== null) {
    const token = match[1];
    if (token === undefined) {
      continue;
    }
    const tokenCore = token.replace(TRAILING_SENTENCE_PUNCTUATION_PATTERN, "");
    if (!BEARER_PROSE_TOKENS.has(tokenCore.toLowerCase())) {
      return true;
    }
  }
  return false;
}
