// Shared arithmetic only. Evidence, anchor selection and interval checks stay in the native analysis.
export function retentionForward({ slope, intercept }, standard) {
  return slope * standard + intercept;
}

export default function project(input) {
  return { sample: retentionForward(input, input.standard) };
}
