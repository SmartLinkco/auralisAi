/**
 * Makes an existing member account the admin Owner (P5-01). The Owner then logs in at /admin/login
 * with an email code and sets up an authenticator app. Further admins are invited from the admin.
 * Safe to rerun: an existing admin row is promoted to owner and re-enabled.
 *
 *   npx tsx --env-file=.env.local scripts/admin-owner.ts you@example.com
 */
import { sql } from 'drizzle-orm';
import { createDb } from '../src/db/client.js';
import { admins, auditLog, users } from '../src/db/schema.js';

const email = process.argv[2]?.trim().toLowerCase();
if (!email || !email.includes('@')) throw new Error('usage: admin-owner.ts <email>');

const db = createDb();
const [u] = await db.select({ id: users.id }).from(users).where(sql`lower(${users.email}) = ${email} and ${users.status} = 'active'`).limit(1);
if (!u) throw new Error('No active member account with that email. Sign up on the site first.');

const [row] = await db
  .insert(admins)
  .values({ userId: u.id, role: 'owner' })
  .onConflictDoUpdate({
    target: admins.userId,
    set: { role: 'owner', status: sql`case when ${admins.totpEnabledAt} is null then 'invited'::admin_status else 'active'::admin_status end`, updatedAt: new Date() }
  })
  .returning({ id: admins.id, status: admins.status });
await db.insert(auditLog).values({ actorAdminId: row!.id, action: 'admin.owner_bootstrap', details: { via: 'script' } });
console.log(`Owner set (${row!.status}). Log in at /admin/login with that email.`);
process.exit(0);
