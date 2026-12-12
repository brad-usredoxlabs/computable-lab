/** Derived sample-acquisition summary for a GC report.
 *
 *  Pure, deterministic calculation shared by the working preview and every
 *  validated saved-report reader/exporter. One observation is one sample
 *  acquisition for one reference-peak row and the report's selected metric.
 *  Cell state is respected first: only matched cells with a finite numeric
 *  value contribute; excluded, ambiguous, pending and unusable cells are
 *  omitted and a missing measurement is never substituted with zero.
 *  Reference-standard columns never contribute. Machine output keeps full
 *  precision; rounding belongs to display only.
 */

export const GC_SAMPLE_SUMMARY_CALCULATION_VERSION = 1;

export interface GcSummaryColumn {
  id: string;
  label: string;
  role: string;
  denominator?: number | null;
  diagnostic?: string;
}
export interface GcSummaryCell {
  value: number | null;
  state: string;
  peak?: number | null;
  diagnostic?: string;
}
export interface GcSummaryRow {
  standardPeak: number;
  label: string;
  group?: Record<string, unknown>;
  compoundRef?: Record<string, unknown>;
  cells: Record<string, GcSummaryCell>;
}
export interface GcSummaryMetric {
  id: string;
  label: string;
  unit: string;
}
export interface GcSampleRowSummary {
  /** Row identity is the reference peak; duplicate labels cannot shift results. */
  standardPeak: number;
  label: string;
  /** Contributing sample acquisitions for this row and metric. */
  values: Array<{ columnId: string; columnLabel: string; value: number }>;
  contributing: number;
  total: number;
  /** Sample SD (n−1); null when unavailable. */
  sd: number | null;
  mean: number | null;
  /** 100 × sample SD / mean; null when unavailable. */
  cvPercent: number | null;
  meanUnavailableReason: string | null;
  cvUnavailableReason: string | null;
}
export interface GcSampleSummary {
  calculationVersion: typeof GC_SAMPLE_SUMMARY_CALCULATION_VERSION;
  metric: GcSummaryMetric;
  /** Sample-role columns in report order; standard-reference columns excluded. */
  sampleColumns: Array<{ id: string; label: string }>;
  rows: GcSampleRowSummary[];
}

const finite = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value);

export interface GcSampleSummaryInput {
  columns: GcSummaryColumn[];
  rows: GcSummaryRow[];
  metric: GcSummaryMetric;
}

export function computeGcSampleSummary(
  input: GcSampleSummaryInput,
): GcSampleSummary {
  const sampleColumns = input.columns
    .filter((c) => c.role !== "standard-reference")
    .map((c) => ({ id: c.id, label: c.label }));
  const rows: GcSampleRowSummary[] = input.rows.map((row) => {
    const values: GcSampleRowSummary["values"] = [];
    for (const column of sampleColumns) {
      const cell = row.cells?.[column.id];
      // State first: an excluded cell may retain a numeric raw value for
      // inspection, and a matched percentage cell can be null because its
      // denominator is unavailable. Neither contributes. Genuine zeroes do.
      if (!cell || cell.state !== "matched" || !finite(cell.value)) continue;
      values.push({
        columnId: column.id,
        columnLabel: column.label,
        value: cell.value,
      });
    }
    const n = values.length;
    let sd: number | null = null,
      mean: number | null = null,
      cvPercent: number | null = null,
      meanUnavailableReason: string | null = null,
      cvUnavailableReason: string | null = null;
    if (n === 0) {
      meanUnavailableReason =
        "No contributing sample measurement for this reference peak.";
      cvUnavailableReason = meanUnavailableReason;
    } else {
      mean = values.reduce((sum, v) => sum + v.value, 0) / n;
      if (n === 1) {
        cvUnavailableReason =
          "Only one sample acquisition contributes; a sample standard deviation is undefined.";
      } else if (mean! <= 0) {
        cvUnavailableReason =
          "Mean is zero or nonpositive; CV% is undefined for this metric.";
      } else {
        sd = Math.sqrt(
          values.reduce((sum, v) => sum + (v.value - mean!) ** 2, 0) /
            (n - 1),
        );
        cvPercent = (100 * sd) / mean!;
      }
    }
    return {
      standardPeak: row.standardPeak,
      label: row.label,
      values,
      contributing: n,
      total: sampleColumns.length,
      sd,
      mean,
      cvPercent,
      meanUnavailableReason,
      cvUnavailableReason,
    };
  });
  // Rows whose cells are all excluded or unmatched keep their place as
  // explicit zero-contributing rows so the summary stays aligned with the
  // report table; nothing is silently dropped.
  return {
    calculationVersion: GC_SAMPLE_SUMMARY_CALCULATION_VERSION,
    metric: { ...input.metric },
    sampleColumns,
    rows,
  };
}