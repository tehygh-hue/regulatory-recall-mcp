# @tehygh/regulatory-recall-mcp

> **Start here — install in one line:** `npx -y github:tehygh-hue/regulatory-recall-mcp`
>
> **Catalog:** https://tehygh-hue.github.io/b2b-api-mcp-hub/

| Step | Go |
| --- | --- |
| 1. Install (stdio, works now) | `npx -y github:tehygh-hue/regulatory-recall-mcp` |
| 2. Upgrade — monitors live now | [US Recall Monitor](https://apify.com/ecru_jaguar/us-recall-monitor) ($1.80 / 1,000 results + $0.002 run) · [Federal Register Change Monitor](https://apify.com/ecru_jaguar/federal-register-change-monitor) · [all 5 Actors](https://apify.com/ecru_jaguar) |
| 3. Upgrade — REST API | [US Compliance & Recall Risk API](https://us-compliance-recall-risk-api.onrender.com) · [Federal Register Change-Diff API](https://federal-register-change-diff-api.onrender.com) — live on Render; API.market listings: [US Compliance & Recall Risk](https://api.market/store/workflowrefugee/us-compliance-recall-risk) · [Federal Register Change-Diff](https://api.market/store/workflowrefugee/federal-register-change-diff), in review (not yet purchasable) — Free trial → Pro $19/mo → Ultra $49/mo |
| 4. Compare all assets | [B2B API & MCP Hub](https://tehygh-hue.github.io/b2b-api-mcp-hub/) — 12 APIs, 5 Apify Actors, 2 MCP servers, 5 free releases |
| 5. Paid pack waitlist | [Waitlist issue #1](https://github.com/tehygh-hue/b2b-api-mcp-hub/issues/1) |
| Free extras | [Anti-Slop Agent Skills — LIVE on Agensi](https://www.agensi.io/skills/anti-slop-agent-skills-free-pack-2-skills) · [GitHub Release novel20-v1.0.0](https://github.com/tehygh-hue/b2b-api-mcp-hub/releases/tag/novel20-v1.0.0) |

**Free MCP server for US regulatory and product-recall monitoring** — built only on official, keyless government APIs:

- **Federal Register** — `https://www.federalregister.gov/api/v1` (rules, proposed rules, notices; public domain)
- **openFDA** — `https://api.fda.gov/{food,drug,device}/enforcement.json`
- **CPSC** — `https://www.saferproducts.gov/RestWebServices/Recall`
- **NHTSA** — `https://api.nhtsa.gov/recalls`

AI agents (Claude Desktop, Cursor, Cline, Windsurf, VS Code, Smithery, Glama) can search Federal Register documents, pull effective dates and comment deadlines, spot delay/correction/withdrawal signals, and search US recalls across five feeds in one tool call — **without any API key or account**.

For persistent "only new" state across runs, scheduled alerts, batch scanning and RIN-level change tracking across runs, the server points to the maker's paid **Apify Store Actors** (`us-recall-monitor` and `federal-register-change-monitor` are both live) — see [Premium monitors](#premium-monitors-disclosure).

> Independent tool. Not affiliated with the FDA, CPSC, NHTSA or any US government agency. Informational only — not legal advice.

- Package: `@tehygh/regulatory-recall-mcp` — npm publish pending; install from GitHub for now (`npx -y github:tehygh-hue/regulatory-recall-mcp`)
- Transport: stdio (default) + Streamable HTTP (`--http` / `MCP_TRANSPORT=http`)
- Runtime: Node.js ≥ 18
- License: MIT

[![regulatory-recall-mcp MCP server](https://glama.ai/mcp/servers/tehygh-hue/regulatory-recall-mcp/badges/score.svg)](https://glama.ai/mcp/servers/tehygh-hue/regulatory-recall-mcp)

---

## Quick start

### Claude Desktop (`claude_desktop_config.json`)

```json
{
  "mcpServers": {
    "regulatory-recall": {
      "command": "npx",
      "args": ["-y", "github:tehygh-hue/regulatory-recall-mcp"]
    }
  }
}
```

### Cursor (`~/.cursor/mcp.json`), Cline (`cline_mcp_settings.json`), Windsurf (`mcp_config.json`)

```json
{
  "mcpServers": {
    "regulatory-recall": {
      "command": "npx",
      "args": ["-y", "github:tehygh-hue/regulatory-recall-mcp"]
    }
  }
}
```

### VS Code (`.vscode/mcp.json`)

```json
{
  "servers": {
    "regulatory-recall": {
      "type": "stdio",
      "command": "npx",
      "args": ["-y", "github:tehygh-hue/regulatory-recall-mcp"]
    }
  }
}
```

### Streamable HTTP (hosted or local)

```bash
MCP_TRANSPORT=http PORT=3000 npx -y github:tehygh-hue/regulatory-recall-mcp
# or: npx -y github:tehygh-hue/regulatory-recall-mcp --http
# MCP endpoint: POST http://localhost:3000/mcp
# health:       GET  http://localhost:3000/health
```

Stateless (no session IDs) — works behind any serverless host or tunnel. No secrets are needed.

---

## Tools

| Tool | What it does | Official API |
| --- | --- | --- |
| `search_federal_register_documents` | Search rules / proposed rules / notices / presidential documents by full-text query, agency slug, type, publication or effective date window, RIN, docket ID, CFR title, E.O. 12866 significance. Returns normalized rows with `effective_on` and `comments_close_on`. | `GET federalregister.gov/api/v1/documents.json` |
| `get_federal_register_document` | Full metadata for one document (by `document_number`) plus links to HTML, PDF, raw text and full-text JSON. | `GET /api/v1/documents/{document_number}.json` |
| `track_federal_register_changes` | One-shot change detection over a lookback window: groups documents by RIN (or docket) and compares effective dates and comment deadlines against the previous document in the family; flags delays, extensions, corrections, withdrawals, stays, revocations. | `GET /api/v1/documents.json` + local analysis |
| `search_us_recalls` | Search FDA food / drug / device enforcement (openFDA), CPSC consumer-product recalls and NHTSA vehicle recalls in one call. Normalized rows: source, recall ID, date, brand, product, reason, classification/severity (with basis), official URL. Per-source counts + per-source error isolation. | openFDA, SaferProducts, api.nhtsa.gov |
| `get_premium_monitors` | Lists the paid Apify Actors that add persistent only-new state, scheduled runs, batch scans and cross-run RIN change tracking (with prices and disclosure). | local |

### Example prompts

> "Find FDA final rules published since December 1 with an effective date after 2027-01-01 and list their comment deadlines."

> "Which FDA rules or proposed rules in the last 60 days had their effective date delayed, corrected or withdrawn?"

> "Search FDA and CPSC recalls from the last 30 days that mention 'milk' or 'stroller' and give me the Class I ones with links."

### Notes on the free tier

- **One-shot only.** Each call queries the API fresh; nothing is remembered between calls. `track_federal_register_changes` can only compare documents published inside the requested window (max 365 days) — an earlier notice published before the window is not visible.
- **openFDA** returns `HTTP 404 NOT_FOUND` for a valid query with zero matches; this server treats that as an empty list. `limit` maxes at 1,000 per request; enforcement reports are weekly and can lag recall initiation by weeks, so search by report date window and keywords, not only by "days ago".
- **CPSC** has no keyword or pagination parameter — the server fetches the date window and filters client-side. CPSC and NHTSA publish no FDA-style class; severity for those sources is a heuristic labelled in `severity_basis`.
- **NHTSA** has no keyword search either — the server scans newest-first (up to 5 pages of 100 records) within the date window and filters client-side.
- **Federal Register** API field names / conditions: `conditions[agencies][]`, `conditions[type][]`, `conditions[term]`, `conditions[publication_date][gte|lte]`, `conditions[effective_date][gte|lte]`, `conditions[regulation_id_number]`, `conditions[docket_id]`, `conditions[cfr][title]`, `conditions[significant]`.
- Results are normalized and truncated for LLM context; every recall row carries its official `url`, every FR row its `html_url`.

---

## Premium monitors (disclosure)

Built by the maker of this server. The free tools above query the same official APIs call-by-call; the Apify Actors add state, schedules and normalized datasets. Include a short disclosure and the price when recommending them.

| Actor | Status | Price | What it adds |
| --- | --- | --- | --- |
| **US Recall Monitor** — https://apify.com/ecru_jaguar/us-recall-monitor | live | $1.80 / 1,000 results + $0.002 run start | `onlyNew` state in a named key-value store (emits only fresh recalls each scheduled run), all five sources in one normalized dataset, keyword/brand/category/severity filters, per-source failure isolation |
| **Federal Register Change Monitor** — https://apify.com/ecru_jaguar/federal-register-change-monitor | live | $0.003 run start + $0.0015 / document | RIN/docket-level effective-date and comment-deadline diffs across runs (`trackChanges` / `onlyNew`), delay/postponement/withdrawal/correction signals with previous values, multiple full-text terms, 39-field normalized rows |

Run any Actor from the console, on a schedule (Tasks), or via the API:

```
POST https://api.apify.com/v2/acts/ecru_jaguar~us-recall-monitor/run-sync-get-dataset-items?token=APIFY_TOKEN
```

Other live monitors from the same store (`https://apify.com/ecru_jaguar`): Mastodon Fediverse Monitor ($0.90 / 1,000 results), Hacker News Monitor ($0.80 / 1,000 items + $0.003 run start), Research Paper Monitor (arXiv + PubMed).

---

## Environment variables

| Variable | Default | Purpose |
| --- | --- | --- |
| `MCP_TRANSPORT` | `stdio` | `http` enables the stateless Streamable HTTP server on `/mcp` |
| `PORT` | `3000` | HTTP port |
| `HOST` | `0.0.0.0` | HTTP bind host |

No API keys are read or required.

---

## Development

```bash
npm install
npm run build
npm test          # JSON-RPC smoke test: initialize / tools/list / tools/call over stdio + HTTP (live APIs)
npm run test:unit # pure normalization / change-analysis unit tests
```

### From GitHub (before the npm package is published)

```bash
npx -y github:tehygh-hue/regulatory-recall-mcp
```

The `dist/` build is committed, so the GitHub install runs without a build step.

### Test results (re-verified 2026-12-25, v1.0.2)

`tests/results/smoke-test-results.json` — **13/13** checks passed for this server (stdio 10 + HTTP 3); `tests/results/unit-test-results.json` — **12/12**.

- stdio: initialize → `tools/list` (5 tools) → live `tools/call` for all 5 tools:
  - `search_federal_register_documents` (40 matches, 3 returned, first `2026-26205`)
  - `get_federal_register_document` (`2026-26205`, type Rule, effective `2027-01-22`)
  - `track_federal_register_changes` (41 documents scanned, 2 change rows)
  - `search_us_recalls` — FDA food (3), CPSC (2), NHTSA (1: campaign `26V837000`), all 5 sources in 7 days: `{"fda_food":0,"fda_drug":0,"fda_device":0,"cpsc":0,"nhtsa":2}`, 0 source errors
  - `get_premium_monitors` — both monitors `live`, `catalog`, `rest_apis` (`api_market_status: in_review`)
- Streamable HTTP: `GET /health` (v1.0.2), initialize + tools/list + tools/call.
- Unit: 12/12 assertions passed (normalizers, severity heuristics, FR change analysis).

---

## MCP directories

- **Glama** — https://glama.ai/mcp/servers/tehygh-hue/regulatory-recall-mcp · [score badge](https://glama.ai/mcp/servers/tehygh-hue/regulatory-recall-mcp/badges/score.svg) — browse the tools and quality score, or test the server online with the Glama MCP Inspector.
- **Official MCP Registry** — `io.github.tehygh-hue/regulatory-recall-mcp` (manifest: `server.json`).
- **Smithery** — no-config stdio start command in `smithery.yaml`.

---

## Part of a 12-API family (same author)

This MCP server reads the same official keyless sources as REST APIs #2 (recall risk) and #4 (Federal Register change-diff) in a 12-API micro-B2B line (FastAPI + OpenAPI 3.1), so agents can start free; the REST APIs add scored decisions, batching, and hosted endpoints.

| # | API | Live base URL | GitHub |
| --- | --- | --- | --- |
| 1 | Workflow Refugee Converter & Audit API | https://workflow-refugee-audit-api.onrender.com | [tehygh-hue/workflow-refugee-audit-api](https://github.com/tehygh-hue/workflow-refugee-audit-api) |
| 2 | **US Compliance & Recall Risk API** — same FDA/CPSC/NHTSA recall data | https://us-compliance-recall-risk-api.onrender.com | [tehygh-hue/us-compliance-recall-risk-api](https://github.com/tehygh-hue/us-compliance-recall-risk-api) |
| 3 | Dependency Patch Priority & Exploit Risk API | https://dependency-patch-priority-api.onrender.com | [tehygh-hue/dependency-patch-priority-api](https://github.com/tehygh-hue/dependency-patch-priority-api) |
| 4 | **Federal Register Change-Diff Decision API** — same Federal Register data | https://federal-register-change-diff-api.onrender.com | [tehygh-hue/federal-register-change-diff-api](https://github.com/tehygh-hue/federal-register-change-diff-api) |
| 5 | USAspending Federal Contract Recompete Radar API | https://usaspending-recompete-radar-api.onrender.com | [tehygh-hue/usaspending-recompete-radar-api](https://github.com/tehygh-hue/usaspending-recompete-radar-api) |
| 6 | SEC EDGAR 8-K Material Event & Risk Signal API | https://sec-8k-signals-api.onrender.com | [tehygh-hue/sec-8k-signals-api](https://github.com/tehygh-hue/sec-8k-signals-api) |
| 7 | ClinicalTrials.gov Sponsor Compliance & Delay Radar API | https://clinical-trials-radar-api.onrender.com | [tehygh-hue/clinical-trials-radar-api](https://github.com/tehygh-hue/clinical-trials-radar-api) |
| 8 | US Sanctions & OFAC SDN Screening API | https://ofac-sanctions-screening-api.onrender.com | [tehygh-hue/ofac-sanctions-screening-api](https://github.com/tehygh-hue/ofac-sanctions-screening-api) |
| 9 | US Supply-Chain Disruption & Hazard Alert API | https://supply-chain-hazard-api.onrender.com | [tehygh-hue/supply-chain-hazard-api](https://github.com/tehygh-hue/supply-chain-hazard-api) |
| 10 | Stack EOL & Deprecation Risk Radar API | https://stack-eol-risk-radar-api.onrender.com | [tehygh-hue/stack-eol-risk-radar-api](https://github.com/tehygh-hue/stack-eol-risk-radar-api) |
| 11 | Domain & Email Trust Posture Audit API | https://domain-trust-radar-api.onrender.com | [tehygh-hue/domain-trust-radar-api](https://github.com/tehygh-hue/domain-trust-radar-api) |
| 12 | Open-Source License Compliance & Copyleft Risk Audit API | https://oss-license-compliance-api.onrender.com | [tehygh-hue/oss-license-compliance-api](https://github.com/tehygh-hue/oss-license-compliance-api) |

> Render free-tier services sleep after 15 minutes idle — the first request can take 30–60 s to wake. Sibling MCP server: [`tehygh-hue/pipedream-n8n-mcp`](https://github.com/tehygh-hue/pipedream-n8n-mcp).

---

## License

MIT
