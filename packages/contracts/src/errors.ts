import { z } from 'zod';

/** Safe error envelope – details must be an array */
export const SafeErrorSchema = z
  .object({
    error: z
      .object({
        code: z.string(),
        message: z.string(),
        requestId: z.string(),
        details: z.array(z.unknown()),
      })
      .strict(),
  })
  .strict();

export type SafeError = z.infer<typeof SafeErrorSchema>;
