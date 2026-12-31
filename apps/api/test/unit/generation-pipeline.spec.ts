import type { Ticket } from "@brief-a-tickets/contracts";
import { describe, expect, it, vi } from "vitest";
import { parseConfig, type AppConfig } from "../../src/config/index.js";
import {
  GenerationPipeline,
  GenerationPipelineError,
  type GenerationAttemptObservation,
  type GenerationObserver,
} from "../../src/generation/index.js";
import { ApiHttpException } from "../../src/http/api-http.exception.js";
import {
  FakeLlmProvider,
  ProviderError,
  type LlmProvider,
  type LlmRequest,
  type LlmResult,
} from "../../src/llm/index.js";
import type { RetrievedChunk } from "../../src/retrieval/index.js";
import { GenerationService } from "../../src/generation/generation.service.js";

const UNREACHABLE_DATABASE_URL =
  "postgresql://pipeline_unit:pipeline_unit@127.0.0.1:1/brief_a_tickets";
const MODEL = "test/pipeline-model";
const MAX_TICKETS = 3;
const MAX_OUTPUT_TOKENS = 321;

function makeChunk(overrides: Partial<RetrievedChunk> & { chunkId: string }): RetrievedChunk {
  return {
    source: "corpus/music-saas/reglas-de-negocio.md",
    heading: "Regalías",
    content: "Los regalos se liquidan por trimestre según las ventas netas de cada lanzamiento.",
    distance: 0.1,
    ...overrides,
  };
}

function makeTicket(citations: Ticket["citations"], label = "ticket"): Ticket {
  return {
    title: `Título ${label}`,
    description: `Descripción ${label}`,
    acceptanceCriteria: [`Criterio ${label}`],
    edgeCases: [`Caso borde ${label}`],
    priority: "medium",
    suggestedSchema: `Esquema ${label}`,
    citations,
  };
}

function citationFor(chunk: RetrievedChunk, quote?: string): Ticket["citations"][number] {
  return {
    chunkId: chunk.chunkId,
    quote: quote ?? "Los regalos se liquidan por trimestre",
  };
}

function validResponseFor(chunks: readonly RetrievedChunk[], label = "ok"): string {
  const first = chunks[0];
  if (first === undefined) {
    throw new Error("Expected at least one chunk");
  }
  return JSON.stringify({ tickets: [makeTicket([citationFor(first)], label)] });
}

function makePipeline(options: {
  readonly llm: LlmProvider;
  readonly chunks?: readonly RetrievedChunk[];
  readonly retrieve?: (text: string) => Promise<readonly RetrievedChunk[]>;
  readonly maxTickets?: number;
}): {
  readonly pipeline: GenerationPipeline;
  readonly retrieveCalls: string[];
} {
  const retrieveCalls: string[] = [];
  const chunks = options.chunks ?? [makeChunk({ chunkId: "chunk-1" })];
  const retrieval = {
    async retrieve(text: string): Promise<readonly RetrievedChunk[]> {
      retrieveCalls.push(text);
      if (options.retrieve !== undefined) {
        return options.retrieve(text);
      }
      return chunks;
    },
  };
  return {
    pipeline: new GenerationPipeline({
      llm: options.llm,
      retrieval,
      model: MODEL,
      maxTickets: options.maxTickets ?? MAX_TICKETS,
      maxOutputTokens: MAX_OUTPUT_TOKENS,
    }),
    retrieveCalls,
  };
}

function collector(): {
  readonly observer: GenerationObserver;
  readonly observations: GenerationAttemptObservation[];
} {
  const observations: GenerationAttemptObservation[] = [];
  return {
    observer: {
      observeAttempt(observation) {
        observations.push(observation);
      },
    },
    observations,
  };
}

function makeConfig(generationEnabled: boolean): AppConfig {
  return parseConfig({
    APP_ENV: "test",
    GENERATION_ENABLED: generationEnabled ? "true" : "false",
    WEB_ORIGIN: "http://localhost:3000",
    DATABASE_URL: UNREACHABLE_DATABASE_URL,
    DIRECT_URL: UNREACHABLE_DATABASE_URL,
  });
}

const BRIEF = "Necesitamos liquidar regalías por trimestre para un lanzamiento musical.";

