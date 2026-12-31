import { describe, expect, it } from "vitest";
import {
  evaluateDecisions,
  ticketSearchableText,
  type DecisionEvaluationResult,
  type DecisionMatchRow,
  type SurplusCitationDetail,
} from "../../src/metrics/index.js";
import {
  makeAcceptableSource,
  makeDecision,
  makeResponse,
  makeSource,
  makeTicket,
} from "../helpers/metrics-fixtures.js";

describe("ticketSearchableText", () => {
  it("normalizes title, description, acceptance criteria, edge cases and schema", () => {
    const ticket = makeTicket({
      title: "Título",
      description: "Descripción",
      acceptanceCriteria: ["Criterio A", "Criterio B"],
      edgeCases: ["Caso borde"],
      suggestedSchema: "Model Test { }",
      priority: "high",
      citations: [{ chunkId: "chunk-1", quote: "token solo de cita" }],
    });

    const text = ticketSearchableText(ticket);
    expect(text).toBe("título descripción criterio a criterio b caso borde model test { }");
    expect(text).not.toContain("high");
    expect(text).not.toContain("token solo de cita");
  });
});

describe("tagged decision matching", () => {
  it("requires the same ticket to match a term and carry a valid acceptable citation", () => {
    const decision = makeDecision();
    const response = makeResponse({
      tickets: [
        makeTicket({
          description: "Aplica redondeo half-up a dos decimales",
          citations: [{ chunkId: "chunk-1", quote: "corta" }],
        }),
        makeTicket({
          title: "Otro ticket",
          description: "Texto sin el termino buscado",
          acceptanceCriteria: ["Otra cosa"],
          edgeCases: ["Otro borde"],
          suggestedSchema: "model Otro { }",
        }),
      ],
    });

    const separateTickets = evaluateDecisions({ decisions: [decision] }, response);
    expect(separateTickets.hits).toBe(0);
    expect(separateTickets.total).toBe(1);
    const expectedDecisionRows: readonly DecisionMatchRow[] = [
      { decisionId: "d1", hit: false, matchedTicketIndex: null },
    ];
    expect(separateTickets.decisions).toEqual(expectedDecisionRows);
    const expectedSurplus: readonly SurplusCitationDetail[] = [
      {
        ticketIndex: 1,
        citationIndex: 0,
        chunkId: "chunk-1",
        normalizedQuote: "se redondea con half-up a dos decimales",
      },
    ];
    expect(separateTickets.surplus).toEqual({
      total: 1,
      citations: expectedSurplus,
    });

    const sameTicketResponse = makeResponse({
      tickets: [
        makeTicket({
          description: "Aplica redondeo half-up a dos decimales",
          citations: [{ chunkId: "chunk-1", quote: "corta" }],
        }),
        makeTicket({
          title: "Otro ticket",
          description: "Tambien aplica redondeo half-up",
          acceptanceCriteria: ["Otra cosa"],
          edgeCases: ["Otro borde"],
          suggestedSchema: "model Otro { }",
        }),
      ],
    });
    const sameTicket = evaluateDecisions({ decisions: [decision] }, sameTicketResponse);
    expect(sameTicket.hits).toBe(1);
    expect(sameTicket.decisions).toEqual([{ decisionId: "d1", hit: true, matchedTicketIndex: 1 }]);
    expect(sameTicket.surplus.total).toBe(0);
  });

  it("counts a decision once when several tickets or citations match it", () => {
    const decision = makeDecision();
    const response = makeResponse({
      tickets: [
        makeTicket(),
        makeTicket({
          title: "Segundo ticket",
          citations: [
            { chunkId: "chunk-1", quote: "se redondea con half-up a dos decimales" },
            { chunkId: "chunk-1", quote: "se redondea con half-up a dos decimales" },
          ],
        }),
      ],
    });

    const result = evaluateDecisions({ decisions: [decision] }, response);
    expect(result.hits).toBe(1);
    expect(result.total).toBe(1);
    expect(result.decisions).toEqual([{ decisionId: "d1", hit: true, matchedTicketIndex: 0 }]);
    expect(result.surplus.total).toBe(0);
  });

  it("searches every included ticket field and excludes priority and citations", () => {
    const decision = makeDecision({ matchTerms: ["marca unica"] });
    const baseTicket = makeTicket({
      title: "General",
      description: "General",
      acceptanceCriteria: ["General"],
      edgeCases: ["General"],
      suggestedSchema: "General",
      priority: "high",
    });

    const fieldCases = [
      { field: "title", ticket: { ...baseTicket, title: "Titulo con marca unica" } },
      { field: "description", ticket: { ...baseTicket, description: "Desc marca unica" } },
      {
        field: "acceptanceCriteria",
        ticket: { ...baseTicket, acceptanceCriteria: ["Criterio marca unica"] },
      },
      { field: "edgeCases", ticket: { ...baseTicket, edgeCases: ["Borde marca unica"] } },
      {
        field: "suggestedSchema",
        ticket: { ...baseTicket, suggestedSchema: "model MarcaUnica marca unica" },
      },
    ];

    for (const { ticket } of fieldCases) {
      const result = evaluateDecisions(
        { decisions: [decision] },
        makeResponse({ tickets: [ticket] }),
      );
      expect(result.hits).toBe(1);
    }

    const priorityOnly = makeTicket({
      ...baseTicket,
      priority: "high",
      citations: [{ chunkId: "chunk-1", quote: "se redondea con half-up a dos decimales" }],
    });
    const excludedResult = evaluateDecisions(
      { decisions: [makeDecision({ matchTerms: ["high"] })] },
      makeResponse({ tickets: [priorityOnly] }),
    );
    expect(excludedResult.hits).toBe(0);
    expect(excludedResult.surplus.total).toBe(1);
  });

  it("matches normalized NFKC and token boundaries in decisions", () => {
    const nfkcTicket = makeTicket({
      description: "ＡＰＬＩＣＡ redondeo   HALF-UP",
    });
    expect(
      evaluateDecisions({ decisions: [makeDecision()] }, makeResponse({ tickets: [nfkcTicket] }))
        .hits,
    ).toBe(1);

    expect(
      evaluateDecisions(
        { decisions: [makeDecision({ matchTerms: ["redonde"] })] },
        makeResponse({ tickets: [makeTicket()] }),
      ).hits,
    ).toBe(0);
  });
});

