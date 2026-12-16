import { z } from 'zod';

const configSchema = z
  .object({
    PORT: z.coerce.number().int().min(1).max(65535).default(4000),
    MONGO_URL: z.string().url(),
    REDIS_URL: z.string().url(),
    CORS_ORIGIN: z.string().url().default('http://localhost:5173'),
    AI_PROVIDER: z.enum(['mock', 'openai']).default('mock'),
    LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
    AI_API_KEY: z.string().optional(),
    AI_MODEL: z.string().optional(),
    AI_TIMEOUT_MS: z.coerce.number().int().min(1000).max(120000).default(30000),
  })
  .transform(
    ({ PORT, MONGO_URL, REDIS_URL, CORS_ORIGIN, AI_PROVIDER, LOG_LEVEL, AI_API_KEY, AI_MODEL, AI_TIMEOUT_MS }) => ({
      port: PORT,
      mongoUrl: MONGO_URL,
      redisUrl: REDIS_URL,
      corsOrigin: CORS_ORIGIN,
      aiProvider: AI_PROVIDER,
      aiApiKey: AI_API_KEY || undefined,
      aiModel: AI_MODEL?.trim() || 'gpt-4o-mini',
      aiTimeoutMs: AI_TIMEOUT_MS,
      logLevel: LOG_LEVEL,
    }),
  );

export type AppConfig = z.infer<typeof configSchema>;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  return configSchema.parse(env);
}
