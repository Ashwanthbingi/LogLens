import { Redis } from 'ioredis';

export function createRedisClient(redisUrl: string): Redis {
  return new Redis(redisUrl, {
    lazyConnect: true,
    maxRetriesPerRequest: null,
  });
}

export async function checkRedis(client: Redis): Promise<void> {
  const response = await client.ping();
  if (response !== 'PONG') {
    throw new Error('Redis health check failed');
  }
}

export async function disconnectRedis(client: Redis): Promise<void> {
  if (client.status !== 'ready') {
    client.disconnect();
    return;
  }
  await client.quit();
}
