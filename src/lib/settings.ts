import { eq } from 'drizzle-orm';
import { appSettings } from '../db/schema.js';
import type { Db } from '../deps.js';

export interface SignalsPause {
  paused: boolean;
  reason?: string;
  at?: string;
  by?: string;
}

export async function getSetting<T>(db: Db, key: string, fallback: T): Promise<T> {
  const [row] = await db.select({ value: appSettings.value }).from(appSettings).where(eq(appSettings.key, key)).limit(1);
  return row ? (row.value as T) : fallback;
}

export async function setSetting(db: Db, key: string, value: unknown, adminId: string | null, now: Date) {
  await db
    .insert(appSettings)
    .values({ key, value, updatedAt: now, updatedByAdminId: adminId })
    .onConflictDoUpdate({ target: appSettings.key, set: { value, updatedAt: now, updatedByAdminId: adminId } });
}

/** The hourly signal schedule is paused from the admin; manual runs still work. */
export const signalsPause = (db: Db) => getSetting<SignalsPause>(db, 'signals_paused', { paused: false });
