import { z } from 'zod';

export const coordinate = /^[A-Z]{1,2}[1-9]\d?$/;
const address = z.string().regex(coordinate);
const label = z.string().min(1).max(512);
const amount = z.number().finite().nonnegative();
const concentration = z.object({ value: amount, unit: z.string().max(32) });
const material = z.object({
  name: label,
  role: z.string().max(64).optional(),
  volume_uL: amount.optional(),
  count: amount.optional(),
  concentration: concentration.nullable(),
});
const well = z.object({
  well: address,
  volume_uL: amount,
  materials: z.array(material).max(64),
});
export const plate = z.object({
  id: label,
  name: label,
  rows: z.number().int().min(1).max(32),
  columns: z.number().int().min(1).max(48),
  wells: z.array(well).max(1536),
  assignments: z
    .array(
      z.object({
        well: address,
        point: z.number().int().positive().optional(),
        sourceWell: address.optional(),
      }),
    )
    .max(1536)
    .optional(),
});
export const library = z.object({
  name: label,
  selectedId: label.nullable(),
  column: z
    .string()
    .regex(/^[1-9]\d?$/)
    .nullable(),
  status: z.string().max(512).optional(),
  maps: z
    .array(
      z.object({
        id: label,
        title: label,
        entries: z
          .array(
            z.object({
              well: address,
              name: label.nullable(),
              page: z.number().int().positive().optional(),
              concentration: concentration.optional(),
            }),
          )
          .max(1536),
      }),
    )
    .max(128),
});
export const observation = z.object({
  sourceDigest: z.string().max(128).optional(),
  plates: z.array(plate).max(64),
  library: library.optional(),
});
export type PlateInspection = z.infer<typeof observation>;
