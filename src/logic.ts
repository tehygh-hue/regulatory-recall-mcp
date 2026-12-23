/**
 * Pure, network-free helpers for @tehygh/regulatory-recall-mcp
 * (normalization, severity heuristics, Federal Register change analysis).
 * Kept in a separate module so they can be unit-tested without starting the server.
 */

export function truncate(value: unknown, max: number): string {
  const s = String(value ?? "")
    .replace(/\s+/g, " ")
    .trim();
  return s.length <= max ? s : s.slice(0, max - 1).trimEnd() + "…";
}

export function cleanText(value: unknown): string {
  return String(value ?? "")
    .replace(/\s+/g, " ")
    .trim();
}

export function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

export function isoDaysAgo(days: number): string {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() - days);
  return d.toISOString().slice(0, 10);
}

export function compactYmd(iso: string): string {
  return iso.slice(0, 4) + iso.slice(5, 7) + iso.slice(8, 10);
}

export function isoFromAny(value: unknown): string | null {
  if (value === null || value === undefined || value === "") return null;
  const s = String(value).trim();
  if (/^\d{8}$/.test(s)) return `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}`;
  const m = s.match(/^(\d{4}-\d{2}-\d{2})/);
  return m ? m[1] : null;
}

export function isIsoDate(value: unknown): value is string {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}/.test(value);
}

export function escapeLucene(value: string): string {
  return value.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/[\r\n\t]+/g, " ").trim();
}


export const FR_DOC_FIELDS = [
  "document_number",
  "title",
  "type",
  "abstract",
  "publication_date",
  "effective_on",
  "comments_close_on",
  "signing_date",
  "agencies",
  "regulation_id_numbers",
  "docket_ids",
  "cfr_references",
  "html_url",
  "pdf_url",
  "significant",
  "action",
  "dates",
  "correction_of",
];

export const FR_DETAIL_FIELDS = [
  ...FR_DOC_FIELDS,
  "raw_text_url",
  "body_html_url",
  "json_url",
  "executive_order_number",
];

export function normalizeFrDoc(d: Record<string, any>, abstractMax = 400): Record<string, unknown> {
  const agencies = Array.isArray(d.agencies) ? d.agencies : [];
  const cfr = Array.isArray(d.cfr_references) ? d.cfr_references : [];
  return {
    document_number: d.document_number ?? null,
    title: d.title ?? null,
    type: d.type ?? null,
    publication_date: d.publication_date ?? null,
    effective_on: d.effective_on ?? null,
    comments_close_on: d.comments_close_on ?? null,
    signing_date: d.signing_date ?? null,
    agencies: agencies.map((a: any) => a?.name ?? a?.raw_name).filter(Boolean),
    agency_slugs: agencies.map((a: any) => a?.slug).filter(Boolean),
    rin: d.regulation_id_numbers ?? [],
    docket_ids: d.docket_ids ?? [],
    cfr_references: cfr.map((c: any) => `${c?.title} CFR ${c?.part}`).filter((s: string) => s !== "undefined CFR undefined"),
    significant: d.significant ?? null,
    action: d.action ?? null,
    abstract: truncate(d.abstract ?? "", abstractMax),
    html_url: d.html_url ?? null,
    pdf_url: d.pdf_url ?? null,
  };
}


export type RecallSource = "fda_food" | "fda_drug" | "fda_device" | "cpsc" | "nhtsa";

const OPENFDA_BASE = "https://api.fda.gov";

export const FDA_ENDPOINTS: Record<string, string> = {
  fda_food: "food",
  fda_drug: "drug",
  fda_device: "device",
};

export const SEVERITY_RANK: Record<string, number> = { unknown: 0, low: 1, medium: 2, high: 3 };

export const CPSC_HIGH_RE = /\b(death|deaths|fatal|fatally|died|dies|strangulat\w*|suffocat\w*|drown\w*|electrocut\w*|entrap\w*)\b/i;
export const CPSC_MEDIUM_RE = /\b(injur\w*|burn\w*|fire|chok\w*|laceration\w*|fall\w*|hazard\w*|risk|tip[- ]?over|amputat\w*)\b/i;

export function fdaClassSeverity(classification: unknown): string {
  const c = cleanText(classification).toLowerCase();
  if (c === "class i") return "high";
  if (c === "class ii") return "medium";
  if (c === "class iii") return "low";
  return "unknown";
}

export function cpscHeuristicSeverity(text: string): { severity: string; basis: string } {
  if (CPSC_HIGH_RE.test(text)) return { severity: "high", basis: "heuristic from CPSC hazard text (CPSC publishes no recall class)" };
  if (CPSC_MEDIUM_RE.test(text)) return { severity: "medium", basis: "heuristic from CPSC hazard text (CPSC publishes no recall class)" };
  return { severity: "unknown", basis: "heuristic from CPSC hazard text (CPSC publishes no recall class)" };
}

export interface RecallRow {
  source: RecallSource;
  source_name: string;
  id: string;
  recall_id: string;
  title: string;
  brand: string;
  product_name: string;
  reason: string;
  classification: string | null;
  severity: string;
  severity_basis: string;
  status: string;
  recall_date: string | null;
  report_date: string | null;
  url: string;
  extra?: Record<string, unknown>;
}

