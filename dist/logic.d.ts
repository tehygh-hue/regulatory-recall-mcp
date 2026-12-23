/**
 * Pure, network-free helpers for @tehygh/regulatory-recall-mcp
 * (normalization, severity heuristics, Federal Register change analysis).
 * Kept in a separate module so they can be unit-tested without starting the server.
 */
export declare function truncate(value: unknown, max: number): string;
export declare function cleanText(value: unknown): string;
export declare function todayIso(): string;
export declare function isoDaysAgo(days: number): string;
export declare function compactYmd(iso: string): string;
export declare function isoFromAny(value: unknown): string | null;
export declare function isIsoDate(value: unknown): value is string;
export declare function escapeLucene(value: string): string;
export declare const FR_DOC_FIELDS: string[];
export declare const FR_DETAIL_FIELDS: string[];
export declare function normalizeFrDoc(d: Record<string, any>, abstractMax?: number): Record<string, unknown>;
export type RecallSource = "fda_food" | "fda_drug" | "fda_device" | "cpsc" | "nhtsa";
export declare const FDA_ENDPOINTS: Record<string, string>;
export declare const SEVERITY_RANK: Record<string, number>;
export declare const CPSC_HIGH_RE: RegExp;
export declare const CPSC_MEDIUM_RE: RegExp;
export declare function fdaClassSeverity(classification: unknown): string;
export declare function cpscHeuristicSeverity(text: string): {
    severity: string;
    basis: string;
};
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
export declare function normalizeFdaRecall(source: RecallSource, raw: Record<string, any>): RecallRow | null;
export declare function normalizeCpscRecall(raw: Record<string, any>): RecallRow | null;
export declare function normalizeNhtsaRecall(raw: Record<string, any>): RecallRow | null;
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
export declare function classifySignals(doc: Record<string, any>): string[];
export declare function compareDateChange(prevVal: string | null, newVal: string | null, labels: {
    delayed: string;
    advanced: string;
    set: string;
    removed: string;
}): string | null;
export declare function analyzeFrChanges(docs: Record<string, any>[]): {
    changes: FrChange[];
    familyCount: number;
    scanned: number;
};
