import { z } from 'zod';

/** Health check result – status, mongo and redis must be one of the two literals */
export const HealthResultSchema = z
  .object({
    status: z.enum(['ok', 'degraded']),
    mongo: z.enum(['up', 'down']),
    redis: z.enum(['up', 'down']),
  })
  .strict();

export type HealthResult = z.infer<typeof HealthResultSchema>;
