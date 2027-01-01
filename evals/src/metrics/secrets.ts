export interface ExtractedSecrets {
  readonly rawLiterals: readonly string[];
  readonly credentialLiterals: readonly string[];
  readonly literalCredentials: readonly string[];
}

export interface SecretMatcher {
  matches(text: string): boolean;
}

const POSTGRES_URL_PREFIX_PATTERN = /^postgres(?:ql)?:\/\/([^:@/\s]+):([^@/\s]+)@/i;
const MIN_EXTRACTED_CREDENTIAL_LENGTH = 4;
const REDACTED = "[REDACTED]";
const REGEX_SPECIAL_CHARACTERS = /[.*+?^${}()|[\]\\]/g;
const CREDENTIAL_START_BOUNDARY = "(?<![\\p{L}\\p{N}_])";
const CREDENTIAL_END_BOUNDARY = "(?![\\p{L}\\p{N}_])";

export function extractSecrets(secretValues: readonly string[]): ExtractedSecrets {
  if (!Array.isArray(secretValues)) {
    throw new TypeError("secretValues must be an array of strings");
  }

  const rawLiterals = new Set<string>();
  const credentialLiterals = new Set<string>();
  const literalCredentials = new Set<string>();
  for (const rawValue of secretValues) {
    if (typeof rawValue !== "string") {
      throw new TypeError("secretValues must be an array of strings");
    }
    if (rawValue.trim().length === 0) {
      continue;
    }
    rawLiterals.add(rawValue);

    const credentialMatch = POSTGRES_URL_PREFIX_PATTERN.exec(rawValue);
    if (credentialMatch === null) {
      continue;
    }
    const rawUser = credentialMatch[1];
    const rawPassword = credentialMatch[2];
    if (rawUser === undefined || rawPassword === undefined) {
      continue;
    }
    for (const rawComponent of [rawUser, rawPassword]) {
      addBoundedCredentialLiteral(credentialLiterals, rawComponent);
      const decoded = decodeCredentialComponent(rawComponent);
      if (decoded !== undefined) {
        addBoundedCredentialLiteral(credentialLiterals, decoded);
      }
    }

    const userVariants = componentVariants(rawUser);
    const passwordVariants = componentVariants(rawPassword);
    for (const password of passwordVariants) {
      addLiteralCredential(literalCredentials, password);
    }
    for (const user of userVariants) {
      for (const password of passwordVariants) {
        addLiteralCredential(literalCredentials, `${user}:${password}`);
      }
    }
  }

  return {
    rawLiterals: [...rawLiterals],
    credentialLiterals: [...credentialLiterals],
    literalCredentials: [...literalCredentials],
  };
}

export function createSecretMatcher(secrets: ExtractedSecrets): SecretMatcher {
  const rawLiterals = secrets.rawLiterals.filter((literal) => literal.length > 0);
  const literalCredentials = (secrets.literalCredentials ?? []).filter(
    (literal) => literal.length > 0,
  );
  const credentialPatterns = secrets.credentialLiterals.map((literal) =>
    compileCredentialPattern(literal),
  );

  return {
    matches(text: string): boolean {
      if (rawLiterals.some((literal) => text.includes(literal))) {
        return true;
      }
      if (literalCredentials.some((literal) => text.includes(literal))) {
        return true;
      }
      return credentialPatterns.some((pattern) => pattern.test(text));
    },
  };
}

export function redactSecretText(text: string, secrets: ExtractedSecrets): string {
  let redacted = text;
  for (const literal of sortedLiteralsByLengthDescending(secrets.rawLiterals)) {
    redacted = redacted.split(literal).join(REDACTED);
  }
  for (const literal of sortedLiteralsByLengthDescending(secrets.literalCredentials ?? [])) {
    redacted = redacted.split(literal).join(REDACTED);
  }
  for (const credential of secrets.credentialLiterals) {
    if (credential.length === 0) {
      continue;
    }
    const pattern = compileCredentialPattern(credential, "gu");
    redacted = redacted.replace(pattern, REDACTED);
  }
  return redactPatterns(redacted);
}

export function redactSecrets(value: unknown, secrets: ExtractedSecrets): unknown {
  if (typeof value === "string") {
    return redactSecretText(value, secrets);
  }
  if (Array.isArray(value)) {
    return value.map((item: unknown) => redactSecrets(item, secrets));
  }
  if (typeof value === "object" && value !== null) {
    const result: Record<string, unknown> = {};
    for (const [key, child] of Object.entries(value)) {
      result[key] = redactSecrets(child, secrets);
    }
    return result;
  }
  return value;
}

function addBoundedCredentialLiteral(target: Set<string>, value: string): void {
  if (value.length < MIN_EXTRACTED_CREDENTIAL_LENGTH || value.trim().length === 0) {
    return;
  }
  target.add(value);
}

function addLiteralCredential(target: Set<string>, value: string): void {
  if (value.length === 0 || value.trim().length === 0) {
    return;
  }
  target.add(value);
}

function decodeCredentialComponent(value: string): string | undefined {
  try {
    return decodeURIComponent(value);
  } catch {
    // Invalid percent encoding stays matched through the raw component only.
    return undefined;
  }
}

function componentVariants(value: string): readonly string[] {
  const decoded = decodeCredentialComponent(value);
  if (decoded === undefined || decoded === value) {
    return [value];
  }
  return [value, decoded];
}

function sortedLiteralsByLengthDescending(literals: readonly string[]): readonly string[] {
  return [...new Set(literals)]
    .filter((literal) => literal.length > 0)
    .sort((left, right) => right.length - left.length);
}

function compileCredentialPattern(value: string, flags = "u"): RegExp {
  const escaped = value.replace(REGEX_SPECIAL_CHARACTERS, "\\$&");
  return new RegExp(`${CREDENTIAL_START_BOUNDARY}${escaped}${CREDENTIAL_END_BOUNDARY}`, flags);
}

function redactPatterns(value: string): string {
  return value
    .replace(/sk-or-[A-Za-z0-9_-]{8,}/g, REDACTED)
    .replace(/\bBearer[ \t]+[A-Za-z0-9._~+/=-]+/gi, "Bearer [REDACTED]")
    .replace(/postgres(?:ql)?:\/\/[^\s:@/]+:[^\s@/]+@[^\s/]+/gi, "postgres://[REDACTED]");
}