export function normalizeFdaRecall(source: RecallSource, raw: Record<string, any>): RecallRow | null {
  const recallNumber = cleanText(raw.recall_number || raw.event_id);
  if (!recallNumber) return null;
  const ep = FDA_ENDPOINTS[source];
  return {
    source,
    source_name: `FDA ${ep === "food" ? "Food" : ep === "drug" ? "Drug" : "Device"} Enforcement (openFDA)`,
    id: `${source}:${recallNumber}`,
    recall_id: recallNumber,
    title: truncate(`${cleanText(raw.recalling_firm)} — ${cleanText(raw.product_description)}`, 220),
    brand: cleanText(raw.recalling_firm),
    product_name: truncate(raw.product_description, 200),
    reason: truncate(raw.reason_for_recall, 400),
    classification: raw.classification ? cleanText(raw.classification) : null,
    severity: fdaClassSeverity(raw.classification),
    severity_basis: raw.classification ? "FDA enforcement classification" : "unclassified FDA record",
    status: cleanText(raw.status),
    recall_date: isoFromAny(raw.recall_initiation_date),
    report_date: isoFromAny(raw.report_date),
    url: `${OPENFDA_BASE}/${ep}/enforcement.json?search=recall_number:%22${encodeURIComponent(recallNumber)}%22`,
    extra: {
      event_id: raw.event_id ?? null,
      distribution_pattern: truncate(raw.distribution_pattern, 160),
      product_quantity: truncate(raw.product_quantity, 120),
    },
  };
}

export function normalizeCpscRecall(raw: Record<string, any>): RecallRow | null {
  const id = cleanText(raw.RecallNumber || raw.RecallID);
  if (!id) return null;
  const products = Array.isArray(raw.Products) ? raw.Products : [];
  const productNames = products.map((p: any) => cleanText(p?.Name)).filter(Boolean).join("; ");
  const text = `${raw.Title ?? ""} ${raw.Description ?? ""} ${productNames}`;
  const { severity, basis } = cpscHeuristicSeverity(text);
  return {
    source: "cpsc",
    source_name: "CPSC Consumer Product Recalls (SaferProducts)",
    id: `cpsc:${id}`,
    recall_id: id,
    title: truncate(raw.Title, 220),
    brand: "",
    product_name: truncate(productNames || raw.Title, 200),
    reason: truncate(raw.Title, 400),
    classification: null,
    severity,
    severity_basis: basis,
    status: "",
    recall_date: isoFromAny(raw.RecallDate),
    report_date: isoFromAny(raw.LastPublishDate),
    url: cleanText(raw.URL),
    extra: {
      description: truncate(raw.Description, 400),
      units: truncate(products[0]?.NumberOfUnits, 120),
      product_types: products.map((p: any) => cleanText(p?.Type)).filter(Boolean).slice(0, 3),
    },
  };
}

export function normalizeNhtsaRecall(raw: Record<string, any>): RecallRow | null {
  const campaign = cleanText(raw.campaignId || raw.nhtsaCampaignNumber);
  if (!campaign) return null;
  const park = Boolean(raw.parkVehicleYn) || Boolean(raw.parkOutsideYn);
  const manufacturer = cleanText(raw.manufacturerName);
  const subject = cleanText(raw.subject);
  return {
    source: "nhtsa",
    source_name: "NHTSA Vehicle Recalls",
    id: `nhtsa:${campaign}`,
    recall_id: campaign,
    title: truncate(manufacturer && subject ? `${manufacturer}: ${subject}` : subject || manufacturer, 220),
    brand: manufacturer,
    product_name: truncate(subject || raw.description, 200),
    reason: truncate(subject, 400),
    classification: null,
    severity: park ? "high" : "medium",
    severity_basis: park ? "NHTSA 'do not drive' flag (park it / park outside)" : "NHTSA safety recall (NHTSA publishes no official severity class)",
    status: "",
    recall_date: isoFromAny(raw.recall573Date || raw.createDate),
    report_date: isoFromAny(raw.recall573ReceivedDate),
    url: `https://www.nhtsa.gov/recalls?nhtsaId=${encodeURIComponent(campaign)}`,
    extra: {
      component: cleanText(raw.component ?? raw.Component),
      consequence: truncate(raw.consequence, 300),
      units: raw.potaff ?? null,
      park_it: park,
    },
  };
}


export interface FrChange {
  family_key: string;
  rin: string[];
  docket_ids: string[];
  document_number: string;
  title: string;
  type: string;
  action: string | null;
  publication_date: string;
  html_url: string | null;
  effective_on: string | null;
  previous_effective_on: string | null;
  comments_close_on: string | null;
  previous_comments_close_on: string | null;
  change_types: string[];
  signals: string[];
}

