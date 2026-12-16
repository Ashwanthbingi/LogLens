import { HealthResultSchema } from '@loglens/contracts';
import { Router } from 'express';

export interface HealthChecks {
  mongo: () => Promise<void>;
  redis: () => Promise<void>;
}

const HEALTH_CHECK_TIMEOUT_MS = 1000;

async function checkWithinTimeout(check: () => Promise<void>): Promise<boolean> {
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      Promise.resolve()
        .then(check)
        .then(
          () => true,
          () => false,
        ),
      new Promise<boolean>((resolve) => {
        timeout = setTimeout(() => resolve(false), HEALTH_CHECK_TIMEOUT_MS);
      }),
    ]);
  } finally {
    if (timeout) {
      clearTimeout(timeout);
    }
  }
}

export function createHealthRouter(healthChecks: HealthChecks): Router {
  const router = Router();

  router.get('/health', async (_req, res) => {
    const [mongoUp, redisUp] = await Promise.all([
      checkWithinTimeout(healthChecks.mongo),
      checkWithinTimeout(healthChecks.redis),
    ]);
    const healthy = mongoUp && redisUp;
    const result = HealthResultSchema.parse({
      status: healthy ? 'ok' : 'degraded',
      mongo: mongoUp ? 'up' : 'down',
      redis: redisUp ? 'up' : 'down',
    });

    res.status(healthy ? 200 : 503).json(result);
  });

  return router;
}
