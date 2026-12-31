// Preload that blocks and records outbound network access while allowing loopback.
import fs from "node:fs";
import http from "node:http";
import https from "node:https";
import dns from "node:dns";

const LOG = process.env.BLOCKED_NETWORK_LOG;

function log(kind, target) {
  if (LOG) fs.appendFileSync(LOG, `${kind} ${String(target)}\n`);
}

function isLoopback(host) {
  return (
    host === "127.0.0.1" || host === "localhost" || host === "::1" || host === "::ffff:127.0.0.1"
  );
}

function hostOf(input, options) {
  if (typeof input === "string") {
    try {
      return new URL(input).hostname;
    } catch {
      return "";
    }
  }
  if (input instanceof URL) return input.hostname;
  const optionsObject = input && typeof input === "object" ? input : options || {};
  return optionsObject.hostname || optionsObject.host || "";
}

const originalLookup = dns.lookup;
dns.lookup = function lookup(hostname, options, callback) {
  if (isLoopback(hostname)) return originalLookup.call(this, hostname, options, callback);
  const done = typeof options === "function" ? options : callback;
  log("DNS", hostname);
  if (typeof done === "function") {
    process.nextTick(() => done(Object.assign(new Error("blocked"), { code: "ENOTFOUND" })));
  }
};

if (dns.promises && dns.promises.lookup) {
  const originalPromiseLookup = dns.promises.lookup;
  dns.promises.lookup = async function lookup(hostname, options) {
    if (isLoopback(hostname)) return originalPromiseLookup.call(this, hostname, options);
    log("DNS_PROMISES", hostname);
    throw Object.assign(new Error("blocked"), { code: "ENOTFOUND" });
  };
}

for (const transport of [http, https]) {
  for (const method of ["request", "get"]) {
    const original = transport[method];
    transport[method] = function blocked(input, options, callback) {
      const host = hostOf(input, options);
      if (host && !isLoopback(host)) {
        log("HTTP", `${method} ${host}`);
        throw Object.assign(new Error("blocked network access"), { code: "ECONNREFUSED" });
      }
      return original.call(this, input, options, callback);
    };
  }
}

if (typeof globalThis.fetch === "function") {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async function blockedFetch(input) {
    const url = typeof input === "string" ? input : input?.url || String(input);
    let host = "";
    try {
      host = new URL(url).hostname;
    } catch {
      host = "";
    }
    if (!isLoopback(host)) {
      log("FETCH", host);
      throw new TypeError("blocked fetch");
    }
    return originalFetch.call(this, input);
  };
}
