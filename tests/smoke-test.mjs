#!/usr/bin/env node
/**
 * Protocol smoke test for @tehygh/regulatory-recall-mcp.
 *
 * Uses the official MCP TypeScript SDK client over:
 *   - stdio (the way Claude Desktop / Cursor / Cline launch `npx` servers)
 *   - Streamable HTTP (stateless hosted mode)
 *
 * Every check goes through a real JSON-RPC handshake:
 *   initialize → tools/list → tools/call (live official APIs).
 *
 * Usage: npm run build && npm test
 */
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport, getDefaultEnvironment } from "@modelcontextprotocol/sdk/client/stdio.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { spawn } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const NODE = process.execPath;
const ENTRY = path.join(ROOT, "dist", "index.js");

const report = {
  server: "@tehygh/regulatory-recall-mcp",
  started_at: new Date().toISOString(),
  node_version: process.version,
  servers: {},
  summary: { total: 0, passed: 0, failed: 0 },
};

function record(serverKey, check, ok, detail) {
  const s = report.servers[serverKey];
  s.checks.push({ check, ok: !!ok, detail });
  report.summary.total += 1;
  if (ok) report.summary.passed += 1;
  else report.summary.failed += 1;
  console.log(`${ok ? "PASS" : "FAIL"} [${serverKey}] ${check}${detail ? " — " + detail : ""}`);
}

function parseToolJson(result) {
  const text = result?.content?.find((c) => c.type === "text")?.text ?? "";
  try {
    return JSON.parse(text);
  } catch {
    return { _raw: text };
  }
}

async function withStdioClient(env, fn) {
  const transport = new StdioClientTransport({
    command: NODE,
    args: [ENTRY],
    env: { ...getDefaultEnvironment(), ...env },
    cwd: ROOT,
    stderr: "ignore",
  });
  const client = new Client({ name: "regulatory-recall-mcp-smoke-test", version: "1.0.0" });
  await client.connect(transport); // JSON-RPC initialize handshake
  try {
    return await fn(client);
  } finally {
    await client.close().catch(() => {});
    await transport.close().catch(() => {});
  }
}

async function httpHealth(port, timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/health`);
      if (res.ok) return await res.json();
    } catch {
      /* not up yet */
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`HTTP server on port ${port} did not become healthy`);
}

async function withHttpClient(port, env, fn) {
  const child = spawn(NODE, [ENTRY, "--http"], {
    cwd: ROOT,
    env: { ...process.env, ...env, PORT: String(port), MCP_TRANSPORT: "http" },
    stdio: "ignore",
  });
  try {
    const health = await httpHealth(port);
    const transport = new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${port}/mcp`));
    const client = new Client({ name: "regulatory-recall-mcp-smoke-test-http", version: "1.0.0" });
    await client.connect(transport);
    try {
      return await fn(client, health);
    } finally {
      await client.close().catch(() => {});
      await transport.close().catch(() => {});
    }
  } finally {
    child.kill("SIGTERM");
    await new Promise((r) => setTimeout(r, 200));
  }
}

async function toolCall(client, name, args = {}, timeout = 150000) {
  return await client.callTool({ name, arguments: args }, undefined, { timeout });
}

