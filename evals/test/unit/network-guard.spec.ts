import dns from "node:dns";
import http from "node:http";
import { describe, expect, it } from "vitest";

describe("hermetic network preload", () => {
  it("blocks outbound fetch to non-loopback hosts", async () => {
    await expect(fetch("https://example.com")).rejects.toThrow("blocked fetch");
  });

  it("blocks non-loopback node http requests", () => {
    expect(() => http.get("http://example.com")).toThrow("blocked network access");
  });

  it("blocks non-loopback dns lookups", async () => {
    await expect(dns.promises.lookup("example.com")).rejects.toMatchObject({ code: "ENOTFOUND" });
  });

  it("allows loopback http servers needed by local tests", async () => {
    const server = http.createServer((_request, response) => {
      response.writeHead(200);
      response.end("ok");
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    try {
      const address = server.address();
      if (address === null || typeof address === "string") {
        throw new Error("Expected a TCP address");
      }
      const response = await fetch(`http://127.0.0.1:${address.port}/`);
      expect(response.status).toBe(200);
      expect(await response.text()).toBe("ok");
    } finally {
      await new Promise<void>((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
      });
    }
  });
});
