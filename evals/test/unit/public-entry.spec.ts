import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  FakeEmbeddingsProvider,
  FakeLlmProvider,
  GENERATION_DEFAULTS,
  GenerationPipeline,
  repoRootPath,
  verifyCitations,
  type GenerationObserver,
  type LlmProvider,
  type RetrievedChunk,
} from "@brief-a-tickets/api/eval";
import { generationRequestSchema, type Ticket } from "@brief-a-tickets/contracts";
import { describe, expect, expectTypeOf, it } from "vitest";

const REPO_ROOT = path.resolve(fileURLToPath(new URL("../../../", import.meta.url)));

describe("evals public entry imports", () => {
  it("loads the API evaluation surface through its declared public entry", () => {
    expect(typeof GenerationPipeline).toBe("function");
    expect(typeof FakeLlmProvider).toBe("function");
    expect(typeof FakeEmbeddingsProvider).toBe("function");
    expect(GENERATION_DEFAULTS).toMatchObject({ chunkSize: 500, topK: 5, maxTickets: 8 });
    expect(repoRootPath()).toBe(REPO_ROOT);
    expectTypeOf<LlmProvider>().toHaveProperty("generate");
    expectTypeOf<GenerationObserver>().toHaveProperty("observeAttempt");
    expectTypeOf<RetrievedChunk>().toHaveProperty("content");
  });

  it("uses the real citation verifier and contracts public entry from evals", () => {
    const ticket: Ticket = {
      title: "Ticket de prueba",
      description: "Descripción de prueba",
      acceptanceCriteria: ["Criterio de aceptación"],
      edgeCases: ["Caso borde"],
      priority: "medium",
      suggestedSchema: "Esquema sugerido",
      citations: [{ chunkId: "chunk-1", quote: "fragmento textual real" }],
    };

    expect(
      verifyCitations(
        [ticket],
        [{ chunkId: "chunk-1", content: "Contenido con fragmento textual real del corpus." }],
      ),
    ).toEqual({ ok: true });

    const brief = "Brief sintético con longitud suficiente para el contrato.";
    expect(generationRequestSchema.parse({ brief })).toEqual({ brief });
  });
});