async function testStdio() {
  const key = "regulatory-recall-mcp/stdio";
  report.servers[key] = { serverInfo: null, tools: [], checks: [] };
  await withStdioClient({}, async (client) => {
    const info = client.getServerVersion();
    report.servers[key].serverInfo = info;
    record(key, "initialize handshake", !!info?.name, `${info?.name}@${info?.version}`);

    const tools = await client.listTools();
    const toolNames = tools.tools.map((t) => t.name);
    report.servers[key].tools = toolNames;
    const expected = [
      "search_federal_register_documents",
      "get_federal_register_document",
      "track_federal_register_changes",
      "search_us_recalls",
      "get_premium_monitors",
    ];
    record(key, "tools/list returns 5 tools", expected.every((n) => toolNames.includes(n)), toolNames.join(", "));

    // 1. Federal Register search
    const t0 = Date.now();
    const fr = await toolCall(client, "search_federal_register_documents", {
      query: "artificial intelligence",
      published_after: "2026-11-01",
      per_page: 3,
    });
    const frJson = parseToolJson(fr);
    record(
      key,
      "tools/call search_federal_register_documents (live federalregister.gov)",
      fr.isError !== true && Array.isArray(frJson.results) && frJson.results.length > 0 && !!frJson.results[0].document_number,
      `count=${frJson.count}, returned=${frJson.results?.length}, first=${frJson.results?.[0]?.document_number}, ${Date.now() - t0}ms`
    );

    // 2. Federal Register document detail
    const docNum = frJson.results?.[0]?.document_number ?? "2026-26055";
    const doc = await toolCall(client, "get_federal_register_document", { document_number: docNum });
    const docJson = parseToolJson(doc);
    record(
      key,
      "tools/call get_federal_register_document (live)",
      doc.isError !== true && docJson.document?.document_number === docNum && !!docJson.document?.links?.html,
      `doc=${docJson.document?.document_number}, type=${docJson.document?.type}, effective_on=${docJson.document?.effective_on}`
    );

    // 3. Federal Register one-shot change detection
    const t2 = Date.now();
    const changes = await toolCall(client, "track_federal_register_changes", {
      agencies: ["food-and-drug-administration"],
      document_types: ["RULE", "PRORULE"],
      lookback_days: 60,
      max_documents: 50,
    });
    const chJson = parseToolJson(changes);
    record(
      key,
      "tools/call track_federal_register_changes (live)",
      changes.isError !== true && typeof chJson.scanned_documents === "number" && typeof chJson.families === "number" && !!chJson.premium?.url,
      `scanned=${chJson.scanned_documents}, families=${chJson.families}, changes=${chJson.changes?.length}, ${Date.now() - t2}ms`
    );

    // 4. US recalls — FDA food (keyword)
    const t3 = Date.now();
    const fda = await toolCall(client, "search_us_recalls", { query: "milk", sources: ["fda_food"], days_back: 120, max_per_source: 3 });
    const fdaJson = parseToolJson(fda);
    record(
      key,
      "tools/call search_us_recalls [fda_food] (live openFDA)",
      fda.isError !== true && Array.isArray(fdaJson.results) && fdaJson.results.length > 0 && fdaJson.results[0].source === "fda_food",
      `returned=${fdaJson.results?.length}, total=${fdaJson.total_before_limit}, first=${fdaJson.results?.[0]?.recall_id}, ${Date.now() - t3}ms`
    );

    // 5. US recalls — CPSC (keyword)
    const t4 = Date.now();
    const cpsc = await toolCall(client, "search_us_recalls", { sources: ["cpsc"], days_back: 60, max_per_source: 2 });
    const cpscJson = parseToolJson(cpsc);
    record(
      key,
      "tools/call search_us_recalls [cpsc] (live SaferProducts)",
      cpsc.isError !== true && Array.isArray(cpscJson.results) && cpscJson.results.length > 0 && cpscJson.results[0].source === "cpsc",
      `returned=${cpscJson.results?.length}, first=${cpscJson.results?.[0]?.recall_id}, ${Date.now() - t4}ms`
    );

    // 6. US recalls — NHTSA (keyword, newest-first scan)
    const t5 = Date.now();
    const nhtsa = await toolCall(client, "search_us_recalls", { query: "rearview", sources: ["nhtsa"], days_back: 14, max_per_source: 3 });
    const nhtsaJson = parseToolJson(nhtsa);
    record(
      key,
      "tools/call search_us_recalls [nhtsa] (live NHTSA)",
      nhtsa.isError !== true && Array.isArray(nhtsaJson.results) && nhtsaJson.results.every((r) => r.source === "nhtsa"),
      `returned=${nhtsaJson.results?.length}, first=${nhtsaJson.results?.[0]?.recall_id ?? "none"}, ${Date.now() - t5}ms`
    );

    // 7. all-sources smoke (no keyword, short window)
    const t6 = Date.now();
    const all = await toolCall(client, "search_us_recalls", { days_back: 7, max_per_source: 2, limit: 10 });
    const allJson = parseToolJson(all);
    record(
      key,
      "tools/call search_us_recalls [all sources, 7d] (live)",
      all.isError !== true && Array.isArray(allJson.results) && Object.keys(allJson.counts_by_source ?? {}).length === 5,
      `sources=${JSON.stringify(allJson.counts_by_source)}, errors=${allJson.source_errors?.length ?? 0}, ${Date.now() - t6}ms`
    );

    // 8. lead magnet tool
    const prem = await toolCall(client, "get_premium_monitors", {});
    const pJson = parseToolJson(prem);
    const premText = JSON.stringify(pJson);
    record(
      key,
      "tools/call get_premium_monitors",
      prem.isError !== true &&
        pJson.us_recall_monitor?.url === "https://apify.com/ecru_jaguar/us-recall-monitor" &&
        pJson.us_recall_monitor?.status === "live" &&
        pJson.federal_register_change_monitor?.url === "https://apify.com/ecru_jaguar/federal-register-change-monitor" &&
        pJson.federal_register_change_monitor?.status === "live" &&
        !premText.includes("listing_pending") &&
        pJson.catalog === "https://tehygh-hue.github.io/b2b-api-mcp-hub/" &&
        pJson.rest_apis?.api_market_status === "in_review" &&
        Array.isArray(pJson.rest_apis?.items) &&
        pJson.rest_apis.items.length === 2,
      `live=${pJson.us_recall_monitor?.status}, fr=${pJson.federal_register_change_monitor?.status}, catalog=${pJson.catalog ?? "none"}, rest_api_status=${pJson.rest_apis?.api_market_status ?? "none"}`
    );
  });
}

