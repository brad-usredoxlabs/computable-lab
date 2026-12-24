import { z } from 'zod';

export const coordinate = /^[A-Z]{1,2}[1-9]\d?$/;
const amount = z.number().finite().nonnegative();
const material = z.object({
  name: z.string().min(1).max(512),
  role: z.string().max(64).optional(),
  volume_uL: amount.optional(),
  concentration: z.object({ value: amount, unit: z.string().max(32) }).nullable(),
});
export const plate = z.object({
  sourceDigest: z.string(),
  sourcePlate: z.string().max(512).nullable(),
  sourceColumn: z
    .string()
    .regex(/^[1-9]\d?$/)
    .nullable(),
  status: z.string().max(512).optional(),
  wells: z
    .array(
      z.object({
        well: z.string().regex(coordinate),
        volume_uL: amount,
        materials: z.array(material).min(1).max(16),
      }),
    )
    .max(1536),
});
export type PlateInspection = z.infer<typeof plate>;
