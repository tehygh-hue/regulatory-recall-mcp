#!/usr/bin/env node
/**
 * Network-free unit tests for the pure logic module built by @tehygh/regulatory-recall-mcp.
 * Usage: npm run build && npm run test:unit
 */
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

const rg = await import(pathToFileURL(path.join(ROOT, "dist", "logic.js")).href);

const results = [];
function test(name, fn) {
  try {
    fn();
    results.push({ name, ok: true });
    console.log(`PASS ${name}`);
  } catch (err) {
    results.push({ name, ok: false, error: String(err?.message ?? err) });
    console.log(`FAIL ${name} — ${err?.message ?? err}`);
  }
}

test("rg.isoFromAny normalizes YYYYMMDD, ISO datetimes and null", () => {
  assert.equal(rg.isoFromAny("20160808"), "2016-08-08");
  assert.equal(rg.isoFromAny("2026-12-17T00:00:00"), "2026-12-17");
  assert.equal(rg.isoFromAny("2026-12-18T21:12:55Z"), "2026-12-18");
  assert.equal(rg.isoFromAny(""), null);
  assert.equal(rg.isoFromAny(null), null);
});
test("rg.compactYmd strips dashes", () => {
  assert.equal(rg.compactYmd("2026-12-23"), "20261223");
});
test("rg.escapeLucene escapes quotes and backslashes", () => {
  assert.equal(rg.escapeLucene('say "hi" \\ ok'), 'say \\"hi\\" \\\\ ok');
});
test("rg.fdaClassSeverity maps FDA classes", () => {
  assert.equal(rg.fdaClassSeverity("Class I"), "high");
  assert.equal(rg.fdaClassSeverity("Class II"), "medium");
  assert.equal(rg.fdaClassSeverity("Class III"), "low");
  assert.equal(rg.fdaClassSeverity(""), "unknown");
});
test("rg.cpscHeuristicSeverity labels the basis", () => {
  const high = rg.cpscHeuristicSeverity("Risk of death from strangulation");
  assert.equal(high.severity, "high");
  assert.match(high.basis, /heuristic/);
  assert.equal(rg.cpscHeuristicSeverity("Risk of burn injury").severity, "medium");
  assert.equal(rg.cpscHeuristicSeverity("Product quality issue").severity, "unknown");
});
test("rg.normalizeFdaRecall normalizes an openFDA record", () => {
  const row = rg.normalizeFdaRecall("fda_food", {
    recall_number: "F-0276-2017",
    recalling_firm: "Pharmatech LLC",
    product_description: "CytoDetox",
    reason_for_recall: "Potential contamination",
    classification: "Class II",
    status: "Terminated",
    recall_initiation_date: "20160808",
    report_date: "20161102",
    distribution_pattern: "FL, MI",
  });
  assert.equal(row.id, "fda_food:F-0276-2017");
  assert.equal(row.severity, "medium");
  assert.equal(row.recall_date, "2016-08-08");
  assert.equal(row.report_date, "2016-11-02");
  assert.match(row.url, /api\.fda\.gov\/food\/enforcement\.json\?search=recall_number/);
});
test("rg.normalizeCpscRecall normalizes a CPSC record", () => {
  const row = rg.normalizeCpscRecall({
    RecallID: 11101,
    RecallNumber: "27137",
    RecallDate: "2026-12-17T00:00:00",
    Title: "Playground Equipment Recalled Due to Risk of Serious Injury from Fall Hazard",
    Description: "swing sets",
    URL: "https://www.cpsc.gov/Recalls/x",
    Products: [{ Name: "Vuly Play Swing Sets", NumberOfUnits: "About 9,236" }],
  });
  assert.equal(row.id, "cpsc:27137");
  assert.equal(row.recall_date, "2026-12-17");
  assert.equal(row.severity, "medium");
  assert.equal(row.classification, null);
  assert.match(row.severity_basis, /CPSC publishes no recall class/);
});
test("rg.normalizeNhtsaRecall flags 'do not drive' recalls as high", () => {
  const row = rg.normalizeNhtsaRecall({
    campaignId: "26V837000",
    recall573Date: "2026-12-18T21:12:55Z",
    parkVehicleYn: false,
    parkOutsideYn: true,
    manufacturerName: "Winnebago Industries, Inc.",
    subject: "Rearview Camera Image May Not Display/FMVSS 111",
    description: "desc",
    consequence: "risk of crash",
    potaff: 1568,
  });
  assert.equal(row.id, "nhtsa:26V837000");
  assert.equal(row.severity, "high");
  assert.equal(row.url, "https://www.nhtsa.gov/recalls?nhtsaId=26V837000");
});
test("rg.normalizeFrDoc flattens agencies and CFR references", () => {
  const out = rg.normalizeFrDoc(
    {
      document_number: "2026-26055",
      title: "Revocation of Food Standards",
      type: "Rule",
      publication_date: "2026-12-22",
      effective_on: "2027-02-22",
      agencies: [{ name: "Food and Drug Administration", slug: "food-and-drug-administration" }],
      regulation_id_numbers: ["0910-AJ11"],
      docket_ids: ["Docket No. FDA-2025-N-1225"],
      cfr_references: [{ title: 21, part: "131" }],
      html_url: "https://www.federalregister.gov/documents/x",
    },
    30
  );
  assert.deepEqual(out.agencies, ["Food and Drug Administration"]);
  assert.deepEqual(out.agency_slugs, ["food-and-drug-administration"]);
  assert.deepEqual(out.cfr_references, ["21 CFR 131"]);
  assert.equal(out.effective_on, "2027-02-22");
});
test("rg.classifySignals detects delay/correction/withdrawal wording", () => {
  assert.ok(rg.classifySignals({ title: "Delay of Effective Date for X" }).includes("delay_or_extension"));
  assert.ok(rg.classifySignals({ title: "Correction to Final Rule" }).includes("correction"));
  assert.ok(rg.classifySignals({ action: "Withdrawal of proposed rule" }).includes("withdrawal"));
  assert.ok(rg.classifySignals({ title: "X", correction_of: "2020-12345" }).includes("correction_notice"));
});
test("rg.compareDateChange labels moved deadlines", () => {
  const labels = { delayed: "extended", advanced: "shortened", set: "set", removed: "removed" };
  assert.equal(rg.compareDateChange("2027-01-01", "2027-03-01", labels), "extended");
  assert.equal(rg.compareDateChange("2027-03-01", "2027-01-01", labels), "shortened");
  assert.equal(rg.compareDateChange(null, "2027-01-01", labels), "set");
  assert.equal(rg.compareDateChange("2027-01-01", null, labels), "removed");
  assert.equal(rg.compareDateChange("2027-01-01", "2027-01-01", labels), null);
});
test("rg.analyzeFrChanges groups by RIN and flags a delayed effective date", () => {
  const { changes, familyCount, scanned } = rg.analyzeFrChanges([
    {
      document_number: "2026-00001",
      title: "Rule A",
      type: "Rule",
      publication_date: "2026-11-01",
      effective_on: "2027-01-01",
      comments_close_on: null,
      regulation_id_numbers: ["0910-AJ11"],
      docket_ids: [],
      html_url: "u1",
    },
    {
      document_number: "2026-00002",
      title: "Delay of Effective Date for Rule A",
      type: "Rule",
      action: "Final rule.",
      publication_date: "2026-12-01",
      effective_on: "2027-03-01",
      comments_close_on: null,
      regulation_id_numbers: ["0910-AJ11"],
      docket_ids: [],
      html_url: "u2",
    },
    {
      document_number: "2026-00003",
      title: "Notice with no RIN",
      type: "Notice",
      publication_date: "2026-12-02",
      effective_on: null,
      comments_close_on: "2027-01-15",
      regulation_id_numbers: [],
      docket_ids: ["FDA-2026-N-1"],
      html_url: "u3",
    },
  ]);
  assert.equal(scanned, 3);
  assert.equal(familyCount, 2);
  assert.equal(changes.length, 1);
  assert.equal(changes[0].document_number, "2026-00002");
  assert.ok(changes[0].change_types.includes("effective_date_delayed"));
  assert.ok(changes[0].change_types.includes("signal:delay_or_extension"));
  assert.equal(changes[0].previous_effective_on, "2027-01-01");
});

const outDir = path.join(__dirname, "results");
mkdirSync(outDir, { recursive: true });
const failed = results.filter((r) => !r.ok);
const report = {
  finished_at: new Date().toISOString(),
  total: results.length,
  passed: results.length - failed.length,
  failed: failed.length,
  results,
};
const outPath = path.join(outDir, "unit-test-results.json");
writeFileSync(outPath, JSON.stringify(report, null, 2));
console.log(`\nUnit summary: ${report.passed}/${report.total} passed`);
console.log(`Report: ${outPath}`);
if (failed.length > 0) process.exit(1);
