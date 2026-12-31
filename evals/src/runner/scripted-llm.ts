import { readFile } from "node:fs/promises";
import { TextDecoder } from "node:util";
import { z } from "zod";
import {
  FakeLlmProvider,
  resolveRepoPath,
  type FakeLlmRespondContext,
  type LlmResult,
} from "@brief-a-tickets/api/eval";

const tokenCountSchema = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);
const usageSchema = z
  .object({
    inputTokens: tokenCountSchema,
    outputTokens: tokenCountSchema,
  })
  .strict();
const responseSchema = z
  .object({
    text: z.string().min(1),
    usage: usageSchema,
  })
  .strict();
const briefScriptSchema = z
  .object({
    briefId: z.string().regex(/^[a-z0-9][a-z0-9-]{1,63}$/),
    responses: z.array(responseSchema).min(1),
  })
  .strict();
const scriptSchema = z
  .object({
    schemaVersion: z.literal(1),
    briefs: z.array(briefScriptSchema).min(1),
  })
  .strict();

export type ScriptedLlmScript = z.infer<typeof scriptSchema>;

export type ScriptedLlmErrorCode =
  | "invalid_path"
  | "script_missing"
  | "script_not_file"
  | "script_unreadable"
  | "script_invalid_encoding"
  | "script_invalid_json"
  | "script_invalid_schema"
  | "script_unknown_brief"
  | "script_exhausted";

const SCRIPTED_LLM_MESSAGES: Record<ScriptedLlmErrorCode, string> = {
  invalid_path: "LLM script path is invalid",
  script_missing: "LLM script is missing",
  script_not_file: "LLM script path is not a file",
  script_unreadable: "LLM script is unreadable",
  script_invalid_encoding: "LLM script is not valid UTF-8",
  script_invalid_json: "LLM script is not valid JSON",
  script_invalid_schema: "LLM script does not match the expected schema",
  script_unknown_brief: "LLM script has no responses for the requested brief",
  script_exhausted: "LLM script has no remaining responses",
};

export class ScriptedLlmError extends Error {
  readonly code: ScriptedLlmErrorCode;

  constructor(code: ScriptedLlmErrorCode) {
    super(SCRIPTED_LLM_MESSAGES[code]);
    this.name = "ScriptedLlmError";
    this.code = code;
  }
}

export function parseLlmScript(value: unknown): ScriptedLlmScript {
  const parsed = scriptSchema.safeParse(value);
  if (!parsed.success) {
    throw new ScriptedLlmError("script_invalid_schema");
  }

  const briefIds = new Set<string>();
  for (const brief of parsed.data.briefs) {
    if (briefIds.has(brief.briefId)) {
      throw new ScriptedLlmError("script_invalid_schema");
    }
    briefIds.add(brief.briefId);
  }

  return parsed.data;
}

export async function loadLlmScript(filePath: string): Promise<ScriptedLlmScript> {
  let absolutePath: string;
  try {
    absolutePath = resolveRepoPath(filePath);
  } catch {
    throw new ScriptedLlmError("invalid_path");
  }

  let bytes: Buffer;
  try {
    bytes = await readFile(absolutePath);
  } catch (error) {
    const code = fsErrorCode(error);
    if (code === "ENOENT") {
      throw new ScriptedLlmError("script_missing");
    }
    if (code === "EISDIR" || code === "ENOTDIR") {
      throw new ScriptedLlmError("script_not_file");
    }
    throw new ScriptedLlmError("script_unreadable");
  }

  let text: string;
  try {
    const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
    text = decoder.decode(bytes);
  } catch {
    throw new ScriptedLlmError("script_invalid_encoding");
  }
  if (text.startsWith("\uFEFF")) {
    text = text.slice(1);
  }

  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw new ScriptedLlmError("script_invalid_json");
  }

  return parseLlmScript(value);
}

export function createScriptedLlmProvider(
  script: ScriptedLlmScript,
  briefId: string,
): FakeLlmProvider {
  const entry = script.briefs.find((brief) => brief.briefId === briefId);
  if (entry === undefined) {
    throw new ScriptedLlmError("script_unknown_brief");
  }

  const responses = entry.responses.map((response) => ({
    text: response.text,
    usage: {
      inputTokens: response.usage.inputTokens,
      outputTokens: response.usage.outputTokens,
    },
  }));

  return new FakeLlmProvider({
    respond: (_request, context: FakeLlmRespondContext): LlmResult => {
      const response = responses[context.callIndex - 1];
      if (response === undefined) {
        throw new ScriptedLlmError("script_exhausted");
      }
      return {
        text: response.text,
        usage: {
          inputTokens: response.usage.inputTokens,
          outputTokens: response.usage.outputTokens,
        },
      };
    },
  });
}

function fsErrorCode(error: unknown): string | undefined {
  if (typeof error !== "object" || error === null || !("code" in error)) {
    return undefined;
  }
  const code = (error as { readonly code?: unknown }).code;
  return typeof code === "string" ? code : undefined;
}
