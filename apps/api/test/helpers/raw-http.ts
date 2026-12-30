import { connect } from "node:net";
import type { INestApplication } from "@nestjs/common";

export interface RawHttpRequestOptions {
  readonly method?: string;
  readonly path?: string;
  readonly headers?: readonly (readonly [string, string])[];
  readonly body?: string | Buffer;
  readonly omitContentLength?: boolean;
}

export interface RawHttpResponse {
  readonly status: number;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: string;
}

export async function listenApp(app: INestApplication): Promise<number> {
  await app.listen(0, "127.0.0.1");
  const address = app.getHttpServer().address();
  if (address === null || typeof address === "string") {
    throw new Error("Expected a TCP address");
  }
  return address.port;
}

export async function rawHttpRequest(
  port: number,
  options: RawHttpRequestOptions = {},
): Promise<RawHttpResponse> {
  const method = options.method ?? "POST";
  const requestPath = options.path ?? "/api/admin/ingest";
  const bodyBuffer =
    typeof options.body === "string"
      ? Buffer.from(options.body, "utf8")
      : (options.body ?? Buffer.alloc(0));
  const headers = options.headers ?? [];
  const headerLines = [
    `${method} ${requestPath} HTTP/1.1`,
    `Host: 127.0.0.1:${port}`,
    "Connection: close",
    ...headers.map(([name, value]) => `${name}: ${value}`),
  ];
  if (options.omitContentLength !== true) {
    headerLines.push(`Content-Length: ${bodyBuffer.length}`);
  }
  const headerBlock = headerLines.join("\r\n");
  const payload = Buffer.concat([Buffer.from(`${headerBlock}\r\n\r\n`, "latin1"), bodyBuffer]);

  const rawResponse = await new Promise<Buffer>((resolve, reject) => {
    const chunks: Buffer[] = [];
    const socket = connect({ host: "127.0.0.1", port });
    socket.setTimeout(15_000, () => {
      socket.destroy(new Error("Raw HTTP request timed out"));
    });
    socket.on("connect", () => {
      socket.write(payload);
    });
    socket.on("data", (chunk: Buffer) => {
      chunks.push(chunk);
    });
    socket.on("end", () => {
      resolve(Buffer.concat(chunks));
    });
    socket.on("error", (error) => {
      reject(error);
    });
  });

  return parseRawResponse(rawResponse);
}

function parseRawResponse(raw: Buffer): RawHttpResponse {
  const separator = raw.indexOf("\r\n\r\n");
  if (separator === -1) {
    throw new Error("Malformed raw HTTP response");
  }
  const headerText = raw.subarray(0, separator).toString("latin1");
  const bodyBytes = raw.subarray(separator + 4);
  const [statusLine, ...headerLines] = headerText.split("\r\n");
  const statusMatch = /^HTTP\/\d\.\d (\d{3})/.exec(statusLine ?? "");
  const statusValue = statusMatch?.[1];
  if (statusValue === undefined) {
    throw new Error("Missing HTTP status line");
  }
  const headers: Record<string, string> = {};
  for (const line of headerLines) {
    const colon = line.indexOf(":");
    if (colon === -1) {
      continue;
    }
    const name = line.slice(0, colon).trim().toLowerCase();
    const value = line.slice(colon + 1).trim();
    headers[name] = value;
  }
  const chunked = (headers["transfer-encoding"] ?? "").toLowerCase().includes("chunked");
  return {
    status: Number(statusValue),
    headers,
    body: (chunked ? decodeChunked(bodyBytes) : bodyBytes).toString("utf8"),
  };
}

function decodeChunked(body: Buffer): Buffer {
  const parts: Buffer[] = [];
  let offset = 0;
  while (offset < body.length) {
    const lineEnd = body.indexOf("\r\n", offset);
    if (lineEnd === -1) {
      break;
    }
    const sizeText = body.subarray(offset, lineEnd).toString("latin1").split(";")[0] ?? "";
    const size = Number.parseInt(sizeText, 16);
    if (!Number.isFinite(size) || size === 0) {
      break;
    }
    const start = lineEnd + 2;
    const end = start + size;
    if (end > body.length) {
      break;
    }
    parts.push(body.subarray(start, end));
    offset = end + 2;
  }
  return Buffer.concat(parts);
}
