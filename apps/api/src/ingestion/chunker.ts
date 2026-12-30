import { createHash } from "node:crypto";
import { posix } from "node:path";

export interface ChunkerOptions {
  readonly chunkSize: number;
  readonly chunkOverlap: number;
}

export interface ChunkDraft {
  readonly chunkId: string;
  readonly source: string;
  readonly heading: string;
  readonly content: string;
  readonly contentHash: string;
}

interface Section {
  readonly heading: string;
  readonly body: string;
}

interface Heading {
  readonly level: number;
  readonly title: string;
}

interface FenceLine {
  readonly marker: string;
  readonly length: number;
  readonly rest: string;
}

const ATX_HEADING = /^ {0,3}(#{1,6})[ \t]+(.+?)[ \t]*$/;
const FENCE_LINE = /^ {0,3}(`{3,}|~{3,})(.*)$/;
const PRISMA_BLOCK_HEADER =
  /^(model|enum|generator|datasource)[ \t]+([A-Za-z_][A-Za-z0-9_]*)[ \t]*\{/;

export function chunkDocument(
  document: { readonly source: string; readonly content: string },
  options: ChunkerOptions,
): readonly ChunkDraft[] {
  validateOptions(options);

  const source = normalizeSource(document.source);
  const content = normalizeLineEndings(document.content);
  if (content.trim().length === 0) {
    return [];
  }

  const sections = isPrismaSchema(source)
    ? extractPrismaSections(content, source)
    : extractMarkdownSections(content, source);

  const chunks: ChunkDraft[] = [];
  let index = 0;

  for (const section of sections) {
    const body = section.body.trim();
    if (body.length === 0) {
      continue;
    }

    for (const slice of sliceBody(body, options)) {
      if (slice.trim().length === 0) {
        continue;
      }

      const contentHash = sha256Hex(slice);
      const chunkId = sha256Hex(JSON.stringify([source, index, slice]));
      chunks.push({
        chunkId,
        source,
        heading: section.heading,
        content: slice,
        contentHash,
      });
      index += 1;
    }
  }

  return chunks;
}

function validateOptions(options: ChunkerOptions): void {
  if (!Number.isInteger(options.chunkSize) || options.chunkSize <= 0) {
    throw new RangeError("Invalid chunk size");
  }

  if (
    !Number.isInteger(options.chunkOverlap) ||
    options.chunkOverlap < 0 ||
    options.chunkOverlap >= options.chunkSize
  ) {
    throw new RangeError("Invalid chunk overlap");
  }
}

function normalizeSource(source: string): string {
  if (source.trim().length === 0) {
    throw new RangeError("Invalid source");
  }

  const normalized = posix.normalize(source.replace(/\\/g, "/"));
  const relative = normalized.replace(/^(\.\/)+/, "").replace(/^\/+/, "");
  if (
    relative.length === 0 ||
    relative === "." ||
    relative === ".." ||
    relative.startsWith("../")
  ) {
    throw new RangeError("Invalid source");
  }

  return relative;
}

function normalizeLineEndings(content: string): string {
  return content.replace(/\r\n?/g, "\n");
}

function isPrismaSchema(source: string): boolean {
  const basename = source.slice(source.lastIndexOf("/") + 1);
  return basename === "schema.prisma";
}

function extractMarkdownSections(content: string, source: string): Section[] {
  const lines = content.split("\n");
  const sections: Section[] = [];
  const headingStack: Heading[] = [];
  let currentHeading = source;
  let currentLines: string[] = [];
  let openFence: { readonly marker: string; readonly length: number } | null = null;

  const flush = (): void => {
    sections.push({ heading: currentHeading, body: currentLines.join("\n") });
    currentLines = [];
  };

  for (const line of lines) {
    const fence = parseFence(line);

    if (openFence !== null) {
      currentLines.push(line);
      if (
        fence !== null &&
        fence.marker === openFence.marker &&
        fence.length >= openFence.length &&
        fence.rest.trim().length === 0
      ) {
        openFence = null;
      }
      continue;
    }

    if (fence !== null) {
      openFence = { marker: fence.marker, length: fence.length };
      currentLines.push(line);
      continue;
    }

    const heading = parseAtxHeading(line);
    if (heading !== null) {
      flush();

      let top = headingStack[headingStack.length - 1];
      while (top !== undefined && top.level >= heading.level) {
        headingStack.pop();
        top = headingStack[headingStack.length - 1];
      }

      headingStack.push(heading);
      currentHeading = headingStack.map((entry) => entry.title).join(" > ");
      continue;
    }

    currentLines.push(line);
  }

  flush();
  return sections;
}

function parseAtxHeading(line: string): Heading | null {
  const match = ATX_HEADING.exec(line);
  if (match === null) {
    return null;
  }

  const hashes = match[1] ?? "";
  const rawTitle = match[2] ?? "";
  const title = rawTitle.replace(/[ \t]+#+[ \t]*$/, "").trim();
  if (title.length === 0) {
    return null;
  }

  return { level: hashes.length, title };
}

function parseFence(line: string): FenceLine | null {
  const match = FENCE_LINE.exec(line);
  if (match === null) {
    return null;
  }

  const run = match[1] ?? "";
  const marker = run.charAt(0);
  const rest = match[2] ?? "";
  if (marker === "`" && rest.includes("`")) {
    return null;
  }

  return { marker, length: run.length, rest };
}

function extractPrismaSections(content: string, source: string): Section[] {
  const lines = content.split("\n");
  const sections: Section[] = [];
  let looseLines: string[] = [];
  let blockLines: string[] | null = null;
  let blockHeading = "";
  let blockDepth = 0;

  const flushLoose = (): void => {
    sections.push({ heading: source, body: looseLines.join("\n") });
    looseLines = [];
  };

  const flushBlock = (): void => {
    if (blockLines !== null) {
      sections.push({ heading: blockHeading, body: blockLines.join("\n") });
      blockLines = null;
      blockHeading = "";
      blockDepth = 0;
    }
  };

  for (const line of lines) {
    if (blockLines !== null) {
      blockLines.push(line);
      blockDepth += braceDelta(line);
      if (blockDepth <= 0) {
        flushBlock();
      }
      continue;
    }

    const header = parsePrismaBlockHeader(line);
    if (header !== null) {
      flushLoose();
      blockHeading = `${header.kind} ${header.name}`;
      blockLines = [line];
      blockDepth = braceDelta(line);
      if (blockDepth <= 0) {
        flushBlock();
      }
      continue;
    }

    looseLines.push(line);
  }

  flushBlock();
  flushLoose();
  return sections;
}

function parsePrismaBlockHeader(
  line: string,
): { readonly kind: string; readonly name: string } | null {
  const match = PRISMA_BLOCK_HEADER.exec(line);
  if (match === null) {
    return null;
  }

  const kind = match[1];
  const name = match[2];
  if (kind === undefined || name === undefined) {
    return null;
  }

  return { kind, name };
}

function braceDelta(line: string): number {
  let delta = 0;
  let inString = false;

  for (let i = 0; i < line.length; i += 1) {
    const ch = line.charAt(i);

    if (inString) {
      if (ch === "\\") {
        i += 1;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }

    if (ch === '"') {
      inString = true;
    } else if (ch === "/" && line.charAt(i + 1) === "/") {
      break;
    } else if (ch === "{") {
      delta += 1;
    } else if (ch === "}") {
      delta -= 1;
    }
  }

  return delta;
}

function sliceBody(body: string, options: ChunkerOptions): readonly string[] {
  const codePoints = Array.from(body);
  if (codePoints.length <= options.chunkSize) {
    return [body];
  }

  const slices: string[] = [];
  let start = 0;

  while (start < codePoints.length) {
    const end = Math.min(start + options.chunkSize, codePoints.length);
    slices.push(codePoints.slice(start, end).join(""));

    if (end >= codePoints.length) {
      break;
    }

    start = end - options.chunkOverlap;
  }

  return slices;
}

function sha256Hex(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}
