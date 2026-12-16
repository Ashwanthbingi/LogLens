import { z } from 'zod';

const configSchema = z
  .object({
    PORT: z.coerce.number().int().min(1).max(65535).default(4000),
    MONGO_URL: z.string().url(),
    REDIS_URL: z.string().url(),
    CORS_ORIGIN: z.string().url().default('http://localhost:5173'),
    AI_PROVIDER: z.string().min(1).default('mock'),
    LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  })
  .transform(({ PORT, MONGO_URL, REDIS_URL, CORS_ORIGIN, AI_PROVIDER, LOG_LEVEL }) => ({
    port: PORT,
    mongoUrl: MONGO_URL,
    redisUrl: REDIS_URL,
    corsOrigin: CORS_ORIGIN,
    aiProvider: AI_PROVIDER,
    logLevel: LOG_LEVEL,
  }));

export type AppConfig = z.infer<typeof configSchema>;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  return configSchema.parse(env);
}