describe("GenerationPipeline", () => {
  it("returns a contract-valid response on the first attempt and emits one accepted initial observation", async () => {
    const chunks = [makeChunk({ chunkId: "chunk-1" })];
    const requests: LlmRequest[] = [];
    const llm = new FakeLlmProvider({
      respond: (request) => {
        requests.push(request);
        return validResponseFor(chunks);
      },
    });
    const { pipeline, retrieveCalls } = makePipeline({ llm, chunks });
    const { observer, observations } = collector();

    const response = await pipeline.generate(BRIEF, observer);

    expect(response.tickets).toHaveLength(1);
    expect(response.sources).toHaveLength(1);
    expect(response.meta).toEqual({
      promptVersion: "nucleo-rag-v1",
      model: MODEL,
      retrievedChunkCount: 1,
      repairAttempts: 0,
    });
    expect(retrieveCalls).toEqual([BRIEF]);
    expect(requests).toHaveLength(1);
    expect(requests[0]?.maxOutputTokens).toBe(MAX_OUTPUT_TOKENS);
    expect(requests[0]?.retrieval.brief).toBe(BRIEF);
    expect(observations).toEqual([
      {
        attempt: 1,
        trigger: "initial",
        schemaValid: true,
        citationsStructurallyValid: true,
        accepted: true,
        failureCodes: [],
      },
    ]);
  });

  it("repairs once after invalid JSON and emits observations for both attempts", async () => {
    const chunks = [makeChunk({ chunkId: "chunk-1" })];
    const requests: LlmRequest[] = [];
    const llm = new FakeLlmProvider({
      respond: (request, context) => {
        requests.push(request);
        if (context.callIndex === 1) {
          return "not json";
        }
        return validResponseFor(chunks, "repaired");
      },
    });
    const { pipeline } = makePipeline({ llm, chunks });
    const { observer, observations } = collector();

    const response = await pipeline.generate(BRIEF, observer);

    expect(response.meta.repairAttempts).toBe(1);
    expect(response.tickets[0]?.title).toBe("Título repaired");
    expect(requests).toHaveLength(2);
    expect(requests[1]?.messages[1]?.content).toContain("<REPAIR_ISSUES_DATA>");
    expect(observations).toEqual([
      {
        attempt: 1,
        trigger: "initial",
        schemaValid: false,
        citationsStructurallyValid: false,
        accepted: false,
        failureCodes: ["invalid_json"],
      },
      {
        attempt: 2,
        trigger: "repair",
        schemaValid: true,
        citationsStructurallyValid: true,
        accepted: true,
        failureCodes: [],
      },
    ]);
  });

  it("reports schema-valid citation failures per attempt and throws GENERATION_INVALID after a failed repair", async () => {
    const chunks = [makeChunk({ chunkId: "chunk-1" })];
    const llm = new FakeLlmProvider({
      respond: (_request, context) => {
        if (context.callIndex === 1) {
          return JSON.stringify({
            tickets: [
              makeTicket([{ chunkId: "chunk-1", quote: "Una cita que no existe en el chunk" }]),
            ],
          });
        }
        return "still not json";
      },
    });
    const { pipeline } = makePipeline({ llm, chunks });
    const { observer, observations } = collector();

    await expect(pipeline.generate(BRIEF, observer)).rejects.toSatisfy(
      (error: unknown) =>
        error instanceof GenerationPipelineError &&
        error.name === "GenerationPipelineError" &&
        error.code === "GENERATION_INVALID",
    );

    expect(observations).toEqual([
      {
        attempt: 1,
        trigger: "initial",
        schemaValid: true,
        citationsStructurallyValid: false,
        accepted: false,
        failureCodes: ["quote_not_substring:$.tickets[0].citations[0]"],
      },
      {
        attempt: 2,
        trigger: "repair",
        schemaValid: false,
        citationsStructurallyValid: false,
        accepted: false,
        failureCodes: ["invalid_json"],
      },
    ]);
  });

  it("reports max tickets overflow as schema-invalid while still measuring citation structure", async () => {
    const chunks = [makeChunk({ chunkId: "chunk-1" })];
    const repeated = JSON.stringify({
      tickets: Array.from({ length: MAX_TICKETS + 1 }, (_value, index) =>
        makeTicket([citationFor(chunks[0] as RetrievedChunk)], `ticket-${index + 1}`),
      ),
    });
    const llm = new FakeLlmProvider({ respond: () => repeated });
    const { pipeline } = makePipeline({ llm, chunks, maxTickets: MAX_TICKETS });
    const { observer, observations } = collector();

    await expect(pipeline.generate(BRIEF, observer)).rejects.toBeInstanceOf(
      GenerationPipelineError,
    );

    expect(observations).toEqual([
      {
        attempt: 1,
        trigger: "initial",
        schemaValid: false,
        citationsStructurallyValid: true,
        accepted: false,
        failureCodes: ["max_tickets_exceeded:$.tickets"],
      },
      {
        attempt: 2,
        trigger: "repair",
        schemaValid: false,
        citationsStructurallyValid: true,
        accepted: false,
        failureCodes: ["max_tickets_exceeded:$.tickets"],
      },
    ]);
  });

  it("maps an initial provider failure to PROVIDER_ERROR and emits no observation", async () => {
    const requests: LlmRequest[] = [];
    const llm: LlmProvider = {
      async generate(request): Promise<LlmResult> {
        requests.push(request);
        throw new ProviderError("timeout");
      },
    };
    const { pipeline } = makePipeline({ llm });
    const { observer, observations } = collector();

    await expect(pipeline.generate(BRIEF, observer)).rejects.toSatisfy(
      (error: unknown) =>
        error instanceof GenerationPipelineError && error.code === "PROVIDER_ERROR",
    );

    expect(requests).toHaveLength(1);
    expect(observations).toEqual([]);
  });

  it("maps a repair provider failure to PROVIDER_ERROR keeping only the first attempt observation", async () => {
    const chunks = [makeChunk({ chunkId: "chunk-1" })];
    const llm = new FakeLlmProvider({
      respond: (_request, context) => {
        if (context.callIndex === 1) {
          return "not json";
        }
        throw new ProviderError("http_error");
      },
    });
    const { pipeline } = makePipeline({ llm, chunks });
    const { observer, observations } = collector();

    await expect(pipeline.generate(BRIEF, observer)).rejects.toSatisfy(
      (error: unknown) =>
        error instanceof GenerationPipelineError && error.code === "PROVIDER_ERROR",
    );

    expect(observations).toHaveLength(1);
    expect(observations[0]?.attempt).toBe(1);
    expect(observations[0]?.accepted).toBe(false);
  });

  it("maps retrieval provider failures to PROVIDER_ERROR and empty retrieval to SERVICE_UNAVAILABLE without calling the LLM", async () => {
    let llmCalls = 0;
    const llm: LlmProvider = {
      async generate(): Promise<never> {
        llmCalls += 1;
        throw new Error("LLM should not be called");
      },
    };
    const providerFailure = makePipeline({
      llm,
      retrieve: async () => {
        throw new ProviderError("invalid_vector");
      },
    });
    const emptyRetrieval = makePipeline({ llm, retrieve: async () => [] });
    const { observer, observations } = collector();

    await expect(providerFailure.pipeline.generate(BRIEF, observer)).rejects.toSatisfy(
      (error: unknown) =>
        error instanceof GenerationPipelineError && error.code === "PROVIDER_ERROR",
    );
    await expect(emptyRetrieval.pipeline.generate(BRIEF, observer)).rejects.toSatisfy(
      (error: unknown) =>
        error instanceof GenerationPipelineError && error.code === "SERVICE_UNAVAILABLE",
    );

    expect(llmCalls).toBe(0);
    expect(observations).toEqual([]);
  });

  it("propagates non-provider errors unchanged", async () => {
    const boom = new Error("unexpected repository failure");
    const { pipeline } = makePipeline({
      llm: new FakeLlmProvider(),
      retrieve: async () => {
        throw boom;
      },
    });

    await expect(pipeline.generate(BRIEF)).rejects.toBe(boom);
  });

  it("emits only sanitized codes, paths and booleans, never brief, response or chunk text", async () => {
    const briefSentinel = "SENTINEL_BRIEF_PIPELINE_7a1";
    const chunkSentinel = "SENTINEL_CHUNK_PIPELINE_9c2";
    const responseSentinel = "SENTINEL_RESPONSE_PIPELINE_4e3";
    const quoteSentinel = "SENTINEL_QUOTE_PIPELINE_8f5";
    const chunks = [
      makeChunk({
        chunkId: "chunk-1",
        content: `${chunkSentinel} contenido suficientemente largo para citar.`,
      }),
    ];
    const llm = new FakeLlmProvider({
      respond: (_request, context) => {
        if (context.callIndex === 1) {
          return JSON.stringify({
            tickets: [
              {
                ...makeTicket([{ chunkId: "chunk-1", quote: quoteSentinel }], responseSentinel),
                priority: responseSentinel,
              },
            ],
          });
        }
        return JSON.stringify({
          tickets: [
            makeTicket(
              [{ chunkId: "chunk-1", quote: `${chunkSentinel} contenido` }],
              responseSentinel,
            ),
          ],
        });
      },
    });
    const { pipeline } = makePipeline({ llm, chunks });
    const { observer, observations } = collector();
    const consoleSpies = ["log", "info", "warn", "error", "debug"].map((method) =>
      vi.spyOn(console, method as "log").mockImplementation(() => undefined),
    );
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(() => {
      throw new Error("network should not be called");
    });

    try {
      const response = await pipeline.generate(`${briefSentinel} brief válido`, observer);
      expect(response.tickets[0]?.title).toContain(responseSentinel);
      expect(response.sources[0]?.content).toContain(chunkSentinel);
      const serialized = JSON.stringify(observations);
      for (const sentinel of [briefSentinel, chunkSentinel, responseSentinel, quoteSentinel]) {
        expect(serialized).not.toContain(sentinel);
      }
      for (const observation of observations) {
        expect(Object.keys(observation).sort()).toEqual([
          "accepted",
          "attempt",
          "citationsStructurallyValid",
          "failureCodes",
          "schemaValid",
          "trigger",
        ]);
        expect(typeof observation.attempt).toBe("number");
        expect(typeof observation.schemaValid).toBe("boolean");
        expect(typeof observation.citationsStructurallyValid).toBe("boolean");
        expect(typeof observation.accepted).toBe("boolean");
        for (const code of observation.failureCodes) {
          expect(code).toMatch(
            /^[a-z_]+(?::\$\.tickets(?:\[\d+\])?(?:\.(?:title|description|acceptanceCriteria|edgeCases|priority|suggestedSchema|citations|chunkId|quote))*)?$/,
          );
        }
        expect(observation.attempt).toBeGreaterThanOrEqual(1);
        expect(observation.attempt).toBeLessThanOrEqual(2);
      }
      expect(observations.map((observation) => observation.failureCodes)).toEqual([
        ["invalid_value:$.tickets[0].priority"],
        [],
      ]);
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

  it("produces the same response and LLM requests with or without an observer", async () => {
    const chunks = [makeChunk({ chunkId: "chunk-1" })];
    const run = async (withObserver: boolean) => {
      const requests: LlmRequest[] = [];
      const llm = new FakeLlmProvider({
        respond: (request, context) => {
          requests.push(request);
          if (context.callIndex === 1) {
            return "not json";
          }
          return validResponseFor(chunks, "stable");
        },
      });
      const { pipeline } = makePipeline({ llm, chunks });
      const { observer, observations } = collector();
      const response = withObserver
        ? await pipeline.generate(BRIEF, observer)
        : await pipeline.generate(BRIEF);
      return { response, requests, observations };
    };

    const withoutObserver = await run(false);
    const withObserver = await run(true);

    expect(withObserver.response).toEqual(withoutObserver.response);
    expect(withObserver.requests).toEqual(withoutObserver.requests);
    expect(withoutObserver.observations).toEqual([]);
    expect(withObserver.observations).toHaveLength(2);
  });
});

describe("GenerationService", () => {
  it("rejects with GENERATION_DISABLED before delegating when generation is off", async () => {
    const llm = new FakeLlmProvider();
    const { pipeline, retrieveCalls } = makePipeline({ llm });
    const generateSpy = vi.spyOn(pipeline, "generate");
    const service = new GenerationService(makeConfig(false), pipeline);

    await expect(service.generate(BRIEF)).rejects.toSatisfy(
      (error: unknown) =>
        error instanceof ApiHttpException &&
        error.code === "GENERATION_DISABLED" &&
        error.getStatus() === 503,
    );

    expect(retrieveCalls).toEqual([]);
    expect(generateSpy).not.toHaveBeenCalled();
  });

  it("delegates to the pipeline without an observer and returns its response", async () => {
    const chunks = [makeChunk({ chunkId: "chunk-1" })];
    const llm = new FakeLlmProvider({ respond: () => validResponseFor(chunks) });
    const { pipeline } = makePipeline({ llm, chunks });
    const generateSpy = vi.spyOn(pipeline, "generate");
    const service = new GenerationService(makeConfig(true), pipeline);

    const response = await service.generate(BRIEF);

    expect(response.tickets).toHaveLength(1);
    expect(generateSpy).toHaveBeenCalledTimes(1);
    expect(generateSpy).toHaveBeenCalledWith(BRIEF);
    expect(generateSpy.mock.calls[0]).toHaveLength(1);
  });

  it.each([
    ["SERVICE_UNAVAILABLE", 503],
    ["PROVIDER_ERROR", 502],
    ["GENERATION_INVALID", 502],
  ] as const)(
    "maps pipeline %s errors to ApiHttpException with status %i",
    async (code, status) => {
      const pipeline = {
        async generate(): Promise<never> {
          throw new GenerationPipelineError(code);
        },
      } as unknown as GenerationPipeline;
      const service = new GenerationService(makeConfig(true), pipeline);

      await expect(service.generate(BRIEF)).rejects.toSatisfy(
        (error: unknown) =>
          error instanceof ApiHttpException && error.code === code && error.getStatus() === status,
      );
    },
  );
});
