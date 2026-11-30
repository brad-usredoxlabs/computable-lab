/** Transport data shared by the native GC owner and the visual analyzer. */
export interface GcWorkingSource {
  folder?: { deviceId: string; directoryKey: string };
  measurementId?: string;
  analysisRunId?: string;
}
export interface WorkingSample {
  id: string;
  label: string;
  source: GcWorkingSource;
  parameters?: Record<string, unknown>;
  excludedPeaks?: number[];
  provisionalMatches?: Array<{
    standardPeak: number;
    samplePeak: number | null;
    reason?: string;
  }>;
}
export interface GcWorkingConfiguration extends Record<string, unknown> {
  standardRef?: Record<string, unknown>;
  standardSource?: {
    source: GcWorkingSource;
    methodId?: string;
    parameters?: Record<string, unknown>;
  };
  samples: WorkingSample[];
  title?: string;
  excludedStandardPeaks?: number[];
  display?: {
    hiddenSamples?: string[];
    normalization?: "raw" | "normalized";
    metric?: string;
    shifts?: Record<string, number>;
  };
}
export interface GcWorkingPeak {
  peak: number;
  rt_min: number;
  area_pa_min: number | null;
  height_pa?: number | null;
  start_min?: number;
  end_min?: number;
  width_min?: number;
  saturated?: boolean;
  flags?: string[];
}
export interface GcWorkingTrace {
  id: string;
  label: string;
  role: "standard" | "sample";
  timeMin: number[];
  signalPa: number[];
  baseline?: number[];
  t0Min: number;
  tEndMin: number;
  sourceSampleCount: number;
  representation: string;
  peaks: GcWorkingPeak[];
  analysisRunId?: string;
  peakArtifactId?: string;
  signalArtifactId?: string;
  diagnostic?: string;
  raw?: boolean;
}
export interface GcWorkingTarget {
  standardPeak: number;
  label: string;
  rtMin: number | null;
  rtWindowMin: number;
  supported: boolean;
  diagnostic: string;
  group?: Record<string, unknown>;
}
export interface GcWorkingCell {
  peak: number | null;
  state: string;
  diagnostic: string;
  selected_area_percent: number | null;
  area_pa_min: number | null;
  rt_min: number | null;
  height_pa: number | null;
  area_percent: number | null;
}
export interface GcWorkingEvidence {
  presentation: {
    defaultMetric: string;
    metrics: Array<{
      id: string;
      label: string;
      unit: string;
      definition: string;
    }>;
  };
  sessionId: string;
  version: number;
  checkpoint: number;
  evidenceHash: string;
  artifactPins: Array<{ recordId: string; revision: string | undefined }>;
  standardStatus: "reviewed" | "provisional";
  traces: GcWorkingTrace[];
  targets: GcWorkingTarget[];
  matches: Array<{
    sampleId: string;
    standardPeak: number;
    samplePeak: number | null;
    reason?: string;
  }>;
  matrix: {
    columns: Array<{
      id: string;
      label: string;
      role: string;
      denominator: number | null;
      diagnostic: string;
    }>;
    rows: Array<{
      standardPeak: number;
      label: string;
      group?: Record<string, unknown>;
      cells: Record<string, GcWorkingCell>;
    }>;
  };
  diagnostics: Record<string, string>;
  unavailable: Array<{ label: string; reason: string }>;
  parameterSchema: Record<string, unknown>;
}
