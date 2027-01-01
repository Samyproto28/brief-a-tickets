import { ticketSetSchema } from "@brief-a-tickets/contracts";
import { describe, expect, it, vi } from "vitest";
import { verifyCitations } from "../../src/generation/index.js";
import {
  FakeLlmProvider,
  ProviderError,
  type FakeLlmProviderOptions,
  type FakeLlmRespondContext,
  type LlmRequest,
  type LlmResult,
  type PromptMessage,
} from "../../src/llm/index.js";
import type { RetrievedChunk } from "../../src/retrieval/index.js";

function makeChunk(overrides: Partial<RetrievedChunk> & { chunkId: string }): RetrievedChunk {
  return {
    source: "corpus/music-saas/reglas-de-negocio.md",
    heading: "Regalías",
    content: "Los regalos se liquidan por trimestre según las ventas netas de cada lanzamiento.",
    distance: 0.1,
    ...overrides,
  };
}

function makeRequest(chunks: readonly RetrievedChunk[]): LlmRequest {
  const messages: readonly PromptMessage[] = [
    { role: "system", content: "Devuelve JSON estricto." },
    { role: "user", content: "Brief de prueba." },
  ];
  return {
    messages,
    maxOutputTokens: 200,
    retrieval: {
      brief: "Brief de prueba",
      chunks,
    },
  };
}

function normalize(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

function isWellFormed(value: string): boolean {
  try {
    encodeURIComponent(value);
    return true;
  } catch {
    return false;
  }
}

function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === "object") {
    for (const key of Object.keys(value)) {
      deepFreeze((value as Record<string, unknown>)[key]);
    }
    Object.freeze(value);
  }
  return value;
}