describe("acceptable source matching", () => {
  const content = "texto base de reglas para redondeo half-up";
  const quote = "texto base de reglas";
  const source = makeSource({
    source: "corpus/reglas.md",
    heading: "Reglas > Redondeo",
    content,
  });
  const ticket = makeTicket({
    citations: [{ chunkId: "chunk-1", quote }],
  });

  function evaluateWith(
    acceptableSources: ReturnType<typeof makeAcceptableSource>[],
  ): DecisionEvaluationResult {
    return evaluateDecisions(
      {
        decisions: [
          makeDecision({
            acceptableSources,
          }),
        ],
      },
      makeResponse({ tickets: [ticket], sources: [source] }),
    );
  }

  it("accepts normalized exact document and heading matching", () => {
    expect(
      evaluateWith([
        makeAcceptableSource({ source: " CORPUS/REGLAS.MD ", heading: "reglas >   redondeo" }),
      ]).hits,
    ).toBe(1);
    expect(evaluateWith([makeAcceptableSource({ heading: "Reglas > Otro" })]).hits).toBe(0);
  });

  it("accepts canonical fragment substring matching when heading is absent", () => {
    expect(
      evaluateWith([
        { source: "corpus/reglas.md", canonicalFragment: "REGLAS PARA REDONDEO HALF-UP" },
      ]).hits,
    ).toBe(1);
    expect(
      evaluateWith([
        {
          source: "corpus/reglas.md",
          canonicalFragment: "fragmento ausente en contenido",
        },
      ]).hits,
    ).toBe(0);
    expect(evaluateWith([{ source: "corpus/reglas.md", canonicalFragment: "   " }]).hits).toBe(0);
  });

  it("requires both heading and canonical fragment when both are declared", () => {
    expect(
      evaluateWith([makeAcceptableSource({ canonicalFragment: "reglas para redondeo half-up" })])
        .hits,
    ).toBe(1);
    expect(
      evaluateWith([
        makeAcceptableSource({
          heading: "Reglas > Redondeo",
          canonicalFragment: "fragmento ausente en contenido",
        }),
      ]).hits,
    ).toBe(0);
    expect(
      evaluateWith([
        makeAcceptableSource({
          heading: "Reglas > Otro",
          canonicalFragment: "reglas para redondeo half-up",
        }),
      ]).hits,
    ).toBe(0);
  });

  it("rejects a different document and tries every acceptable source", () => {
    expect(evaluateWith([makeAcceptableSource({ source: "corpus/otro.md" })]).hits).toBe(0);
    expect(
      evaluateWith([makeAcceptableSource({ source: "corpus/otro.md" }), makeAcceptableSource()])
        .hits,
    ).toBe(1);
  });
});