export function classifySignals(doc: Record<string, any>): string[] {
  const text = `${doc.title ?? ""} ${doc.action ?? ""} ${doc.abstract ?? ""}`.toLowerCase();
  const signals: string[] = [];
  if (/\bwithdraw/.test(text)) signals.push("withdrawal");
  if (/\bcorrect(ion|ing|ed|s)?\b/.test(text)) signals.push("correction");
  if (/\bdelay(ed|ing|s)?\b|\bpostpon(e|ed|ing|ement|ements)\b|\bextend(s|ed|ing)?\b|\bextension\b/.test(text)) signals.push("delay_or_extension");
  if (/\bstay(ed|ing|s)?\b/.test(text)) signals.push("stay");
  if (/\brescind(s|ed|ing)?\b|\brescission\b|\brevok(e|ed|es|ing|ation)\b/.test(text)) signals.push("revocation");
  if (doc.correction_of) signals.push("correction_notice");
  return signals;
}

export function compareDateChange(
  prevVal: string | null,
  newVal: string | null,
  labels: { delayed: string; advanced: string; set: string; removed: string }
): string | null {
  if (prevVal === newVal) return null;
  if (!newVal) return prevVal ? labels.removed : null; // removed
  if (!prevVal) return labels.set;
  if (isIsoDate(prevVal) && isIsoDate(newVal)) {
    if (newVal > prevVal) return labels.delayed;
    if (newVal < prevVal) return labels.advanced;
    return null;
  }
  return null;
}

export function analyzeFrChanges(docs: Record<string, any>[]): { changes: FrChange[]; familyCount: number; scanned: number } {
  const byFamily = new Map<string, Record<string, any>[]>();
  for (const d of docs) {
    const rins: string[] = Array.isArray(d.regulation_id_numbers) ? d.regulation_id_numbers.filter(Boolean) : [];
    const dockets: string[] = Array.isArray(d.docket_ids) ? d.docket_ids.filter(Boolean) : [];
    const key = rins.length > 0 ? `RIN:${rins[0]}` : dockets.length > 0 ? `DOCKET:${dockets[0]}` : `DOC:${d.document_number}`;
    const list = byFamily.get(key) ?? [];
    list.push(d);
    byFamily.set(key, list);
  }

  const changes: FrChange[] = [];
  for (const [familyKey, list] of byFamily) {
    list.sort((a, b) => String(a.publication_date ?? "").localeCompare(String(b.publication_date ?? "")));
    let prev: Record<string, any> | null = null;
    for (const doc of list) {
      const signals = classifySignals(doc);
      const changeTypes: string[] = [];
      if (prev) {
        const eff = compareDateChange(isoFromAny(prev.effective_on) ?? prev.effective_on ?? null, isoFromAny(doc.effective_on) ?? doc.effective_on ?? null, {
          delayed: "effective_date_delayed",
          advanced: "effective_date_advanced",
          set: "effective_date_set",
          removed: "effective_date_removed",
        });
        if (eff) changeTypes.push(eff);
        const com = compareDateChange(prev.comments_close_on ?? null, doc.comments_close_on ?? null, {
          delayed: "comment_deadline_extended",
          advanced: "comment_deadline_shortened",
          set: "comment_deadline_set",
          removed: "comment_deadline_removed",
        });
        if (com) changeTypes.push(com);
      }
      for (const s of signals) changeTypes.push(`signal:${s}`);
      if (changeTypes.length > 0 && prev) {
        changes.push({
          family_key: familyKey,
          rin: Array.isArray(doc.regulation_id_numbers) ? doc.regulation_id_numbers : [],
          docket_ids: Array.isArray(doc.docket_ids) ? doc.docket_ids : [],
          document_number: doc.document_number,
          title: doc.title,
          type: doc.type,
          action: doc.action ?? null,
          publication_date: doc.publication_date,
          html_url: doc.html_url ?? null,
          effective_on: doc.effective_on ?? null,
          previous_effective_on: prev.effective_on ?? null,
          comments_close_on: doc.comments_close_on ?? null,
          previous_comments_close_on: prev.comments_close_on ?? null,
          change_types: Array.from(new Set(changeTypes)),
          signals,
        });
      } else if (signals.length > 0 && !prev) {
        // First document of a family with an explicit delay/correction/withdrawal signal — still worth surfacing.
        changes.push({
          family_key: familyKey,
          rin: Array.isArray(doc.regulation_id_numbers) ? doc.regulation_id_numbers : [],
          docket_ids: Array.isArray(doc.docket_ids) ? doc.docket_ids : [],
          document_number: doc.document_number,
          title: doc.title,
          type: doc.type,
          action: doc.action ?? null,
          publication_date: doc.publication_date,
          html_url: doc.html_url ?? null,
          effective_on: doc.effective_on ?? null,
          previous_effective_on: null,
          comments_close_on: doc.comments_close_on ?? null,
          previous_comments_close_on: null,
          change_types: Array.from(new Set(changeTypes)),
          signals,
        });
      }
      prev = doc;
    }
  }
  changes.sort((a, b) => String(b.publication_date).localeCompare(String(a.publication_date)));
  return { changes, familyCount: byFamily.size, scanned: docs.length };
}

// ---------------------------------------------------------------------------
// MCP server
// ---------------------------------------------------------------------------
