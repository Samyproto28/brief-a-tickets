import type { Ticket } from "@brief-a-tickets/contracts";
import { describe, expect, it, vi } from "vitest";
import {
  normalizeWhitespace,
  verifyCitations,
  type CitationChunk,
  type CitationIssue,
  type CitationVerification,
} from "../../src/generation/index.js";
import type { RetrievedChunk } from "../../src/retrieval/index.js";

const consoleMethods = ["log", "info", "warn", "error", "debug", "trace"] as const;

function makeChunk(overrides: Partial<RetrievedChunk> & { chunkId: string }): RetrievedChunk {
  return {
    source: "corpus/music-saas/reglas-de-negocio.md",
    heading: "Regalías",
    content: "Los regalos se liquidan por trimestre según las ventas netas de cada lanzamiento.",
    distance: 0.2,
    ...overrides,
  };
}

function makeTicket(citations: Ticket["citations"]): Ticket {
  return {
    title: "Título de ticket",
    description: "Descripción de ticket",
    acceptanceCriteria: ["Criterio de aceptación"],
    edgeCases: ["Caso borde"],
    priority: "medium",
    suggestedSchema: "Esquema sugerido",
    citations,
  };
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

describe("normalizeWhitespace", () => {
  it("collapses whitespace runs and trims both ends", () => {
    expect(normalizeWhitespace("  Los   regalos\n\nse\tliquidan  por trimestre  ")).toBe(
      "Los regalos se liquidan por trimestre",
    );
    expect(normalizeWhitespace("   ")).toBe("");
    expect(normalizeWhitespace("sin-cambios")).toBe("sin-cambios");
  });
});

describe("verifyCitations", () => {
  it("accepts an exact quote from a retrieved chunk", () => {
    const chunk = makeChunk({
      chunkId: "chunk-regalias",
      content: "Los regalos se liquidan por trimestre según las ventas netas.",
    });
    const tickets = [
      makeTicket([
        {
          chunkId: "chunk-regalias",
          quote: "Los regalos se liquidan por trimestre",
        },
      ]),
    ];

    const result = verifyCitations(tickets, [chunk]);

    expect(result).toEqual({ ok: true });
    expect(Object.keys(result)).toEqual(["ok"]);
  });

  it("accepts CitationChunk objects that only carry chunkId and content", () => {
    const chunks: readonly CitationChunk[] = [
      {
        chunkId: "chunk-minimal",
        content: "Los regalos se liquidan por trimestre según las ventas netas.",
      },
    ];
    const tickets = [
      makeTicket([
        {
          chunkId: "chunk-minimal",
          quote: "Los regalos se liquidan por trimestre",
        },
      ]),
    ];

    expect(verifyCitations(tickets, chunks)).toEqual({ ok: true });
    expect(
      verifyCitations(
        [makeTicket([{ chunkId: "chunk-missing", quote: "cita suficiente" }])],
        chunks,
      ),
    ).toEqual({
      ok: false,
      issues: [{ ticketIndex: 0, citationIndex: 0, code: "chunk_not_retrieved" }],
    });
  });

  it("matches after normalizing whitespace on both quote and chunk content", () => {
    const chunk = makeChunk({
      chunkId: "chunk-regalias",
      content: "  Los regalos\n\nse   liquidan\tpor trimestre según las ventas netas.  ",
    });
    const tickets = [
      makeTicket([
        {
          chunkId: "chunk-regalias",
          quote: "Los regalos   se liquidan por\ntrimestre",
        },
      ]),
    ];

    expect(verifyCitations(tickets, [chunk])).toEqual({ ok: true });
  });

  it("rejects a quote that differs only in letter case", () => {
    const chunk = makeChunk({
      chunkId: "chunk-regalias",
      content: "Los regalos se liquidan por trimestre según las ventas netas.",
    });
    const tickets = [
      makeTicket([
        {
          chunkId: "chunk-regalias",
          quote: "los regalos se liquidan por trimestre",
        },
      ]),
    ];

    expect(verifyCitations(tickets, [chunk])).toEqual({
      ok: false,
      issues: [{ ticketIndex: 0, citationIndex: 0, code: "quote_not_substring" }],
    });
  });

  it("accepts a normalized quote of exactly 12 characters and rejects 11", () => {
    const chunk = makeChunk({ chunkId: "chunk-12", content: "abcdefghijkl" });

    const accepted = verifyCitations(
      [makeTicket([{ chunkId: "chunk-12", quote: "abcdefghijkl" }])],
      [chunk],
    );
    expect(accepted).toEqual({ ok: true });

    const rejected = verifyCitations(
      [makeTicket([{ chunkId: "chunk-12", quote: "abcdefghijk" }])],
      [chunk],
    );
    expect(rejected).toEqual({
      ok: false,
      issues: [{ ticketIndex: 0, citationIndex: 0, code: "quote_too_short" }],
    });

    const paddedShort = verifyCitations(
      [makeTicket([{ chunkId: "chunk-12", quote: "  abcdefghijk  " }])],
      [chunk],
    );
    expect(paddedShort).toEqual({
      ok: false,
      issues: [{ ticketIndex: 0, citationIndex: 0, code: "quote_too_short" }],
    });
  });

  it("counts the 12-character minimum in Unicode code points, not UTF-16 code units", () => {
    const sixEmoji = "😀😀😀😀😀😀";
    const elevenMixed = `${"😀".repeat(10)}a`;
    const elevenEmoji = "😀".repeat(11);
    const twelveEmoji = "😀".repeat(12);
    const twelveMixed = `${"😀".repeat(11)}b`;
    const chunk = makeChunk({
      chunkId: "chunk-emoji",
      content: `${sixEmoji} | ${elevenMixed} | ${elevenEmoji} | ${twelveEmoji} | ${twelveMixed}`,
    });

    expect(sixEmoji.length).toBe(12);
    expect([...sixEmoji].length).toBe(6);
    expect([...elevenMixed].length).toBe(11);
    expect([...elevenEmoji].length).toBe(11);

    const rejected = verifyCitations(
      [
        makeTicket([
          { chunkId: "chunk-emoji", quote: sixEmoji },
          { chunkId: "chunk-emoji", quote: elevenMixed },
          { chunkId: "chunk-emoji", quote: elevenEmoji },
        ]),
      ],
      [chunk],
    );
    expect(rejected).toEqual({
      ok: false,
      issues: [
        { ticketIndex: 0, citationIndex: 0, code: "quote_too_short" },
        { ticketIndex: 0, citationIndex: 1, code: "quote_too_short" },
        { ticketIndex: 0, citationIndex: 2, code: "quote_too_short" },
      ],
    });

    const accepted = verifyCitations(
      [
        makeTicket([
          { chunkId: "chunk-emoji", quote: twelveEmoji },
          { chunkId: "chunk-emoji", quote: twelveMixed },
        ]),
      ],
      [chunk],
    );
    expect(accepted).toEqual({ ok: true });
  });

  it("rejects citations whose chunkId is not among the retrieved chunks", () => {
    const retrieved = makeChunk({
      chunkId: "chunk-retrieved",
      content: "Contenido recuperado suficientemente largo para citar.",
    });
    const tickets = [
      makeTicket([
        {
          chunkId: "chunk-not-retrieved",
          quote: "Contenido recuperado suficientemente largo",
        },
      ]),
      makeTicket([{ chunkId: "", quote: "Contenido recuperado suficientemente largo" }]),
    ];

    expect(verifyCitations(tickets, [retrieved])).toEqual({
      ok: false,
      issues: [
        { ticketIndex: 0, citationIndex: 0, code: "chunk_not_retrieved" },
        { ticketIndex: 1, citationIndex: 0, code: "chunk_not_retrieved" },
      ],
    });
  });

  it("rejects a non-substring quote and a quote taken from another chunk", () => {
    const first = makeChunk({
      chunkId: "chunk-first",
      source: "corpus/music-saas/reglas-de-negocio.md",
      heading: "Regalías",
      content: "Los regalos se liquidan por trimestre según las ventas netas.",
    });
    const second = makeChunk({
      chunkId: "chunk-second",
      source: "corpus/music-saas/arquitectura.md",
      heading: "Catálogo",
      content: "El catálogo almacena obras, lanzamientos y contratos vigentes.",
    });
    const tickets = [
      makeTicket([
        {
          chunkId: "chunk-first",
          quote: "Los regalos se pagan cada mes",
        },
      ]),
      makeTicket([
        {
          chunkId: "chunk-first",
          quote: "El catálogo almacena obras",
        },
      ]),
    ];

    expect(verifyCitations(tickets, [first, second])).toEqual({
      ok: false,
      issues: [
        { ticketIndex: 0, citationIndex: 0, code: "quote_not_substring" },
        { ticketIndex: 1, citationIndex: 0, code: "quote_not_substring" },
      ],
    });
  });

  it("reports issues in ticket and citation order with exact indexes", () => {
    const chunk = makeChunk({
      chunkId: "chunk-base",
      content: "Contenido base suficientemente largo para citar con exactitud.",
    });
    const tickets = [
      makeTicket([
        { chunkId: "chunk-base", quote: "Contenido base suficientemente largo" },
        { chunkId: "chunk-base", quote: "corto" },
        { chunkId: "chunk-missing", quote: "Contenido base suficientemente largo" },
      ]),
      makeTicket([
        { chunkId: "chunk-base", quote: "Contenido base suficientemente largo" },
        { chunkId: "chunk-base", quote: "Texto ausente que no existe en el chunk" },
      ]),
      makeTicket([{ chunkId: "chunk-base", quote: "otra cosa" }]),
    ];
    const expectedIssues: readonly CitationIssue[] = [
      { ticketIndex: 0, citationIndex: 1, code: "quote_too_short" },
      { ticketIndex: 0, citationIndex: 2, code: "chunk_not_retrieved" },
      { ticketIndex: 1, citationIndex: 1, code: "quote_not_substring" },
      { ticketIndex: 2, citationIndex: 0, code: "quote_too_short" },
    ];

    const first = verifyCitations(tickets, [chunk]);
    const second = verifyCitations(tickets, [chunk]);

    expect(first).toEqual({ ok: false, issues: expectedIssues });
    expect(second).toEqual(first);
    expect(first).toEqual(JSON.parse(JSON.stringify(first)));
  });

  it("applies code precedence: chunk_not_retrieved, then quote_too_short, then quote_not_substring", () => {
    const chunk = makeChunk({
      chunkId: "chunk-base",
      content: "Contenido base suficientemente largo para citar con exactitud.",
    });
    const tickets = [
      makeTicket([
        { chunkId: "chunk-absent", quote: "x" },
        { chunkId: "chunk-absent", quote: "Texto largo ausente del chunk base" },
        { chunkId: "chunk-base", quote: "x" },
        { chunkId: "chunk-base", quote: "Texto largo ausente del chunk base" },
      ]),
    ];

    expect(verifyCitations(tickets, [chunk])).toEqual({
      ok: false,
      issues: [
        { ticketIndex: 0, citationIndex: 0, code: "chunk_not_retrieved" },
        { ticketIndex: 0, citationIndex: 1, code: "chunk_not_retrieved" },
        { ticketIndex: 0, citationIndex: 2, code: "quote_too_short" },
        { ticketIndex: 0, citationIndex: 3, code: "quote_not_substring" },
      ],
    });
  });

  it("returns only indexes and code, never quote, chunkId, chunk, source, or heading text", () => {
    const quoteSentinel = "sentinel-q7";
    const chunkIdSentinel = "sentinel-chunkid-8q2m";
    const missingChunkIdSentinel = "sentinel-missing-chunkid-4v6n";
    const contentSentinel = "sentinel-chunk-5v8x";
    const sourceSentinel = "sentinel-source-3k1p";
    const headingSentinel = "sentinel-heading-9w4r";
    const chunk = makeChunk({
      chunkId: chunkIdSentinel,
      source: `corpus/music-saas/${sourceSentinel}.md`,
      heading: headingSentinel,
      content: `${contentSentinel} contenido suficientemente largo para citar.`,
    });
    const tickets = [
      makeTicket([
        { chunkId: chunkIdSentinel, quote: `${quoteSentinel} ausente en el chunk` },
        { chunkId: chunkIdSentinel, quote: quoteSentinel },
        { chunkId: missingChunkIdSentinel, quote: `${quoteSentinel} chunk ausente` },
      ]),
    ];

    const result: CitationVerification = verifyCitations(tickets, [chunk]);
    const serialized = JSON.stringify(result);

    expect(result).toEqual({
      ok: false,
      issues: [
        { ticketIndex: 0, citationIndex: 0, code: "quote_not_substring" },
        { ticketIndex: 0, citationIndex: 1, code: "quote_too_short" },
        { ticketIndex: 0, citationIndex: 2, code: "chunk_not_retrieved" },
      ],
    });
    expect(serialized).not.toContain(quoteSentinel);
    expect(serialized).not.toContain(chunkIdSentinel);
    expect(serialized).not.toContain(missingChunkIdSentinel);
    expect(serialized).not.toContain(contentSentinel);
    expect(serialized).not.toContain(sourceSentinel);
    expect(serialized).not.toContain(headingSentinel);
    expect(Object.keys(result).sort()).toEqual(["issues", "ok"]);
    if (!result.ok) {
      for (const issue of result.issues) {
        expect(Object.keys(issue).sort()).toEqual(["citationIndex", "code", "ticketIndex"]);
      }
    }
  });

  it("returns ok only when every citation in every ticket is valid", () => {
    const first = makeChunk({
      chunkId: "chunk-first",
      content: "El catálogo almacena obras, lanzamientos y contratos vigentes.",
    });
    const second = makeChunk({
      chunkId: "chunk-second",
      content: "Los regalos se liquidan por trimestre según las ventas netas.",
    });
    const firstTicket = makeTicket([
      { chunkId: "chunk-first", quote: "El catálogo almacena obras" },
      { chunkId: "chunk-second", quote: "Los regalos se liquidan por trimestre" },
    ]);
    const secondTicket = makeTicket([{ chunkId: "chunk-second", quote: "según las ventas netas" }]);

    expect(verifyCitations([firstTicket, secondTicket], [first, second])).toEqual({ ok: true });

    const invalidTicket = makeTicket([
      { chunkId: "chunk-second", quote: "según las ventas netas" },
      { chunkId: "chunk-first", quote: "Los regalos se liquidan por trimestre" },
    ]);
    expect(verifyCitations([firstTicket, invalidTicket], [first, second])).toEqual({
      ok: false,
      issues: [{ ticketIndex: 1, citationIndex: 1, code: "quote_not_substring" }],
    });
  });

  it("does not mutate deep-frozen tickets or chunks", () => {
    const chunks = deepFreeze([
      makeChunk({
        chunkId: "chunk-base",
        content: "Contenido base suficientemente largo para citar con exactitud.",
      }),
    ]);
    const tickets = deepFreeze([
      makeTicket([
        { chunkId: "chunk-base", quote: "Contenido base suficientemente largo" },
        { chunkId: "chunk-base", quote: "corto" },
        { chunkId: "chunk-absent", quote: "Texto ausente del chunk base" },
      ]),
    ]);
    const snapshot = JSON.stringify({ tickets, chunks });

    verifyCitations(tickets, chunks);

    expect(JSON.stringify({ tickets, chunks })).toBe(snapshot);
  });

  it("does not call fetch or console methods", () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(() => {
      throw new Error("network should not be called");
    });
    const consoleSpies = consoleMethods.map((method) =>
      vi.spyOn(console, method).mockImplementation(() => {}),
    );
    try {
      normalizeWhitespace("  texto   con\n\nespacios  ");
      const chunks = [
        makeChunk({
          chunkId: "chunk-base",
          content: "Contenido base suficientemente largo para citar con exactitud.",
        }),
      ];
      verifyCitations(
        [
          makeTicket([
            { chunkId: "chunk-base", quote: "Contenido base suficientemente largo" },
            { chunkId: "chunk-base", quote: "corto" },
          ]),
        ],
        chunks,
      );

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
