import mongoose from 'mongoose';

export async function connectMongo(mongoUrl: string): Promise<void> {
  await mongoose.connect(mongoUrl);
}

export async function checkMongo(): Promise<void> {
  const database = mongoose.connection.db;
  if (!database) {
    throw new Error('MongoDB is not connected');
  }

  const result = await database.admin().ping();
  if (result.ok !== 1) {
    throw new Error('MongoDB health check failed');
  }
}

export async function disconnectMongo(): Promise<void> {
  await mongoose.disconnect();
}
