#!/usr/bin/env node
/**
 * @tehygh/regulatory-recall-mcp
 *
 * Free MCP server for US regulatory and product-recall monitoring, built only on
 * official, keyless public APIs:
 *
 *   - Federal Register  https://www.federalregister.gov/api/v1
 *   - openFDA           https://api.fda.gov/{food,drug,device}/enforcement.json
 *   - CPSC              https://www.saferproducts.gov/RestWebServices/Recall
 *   - NHTSA             https://api.nhtsa.gov/recalls
 *
 * Free tools search and one-shot-diff the raw official data. Persistent
 * "only new" state, scheduled runs, batch scanning and RIN-level change
 * tracking across runs are offered by the maker's Apify Store Actors
 * (see the get_premium_monitors tool).
 *
 * Transports:
 *   - stdio (default):  npx -y @tehygh/regulatory-recall-mcp
 *   - Streamable HTTP:  MCP_TRANSPORT=http PORT=3000 npx -y @tehygh/regulatory-recall-mcp
 *                       (or pass --http)
 */
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { z } from "zod";
import http from "node:http";
import { truncate, todayIso, isoDaysAgo, compactYmd, isoFromAny, escapeLucene, FR_DOC_FIELDS, FR_DETAIL_FIELDS, normalizeFrDoc, normalizeFdaRecall, normalizeCpscRecall, normalizeNhtsaRecall, analyzeFrChanges, FDA_ENDPOINTS, } from "./logic.js";
const SERVER_NAME = "regulatory-recall-mcp";
const SERVER_TITLE = "@tehygh/regulatory-recall-mcp";
const VERSION = "1.0.2";
const FR_BASE = "https://www.federalregister.gov/api/v1";
const OPENFDA_BASE = "https://api.fda.gov";
const CPSC_URL = "https://www.saferproducts.gov/RestWebServices/Recall";
const NHTSA_URL = "https://api.nhtsa.gov/recalls";
const USER_AGENT = `${SERVER_TITLE}/${VERSION} (+https://apify.com/ecru_jaguar)`;
const PREMIUM = {
    store_profile: "https://apify.com/ecru_jaguar",
    catalog: "https://tehygh-hue.github.io/b2b-api-mcp-hub/",
    rest_apis: {
        status: "live on Render (all 12 family APIs) · API.market listings: in_review (not yet purchasable)",
        api_market_status: "in_review",
        items: [
            {
                name: "US Compliance & Recall Risk API",
                url: "https://us-compliance-recall-risk-api.onrender.com",
                api_market: "https://api.market/store/workflowrefugee/us-compliance-recall-risk",
                note: "Same FDA, CPSC and NHTSA recall data as search_us_recalls, as a hosted REST API.",
            },
            {
                name: "Federal Register Change-Diff Decision API",
                url: "https://federal-register-change-diff-api.onrender.com",
                api_market: "https://api.market/store/workflowrefugee/federal-register-change-diff",
                note: "Same Federal Register data as the Federal Register tools here, as a hosted REST API.",
            },
        ],
    },
    us_recall_monitor: {
        name: "US Recall Monitor — FDA (openFDA) + CPSC + NHTSA Unified Recall Feed",
        url: "https://apify.com/ecru_jaguar/us-recall-monitor",
        status: "live",
        pricing: "$1.80 per 1,000 results + $0.002 run start",
        adds_over_free_tools: [
            "onlyNew incremental mode: remembers seen recall IDs in a named key-value store and emits only fresh recalls on each scheduled run",
            "All five sources (FDA food/drug/device, CPSC, NHTSA) in one normalized dataset with keyword / brand / category / severity filters",
            "Per-source failure isolation (one agency outage does not fail the run) and 404-as-empty handling",
            "Runs on a schedule in Apify (daily alerts) or via API; dataset + CSV/JSON export",
        ],
        api_example: "POST https://api.apify.com/v2/acts/ecru_jaguar~us-recall-monitor/run-sync-get-dataset-items?token=APIFY_TOKEN",
    },
    federal_register_change_monitor: {
        name: "Federal Register Change Monitor — Effective-Date Diffs, Comment Deadlines & Delay/Correction Alerts",
        url: "https://apify.com/ecru_jaguar/federal-register-change-monitor",
        status: "live",
        pricing: "$0.003 run start + $0.0015 per document",
        adds_over_free_tools: [
            "RIN / docket-level tracking of effective dates and comment deadlines across runs (trackChanges / onlyNew state)",
            "delay / postponement / withdrawal / correction signals with previous values per rulemaking family",
            "Multiple full-text terms and filters (agency, type, CFR title, docket, RIN, significance) merged and de-duplicated",
            "One normalized row per document (39 fields): days-to-effective, comment status, E.O. 12866 significance, CFR/docket/RIN identifiers",
        ],
        api_example: "POST https://api.apify.com/v2/acts/ecru_jaguar~federal-register-change-monitor/run-sync-get-dataset-items?token=APIFY_TOKEN",
    },
    other_monitors: [
        { name: "Mastodon Fediverse Monitor", url: "https://apify.com/ecru_jaguar/mastodon-fediverse-monitor", pricing: "$0.90 / 1,000 results" },
        { name: "Hacker News Monitor", url: "https://apify.com/ecru_jaguar/apify-hacker-news-monitor", pricing: "$0.80 / 1,000 items + $0.003 run start" },
        { name: "Research Paper Monitor (arXiv + PubMed)", url: "https://apify.com/ecru_jaguar/research-paper-monitor" },
    ],
    disclosure: "Built by the maker of these Apify Actors. Free sources are official government APIs and stay free — the paid Actors add persistent state, batch scans and alerts. Not affiliated with any US government agency.",
};
function log(...args) {
    console.error(`[${SERVER_NAME}]`, ...args);
}
function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
}
class NotFoundError extends Error {
    constructor(message) {
        super(message);
        this.name = "NotFoundError";
    }
}
async function getJson(url, opts = {}) {
    const timeoutMs = opts.timeoutMs ?? 25000;
    const maxAttempts = (opts.retries ?? 2) + 1;
    let lastErr;
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), timeoutMs);
        try {
            const res = await fetch(url, {
                method: "GET",
                headers: { Accept: "application/json", "User-Agent": USER_AGENT, ...(opts.headers ?? {}) },
                signal: controller.signal,
            });
            clearTimeout(timer);
            if (res.status === 404 && opts.allow404)
                return null;
            if (res.ok)
                return (await res.json());
            if ([429, 500, 502, 503, 504].includes(res.status) && attempt < maxAttempts) {
                const retryAfter = Number(res.headers.get("retry-after"));
                await sleep(Number.isFinite(retryAfter) && retryAfter > 0 ? Math.min(retryAfter, 20) * 1000 : 800 * attempt);
                continue;
            }
            const body = truncate(await res.text().catch(() => ""), 300);
            if (res.status === 404)
                throw new NotFoundError(`Not found (HTTP 404): ${body}`);
            throw new Error(`HTTP ${res.status} from ${new URL(url).host}: ${body}`);
        }
        catch (err) {
            clearTimeout(timer);
            if (err instanceof NotFoundError)
                throw err;
            lastErr = err;
            if (attempt < maxAttempts) {
                await sleep(800 * attempt);
                continue;
            }
        }
    }
    throw lastErr instanceof Error ? lastErr : new Error("Unknown network error");
}
function describeError(err) {
    if (err instanceof Error) {
        if (err.name === "AbortError" || /aborted|timeout/i.test(err.message))
            return "The upstream API request timed out. Retry with a narrower date window.";
        return err.message;
    }
    return String(err);
}
function jsonResult(payload, isError = false) {
    const result = {
        content: [{ type: "text", text: JSON.stringify(payload, null, 2) }],
    };
    if (isError)
        result.isError = true;
    return result;
}
const ANNOTATIONS = {
    readOnlyHint: true,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: true,
};
// ---------------------------------------------------------------------------
// Federal Register
// ---------------------------------------------------------------------------
function frBaseParams(fields) {
    const p = new URLSearchParams();
    for (const f of fields)
        p.append("fields[]", f);
    return p;
}
async function searchFrDocuments(params) {
    const url = `${FR_BASE}/documents.json?${params.toString()}`;
    const data = await getJson(url, { timeoutMs: 30000 });
    return {
        results: Array.isArray(data?.results) ? data.results : [],
        count: typeof data?.count === "number" ? data.count : null,
        total_pages: typeof data?.total_pages === "number" ? data.total_pages : null,
    };
}
// ---------------------------------------------------------------------------
// Recalls (openFDA + CPSC + NHTSA)
// ---------------------------------------------------------------------------
async function fetchFdaSource(source, opts) {
    const ep = FDA_ENDPOINTS[source];
    let search = `report_date:[${compactYmd(opts.since)} TO ${compactYmd(opts.until)}]`;
    if (opts.query) {
        const q = escapeLucene(opts.query);
        search += ` AND (product_description:"${q}" OR reason_for_recall:"${q}" OR recalling_firm:"${q}" OR code_info:"${q}")`;
    }
    if (opts.classification) {
        search += ` AND classification:"${escapeLucene(opts.classification)}"`;
    }
    const params = new URLSearchParams({
        search,
        limit: String(opts.maxPerSource),
        sort: "report_date:desc",
    });
    const data = await getJson(`${OPENFDA_BASE}/${ep}/enforcement.json?${params.toString()}`, {
        allow404: true, // openFDA returns 404 NOT_FOUND for a valid query with zero matches
        timeoutMs: 25000,
    });
    const results = Array.isArray(data?.results) ? data.results : [];
    return results.map((r) => normalizeFdaRecall(source, r)).filter((r) => r !== null);
}
async function fetchCpsc(opts) {
    if (opts.classification)
        return []; // CPSC has no FDA class
    const params = new URLSearchParams({ format: "json", RecallDateStart: opts.since, RecallDateEnd: opts.until });
    const data = await getJson(`${CPSC_URL}?${params.toString()}`, { timeoutMs: 45000 });
    if (!Array.isArray(data))
        return [];
    const q = opts.query ? opts.query.toLowerCase() : null;
    const rows = data
        .filter((r) => r && typeof r === "object")
        .filter((r) => {
        if (!q)
            return true;
        const hay = `${r.Title ?? ""} ${r.Description ?? ""} ${(r.Products ?? []).map((p) => `${p?.Name ?? ""} ${p?.Description ?? ""} ${p?.Model ?? ""}`).join(" ")}`.toLowerCase();
        return q.split(/\s+/).every((term) => hay.includes(term));
    })
        .sort((a, b) => String(b.RecallDate ?? "").localeCompare(String(a.RecallDate ?? "")))
        .slice(0, opts.maxPerSource);
    return rows.map(normalizeCpscRecall).filter((r) => r !== null);
}
async function fetchNhtsa(opts) {
    if (opts.classification)
        return []; // NHTSA has no FDA class
    const pageSize = 100;
    const maxPages = 5;
    const q = opts.query ? opts.query.toLowerCase().split(/\s+/).filter(Boolean) : [];
    const collected = [];
    for (let page = 0; page < maxPages; page++) {
        const params = new URLSearchParams({
            sort: "recall573Date",
            order: "desc",
            max: String(pageSize),
            offset: String(page * pageSize),
        });
        const data = await getJson(`${NHTSA_URL}?${params.toString()}`, { timeoutMs: 25000 });
        const results = Array.isArray(data?.results) ? data.results : [];
        if (results.length === 0)
            break;
        let hitWindowStart = false;
        for (const raw of results) {
            const d = isoFromAny(raw.recall573Date || raw.createDate);
            if (!d || d < opts.since) {
                hitWindowStart = true;
                break;
            }
            if (q.length > 0) {
                const hay = `${raw.manufacturerName ?? ""} ${raw.subject ?? ""} ${raw.description ?? ""} ${raw.consequence ?? ""}`.toLowerCase();
                if (!q.every((term) => hay.includes(term)))
                    continue;
            }
            const row = normalizeNhtsaRecall(raw);
            if (row)
                collected.push(row);
            if (collected.length >= opts.maxPerSource)
                return collected;
        }
        if (hitWindowStart || results.length < pageSize)
            break;
    }
    return collected;
}
// ---------------------------------------------------------------------------
// Federal Register change tracking (one-shot, window-limited free tier)
// ---------------------------------------------------------------------------
function buildServer() {
    const server = new McpServer({ name: SERVER_TITLE, version: VERSION });
    // 1. Federal Register search ------------------------------------------------
    server.registerTool("search_federal_register_documents", {
        title: "Search Federal Register documents (rules, proposed rules, notices)",
        description: "Search the official FederalRegister.gov API (keyless, public domain) for new final rules, proposed rules, notices and presidential documents. Filter by full-text query, agency slug, document type, publication or effective date window, RIN, docket ID, CFR title and E.O. 12866 significance. Returns normalized rows with effective_on and comments_close_on dates. Free, one-shot query.",
        inputSchema: {
            query: z.string().optional().describe("Full-text search term, e.g. 'artificial intelligence' or 'delay of effective date'."),
            agencies: z.array(z.string()).optional().describe("Agency slugs, e.g. ['food-and-drug-administration','securities-and-exchange-commission']."),
            document_types: z
                .array(z.enum(["RULE", "PRORULE", "NOTICE", "PRESDOCU"]))
                .optional()
                .describe("RULE = final rule, PRORULE = proposed rule, NOTICE, PRESDOCU = presidential document."),
            published_after: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe("Publication date lower bound (YYYY-MM-DD)."),
            published_before: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe("Publication date upper bound (YYYY-MM-DD)."),
            effective_after: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe("Effective date lower bound (YYYY-MM-DD)."),
            effective_before: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe("Effective date upper bound (YYYY-MM-DD)."),
            rin: z.string().optional().describe("Regulation Identifier Number (RIN), e.g. '0910-AJ11'."),
            docket_id: z.string().optional().describe("Docket ID, e.g. 'FDA-2025-N-1225'."),
            cfr_title: z.string().optional().describe("CFR title number, e.g. '21' for FDA, '29' for Labor."),
            significant_only: z.boolean().optional().describe("Only E.O. 12866 economically significant / significant documents."),
            order: z.enum(["newest", "oldest", "relevance"]).default("newest").describe("Sort order (default newest)."),
            per_page: z.number().int().min(1).max(20).default(10).describe("Results per page, 1-20 (default 10)."),
            page: z.number().int().min(1).max(50).default(1).describe("Page number (default 1)."),
        },
        annotations: ANNOTATIONS,
    }, async (args) => {
        try {
            const p = frBaseParams(FR_DOC_FIELDS);
            p.set("order", args.order);
            p.set("per_page", String(args.per_page));
            p.set("page", String(args.page));
            if (args.query)
                p.set("conditions[term]", args.query);
            for (const a of args.agencies ?? [])
                p.append("conditions[agencies][]", a);
            for (const t of args.document_types ?? [])
                p.append("conditions[type][]", t);
            if (args.published_after)
                p.set("conditions[publication_date][gte]", args.published_after);
            if (args.published_before)
                p.set("conditions[publication_date][lte]", args.published_before);
            if (args.effective_after)
                p.set("conditions[effective_date][gte]", args.effective_after);
            if (args.effective_before)
                p.set("conditions[effective_date][lte]", args.effective_before);
            if (args.rin)
                p.set("conditions[regulation_id_number]", args.rin);
            if (args.docket_id)
                p.set("conditions[docket_id]", args.docket_id);
            if (args.cfr_title)
                p.set("conditions[cfr][title]", args.cfr_title);
            if (args.significant_only)
                p.set("conditions[significant]", "1");
            const { results, count, total_pages } = await searchFrDocuments(p);
            return jsonResult({
                source: "federalregister.gov official API (public domain)",
                fetched_at: new Date().toISOString(),
                filters: {
                    query: args.query ?? null,
                    agencies: args.agencies ?? [],
                    document_types: args.document_types ?? [],
                    published_after: args.published_after ?? null,
                    published_before: args.published_before ?? null,
                    rin: args.rin ?? null,
                    docket_id: args.docket_id ?? null,
                    cfr_title: args.cfr_title ?? null,
                    significant_only: args.significant_only ?? false,
                },
                count,
                total_pages,
                page: args.page,
                per_page: args.per_page,
                results: results.map((d) => normalizeFrDoc(d)),
            });
        }
        catch (err) {
            return jsonResult({ error: true, tool: "search_federal_register_documents", message: describeError(err) }, true);
        }
    });
    // 2. Federal Register document detail ---------------------------------------
    server.registerTool("get_federal_register_document", {
        title: "Get a Federal Register document's metadata and full-text links",
        description: "Fetch one Federal Register document by document_number (e.g. '2026-26055') from the official keyless API. Returns metadata: title, type, abstract, dates, effective date, comment close date, agencies, RIN, dockets, CFR references, significance, action, and links to the HTML, PDF, raw text and full-text JSON.",
        inputSchema: {
            document_number: z.string().min(3).describe("Federal Register document number, e.g. '2026-26055'."),
        },
        annotations: ANNOTATIONS,
    }, async (args) => {
        try {
            const docNum = args.document_number.trim();
            if (!/^[A-Za-z0-9-]+$/.test(docNum)) {
                return jsonResult({ error: true, tool: "get_federal_register_document", message: "document_number must contain only letters, digits and hyphens (e.g. 2026-26055)." }, true);
            }
            const p = frBaseParams(FR_DETAIL_FIELDS);
            const data = await getJson(`${FR_BASE}/documents/${encodeURIComponent(docNum)}.json?${p.toString()}`, { timeoutMs: 30000 });
            return jsonResult({
                source: "federalregister.gov official API (public domain)",
                fetched_at: new Date().toISOString(),
                document: {
                    ...normalizeFrDoc(data, 2000),
                    dates: data.dates ?? null,
                    correction_of: data.correction_of ?? null,
                    executive_order_number: data.executive_order_number ?? null,
                    links: {
                        html: data.html_url ?? null,
                        pdf: data.pdf_url ?? null,
                        raw_text: data.raw_text_url ?? null,
                        body_html: data.body_html_url ?? null,
                        json: data.json_url ?? null,
                    },
                },
            });
        }
        catch (err) {
            const notFound = err instanceof NotFoundError;
            return jsonResult({
                error: true,
                tool: "get_federal_register_document",
                message: notFound ? `No Federal Register document found for '${args.document_number}'.` : describeError(err),
            }, true);
        }
    });
    // 3. Federal Register one-shot change detection -----------------------------
    server.registerTool("track_federal_register_changes", {
        title: "Find Federal Register effective-date delays, comment-deadline changes and correction/withdrawal signals",
        description: "Free one-shot change detection over Federal Register documents published in a lookback window. Groups documents by RIN (or docket) and compares effective dates and comment deadlines against the previous document in the same rulemaking family, flagging delays, extensions, corrections, withdrawals, stays and revocations. Window-limited: it cannot see an earlier notice published before the window, and it keeps no state between calls. For persistent run-to-run only-new tracking use the Federal Register Change Monitor Actor (see get_premium_monitors).",
        inputSchema: {
            rin_ids: z.array(z.string()).max(5).optional().describe("RINs to watch, e.g. ['0910-AJ11']. Each RIN is queried separately."),
            agencies: z.array(z.string()).optional().describe("Agency slugs, e.g. ['food-and-drug-administration']."),
            document_types: z.array(z.enum(["RULE", "PRORULE", "NOTICE", "PRESDOCU"])).default(["RULE", "PRORULE"]).describe("Document types to scan (default RULE + PRORULE)."),
            query: z.string().optional().describe("Full-text term, e.g. 'delay of effective date'."),
            lookback_days: z.number().int().min(1).max(365).default(30).describe("How many days back to scan (default 30, max 365)."),
            max_documents: z.number().int().min(1).max(100).default(60).describe("Maximum documents to scan per query (default 60, max 100)."),
        },
        annotations: ANNOTATIONS,
    }, async (args) => {
        try {
            const until = todayIso();
            const since = isoDaysAgo(args.lookback_days);
            const queries = [];
            const baseParams = () => {
                const p = frBaseParams(FR_DOC_FIELDS);
                p.set("order", "oldest");
                p.set("per_page", String(Math.min(args.max_documents, 100)));
                p.set("page", "1");
                p.set("conditions[publication_date][gte]", since);
                p.set("conditions[publication_date][lte]", until);
                for (const t of args.document_types ?? [])
                    p.append("conditions[type][]", t);
                for (const a of args.agencies ?? [])
                    p.append("conditions[agencies][]", a);
                if (args.query)
                    p.set("conditions[term]", args.query);
                return p;
            };
            if (args.rin_ids && args.rin_ids.length > 0) {
                for (const rin of args.rin_ids) {
                    const p = baseParams();
                    p.set("conditions[regulation_id_number]", rin);
                    queries.push(p);
                }
            }
            else {
                queries.push(baseParams());
            }
            const seen = new Set();
            const docs = [];
            const errors = [];
            for (const p of queries) {
                try {
                    const { results } = await searchFrDocuments(p);
                    for (const d of results) {
                        const key = String(d.document_number ?? "");
                        if (!key || seen.has(key))
                            continue;
                        seen.add(key);
                        docs.push(d);
                    }
                }
                catch (err) {
                    errors.push(describeError(err));
                }
            }
            docs.splice(args.max_documents);
            const { changes, familyCount, scanned } = analyzeFrChanges(docs);
            const countsByType = {};
            for (const c of changes)
                for (const t of c.change_types)
                    countsByType[t] = (countsByType[t] ?? 0) + 1;
            return jsonResult({
                source: "federalregister.gov official API (public domain)",
                fetched_at: new Date().toISOString(),
                window: { since, until, lookback_days: args.lookback_days },
                filters: {
                    rin_ids: args.rin_ids ?? [],
                    agencies: args.agencies ?? [],
                    document_types: args.document_types,
                    query: args.query ?? null,
                },
                scanned_documents: scanned,
                families: familyCount,
                summary: { documents_with_changes: changes.length, counts_by_change_type: countsByType },
                changes,
                errors: errors.length > 0 ? errors : undefined,
                note: "One-shot comparison over documents published inside the window only. A delay/correction whose earlier notice was published before the window is not visible, and nothing is remembered between calls. For persistent only-new state, scheduled runs and 39-field rows, use the Federal Register Change Monitor Actor.",
                premium: {
                    actor: "Federal Register Change Monitor",
                    url: PREMIUM.federal_register_change_monitor.url,
                    status: PREMIUM.federal_register_change_monitor.status,
                    pricing: PREMIUM.federal_register_change_monitor.pricing,
                    store_profile: PREMIUM.store_profile,
                    disclosure: PREMIUM.disclosure,
                },
            });
        }
        catch (err) {
            return jsonResult({ error: true, tool: "track_federal_register_changes", message: describeError(err) }, true);
        }
    });
    // 4. US recall search ---------------------------------------------------------
    server.registerTool("search_us_recalls", {
        title: "Search US product recalls (FDA openFDA + CPSC + NHTSA)",
        description: "Search official, keyless US recall feeds in one call: FDA food, drug and medical-device enforcement reports (openFDA), CPSC consumer-product recalls (SaferProducts) and NHTSA vehicle recalls. Returns a normalized list with source, recall ID, date, brand, product, reason, classification/severity and official URL, plus per-source counts and any source errors. Free, one-shot query — for scheduled only-new monitoring across runs use the US Recall Monitor Actor (see get_premium_monitors).",
        inputSchema: {
            query: z.string().optional().describe("Keyword(s) matched against product description, reason, recalling firm / manufacturer (e.g. 'milk', 'stroller', 'toyota air bag')."),
            sources: z
                .array(z.enum(["fda_food", "fda_drug", "fda_device", "cpsc", "nhtsa"]))
                .optional()
                .describe("Sources to query (default: all five)."),
            days_back: z.number().int().min(1).max(365).default(30).describe("Lookback window in days (default 30, max 365)."),
            classification: z.enum(["Class I", "Class II", "Class III"]).optional().describe("FDA enforcement class filter. Applies to FDA sources only (CPSC/NHTSA publish no class)."),
            max_per_source: z.number().int().min(1).max(20).default(5).describe("Max results per source (default 5, max 20)."),
            limit: z.number().int().min(1).max(50).default(20).describe("Max total results returned (default 20, max 50)."),
        },
        annotations: ANNOTATIONS,
    }, async (args) => {
        try {
            const until = todayIso();
            const since = isoDaysAgo(args.days_back);
            const sources = args.sources && args.sources.length > 0 ? args.sources : ["fda_food", "fda_drug", "fda_device", "cpsc", "nhtsa"];
            const opts = { since, until, query: args.query?.trim() || undefined, classification: args.classification, maxPerSource: args.max_per_source };
            const tasks = sources.map(async (source) => {
                let rows;
                if (source === "fda_food" || source === "fda_drug" || source === "fda_device") {
                    rows = await fetchFdaSource(source, opts);
                }
                else if (source === "cpsc") {
                    rows = await fetchCpsc(opts);
                }
                else {
                    rows = await fetchNhtsa(opts);
                }
                return { source, rows };
            });
            const settled = await Promise.allSettled(tasks);
            const countsBySource = {};
            const sourceErrors = [];
            let all = [];
            settled.forEach((res, i) => {
                const source = sources[i];
                if (res.status === "fulfilled") {
                    countsBySource[source] = res.value.rows.length;
                    all = all.concat(res.value.rows);
                }
                else {
                    countsBySource[source] = 0;
                    sourceErrors.push({ source, message: describeError(res.reason) });
                }
            });
            all.sort((a, b) => String(b.report_date ?? b.recall_date ?? "").localeCompare(String(a.report_date ?? a.recall_date ?? "")));
            const totalBeforeLimit = all.length;
            const results = all.slice(0, args.limit);
            const severityCounts = { high: 0, medium: 0, low: 0, unknown: 0 };
            const classCounts = {};
            for (const r of results) {
                severityCounts[r.severity] = (severityCounts[r.severity] ?? 0) + 1;
                const cls = r.classification ?? "unclassified";
                classCounts[cls] = (classCounts[cls] ?? 0) + 1;
            }
            return jsonResult({
                source: "official US government APIs (openFDA, CPSC SaferProducts, NHTSA) — keyless",
                fetched_at: new Date().toISOString(),
                window: { since, until, days_back: args.days_back },
                query: args.query?.trim() || null,
                classification_filter: args.classification ?? null,
                sources_queried: sources,
                counts_by_source: countsBySource,
                total_before_limit: totalBeforeLimit,
                severity_counts: severityCounts,
                classification_counts: classCounts,
                source_errors: sourceErrors.length > 0 ? sourceErrors : undefined,
                results,
                notes: [
                    "openFDA enforcement reports are published weekly and can lag recall initiation by weeks; CPSC/NHTSA have no FDA-style class — severity for those sources is a heuristic labelled in severity_basis.",
                    "openFDA returning zero matches is normal, not an error (treated as an empty list).",
                    "Informational only — verify every item against the official notice (each result has url). Not affiliated with FDA, CPSC or NHTSA.",
                ],
                premium: {
                    actor: "US Recall Monitor",
                    url: PREMIUM.us_recall_monitor.url,
                    status: PREMIUM.us_recall_monitor.status,
                    pricing: PREMIUM.us_recall_monitor.pricing,
                    store_profile: PREMIUM.store_profile,
                    disclosure: PREMIUM.disclosure,
                },
            });
        }
        catch (err) {
            return jsonResult({ error: true, tool: "search_us_recalls", message: describeError(err) }, true);
        }
    });
    // 5. Premium monitors (lead magnet) ------------------------------------------
    server.registerTool("get_premium_monitors", {
        title: "Premium US recall and Federal Register monitors (scheduled, only-new, cross-run diffs)",
        description: "Read-only catalog of the maker's paid Apify Store Actors (both live), which add what the free one-shot tools here cannot: persistent only-new state across runs, scheduled alerts via Apify Tasks, batch scanning, RIN-level effective-date change tracking and normalized 39-field datasets. No external calls: returns static JSON with the store profile, monitors (name, actor URL, status, pricing, run summary), how to run them on Apify with an API token, the hosted REST API alternatives (live on Render; API.market listings in review), the hub catalog link, the free alternatives in this server, and a required disclosure. prices and disclosure are included — mention both when recommending a monitor. topic='all' (default) lists recall and Federal Register monitors plus other monitors; 'recalls' or 'federal_register' narrows the list.",
        inputSchema: {
            topic: z.enum(["all", "recalls", "federal_register"]).default("all").describe("Which monitors to list: 'all' (default) = recalls + federal_register + other monitors, 'recalls' = US Recall Monitor only, 'federal_register' = Federal Register Change Monitor only."),
        },
        annotations: { ...ANNOTATIONS, openWorldHint: true },
    }, async (args) => {
        const out = {
            fetched_at: new Date().toISOString(),
            store_profile: PREMIUM.store_profile,
            catalog: PREMIUM.catalog,
            rest_apis: PREMIUM.rest_apis,
            disclosure: PREMIUM.disclosure,
            how_to_run_on_apify: "Apify Actors run from the console, on a schedule (Tasks), or via the Apify API: POST https://api.apify.com/v2/acts/<actor-id>/run-sync-get-dataset-items?token=APIFY_TOKEN. Every run returns dataset items in JSON/CSV.",
            free_alternative: "search_us_recalls, search_federal_register_documents, get_federal_register_document and track_federal_register_changes in this MCP server query the same official APIs for free, one call at a time.",
        };
        if (args.topic !== "federal_register")
            out.us_recall_monitor = PREMIUM.us_recall_monitor;
        if (args.topic !== "recalls")
            out.federal_register_change_monitor = PREMIUM.federal_register_change_monitor;
        if (args.topic === "all")
            out.other_monitors = PREMIUM.other_monitors;
        return jsonResult(out);
    });
    return server;
}
// ---------------------------------------------------------------------------
// Streamable HTTP transport (stateless) for hosted deployments
// ---------------------------------------------------------------------------
const MAX_BODY_BYTES = 2 * 1024 * 1024;
function readBody(req) {
    return new Promise((resolve, reject) => {
        const chunks = [];
        let size = 0;
        req.on("data", (chunk) => {
            size += chunk.length;
            if (size > MAX_BODY_BYTES) {
                reject(new Error("Request body too large."));
                req.destroy();
                return;
            }
            chunks.push(chunk);
        });
        req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
        req.on("error", reject);
    });
}
function sendJson(res, status, payload) {
    const body = JSON.stringify(payload);
    res.writeHead(status, { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(body) });
    res.end(body);
}
async function startHttpServer() {
    const port = Number(process.env.PORT || 3000);
    const host = process.env.HOST || "0.0.0.0";
    const httpServer = http.createServer(async (req, res) => {
        const url = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);
        if (req.method === "GET" && url.pathname === "/health") {
            sendJson(res, 200, { status: "ok", server: SERVER_TITLE, version: VERSION, transport: "streamable-http" });
            return;
        }
        if (url.pathname === "/mcp") {
            if (req.method !== "POST") {
                res.setHeader("Allow", "POST");
                sendJson(res, 405, {
                    jsonrpc: "2.0",
                    error: { code: -32000, message: "Method not allowed. This stateless server only accepts POST /mcp." },
                    id: null,
                });
                return;
            }
            try {
                const raw = await readBody(req);
                const body = raw ? JSON.parse(raw) : undefined;
                const server = buildServer();
                const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
                res.on("close", () => {
                    void transport.close();
                    void server.close();
                });
                await server.connect(transport);
                await transport.handleRequest(req, res, body);
            }
            catch (err) {
                if (!res.headersSent) {
                    sendJson(res, 400, { jsonrpc: "2.0", error: { code: -32700, message: describeError(err) }, id: null });
                }
            }
            return;
        }
        sendJson(res, 404, { error: "Not found. Use POST /mcp (MCP Streamable HTTP) or GET /health." });
    });
    await new Promise((resolve) => httpServer.listen(port, host, resolve));
    log(`Streamable HTTP MCP server listening on http://${host}:${port}/mcp (health: /health)`);
}
async function startStdioServer() {
    const server = buildServer();
    const transport = new StdioServerTransport();
    await server.connect(transport);
    log(`stdio MCP server started (v${VERSION})`);
}
async function main() {
    const useHttp = process.argv.includes("--http") || (process.env.MCP_TRANSPORT || "").toLowerCase() === "http";
    if (useHttp)
        await startHttpServer();
    else
        await startStdioServer();
}
main().catch((err) => {
    log("fatal:", err);
    process.exit(1);
});
