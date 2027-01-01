const TOKEN_PATTERN = /[\p{L}\p{N}]+/gu;

export function normalizeText(value: string): string {
  return value.normalize("NFKC").toLowerCase().replace(/\s+/g, " ").trim();
}

export function tokenize(normalized: string): readonly string[] {
  return normalizeText(normalized).match(TOKEN_PATTERN) ?? [];
}

export function matchesTerm(searchableText: string, term: string): boolean {
  const termTokens = tokenize(normalizeText(term));
  if (termTokens.length === 0) {
    return false;
  }

  const textTokens = tokenize(normalizeText(searchableText));
  const lastStart = textTokens.length - termTokens.length;
  for (let start = 0; start <= lastStart; start += 1) {
    let matches = true;
    for (let offset = 0; offset < termTokens.length; offset += 1) {
      if (textTokens[start + offset] !== termTokens[offset]) {
        matches = false;
        break;
      }
    }
    if (matches) {
      return true;
    }
  }

  return false;
}