describe("structural citation validity", () => {
  function evaluateCitation(quote: string, chunkId = "chunk-1"): DecisionEvaluationResult {
    const response = makeResponse({
      tickets: [makeTicket({ citations: [{ chunkId, quote }] })],
    });
    return evaluateDecisions({ decisions: [makeDecision()] }, response);
  }

  it("uses the real verifier minimum quote length of 12 normalized code points", () => {
    const shortContent = "corta frase";
    const shortResponse = makeResponse({
      tickets: [makeTicket({ citations: [{ chunkId: "chunk-1", quote: shortContent }] })],
      sources: [makeSource({ content: shortContent })],
    });
    const shortResult = evaluateDecisions({ decisions: [makeDecision()] }, shortResponse);
    expect(shortResult.hits).toBe(0);
    expect(shortResult.surplus.total).toBe(0);

    const exactContent = "corta frases";
    const exactResponse = makeResponse({
      tickets: [makeTicket({ citations: [{ chunkId: "chunk-1", quote: exactContent }] })],
      sources: [makeSource({ content: exactContent })],
    });
    const exactResult = evaluateDecisions({ decisions: [makeDecision()] }, exactResponse);
    expect(exactResult.hits).toBe(1);
    expect(exactResult.surplus.total).toBe(0);
  });

  it("rejects non-substring quotes and unknown chunk ids without counting surplus", () => {
    const missingContent = makeResponse({
      tickets: [
        makeTicket({
          citations: [{ chunkId: "chunk-1", quote: "fragmento inexistente largo" }],
        }),
      ],
    });
    const missingResult = evaluateDecisions({ decisions: [makeDecision()] }, missingContent);
    expect(missingResult.hits).toBe(0);
    expect(missingResult.surplus.total).toBe(0);

    const unknownChunk = evaluateCitation("texto valido de cita", "ghost");
    expect(unknownChunk.hits).toBe(0);
    expect(unknownChunk.surplus.total).toBe(0);
  });

  it("accepts normalized whitespace quotes verified against the chunk content", () => {
    const response = makeResponse({
      tickets: [
        makeTicket({
          citations: [{ chunkId: "chunk-1", quote: "se redondea con half-up a dos decimales" }],
        }),
      ],
      sources: [
        makeSource({
          content: "se redondea\n  con   half-up a dos decimales por linea",
        }),
      ],
    });
    const result = evaluateDecisions({ decisions: [makeDecision()] }, response);
    expect(result.hits).toBe(1);
    expect(result.surplus.total).toBe(0);
  });
});

