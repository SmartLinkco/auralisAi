import { Pool } from '@neondatabase/serverless';
import { drizzle } from 'drizzle-orm/neon-serverless';
import * as schema from './schema.js';

/**
 * Drizzle client for Neon over its WebSocket pool. Unlike the HTTP driver it supports
 * interactive transactions, which billing needs (payment + subscription change together).
 * Node 22+ has a global WebSocket, which the driver uses.
 */
export function createDb(databaseUrl = process.env.DATABASE_URL) {
  if (!databaseUrl) {
    throw new Error('DATABASE_URL is not set');
  }
  return drizzle(new Pool({ connectionString: databaseUrl }), { schema });
}
