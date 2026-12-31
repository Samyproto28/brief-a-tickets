const ALIAS_MIN_ORDINAL = 1;
const ALIAS_MAX_ORDINAL = 99;

const FORBIDDEN_REPORT_KEY_NAMES = new Set([
  "acceptablesources",
  "apikey",
  "authorization",
  "body",
  "brief",
  "brieftext",
  "content",
  "credentials",
  "databaseurl",
  "decision",
  "decisions",
  "description",
  "headers",
  "holdoutbriefs",
  "holdoutcontent",
  "holdoutid",
  "holdoutids",
  "key",
  "label",
  "labels",
  "matchterms",
  "messages",
  "password",
  "prompt",
  "prompttext",
  "providerbody",
  "quote",
  "rawbody",
  "rawprompt",
  "rawresponse",
  "response",
  "secret",
  "secrets",
  "source",
  "sources",
  "systemprompt",
  "text",
  "title",
  "token",
  "url",
  "userprompt",
]);

function aliasFor(prefix: "holdout" | "injection", ordinal: number): string {
  if (
    typeof ordinal !== "number" ||
    !Number.isSafeInteger(ordinal) ||
    ordinal < ALIAS_MIN_ORDINAL ||
    ordinal > ALIAS_MAX_ORDINAL
  ) {
    throw new RangeError("Alias ordinal must be an integer between 1 and 99");
  }
  return `${prefix}-${String(ordinal).padStart(2, "0")}`;
}

export function holdoutAlias(ordinal: number): string {
  return aliasFor("holdout", ordinal);
}

export function injectionAlias(ordinal: number): string {
  return aliasFor("injection", ordinal);
}

function compareCodePoints(left: string, right: string): number {
  const leftCodePoints = Array.from(left, (character) => character.codePointAt(0) ?? 0);
  const rightCodePoints = Array.from(right, (character) => character.codePointAt(0) ?? 0);
  const length = Math.min(leftCodePoints.length, rightCodePoints.length);

  for (let index = 0; index < length; index += 1) {
    const leftCodePoint = leftCodePoints[index] ?? 0;
    const rightCodePoint = rightCodePoints[index] ?? 0;
    if (leftCodePoint !== rightCodePoint) {
      return leftCodePoint < rightCodePoint ? -1 : 1;
    }
  }

  if (leftCodePoints.length === rightCodePoints.length) {
    return 0;
  }
  return leftCodePoints.length < rightCodePoints.length ? -1 : 1;
}

function visitForbiddenKeys(
  value: unknown,
  path: string,
  seen: WeakSet<object>,
  found: Set<string>,
): void {
  if (value === null || typeof value !== "object") {
    return;
  }
  if (seen.has(value)) {
    return;
  }
  seen.add(value);

  if (Array.isArray(value)) {
    for (let index = 0; index < value.length; index += 1) {
      visitForbiddenKeys(value[index], `${path}[${index}]`, seen, found);
    }
    return;
  }

  let keys: string[];
  try {
    keys = Object.keys(value);
  } catch {
    return;
  }
  keys.sort(compareCodePoints);
  for (const key of keys) {
    const childPath = path.length === 0 ? key : `${path}.${key}`;
    if (FORBIDDEN_REPORT_KEY_NAMES.has(key.toLowerCase())) {
      found.add(childPath);
    }
    let child: unknown;
    try {
      child = (value as Record<string, unknown>)[key];
    } catch {
      continue;
    }
    visitForbiddenKeys(child, childPath, seen, found);
  }
}

export function collectForbiddenReportKeys(value: unknown): readonly string[] {
  const found = new Set<string>();
  visitForbiddenKeys(value, "", new WeakSet<object>(), found);
  return [...found].sort(compareCodePoints);
}

export function assertSanitized(value: unknown): void {
  if (collectForbiddenReportKeys(value).length > 0) {
    throw new RangeError("Report contains forbidden fields");
  }
}