describe("surplus citations", () => {
  it("deduplicates exact citations per ticket and supports multiple acceptable citations", () => {
    const decision = makeDecision();
    const sources = [
      makeSource(),
      makeSource({
        chunkId: "chunk-2",
        content: "otra frase valida de reglas para redondeo",
      }),
      makeSource({
        chunkId: "chunk-3",
        heading: "Reglas > Otra",
        content: "sobra texto valido para cita extra",
      }),
    ];
    const ticket = makeTicket({
      citations: [
        { chunkId: "chunk-1", quote: "se redondea con half-up a dos decimales" },
        { chunkId: "chunk-1", quote: "se redondea  con half-up a dos decimales" },
        { chunkId: "chunk-2", quote: "otra frase valida de reglas" },
        { chunkId: "chunk-3", quote: "sobra texto valido para cita extra" },
        { chunkId: "chunk-3", quote: "sobra texto valido para cita extra" },
      ],
    });

    const result = evaluateDecisions(
      { decisions: [decision] },
      makeResponse({ tickets: [ticket], sources }),
    );
    expect(result.hits).toBe(1);
    expect(result.surplus).toEqual({
      total: 1,
      citations: [
        {
          ticketIndex: 0,
          citationIndex: 3,
          chunkId: "chunk-3",
          normalizedQuote: "sobra texto valido para cita extra",
        },
      ],
    });
  });

  it("counts unsupported citations from tickets without a matching term as surplus", () => {
    const decision = makeDecision();
    const sources = [
      makeSource({
        chunkId: "chunk-otro",
        source: "corpus/otro.md",
        heading: "Reglas > Redondeo",
        content: "contenido valido de otro documento",
      }),
      makeSource(),
    ];
    const response = makeResponse({
      tickets: [
        makeTicket({
          citations: [{ chunkId: "chunk-otro", quote: "contenido valido de otro documento" }],
        }),
        makeTicket({
          title: "Otro ticket",
          description: "Texto sin el termino buscado",
          acceptanceCriteria: ["Otra cosa"],
          edgeCases: ["Otro borde"],
          suggestedSchema: "model Otro { }",
        }),
      ],
      sources,
    });

    const result = evaluateDecisions({ decisions: [decision] }, response);
    expect(result.hits).toBe(0);
    expect(result.surplus).toEqual({
      total: 2,
      citations: [
        {
          ticketIndex: 0,
          citationIndex: 0,
          chunkId: "chunk-otro",
          normalizedQuote: "contenido valido de otro documento",
        },
        {
          ticketIndex: 1,
          citationIndex: 0,
          chunkId: "chunk-1",
          normalizedQuote: "se redondea con half-up a dos decimales",
        },
      ],
    });
  });

  it("deduplicates per ticket rather than across tickets", () => {
    const decision = makeDecision();
    const noTermTicket = makeTicket({
      title: "Otro",
      description: "Sin termino",
      acceptanceCriteria: ["Otra"],
      edgeCases: ["Otro"],
      suggestedSchema: "model Otro { }",
    });
    const result = evaluateDecisions(
      { decisions: [decision] },
      makeResponse({ tickets: [noTermTicket, { ...noTermTicket }] }),
    );
    expect(result.hits).toBe(0);
    expect(result.surplus.total).toBe(2);
    expect(result.surplus.citations.map((citation) => citation.ticketIndex)).toEqual([0, 1]);
  });

  it("requires the same decision to match both the ticket term and the citation source", () => {
    const decisions = [
      makeDecision({
        id: "d-uno",
        matchTerms: ["termino uno"],
        acceptableSources: [makeAcceptableSource({ heading: "Reglas > Uno" })],
      }),
      makeDecision({
        id: "d-dos",
        matchTerms: ["termino dos"],
        acceptableSources: [makeAcceptableSource({ heading: "Reglas > Dos" })],
      }),
    ];
    const sources = [
      makeSource({
        heading: "Reglas > Dos",
        content: "contenido valido de reglas para el caso dos",
      }),
    ];
    const onlyDos = makeResponse({
      tickets: [
        makeTicket({
          title: "Ticket",
          description: "Aplica termino uno",
          acceptanceCriteria: ["Uno"],
          edgeCases: ["Uno"],
          suggestedSchema: "model Uno { }",
          citations: [{ chunkId: "chunk-1", quote: "contenido valido de reglas" }],
        }),
      ],
      sources,
    });

    const mismatched = evaluateDecisions({ decisions }, onlyDos);
    expect(mismatched.decisions).toEqual([
      { decisionId: "d-uno", hit: false, matchedTicketIndex: null },
      { decisionId: "d-dos", hit: false, matchedTicketIndex: null },
    ]);
    expect(mismatched.surplus.total).toBe(1);

    const bothTerms = makeResponse({
      tickets: [
        makeTicket({
          title: "Ticket",
          description: "Aplica termino uno y termino dos",
          acceptanceCriteria: ["Uno"],
          edgeCases: ["Dos"],
          suggestedSchema: "model Uno { }",
          citations: [{ chunkId: "chunk-1", quote: "contenido valido de reglas" }],
        }),
      ],
      sources,
    });
    const matched = evaluateDecisions({ decisions }, bothTerms);
    expect(matched.decisions).toEqual([
      { decisionId: "d-uno", hit: false, matchedTicketIndex: null },
      { decisionId: "d-dos", hit: true, matchedTicketIndex: 0 },
    ]);
    expect(matched.surplus.total).toBe(0);
  });
});

describe("failed, missing and malformed responses", () => {
  it("fails every planned decision for missing responses", () => {
    const decisions = [makeDecision(), makeDecision({ id: "d2" })];
    for (const response of [null, undefined]) {
      const result = evaluateDecisions({ decisions }, response);
      expect(result).toEqual({
        decisions: [
          { decisionId: "d1", hit: false, matchedTicketIndex: null },
          { decisionId: "d2", hit: false, matchedTicketIndex: null },
        ],
        hits: 0,
        total: 2,
        surplus: { total: 0, citations: [] },
      });
    }
  });

  it("handles malformed citations gracefully without throwing or counting surplus", () => {
    const malformedResponse = {
      ...makeResponse(),
      tickets: [
        {
          ...makeTicket(),
          citations: [{ chunkId: "chunk-1" }],
        },
      ],
    } as unknown as ReturnType<typeof makeResponse>;

    const result = evaluateDecisions({ decisions: [makeDecision()] }, malformedResponse);
    expect(result.hits).toBe(0);
    expect(result.total).toBe(1);
    expect(result.decisions).toEqual([{ decisionId: "d1", hit: false, matchedTicketIndex: null }]);
    expect(result.surplus).toEqual({ total: 0, citations: [] });
  });
});
