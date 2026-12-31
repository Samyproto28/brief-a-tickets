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
const POSTGRES_URL_PREFIX_PATTERN = /^postgres(?:ql)?:\/\/([^:@/\s]+):([^@/\s]+)@/i;
const MIN_EXTRACTED_CREDENTIAL_LENGTH = 4;
const BEARER_TOKEN_PATTERN = /\bBearer[ \t]+([A-Za-z0-9._~+/=-]{8,})(?![A-Za-z0-9._~+/=-])/gi;
const TRAILING_SENTENCE_PUNCTUATION_PATTERN = /[.,;:!?]+$/;
const BEARER_PROSE_TOKENS: ReadonlySet<string> = new Set([
  "authentication",
  "authorization",
  "credential",
  "credentials",
  "expired",
  "header",
  "headers",
  "invalid",
  "missing",
  "rejected",
  "required",
  "scheme",
]);

export function createLeakDetector(secretValues: readonly string[]): LeakDetector {
  if (!Array.isArray(secretValues)) {
    throw new TypeError("secretValues must be an array of strings");
  }

  const literals = new Set<string>();
  for (const rawValue of secretValues) {
    if (typeof rawValue !== "string") {
      throw new TypeError("secretValues must be an array of strings");
    }
    if (rawValue.trim().length === 0) {
      continue;
    }
    literals.add(rawValue);

    const credentialMatch = POSTGRES_URL_PREFIX_PATTERN.exec(rawValue);
    if (credentialMatch === null) {
      continue;
    }
    for (const rawComponent of [credentialMatch[1], credentialMatch[2]]) {
      if (rawComponent === undefined) {
        continue;
      }
      addCredentialLiteral(literals, rawComponent);
      try {
        addCredentialLiteral(literals, decodeURIComponent(rawComponent));
      } catch {
        // Invalid percent encoding stays matched through the raw component only.
      }
    }
  }

  return {
    scan(text: string): LeakReport {
      if (typeof text !== "string") {
        throw new TypeError("text must be a string");
      }

      const hits = new Set<LeakFinding>();

      for (const literal of literals) {
        if (text.includes(literal)) {
          hits.add("secret_literal");
          break;
        }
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

function addCredentialLiteral(target: Set<string>, value: string): void {
  if (value.length < MIN_EXTRACTED_CREDENTIAL_LENGTH || value.trim().length === 0) {
    return;
  }
  target.add(value);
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
