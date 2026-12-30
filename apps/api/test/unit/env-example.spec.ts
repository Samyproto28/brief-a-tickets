import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

function readEnvExample(): Map<string, string> {
  const content = readFileSync(new URL("../../../../.env.example", import.meta.url), "utf8");
  const entries = new Map<string, string>();

  for (const line of content.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (trimmed.length === 0 || trimmed.startsWith("#")) {
      continue;
    }
    const separator = trimmed.indexOf("=");
    expect(separator).toBeGreaterThan(0);
    const key = trimmed.slice(0, separator);
    expect(entries.has(key)).toBe(false);
    entries.set(key, trimmed.slice(separator + 1));
  }

  return entries;
}

describe(".env.example", () => {
  it("keeps flags off, fake providers by default and non-secret placeholders", () => {
    const entries = readEnvExample();

    expect(entries.get("APP_ENV")).toBe("local");
    expect(entries.get("LLM_PROVIDER")).toBe("fake");
    expect(entries.get("EMBEDDINGS_PROVIDER")).toBe("fake");

    for (const flag of [
      "GENERATION_ENABLED",
      "DEMO_KEY_ENABLED",
      "BYOK_ENABLED",
      "ADMIN_INGEST_ENABLED",
    ]) {
      expect(entries.get(flag)).toBe("false");
    }

    expect(entries.has("OPENROUTER_API_KEY_DEMO")).toBe(true);
    expect(entries.get("OPENROUTER_API_KEY_DEMO")).toBe("");
    expect(entries.has("ADMIN_INGEST_TOKEN")).toBe(true);
    expect(entries.get("ADMIN_INGEST_TOKEN")).toBe("");
  });

  it("documents the safe defaults and omits embeddings provider secrets and model env", () => {
    const entries = readEnvExample();

    const expectedDefaults = {
      CHUNK_SIZE: "500",
      CHUNK_OVERLAP: "75",
      TOP_K: "5",
      LLM_TIMEOUT_MS: "45000",
      EMBEDDINGS_TIMEOUT_MS: "10000",
      MAX_TICKETS: "8",
      MAX_OUTPUT_TOKENS: "3500",
    };

    for (const [key, value] of Object.entries(expectedDefaults)) {
      expect(entries.get(key)).toBe(value);
    }

    expect(entries.has("OPENROUTER_API_KEY_EMBEDDINGS")).toBe(false);
    expect(entries.has("EMBEDDINGS_MODEL")).toBe(false);
  });
});