async function testHttp() {
  const key = "regulatory-recall-mcp/http";
  report.servers[key] = { serverInfo: null, tools: [], checks: [] };
  const port = 3918;
  await withHttpClient(port, {}, async (client, health) => {
    record(key, "GET /health", health?.status === "ok", JSON.stringify(health));
    const tools = await client.listTools();
    report.servers[key].tools = tools.tools.map((t) => t.name);
    report.servers[key].serverInfo = client.getServerVersion();
    record(key, "initialize + tools/list over Streamable HTTP", tools.tools.length === 5, tools.tools.map((t) => t.name).join(", "));
    const prem = await toolCall(client, "get_premium_monitors", {});
    const pJson = parseToolJson(prem);
    record(
      key,
      "tools/call over Streamable HTTP",
      prem.isError !== true &&
        !!pJson.store_profile &&
        pJson.federal_register_change_monitor?.status === "live" &&
        pJson.catalog === "https://tehygh-hue.github.io/b2b-api-mcp-hub/",
      `store=${pJson.store_profile}, fr=${pJson.federal_register_change_monitor?.status}`
    );
  });
}

async function main() {
  const failures = [];
  for (const [name, fn] of [
    ["stdio", testStdio],
    ["http", testHttp],
  ]) {
    try {
      await fn();
    } catch (err) {
      failures.push(`${name}: ${err?.stack ?? err}`);
      console.error(`SUITE ERROR [${name}]`, err);
    }
  }
  report.finished_at = new Date().toISOString();
  report.suite_errors = failures;
  const outDir = path.join(__dirname, "results");
  mkdirSync(outDir, { recursive: true });
  const outPath = path.join(outDir, "smoke-test-results.json");
  writeFileSync(outPath, JSON.stringify(report, null, 2));
  console.log(`\nSummary: ${report.summary.passed}/${report.summary.total} checks passed, ${failures.length} suite errors`);
  console.log(`Report: ${outPath}`);
  if (report.summary.failed > 0 || failures.length > 0) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
