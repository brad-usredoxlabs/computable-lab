import { z } from 'zod';
import type { ToolDefinition } from '../ai/types.js';
import type { CllDesign } from '../cll/chat.js';

import { coordinate, plate } from './plateInspection.js';

const input = z.object({ well: z.string().trim().toUpperCase().regex(coordinate) }).strict();

export const inspectWellTool: ToolDefinition = {
  type: 'function',
  function: {
    name: 'inspect_well',
    description:
      'Read one current draft well from the browser preview. Calculated assumptions only. No writes.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['well'],
      properties: { well: { type: 'string', description: 'Destination well, e.g. C3' } },
    },
  },
};

// This observation is untrusted display data. Only the server design defines
// the plate boundary and point assignments. No records are resolved here.
export function wellReader(raw: unknown, messageId: string, design: CllDesign) {
  const layout = design.review.layout;
  if (!design.review.readiness.layout || !layout || !('points' in layout)) return;
  const parsed = z.object({ messageId: z.literal(messageId), inspection: plate }).safeParse(raw);
  const view =
    parsed.success && parsed.data.inspection.sourceDigest === design.sourceDigest
      ? parsed.data.inspection
      : undefined;
  const wells = new Map(view?.wells.map((w) => [w.well, w]));
  return (args: unknown) => {
    const request = input.safeParse(args);
    if (!request.success) return { status: 'invalid_well' };
    const { well } = request.data;
    const letters = well.match(/^[A-Z]+/)![0];
    const row = [...letters].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0);
    const col = Number(well.slice(letters.length));
    if (row > layout.rows || col > layout.columns) return { well, status: 'outside_plate' };
    if (!view || wells.size !== view.wells.length) return { well, status: 'preview_unavailable' };
    const point = layout.pointColumns.indexOf(col) + 1;
    if (!point || row > layout.lanes * (layout.replicates ?? 1)) return { well, status: 'unassigned' };
    const state = wells.get(well);
    return {
      well,
      point,
      sourcePlate: view.sourcePlate,
      sourceColumn: view.sourceColumn,
      status: state ? 'calculated_draft' : 'composition_pending',
      previewNotice: view.status,
      volume_uL: state?.volume_uL,
      materials: state?.materials,
    };
  };
}
