// proxy.mjs
// Zero-Dependency Loopback PII Scrubbing & Rehydrating Firewall Proxy (<15ms overhead).
import http from "node:http";
import { pathToFileURL } from "node:url";

const PII_PATTERNS = [
  { type: "SSN",   re: /\b\d{3}-\d{2}-\d{4}\b/g },
  { type: "CARD",  re: /\b(?:\d[ -]*?){13,16}\b/g },
  { type: "EMAIL", re: /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g },
  { type: "PHONE", re: /\b(?:\+?1[-.\s]?)?\(?\d{3}\)?[-.\s]?\d{3}[-.\s]?\d{4}\b/g },
  { type: "KEY",   re: /\b(?:sk-[A-Za-z0-9]{20,}|AKIA[0-9A-Z]{16})\b/g }
];

export function createSessionVault() {
  const forwardMap = new Map();
  const reverseMap = new Map();
  const counters = Object.create(null);

  function scrubText(text) {
    let out = String(text);
    for (const { type, re } of PII_PATTERNS) {
      out = out.replace(re, (match) => {
        if (forwardMap.has(match)) return forwardMap.get(match);
        counters[type] = (counters[type] || 0) + 1;
        const placeholder = `[${type}_${counters[type]}]`;
        forwardMap.set(match, placeholder);
        reverseMap.set(placeholder, match);
        return placeholder;
      });
    }
    return out;
  }

  function rehydrateText(text) {
    let out = String(text);
    for (const [placeholder, realVal] of reverseMap.entries()) {
      out = out.split(placeholder).join(realVal);
    }
    return out;
  }

  return { scrubText, rehydrateText, stats: () => ({ redactedEntities: forwardMap.size }) };
}

export function startPiiFirewallServer({ listenPort = 8787, upstreamHandler } = {}) {
  const server = http.createServer(async (req, res) => {
    if (req.method !== "POST") {
      res.writeHead(405, { "content-type": "application/json" });
      return res.end(JSON.stringify({ error: "POST /v1/chat/completions required" }));
    }
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const rawBody = Buffer.concat(chunks).toString("utf8");
    const vault = createSessionVault();
    const scrubbedBody = vault.scrubText(rawBody);
    const upstreamRawReply = await upstreamHandler(scrubbedBody, req.headers);
    const restoredReply = vault.rehydrateText(upstreamRawReply);
    res.writeHead(200, {
      "content-type": "application/json",
      "x-pii-redacted-count": String(vault.stats().redactedEntities)
    });
    res.end(restoredReply);
  });
  return new Promise((resolve) => {
    server.listen(listenPort, "127.0.0.1", () => resolve(server));
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const v = createSessionVault();
  const clean = v.scrubText("Patient Jane (SSN 123-45-6789, email jane@clinic.org) called 555-867-5309.");
  const back = v.rehydrateText("Confirmed appointment for [EMAIL_1] at [PHONE_1].");
  console.log({ clean, back, stats: v.stats() });
}
