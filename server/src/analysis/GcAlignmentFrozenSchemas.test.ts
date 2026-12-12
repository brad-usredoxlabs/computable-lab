/**
 * Frozen-record schema contract for retention-alignment provenance.
 *
 * The working values schema carries optional `matchBasis` /
 * `alignedExpectedRtMin` on matrix cells; the frozen records that a save
 * writes (gccmp matrix, gcrpt rows) must accept the same optional fields, or
 * an aligned save fails Ajv at the final commit. This test machine-checks,
 * against the SHIPPED schema files:
 *  1. an aligned cell validates on the frozen comparison matrix AND the
 *     frozen report rows;
 *  2. a legacy unaligned cell still validates (the fields are additive and
 *     optional — no frozen record is invalidated);
 *  3. unknown cell properties are still rejected (additionalProperties:false
 *     was not loosened to make the change pass);
 *  4. VOCABULARY EQUALITY: the matchBasis enum on the frozen comparison, the
 *     frozen report and the working values schemas is identical, read
 *     programmatically from the loaded schemas (a drifted copy fails here).
 */
import { describe, expect, it, beforeAll } from "vitest";
import { join } from "node:path";
import { loadAllSchemas } from "../schema/SchemaLoader.js";
import {
  createValidator,
  type AjvValidator,
} from "../validation/AjvValidator.js";

const COMPARISON_ID =
  "https://computable-lab.com/schema/computable-lab/gc-comparison.schema.yaml";
const REPORT_ID =
  "https://computable-lab.com/schema/computable-lab/gc-analysis-report.schema.yaml";
const VALUES_ID =
  "https://computable-lab.com/schema/computable-lab/workflow/gc-analysis-values.schema.yaml";

const column = {
  id: "sample-a",
  label: "Sample A",
  role: "sample",
  denominator: null,
  diagnostic: "",
};
const legacyCell = {
  peak: 3,
  state: "matched",
  diagnostic: "",
  selected_area_percent: 40,
  area_pa_min: 12.5,
  rt_min: 35.25,
  height_pa: 3,
  area_percent: 40,
};
const legacyReportCell = {
  value: 12.5,
  state: "matched",
  peak: 3,
  diagnostic: "",
};
const alignedProvenance = {
  matchBasis: "aligned-rt",
  alignedExpectedRtMin: 35.25,
  alignmentSourceSampleId: "sample-b",
};

const matrix = (cell: Record<string, unknown>) => ({
  columns: [column],
  rows: [
    { standardPeak: 35.1, label: "Compound 3", cells: { "sample-a": cell } },
  ],
});
const reportRows = (cell: Record<string, unknown>) => [
  {
    standardPeak: 35.1,
    label: "Compound 3",
    cells: { "sample-a": cell },
  },
];

let validator: AjvValidator;
let schemas: Map<string, Record<string, unknown>>;

beforeAll(async () => {
  const result = await loadAllSchemas({
    basePath: join(process.cwd(), "schema"),
  });
  expect(result.errors).toEqual([]);
  validator = createValidator({ strict: false });
  schemas = new Map();
  for (const entry of result.entries) {
    validator.addSchema(entry.schema, entry.id);
    schemas.set(entry.id, entry.schema as Record<string, unknown>);
  }
});

describe("frozen GC records keep alignment provenance optional and additive", () => {
  it("accepts aligned matrix cells on the frozen comparison schema", () => {
    const result = validator.validate(
      matrix({ ...legacyCell, ...alignedProvenance }),
      COMPARISON_ID + "#/properties/matrix",
    );
    expect(result.errors ?? [], "aligned comparison cell").toEqual([]);
    expect(result.valid).toBe(true);
  });

  it("accepts aligned provenance on the frozen report rows schema", () => {
    const result = validator.validate(
      reportRows({
        ...legacyReportCell,
        rtMin: 35.25,
        ...alignedProvenance,
      }),
      REPORT_ID + "#/properties/rows",
    );
    expect(result.errors ?? [], "aligned report cell").toEqual([]);
    expect(result.valid).toBe(true);
  });

  it("keeps legacy unaligned cells valid on both frozen schemas", () => {
    expect(
      validator.validate(matrix(legacyCell), COMPARISON_ID + "#/properties/matrix")
        .valid,
    ).toBe(true);
    expect(
      validator.validate(
        reportRows(legacyReportCell),
        REPORT_ID + "#/properties/rows",
      ).valid,
    ).toBe(true);
  });

  it("still rejects unknown cell properties on both frozen schemas", () => {
    const comparison = validator.validate(
      matrix({ ...legacyCell, ...alignedProvenance, bogusField: 1 }),
      COMPARISON_ID + "#/properties/matrix",
    );
    expect(comparison.valid).toBe(false);
    const report = validator.validate(
      reportRows({ ...legacyReportCell, rtMin: 1, bogusField: 1 }),
      REPORT_ID + "#/properties/rows",
    );
    expect(report.valid).toBe(false);
  });

  it("rejects an aligned-expected time without a numeric or null type", () => {
    const result = validator.validate(
      matrix({ ...legacyCell, matchBasis: "aligned-rt", alignedExpectedRtMin: "35.25" }),
      COMPARISON_ID + "#/properties/matrix",
    );
    expect(result.valid).toBe(false);
  });

  it("holds the matchBasis vocabulary equal across comparison, report and working-value schemas", () => {
    const readCellProps = (id: string, navigate: (root: any) => unknown) => {
      const root = schemas.get(id);
      expect(root, id).toBeDefined();
      const cell = navigate(root) as Record<string, any> | undefined;
      expect(typeof cell, id + " cell properties").toBe("object");
      expect(cell).toBeTruthy();
      return cell!;
    };
    const comparisonCell = readCellProps(COMPARISON_ID, (root: any) =>
      root.properties.matrix.properties.rows.items.properties.cells.additionalProperties.properties,
    );
    const reportCell = readCellProps(REPORT_ID, (root: any) =>
      root.properties.rows.items.properties.cells.additionalProperties.properties,
    );
    const valuesCell = readCellProps(VALUES_ID, (root: any) =>
      root.$defs.matrix.properties.rows.items.properties.cells.additionalProperties.properties,
    );
    expect(comparisonCell.matchBasis.enum).toEqual(["standard-rt", "aligned-rt"]);
    expect(reportCell.matchBasis.enum).toEqual(comparisonCell.matchBasis.enum);
    expect(valuesCell.matchBasis.enum).toEqual(comparisonCell.matchBasis.enum);
    // The measured value is never rewritten: rt_min (comparison) and rtMin
    // (report) stay numeric provenance beside the basis.
    expect(comparisonCell.alignedExpectedRtMin.type).toEqual(["number", "null"]);
    expect(reportCell.alignedExpectedRtMin.type).toEqual(["number", "null"]);
    expect(reportCell.rtMin.type).toEqual(["number", "null"]);
  });
});
