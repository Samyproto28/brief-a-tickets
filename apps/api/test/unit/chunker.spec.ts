import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  chunkDocument,
  type ChunkDraft,
  type ChunkerOptions,
} from "../../src/ingestion/chunker.js";

const DEFAULT_OPTIONS: ChunkerOptions = { chunkSize: 500, chunkOverlap: 75 };
const UNSPLIT_OPTIONS: ChunkerOptions = { chunkSize: 10_000, chunkOverlap: 0 };

function chunk(
  content: string,
  options: ChunkerOptions = DEFAULT_OPTIONS,
  source = "corpus/music-saas/test.md",
): readonly ChunkDraft[] {
  return chunkDocument({ source, content }, options);
}

function sha256(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

function isWellFormed(value: string): boolean {
  try {
    encodeURIComponent(value);
    return true;
  } catch {
    return false;
  }
}

function expectedChunkId(source: string, index: number, content: string): string {
  return sha256(JSON.stringify([source, index, content]));
}

function captureRangeError(options: ChunkerOptions): RangeError {
  try {
    chunk("contenido de prueba", options);
  } catch (error) {
    expect(error).toBeInstanceOf(RangeError);
    if (error instanceof RangeError) {
      return error;
    }
    throw error;
  }
  throw new Error("Expected chunkDocument to throw RangeError");
}

describe("chunkDocument — Markdown sections", () => {
  it("builds heading breadcrumbs and resets sibling headings", () => {
    const content = [
      "# Guía",
      "intro",
      "## Carga",
      "paso uno",
      "### Validación",
      "detalle",
      "## Cierre",
      "final",
    ].join("\n");

    const result = chunk(content, UNSPLIT_OPTIONS);

    expect(result.map(({ heading, content: body }) => ({ heading, body }))).toEqual([
      { heading: "Guía", body: "intro" },
      { heading: "Guía > Carga", body: "paso uno" },
      { heading: "Guía > Carga > Validación", body: "detalle" },
      { heading: "Guía > Cierre", body: "final" },
    ]);
    for (const draft of result) {
      expect(draft.content).not.toContain("#");
    }
  });

  it("uses the normalized source as heading for preamble content", () => {
    const result = chunk(
      "Nota previa.\r\n\r\n# Título\r\nCuerpo de la sección.",
      UNSPLIT_OPTIONS,
      "corpus\\music-saas\\guia.md",
    );

    expect(result.map(({ heading, content: body }) => ({ heading, body }))).toEqual([
      { heading: "corpus/music-saas/guia.md", body: "Nota previa." },
      { heading: "Título", body: "Cuerpo de la sección." },
    ]);
  });

  it("ignores heading-like lines inside backtick and tilde fences", () => {
    const content = [
      "# Real",
      "Antes",
      "```markdown",
      "# Falso",
      "## También falso",
      "```",
      "Medio",
      "~~~",
      "# Falso tilde",
      "~~~",
      "Después",
    ].join("\n");
    const expectedBody = [
      "Antes",
      "```markdown",
      "# Falso",
      "## También falso",
      "```",
      "Medio",
      "~~~",
      "# Falso tilde",
      "~~~",
      "Después",
    ].join("\n");

    const result = chunk(content, UNSPLIT_OPTIONS);

    expect(result.map(({ heading, content: body }) => ({ heading, body }))).toEqual([
      { heading: "Real", body: expectedBody },
    ]);
  });
});

describe("chunkDocument — Prisma sections", () => {
  it("splits top-level schema.prisma blocks and keeps the preamble", () => {
    const content = [
      "// Esquema sintético de prueba",
      "",
      "generator client {",
      '  provider = "prisma-client-js"',
      "}",
      "",
      "datasource db {",
      '  provider = "postgresql"',
      '  url      = env("DATABASE_URL")',
      "}",
      "",
      "enum Estado {",
      "  draft",
      "  paid",
      "}",
      "",
      "model Artista {",
      "  // comentario con } que no cierra el bloque",
      "  id String @id",
      "}",
    ].join("\n");

    const result = chunk(content, UNSPLIT_OPTIONS, "corpus/music-saas/schema.prisma");

    expect(result.map(({ heading, content: body }) => ({ heading, body }))).toEqual([
      { heading: "corpus/music-saas/schema.prisma", body: "// Esquema sintético de prueba" },
      {
        heading: "generator client",
        body: ["generator client {", '  provider = "prisma-client-js"', "}"].join("\n"),
      },
      {
        heading: "datasource db",
        body: [
          "datasource db {",
          '  provider = "postgresql"',
          '  url      = env("DATABASE_URL")',
          "}",
        ].join("\n"),
      },
      { heading: "enum Estado", body: ["enum Estado {", "  draft", "  paid", "}"].join("\n") },
      {
        heading: "model Artista",
        body: [
          "model Artista {",
          "  // comentario con } que no cierra el bloque",
          "  id String @id",
          "}",
        ].join("\n"),
      },
    ]);
  });

  it("keeps nested brace content inside the owning block", () => {
    const content = ["model Outer {", "  model Inner {", "  }", "  id String @id", "}"].join("\n");

    const result = chunk(content, UNSPLIT_OPTIONS, "schema.prisma");

    expect(result.map(({ heading, content: body }) => ({ heading, body }))).toEqual([
      { heading: "model Outer", body: content },
    ]);
  });

  it("applies Prisma block parsing only when the basename is schema.prisma", () => {
    const content = ["model Artista {", "  id String @id", "}"].join("\n");

    for (const source of ["corpus/music-saas/notas.md", "corpus/music-saas/schema.prisma.bak"]) {
      const result = chunk(content, UNSPLIT_OPTIONS, source);

      expect(result.map(({ heading, content: body }) => ({ heading, body }))).toEqual([
        { heading: source, body: content },
      ]);
    }
  });
});

describe("chunkDocument — chunk splitting", () => {
  it("splits by chunk size and never crosses section boundaries", () => {
    const content = ["# Primera", "abcdefghijkl", "# Segunda", "mnopqrs"].join("\n");

    const result = chunk(content, { chunkSize: 5, chunkOverlap: 2 });

    expect(result.map(({ heading, content: body }) => ({ heading, body }))).toEqual([
      { heading: "Primera", body: "abcde" },
      { heading: "Primera", body: "defgh" },
      { heading: "Primera", body: "ghijk" },
      { heading: "Primera", body: "jkl" },
      { heading: "Segunda", body: "mnopq" },
      { heading: "Segunda", body: "pqrs" },
    ]);
    for (const draft of result) {
      expect(draft.content.length).toBeLessThanOrEqual(5);
      expect(draft.content.trim().length).toBeGreaterThan(0);
      expect(draft.content).not.toContain("#");
    }
  });

  it("overlaps consecutive chunks in a section by exactly chunkOverlap characters", () => {
    const result = chunk("# Sección\nabcdefghijkl", { chunkSize: 5, chunkOverlap: 2 });
    const contents = result.map((draft) => draft.content);

    expect(contents).toEqual(["abcde", "defgh", "ghijk", "jkl"]);
    for (let index = 1; index < contents.length; index += 1) {
      const previous = contents[index - 1];
      const current = contents[index];
      if (previous === undefined || current === undefined) {
        throw new Error("Missing chunk content");
      }
      expect(previous.slice(-2)).toBe(current.slice(0, 2));
      expect(previous.slice(-3)).not.toBe(current.slice(0, 3));
    }
    for (const draft of result) {
      expect(draft.heading).toBe("Sección");
    }
  });

  it("preserves slice characters and discards whitespace-only slices", () => {
    const body = `ab${" ".repeat(6)}cd`;

    const result = chunk(`# Sección\n${body}`, { chunkSize: 4, chunkOverlap: 0 });

    expect(result.map((draft) => draft.content)).toEqual(["ab  ", "cd"]);
    expect(result).toHaveLength(2);
    for (const draft of result) {
      expect(draft.content.trim().length).toBeGreaterThan(0);
    }
  });

  it("can leave gaps between consecutive emitted chunks when whitespace-only slices are discarded", () => {
    const body = "abc     defg";
    const result = chunk(`# Sección\n${body}`, { chunkSize: 5, chunkOverlap: 2 });

    expect(result.map((draft) => draft.content)).toEqual(["abc  ", "  def", "efg"]);

    const spans: { start: number; end: number }[] = [];
    let searchFrom = 0;
    for (const draft of result) {
      const start = body.indexOf(draft.content, searchFrom);
      expect(start).toBeGreaterThanOrEqual(0);
      spans.push({ start, end: start + draft.content.length });
      searchFrom = start + 1;
    }

    expect(spans).toEqual([
      { start: 0, end: 5 },
      { start: 6, end: 11 },
      { start: 9, end: 12 },
    ]);
    const firstSpan = spans[0];
    const secondSpan = spans[1];
    const thirdSpan = spans[2];
    if (firstSpan === undefined || secondSpan === undefined || thirdSpan === undefined) {
      throw new Error("Expected three emitted chunks");
    }
    expect(firstSpan.end).toBeLessThan(secondSpan.start);
    expect(secondSpan.end).toBe(thirdSpan.start + 2);
  });

  it("handles exact-size boundaries and single-character chunks", () => {
    const exact = chunk("# T\nabcde", { chunkSize: 5, chunkOverlap: 2 });
    expect(exact.map((draft) => draft.content)).toEqual(["abcde"]);

    const oneOver = chunk("# T\nabcdef", { chunkSize: 5, chunkOverlap: 2 });
    expect(oneOver.map((draft) => draft.content)).toEqual(["abcde", "def"]);

    const sizeOne = chunk("# T\nabc", { chunkSize: 1, chunkOverlap: 0 });
    expect(sizeOne.map((draft) => draft.content)).toEqual(["a", "b", "c"]);
    expect(new Set(sizeOne.map((draft) => draft.chunkId)).size).toBe(3);
  });

  it("slices astral characters by Unicode code points without splitting surrogate pairs", () => {
    const boundaryBody = `${"a".repeat(10)}😀${"b".repeat(8)}`;
    const boundary = chunk(`# T\n${boundaryBody}`, { chunkSize: 11, chunkOverlap: 0 });
    expect(boundary.map((draft) => draft.content)).toEqual([`${"a".repeat(10)}😀`, "b".repeat(8)]);
    for (const draft of boundary) {
      expect(isWellFormed(draft.content)).toBe(true);
      expect(Buffer.from(draft.content, "utf8").toString("utf8")).toBe(draft.content);
      expect([...draft.content].length).toBeLessThanOrEqual(11);
    }

    const overlapBody = "a😀b😀c😀d😀e";
    const overlapped = chunk(`# T\n${overlapBody}`, { chunkSize: 4, chunkOverlap: 2 });
    expect(overlapped.map((draft) => draft.content)).toEqual([
      "a😀b😀",
      "b😀c😀",
      "c😀d😀",
      "d😀e",
    ]);
    for (const draft of overlapped) {
      expect(isWellFormed(draft.content)).toBe(true);
      expect([...draft.content].length).toBeLessThanOrEqual(4);
      expect(overlapBody).toContain(draft.content);
    }
    const deterministic = chunk(`# T\n${overlapBody}`, { chunkSize: 4, chunkOverlap: 2 });
    expect(deterministic).toEqual(overlapped);
    expect(new Set(overlapped.map((draft) => draft.chunkId)).size).toBe(overlapped.length);
  });

  it("pins chunk contents and chunkIds for normal ASCII and BMP text", () => {
    const content = "# Título\naños de canción con acentos y texto normal";
    const options: ChunkerOptions = { chunkSize: 12, chunkOverlap: 3 };
    const result = chunk(content, options);

    expect(result.map((draft) => draft.content)).toEqual([
      "años de canc",
      "anción con a",
      "n acentos y ",
      " y texto nor",
      "normal",
    ]);
    result.forEach((draft, index) => {
      expect(draft.heading).toBe("Título");
      expect(draft.contentHash).toBe(sha256(draft.content));
      expect(draft.chunkId).toBe(
        expectedChunkId("corpus/music-saas/test.md", index, draft.content),
      );
    });
  });

  it("returns [] for empty or whitespace-only documents", () => {
    for (const content of ["", "   \n\t\r\n  "]) {
      expect(chunk(content)).toEqual([]);
    }
  });

  it("discards heading-only and whitespace-only sections", () => {
    const content = [
      "# Vacío",
      "## También vacío",
      "   ",
      "# Con cuerpo",
      "",
      "texto real",
      "",
    ].join("\n");

    const result = chunk(content, UNSPLIT_OPTIONS);

    expect(result.map(({ heading, content: body }) => ({ heading, body }))).toEqual([
      { heading: "Con cuerpo", body: "texto real" },
    ]);
  });
});

describe("chunkDocument — configuration validation", () => {
  it("rejects invalid chunk sizes with a static safe RangeError", () => {
    const messages = new Set<string>();
    for (const chunkSize of [
      0,
      -1,
      -100,
      0.5,
      1.5,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
    ]) {
      const error = captureRangeError({ chunkSize, chunkOverlap: 0 });
      messages.add(error.message);
      expect(error.message).not.toContain(String(chunkSize));
    }

    expect(messages.size).toBe(1);
    const message = [...messages][0] ?? "";
    expect(message.length).toBeGreaterThan(0);
    expect(message).not.toMatch(/NaN|Infinity|-?\d/);
  });

  it("rejects invalid chunk overlaps with a static safe RangeError", () => {
    const messages = new Set<string>();
    for (const chunkOverlap of [
      -1,
      -5,
      10,
      11,
      100,
      2.5,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
    ]) {
      const error = captureRangeError({ chunkSize: 10, chunkOverlap });
      messages.add(error.message);
      expect(error.message).not.toContain(String(chunkOverlap));
    }

    expect(messages.size).toBe(1);
    const message = [...messages][0] ?? "";
    expect(message.length).toBeGreaterThan(0);
    expect(message).not.toMatch(/NaN|Infinity|-?\d/);
    expect(() => chunk("contenido", { chunkSize: 10, chunkOverlap: 0 })).not.toThrow();
  });
});

describe("chunkDocument — hashes, indices, and determinism", () => {
  it("computes contentHash and chunkId independently and deterministically", () => {
    const content = "# Primera\nalfa beta gamma\n# Segunda\ndelta epsilon\n";
    const options: ChunkerOptions = { chunkSize: 12, chunkOverlap: 3 };

    const first = chunk(content, options);
    const second = chunk(content, options);

    expect(second).toEqual(first);
    expect(first.length).toBeGreaterThan(1);
    first.forEach((draft, index) => {
      expect(draft.contentHash).toBe(sha256(draft.content));
      expect(draft.contentHash).toMatch(/^[0-9a-f]{64}$/);
      expect(draft.chunkId).toBe(
        expectedChunkId("corpus/music-saas/test.md", index, draft.content),
      );
      expect(draft.chunkId).toMatch(/^[0-9a-f]{64}$/);
    });
    expect(new Set(first.map((draft) => draft.chunkId)).size).toBe(first.length);
  });

  it("rejects empty, root, and escaping sources with a static safe RangeError", () => {
    const invalidSources = [
      "",
      "   ",
      ".",
      "/",
      "corpus/..",
      "corpus/../",
      "..",
      "../evil.md",
      "corpus/../../evil.md",
      "..\\evil.md",
      "corpus\\..\\..\\evil.md",
      "\\",
    ];
    const messages = new Set<string>();

    for (const rawSource of invalidSources) {
      let caught: unknown;
      try {
        chunkDocument({ source: rawSource, content: "# Título\nContenido" }, UNSPLIT_OPTIONS);
        throw new Error("Expected chunkDocument to throw RangeError");
      } catch (error) {
        caught = error;
      }

      expect(caught).toBeInstanceOf(RangeError);
      if (!(caught instanceof RangeError)) {
        throw caught;
      }
      messages.add(caught.message);
      if (rawSource.length > 0) {
        expect(caught.message).not.toContain(rawSource);
      }
      expect(caught.message).not.toMatch(/evil|corpus|\.\./);
    }

    expect(messages.size).toBe(1);
    const message = [...messages][0] ?? "";
    expect(message.length).toBeGreaterThan(0);
    expect(message).not.toMatch(/NaN|Infinity|-?\d/);
  });

  it("keeps a non-empty normalized source as the heading fallback", () => {
    for (const rawSource of [
      "corpus/music-saas/guia.md",
      "corpus\\music-saas\\.\\guia.md",
      "/corpus/music-saas/guia.md",
      "corpus/music-saas/sub/../guia.md",
    ]) {
      const result = chunk("Solo texto sin encabezados", UNSPLIT_OPTIONS, rawSource);

      expect(result).toHaveLength(1);
      expect(result[0]?.heading).toBe("corpus/music-saas/guia.md");
      expect(result[0]?.heading.trim().length).toBeGreaterThan(0);
    }
  });

  it("normalizes equivalent source paths to the same source and chunkIds", () => {
    const content = "# Título\nContenido estable";
    const canonical = chunk(content, UNSPLIT_OPTIONS, "corpus/music-saas/a.md");

    expect(canonical).toHaveLength(1);
    expect(canonical.every((draft) => draft.source === "corpus/music-saas/a.md")).toBe(true);

    for (const rawSource of [
      "corpus\\music-saas\\a.md",
      "./corpus//music-saas/./a.md",
      "/corpus/music-saas/a.md",
      "corpus/music-saas/sub/../a.md",
      "corpus\\music-saas\\\\a.md",
    ]) {
      const result = chunk(content, UNSPLIT_OPTIONS, rawSource);
      expect(result).toEqual(canonical);
      expect(result.map((draft) => draft.source)).toEqual(["corpus/music-saas/a.md"]);
      expect(result.map((draft) => draft.chunkId)).toEqual(canonical.map((draft) => draft.chunkId));
    }
  });

  it("changes contentHash and chunkId when content changes", () => {
    const before = chunk("# T\nuno", UNSPLIT_OPTIONS, "corpus/music-saas/a.md");
    const after = chunk("# T\ndos", UNSPLIT_OPTIONS, "corpus/music-saas/a.md");

    expect(before).toHaveLength(1);
    expect(after).toHaveLength(1);
    const beforeChunk = before[0];
    const afterChunk = after[0];
    if (beforeChunk === undefined || afterChunk === undefined) {
      throw new Error("Expected one chunk per document");
    }
    expect(beforeChunk.heading).toBe("T");
    expect(afterChunk.heading).toBe("T");
    expect(beforeChunk.contentHash).not.toBe(afterChunk.contentHash);
    expect(beforeChunk.chunkId).not.toBe(afterChunk.chunkId);
  });

  it("derives chunkId from source, index, and content", () => {
    const chunks = chunk("# Uno\nmismo\n# Dos\nmismo", UNSPLIT_OPTIONS, "corpus/music-saas/a.md");

    expect(chunks.map(({ heading, content }) => ({ heading, content }))).toEqual([
      { heading: "Uno", content: "mismo" },
      { heading: "Dos", content: "mismo" },
    ]);
    const first = chunks[0];
    const second = chunks[1];
    if (first === undefined || second === undefined) {
      throw new Error("Expected two chunks");
    }
    expect(first.content).toBe(second.content);
    expect(first.chunkId).not.toBe(second.chunkId);
    expect(first.chunkId).toBe(expectedChunkId("corpus/music-saas/a.md", 0, "mismo"));
    expect(second.chunkId).toBe(expectedChunkId("corpus/music-saas/a.md", 1, "mismo"));

    const otherSource = chunk("# Uno\nmismo", UNSPLIT_OPTIONS, "corpus/music-saas/b.md");
    const other = otherSource[0];
    if (other === undefined) {
      throw new Error("Expected one chunk");
    }
    expect(other.content).toBe(first.content);
    expect(other.chunkId).not.toBe(first.chunkId);
    expect(other.chunkId).toBe(expectedChunkId("corpus/music-saas/b.md", 0, "mismo"));
  });

  it("normalizes CRLF and CR line endings before parsing", () => {
    const lf = "# Título\nlinea uno\n## Sub\nlinea dos\n";
    const crlf = lf.replace(/\n/g, "\r\n");
    const cr = lf.replace(/\n/g, "\r");
    const expected = chunk(lf, UNSPLIT_OPTIONS, "corpus/music-saas/a.md");

    expect(chunk(crlf, UNSPLIT_OPTIONS, "corpus/music-saas/a.md")).toEqual(expected);
    expect(chunk(cr, UNSPLIT_OPTIONS, "corpus/music-saas/a.md")).toEqual(expected);
    expect(expected.map((draft) => draft.content)).toEqual(["linea uno", "linea dos"]);
    for (const draft of expected) {
      expect(draft.content).not.toContain("\r");
    }
  });
});

const CORPUS_FILES = [
  "schema.prisma",
  "reglas-de-negocio.md",
  "arquitectura.md",
  "flujos.md",
] as const;

type CorpusFileName = (typeof CORPUS_FILES)[number];

interface CorpusDocument {
  readonly name: CorpusFileName;
  readonly source: string;
  readonly raw: string;
  readonly chunks: readonly ChunkDraft[];
}

function loadCorpus(): readonly CorpusDocument[] {
  return CORPUS_FILES.map((name) => {
    const raw = readFileSync(
      new URL(`../../../../corpus/music-saas/${name}`, import.meta.url),
      "utf8",
    );
    const source = `corpus/music-saas/${name}`;
    const chunks = chunkDocument({ source, content: raw }, DEFAULT_OPTIONS);
    return { name, source, raw, chunks };
  });
}

function extractPrismaBlocks(schema: string): Map<string, string> {
  const lines = schema.replace(/\r\n?/g, "\n").split("\n");
  const blocks = new Map<string, string>();
  let index = 0;

  while (index < lines.length) {
    const line = lines[index] ?? "";
    const match = /^(model|enum|generator|datasource)\s+([A-Za-z_][A-Za-z0-9_]*)\s*\{/.exec(line);
    if (match === null) {
      index += 1;
      continue;
    }

    const heading = `${match[1] ?? ""} ${match[2] ?? ""}`;
    const blockLines: string[] = [];
    let depth = 0;
    while (index < lines.length) {
      const current = lines[index] ?? "";
      blockLines.push(current);
      const commentStart = current.indexOf("//");
      const code = commentStart === -1 ? current : current.slice(0, commentStart);
      for (const character of code) {
        if (character === "{") {
          depth += 1;
        } else if (character === "}") {
          depth -= 1;
        }
      }
      index += 1;
      if (depth <= 0) {
        break;
      }
    }
    blocks.set(heading, blockLines.join("\n").trim());
  }

  return blocks;
}

const corpus = loadCorpus();

describe("corpus/music-saas invariants", () => {
  it("ships the four synthetic files with explicit synthetic markers", () => {
    expect(corpus.map((document) => document.name)).toEqual([...CORPUS_FILES]);

    for (const document of corpus) {
      expect(document.raw.length).toBeGreaterThan(0);
      if (document.name.endsWith(".md")) {
        expect(document.raw).toMatch(/sintétic[ao]s?\s+de\s+prueba/i);
      } else {
        const comments = document.raw
          .split(/\r?\n/)
          .filter((line) => line.trimStart().startsWith("//"))
          .join("\n");
        expect(comments).toMatch(/sintétic[ao]s?\s+de\s+prueba/i);
      }
    }
  });

  it("provides at least ten citable sections and covers the three domains", () => {
    const chunks = corpus.flatMap((document) => document.chunks);
    const headings = new Set(chunks.map((draft) => draft.heading));

    expect(headings.size).toBeGreaterThanOrEqual(10);

    for (const domain of [
      "liquidación de regalías",
      "carga de lanzamientos",
      "catálogo de artistas",
    ]) {
      expect(chunks.some((draft) => draft.heading.toLowerCase().includes(domain))).toBe(true);
      expect(corpus.some((document) => document.raw.toLowerCase().includes(domain))).toBe(true);
    }
  });

  it("documents the required business rules and edge cases", () => {
    const allRaw = corpus.map((document) => document.raw).join("\n");

    for (const rule of [
      /half-up/i,
      /arrastre negativo/i,
      /idempotencyKey/,
      /fusión de artistas|fusiones de artistas/i,
      /StatementStatus/,
      /UTC/,
      /redondeo/i,
    ]) {
      expect(allRaw, String(rule)).toMatch(rule);
    }
  });

  it("aligns schema and flows with liquidation, catalog, and release rules", () => {
    const schemaRaw = corpus.find((document) => document.name === "schema.prisma")?.raw ?? "";
    const flowsRaw = corpus.find((document) => document.name === "flujos.md")?.raw ?? "";

    expect(schemaRaw).toContain("@@unique([period, territory, currency])");
    expect(schemaRaw).toContain("model ArtistCarryForward");
    expect(schemaRaw).toContain("@@unique([artistId, currency])");
    expect(flowsRaw).toContain("no ambos `archived`");
    expect(flowsRaw).toContain(
      "No se permite fusionar un artista consigo mismo ni fusionar dos artistas archivados.",
    );
    expect(flowsRaw).toContain("`draft` a `validated`");
    expect(flowsRaw).toContain("`validated` a `queued`");
    expect(flowsRaw).toContain("`queued` a `processing`");
    expect(flowsRaw).toContain("`processing` a `published`");
    expect(flowsRaw).toContain("`validated` o `processing` a `rejected`");
    expect(flowsRaw).toContain("`published` solo puede pasar a `withdrawn`");
  });

  it("produces bounded, normalized, well-formed chunks with stable hashes", () => {
    const allowedSources = new Set(corpus.map((document) => document.source));

    for (const document of corpus) {
      expect(document.chunks.length).toBeGreaterThan(0);
      document.chunks.forEach((draft, index) => {
        expect(draft.source).toBe(document.source);
        expect(allowedSources.has(draft.source)).toBe(true);
        expect(draft.contentHash).toBe(sha256(draft.content));
        expect(draft.chunkId).toBe(expectedChunkId(document.source, index, draft.content));
      });
    }

    const allChunks = corpus.flatMap((document) => document.chunks);
    expect([...new Set(allChunks.map((draft) => draft.source))].sort()).toEqual(
      corpus.map((document) => document.source).sort(),
    );
    expect(new Set(allChunks.map((draft) => draft.chunkId)).size).toBe(allChunks.length);

    for (const draft of allChunks) {
      expect(draft.source).not.toContain("\\");
      expect(draft.source.startsWith("/")).toBe(false);
      expect(draft.source.startsWith("./")).toBe(false);
      expect(draft.heading.trim().length).toBeGreaterThan(0);
      expect(draft.content.trim().length).toBeGreaterThan(0);
      expect(draft.content.length).toBeLessThanOrEqual(500);
      expect(draft.chunkId).toMatch(/^[0-9a-f]{64}$/);
      expect(draft.contentHash).toMatch(/^[0-9a-f]{64}$/);
    }
  });

  it("contains no personal data, secrets, client data, or unsafe patterns", () => {
    const allRaw = corpus.map((document) => document.raw).join("\n");
    const forbiddenPatterns = [
      { label: "email", pattern: /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/ },
      { label: "credentialed URL", pattern: /https?:\/\/[^\s/]*@/i },
      { label: "private key block", pattern: /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/ },
      { label: "sk-style string", pattern: /\bsk-[A-Za-z0-9]{8,}\b/ },
      { label: "ghp-style string", pattern: /\bghp_[A-Za-z0-9]{10,}\b/ },
      { label: "AKIA-style string", pattern: /\bAKIA[0-9A-Z]{16}\b/ },
      { label: "phone-like number", pattern: /\b\d{3}[-.\s]\d{3}[-.\s]\d{4}\b/ },
      { label: "international phone-like number", pattern: /\+\d[\d\s().-]{7,}\d/ },
      { label: "long digit run", pattern: /\b\d{10,}\b/ },
      { label: "forbidden word", pattern: /password|passwd|secret|token|bearer/i },
      { label: "forbidden key phrase", pattern: /api[\s_-]*key/i },
    ];

    for (const { label, pattern } of forbiddenPatterns) {
      expect(allRaw, label).not.toMatch(pattern);
    }

    for (const document of corpus) {
      if (document.name.endsWith(".md")) {
        expect(document.raw, `${document.name} must not contain @`).not.toContain("@");
      }
    }
  });

  it("keeps Prisma blocks separate and exposes their block headings", () => {
    const schemaDocument = corpus.find((document) => document.name === "schema.prisma");
    if (schemaDocument === undefined) {
      throw new Error("Missing schema.prisma");
    }

    const headings = new Set(schemaDocument.chunks.map((draft) => draft.heading));
    const requiredBlocks = [
      "generator client",
      "datasource db",
      "enum ArtistStatus",
      "enum StatementStatus",
      "model Artist",
      "model ArtistAlias",
      "model Track",
      "model Release",
      "model ReleaseTrack",
      "model ReleaseUpload",
      "model Contract",
      "model RoyaltyStatement",
      "model RoyaltyLine",
      "model Payout",
      "model IngestionJob",
    ];

    expect(headings.has("corpus/music-saas/schema.prisma")).toBe(true);
    for (const heading of requiredBlocks) {
      expect(headings.has(heading), heading).toBe(true);
    }

    const blockTexts = extractPrismaBlocks(schemaDocument.raw);
    const blockHeaderPattern = /^(model|enum|generator|datasource)\s+([A-Za-z_][A-Za-z0-9_]*)\s*\{/;

    for (const draft of schemaDocument.chunks) {
      const blockHeading = /^(model|enum|generator|datasource) ([A-Za-z_][A-Za-z0-9_]*)$/.exec(
        draft.heading,
      );
      if (blockHeading !== null) {
        const blockText = blockTexts.get(draft.heading);
        expect(blockText, draft.heading).toBeDefined();
        if (blockText !== undefined) {
          expect(blockText).toContain(draft.content);
        }
      }

      for (const line of draft.content.split("\n")) {
        const header = blockHeaderPattern.exec(line);
        if (header !== null) {
          expect(draft.heading).toBe(`${header[1]} ${header[2]}`);
        }
      }
    }

    for (const heading of requiredBlocks) {
      const firstChunk = schemaDocument.chunks.find((draft) => draft.heading === heading);
      if (firstChunk === undefined) {
        throw new Error(`Missing chunk for ${heading}`);
      }
      expect(firstChunk.content.startsWith(`${heading} {`)).toBe(true);
    }
  });
});
