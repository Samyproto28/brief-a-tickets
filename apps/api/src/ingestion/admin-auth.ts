import { createHash, timingSafeEqual } from "node:crypto";

const BEARER_PREFIX = "Bearer ";
const WHITESPACE_PATTERN = /\s/;

function sha256Digest(value: string): Buffer {
  return createHash("sha256").update(value, "utf8").digest();
}

export function isAuthorizedBearer(
  authorizationHeader: string | undefined,
  expectedToken: string | undefined,
): boolean {
  if (
    typeof expectedToken !== "string" ||
    expectedToken.length === 0 ||
    WHITESPACE_PATTERN.test(expectedToken)
  ) {
    return false;
  }

  if (typeof authorizationHeader !== "string" || !authorizationHeader.startsWith(BEARER_PREFIX)) {
    return false;
  }

  const presentedToken = authorizationHeader.slice(BEARER_PREFIX.length);
  if (presentedToken.length === 0 || WHITESPACE_PATTERN.test(presentedToken)) {
    return false;
  }

  return timingSafeEqual(sha256Digest(presentedToken), sha256Digest(expectedToken));
}
