// The alignment math is shared verbatim with the server (imported through
// ./types). These tests pin the contract the browser analyzer relies on so a
// change in either suite fails here first.
import { describe, expect, it } from "vitest";
import {
  GC_RETENTION_ALIGNMENT_ALGORITHM,
  GcRetentionAlignmentError,
  retentionAlignmentDrift,
  retentionAlignmentProblem,
  retentionForward,
  retentionInverse,
  retentionScalePercent,
  retentionTransformFromAnchors,
} from "./types";

const pair = (
  standardPeak: number,
  samplePeak: number,
  standardRtMin: number,
  sampleRtMin: number,
) => ({ standardPeak, samplePeak, standardRtMin, sampleRtMin });

describe("GcRetentionAlignment (shared with the server)", () => {
  it("maps the shrink fixture to slope 29/30 and hits the held-out peak exactly", () => {
    const alignment = retentionTransformFromAnchors(
      [pair(1, 1, 33.6, 33.8), pair(3, 3, 36.6, 36.7)],
      { resolutionMin: 0.001 },
    );
    expect(alignment.algorithm).toEqual(GC_RETENTION_ALIGNMENT_ALGORITHM);
    expect(alignment.transform.slope).toBeCloseTo(29 / 30, 12);
    expect(retentionScalePercent(alignment.transform)).toBeCloseTo(-10 / 3, 9);
    // Held-out standard peak 35.10 predicts 35.25 in the sample, unrounded.
    expect(retentionForward(alignment.transform, 35.1)).toBeCloseTo(35.25, 9);
    expect(retentionInverse(alignment.transform, 35.25)).toBeCloseTo(35.1, 9);
  });

  it("keeps one pair a pure translation and both scaling directions reversible", () => {
    const translation = retentionTransformFromAnchors([pair(2, 1, 33.6, 33.8)]);
    expect(translation.transform.slope).toBe(1);
    expect(translation.transform.intercept).toBeCloseTo(0.2, 12);
    const stretch = retentionTransformFromAnchors(
      [pair(1, 1, 33.6, 33.6), pair(3, 3, 36.6, 37.0)],
      { resolutionMin: 0.001 },
    );
    // Stretch direction: (37.0-33.6)/(36.6-33.6) = 17/15 > 1.
    expect(stretch.transform.slope).toBeCloseTo(17 / 15, 12);
    for (const alignment of [translation, stretch])
      expect(
        retentionInverse(
          alignment.transform,
          retentionForward(alignment.transform, 35.05),
        ),
      ).toBeCloseTo(35.05, 9);
  });

  it("rejects crossed, coincident, repeated and sub-resolution anchor choices", () => {
    expect(() =>
      retentionTransformFromAnchors([
        pair(1, 1, 33.6, 36.5),
        pair(3, 3, 36.6, 33.9),
      ]),
    ).toThrow(/cross/i);
    expect(() =>
      retentionTransformFromAnchors([pair(1, 1, 33.6, 33.8), pair(3, 3, 36.6, 33.8)]),
    ).toThrow(/coincide/i);
    expect(() =>
      retentionTransformFromAnchors([pair(1, 1, 33.6, 33.8), pair(1, 2, 36.6, 36.7)]),
    ).toThrow(GcRetentionAlignmentError);
    expect(() =>
      retentionTransformFromAnchors(
        [pair(1, 1, 33.6, 33.8), pair(2, 2, 33.6004, 33.8001)],
        { resolutionMin: 0.001 },
      ),
    ).toThrow(/resolution/i);
  });

  it("validates retained records and flags drift against the measured tables", () => {
    const alignment = {
      ...retentionTransformFromAnchors(
        [pair(1, 1, 33.6, 33.8), pair(3, 3, 36.6, 36.7)],
        { resolutionMin: 0.001 },
      ),
      appliedAt: "2026-01-01T00:00:00.000Z",
    };
    expect(retentionAlignmentProblem(alignment)).toBeNull();
    const stale = retentionAlignmentDrift(
      alignment,
      [
        { peak: 1, rt_min: 33.6 },
        { peak: 3, rt_min: 36.6 },
      ],
      [
        { peak: 1, rt_min: 33.8 },
        { peak: 3, rt_min: 36.9 },
      ],
    );
    expect(stale).toMatch(/Sample peak 3 moved/);
  });
});