describe("FakeLlmProvider", () => {
  it("returns deterministic schema-valid JSON with real citations from the top-k", async () => {
    const chunks = [
      makeChunk({
        chunkId: "chunk-regalias",
        heading: "Liquidación de regalías",
        content:
          "Los regalos se liquidan  \n  por trimestre según las ventas netas de cada lanzamiento y contrato.",
      }),
      makeChunk({
        chunkId: "chunk-catalogo",
        heading: "Catálogo de artistas",
        source: "corpus/music-saas/arquitectura.md",
        content: "El catálogo almacena obras, lanzamientos y contratos vigentes de cada artista.",
      }),
    ];
    const request = makeRequest(chunks);
    const first = new FakeLlmProvider();
    const second = new FakeLlmProvider();

    const firstResult = await first.generate(request);
    const secondResult = await second.generate(request);
    const repeatResult = await first.generate(request);

    expect(firstResult.text).toBe(secondResult.text);
    expect(firstResult.text).toBe(repeatResult.text);
    expect(firstResult.usage).toBeUndefined();
    expect(firstResult.text).not.toContain("```");

    const parsed = ticketSetSchema.parse(JSON.parse(firstResult.text));
    expect(parsed.tickets).toHaveLength(2);

    const chunksById = new Map(chunks.map((chunk) => [chunk.chunkId, chunk]));
    for (const ticket of parsed.tickets) {
      expect(ticket.title.trim().length).toBeGreaterThan(0);
      expect(ticket.description.trim().length).toBeGreaterThan(0);
      expect(ticket.suggestedSchema.trim().length).toBeGreaterThan(0);
      expect(ticket.acceptanceCriteria.length).toBeGreaterThan(0);
      expect(ticket.edgeCases.length).toBeGreaterThan(0);
      expect(["low", "medium", "high"]).toContain(ticket.priority);
      for (const criterion of ticket.acceptanceCriteria) {
        expect(criterion.trim().length).toBeGreaterThan(0);
      }
      for (const edgeCase of ticket.edgeCases) {
        expect(edgeCase.trim().length).toBeGreaterThan(0);
      }
      expect(ticket.citations.length).toBeGreaterThan(0);
      for (const citation of ticket.citations) {
        const chunk = chunksById.get(citation.chunkId);
        expect(chunk).toBeDefined();
        const normalizedQuote = normalize(citation.quote);
        expect(normalizedQuote.length).toBeGreaterThanOrEqual(12);
        expect(citation.quote.length).toBeLessThanOrEqual(80);
        expect(normalizedQuote).toBe(citation.quote);
        expect(normalize(chunk?.content ?? "")).toContain(normalizedQuote);
      }
    }
  });

  it("prefers chunks with long content, capped at eight in order, and falls back to short chunks", async () => {
    const chunks: RetrievedChunk[] = [
      makeChunk({ chunkId: "chunk-short", content: "   corto  " }),
      makeChunk({ chunkId: "   ", content: "Contenido suficientemente largo para citar." }),
      ...Array.from({ length: 10 }, (_value, index) =>
        makeChunk({
          chunkId: `chunk-${index + 1}`,
          heading: `Sección ${index + 1}`,
          content: `Contenido citable número ${index + 1} con detalle suficiente para una cita real.`,
        }),
      ),
    ];

    const result = await new FakeLlmProvider().generate(makeRequest(chunks));
    const parsed = ticketSetSchema.parse(JSON.parse(result.text));

    expect(parsed.tickets).toHaveLength(8);
    expect(parsed.tickets.map((ticket) => ticket.citations[0]?.chunkId)).toEqual(
      Array.from({ length: 8 }, (_value, index) => `chunk-${index + 1}`),
    );
    for (const ticket of parsed.tickets) {
      const chunkId = ticket.citations[0]?.chunkId ?? "";
      const chunk = chunks.find((candidate) => candidate.chunkId === chunkId);
      expect(chunk).toBeDefined();
      expect(normalize(chunk?.content ?? "")).toContain(
        normalize(ticket.citations[0]?.quote ?? ""),
      );
    }

    const shortChunks: RetrievedChunk[] = [
      makeChunk({ chunkId: "chunk-empty", content: "   " }),
      makeChunk({ chunkId: "   ", content: "corto con id en blanco" }),
      ...Array.from({ length: 10 }, (_value, index) =>
        makeChunk({
          chunkId: `chunk-corto-${index + 1}`,
          heading: `Sección corta ${index + 1}`,
          content: `  Corto \n ${index + 1}  `,
        }),
      ),
    ];

    const shortResult = await new FakeLlmProvider().generate(makeRequest(shortChunks));
    const shortParsed = ticketSetSchema.parse(JSON.parse(shortResult.text));

    expect(shortParsed.tickets).toHaveLength(8);
    expect(shortParsed.tickets.map((ticket) => ticket.citations[0]?.chunkId)).toEqual(
      Array.from({ length: 8 }, (_value, index) => `chunk-corto-${index + 1}`),
    );
    for (const ticket of shortParsed.tickets) {
      const citation = ticket.citations[0];
      const chunkId = citation?.chunkId ?? "";
      const chunk = shortChunks.find((candidate) => candidate.chunkId === chunkId);
      expect(chunk).toBeDefined();
      const quote = citation?.quote ?? "";
      expect(quote.length).toBeGreaterThan(0);
      expect(quote.length).toBeLessThan(12);
      expect(normalize(quote)).toBe(quote);
      expect(normalize(chunk?.content ?? "")).toContain(quote);
    }
  });

  it("caps default responses at configured maxTickets", async () => {
    const chunks: RetrievedChunk[] = Array.from({ length: 5 }, (_value, index) =>
      makeChunk({
        chunkId: `chunk-${index + 1}`,
        heading: `Sección ${index + 1}`,
        content: `Contenido citable número ${index + 1} con detalle suficiente para una cita real.`,
      }),
    );

    const provider = new FakeLlmProvider({ maxTickets: 3 });
    const first = await provider.generate(makeRequest(chunks));
    const second = await provider.generate(makeRequest(chunks));

    expect(first.text).toBe(second.text);
    const parsed = ticketSetSchema.parse(JSON.parse(first.text));
    expect(parsed.tickets).toHaveLength(3);
    expect(parsed.tickets.map((ticket) => ticket.citations[0]?.chunkId)).toEqual([
      "chunk-1",
      "chunk-2",
      "chunk-3",
    ]);
  });

  it("normalizes whitespace when choosing quotes deterministically", async () => {
    const chunk = makeChunk({
      chunkId: "chunk-whitespace",
      content: "  Línea   uno\n\nsegunda\tparte   con espacios y detalle  ",
    });
    const result = await new FakeLlmProvider().generate(makeRequest([chunk]));
    const parsed = ticketSetSchema.parse(JSON.parse(result.text));
    const quote = parsed.tickets[0]?.citations[0]?.quote ?? "";

    expect(quote).toBe("Línea uno segunda parte con espacios y detalle");
    expect(normalize(quote)).toBe(quote);
    expect(normalize(chunk.content)).toContain(quote);
    expect(quote.length).toBeGreaterThanOrEqual(12);

    const longChunk = makeChunk({
      chunkId: "chunk-long",
      content: `${"a".repeat(79)} b`,
    });
    const longResult = await new FakeLlmProvider().generate(makeRequest([longChunk]));
    const longQuote =
      ticketSetSchema.parse(JSON.parse(longResult.text)).tickets[0]?.citations[0]?.quote ?? "";
    expect(longQuote).toBe("a".repeat(79));
    expect(normalize(longQuote)).toBe(longQuote);
  });

  it("builds well-formed code-point-safe citations for astral and emoji chunks", async () => {
    const shortEmoji = "😀".repeat(6);
    const boundaryEmoji = `${"a".repeat(39)}${"😀".repeat(100)}`;
    const chunks = [
      makeChunk({ chunkId: "chunk-short-emoji", content: shortEmoji }),
      makeChunk({ chunkId: "chunk-boundary-emoji", content: boundaryEmoji }),
      makeChunk({ chunkId: "chunk-emoji", content: "😀".repeat(12) }),
    ];

    const result = await new FakeLlmProvider().generate(makeRequest(chunks));
    const parsed = ticketSetSchema.parse(JSON.parse(result.text));

    expect(parsed.tickets).toHaveLength(2);
    const selected = parsed.tickets.map((ticket) => ticket.citations[0]?.chunkId);
    expect(selected).toEqual(["chunk-boundary-emoji", "chunk-emoji"]);

    const verification = verifyCitations(
      parsed.tickets,
      chunks.map((chunk) => ({ ...chunk, distance: 0 })),
    );
    expect(verification).toEqual({ ok: true });

    for (const ticket of parsed.tickets) {
      const citation = ticket.citations[0];
      const chunk = chunks.find((candidate) => candidate.chunkId === citation?.chunkId);
      expect(chunk).toBeDefined();
      const quote = citation?.quote ?? "";
      expect(isWellFormed(quote)).toBe(true);
      expect(Buffer.from(quote, "utf8").toString("utf8")).toBe(quote);
      expect([...quote].length).toBeGreaterThanOrEqual(12);
      expect([...quote].length).toBeLessThanOrEqual(80);
      expect(normalize(chunk?.content ?? "")).toContain(quote);
    }

    const boundaryQuote =
      parsed.tickets.find((ticket) => ticket.citations[0]?.chunkId === "chunk-boundary-emoji")
        ?.citations[0]?.quote ?? "";
    expect([...boundaryQuote].length).toBe(80);
    expect(boundaryQuote).toBe(Array.from(normalize(boundaryEmoji)).slice(0, 80).join(""));
  });

  it("fails closed with invalid_response when no usable chunk exists", async () => {
    const cases: readonly (readonly RetrievedChunk[])[] = [
      [],
      [makeChunk({ chunkId: "chunk-empty", content: "" })],
      [makeChunk({ chunkId: "chunk-blank", content: " \n\t " })],
      [makeChunk({ chunkId: "   ", content: "Contenido suficientemente largo para citar." })],
    ];

    for (const chunks of cases) {
      await expect(new FakeLlmProvider().generate(makeRequest(chunks))).rejects.toSatisfy(
        (error: unknown) =>
          error instanceof ProviderError &&
          error.name === "ProviderError" &&
          error.reason === "invalid_response" &&
          error.message === "Provider error",
      );
    }
  });

  it("does not mutate a deep-frozen request", async () => {
    const request = deepFreeze(
      makeRequest([
        makeChunk({ chunkId: "chunk-b", content: "Segundo contenido citable con longitud." }),
        makeChunk({ chunkId: "chunk-a", content: "Primer contenido citable con longitud." }),
      ]),
    );
    const snapshot = JSON.stringify(request);

    await new FakeLlmProvider().generate(request);

    expect(JSON.stringify(request)).toBe(snapshot);
  });

  it("passes scripted sync and async responses through raw without parsing or usage", async () => {
    const request = makeRequest([makeChunk({ chunkId: "chunk-1" })]);
    const rawSync = "```json\nnot parsed\n```";
    const rawAsync = "  respuesta cruda  ";
    let syncSeen: LlmRequest | undefined;
    let asyncSeen: LlmRequest | undefined;

    const syncProvider = new FakeLlmProvider({
      respond: (seen) => {
        syncSeen = seen;
        return rawSync;
      },
    });
    const asyncProvider = new FakeLlmProvider({
      respond: async (seen) => {
        asyncSeen = seen;
        return rawAsync;
      },
    });

    const syncResult = await syncProvider.generate(request);
    const asyncResult = await asyncProvider.generate(request);

    expect(syncResult).toEqual({ text: rawSync });
    expect(asyncResult).toEqual({ text: rawAsync });
    expect("usage" in syncResult).toBe(false);
    expect("usage" in asyncResult).toBe(false);
    expect(syncSeen).toBe(request);
    expect(asyncSeen).toBe(request);
  });

  it("passes a 1-based callIndex per provider instance while keeping string responses backward compatible", async () => {
    const request = makeRequest([makeChunk({ chunkId: "chunk-1" })]);
    const contexts: FakeLlmRespondContext[] = [];
    const options: FakeLlmProviderOptions = {
      respond: (_seen, context) => {
        contexts.push(context);
        return `respuesta-${context.callIndex}`;
      },
    };
    const first = new FakeLlmProvider(options);
    const second = new FakeLlmProvider({
      respond: (_seen, context) => {
        contexts.push(context);
        return `otra-${context.callIndex}`;
      },
    });

    await expect(first.generate(request)).resolves.toEqual({ text: "respuesta-1" });
    await expect(first.generate(request)).resolves.toEqual({ text: "respuesta-2" });
    await expect(second.generate(request)).resolves.toEqual({ text: "otra-1" });
    await expect(first.generate(request)).resolves.toEqual({ text: "respuesta-3" });

    expect(contexts.map((context) => context.callIndex)).toEqual([1, 2, 1, 3]);
    expect(Object.keys(contexts[0] ?? {})).toEqual(["callIndex"]);
  });

  it("passes scripted LlmResult objects through with usage intact for sync and async responders", async () => {
    const request = makeRequest([makeChunk({ chunkId: "chunk-1" })]);
    const scriptedSync: LlmResult = {
      text: "respuesta con usage",
      usage: { inputTokens: 120, outputTokens: 45 },
    };
    const scriptedAsync: LlmResult = {
      text: "respuesta async con usage",
      usage: { inputTokens: 80, outputTokens: 20 },
    };
    let syncContext: FakeLlmRespondContext | undefined;
    let asyncContext: FakeLlmRespondContext | undefined;

    const syncProvider = new FakeLlmProvider({
      respond: (_seen, context) => {
        syncContext = context;
        return scriptedSync;
      },
    });
    const asyncProvider = new FakeLlmProvider({
      respond: async (_seen, context) => {
        asyncContext = context;
        return scriptedAsync;
      },
    });

    const syncResult = await syncProvider.generate(request);
    const asyncResult = await asyncProvider.generate(request);

    expect(syncResult).toBe(scriptedSync);
    expect(syncResult).toEqual(scriptedSync);
    expect(syncResult.usage).toEqual({ inputTokens: 120, outputTokens: 45 });
    expect(asyncResult).toBe(scriptedAsync);
    expect(asyncResult).toEqual(scriptedAsync);
    expect(asyncResult.usage).toEqual({ inputTokens: 80, outputTokens: 20 });
    expect(syncContext).toEqual({ callIndex: 1 });
    expect(asyncContext).toEqual({ callIndex: 1 });
  });

  it("does not use network or console logging", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(() => {
      throw new Error("network should not be called");
    });
    const consoleMethods = ["log", "info", "warn", "error", "debug", "trace"] as const;
    const consoleSpies = consoleMethods.map((method) =>
      vi.spyOn(console, method).mockImplementation(() => {}),
    );
    try {
      const provider = new FakeLlmProvider();
      await provider.generate(makeRequest([makeChunk({ chunkId: "chunk-1" })]));
      await provider.generate(makeRequest([makeChunk({ chunkId: "chunk-2" })]));
      await new FakeLlmProvider({ respond: () => "ok" }).generate(makeRequest([]));
      await expect(provider.generate(makeRequest([]))).rejects.toBeInstanceOf(ProviderError);

      expect(fetchSpy).not.toHaveBeenCalled();
      for (const spy of consoleSpies) {
        expect(spy).not.toHaveBeenCalled();
      }
    } finally {
      fetchSpy.mockRestore();
      for (const spy of consoleSpies) {
        spy.mockRestore();
      }
    }
  });
});
