/**
 * Finds or creates the two Auralis Premium plans on the Paystack account whose secret key is in
 * PAYSTACK_SECRET_KEY, and prints their codes for PAYSTACK_PLAN_MONTHLY / PAYSTACK_PLAN_ANNUAL.
 * Safe to run repeatedly: an existing plan with the same name, interval, amount and currency is
 * reused. Test and live keys have separate plans, so run it once per key.
 *
 *   npx tsx --env-file=.env.local scripts/paystack-plans.ts
 */
import { createPlan, listPlans } from '../src/billing/paystack.js';
import { CURRENCY, PLANS } from '../src/billing/plans.js';

const key = process.env.PAYSTACK_SECRET_KEY;
if (!key) throw new Error('PAYSTACK_SECRET_KEY is not set');

const wanted = [
  { env: 'PAYSTACK_PLAN_MONTHLY', name: 'Auralis Premium Monthly', interval: 'monthly', amount: PLANS.monthly.amountMinor },
  { env: 'PAYSTACK_PLAN_ANNUAL', name: 'Auralis Premium Annual', interval: 'annually', amount: PLANS.annual.amountMinor }
];

const existing = await listPlans(key);
console.log(`Paystack ${key.startsWith('sk_live_') ? 'LIVE' : 'test'} account`);
for (const w of wanted) {
  let plan = existing.find(
    p => p.name === w.name && p.interval === w.interval && p.amount === w.amount && p.currency === CURRENCY
  );
  const created = !plan;
  plan ??= await createPlan(key, { name: w.name, interval: w.interval, amount: w.amount, currency: CURRENCY });
  console.log(`${w.env}=${plan.plan_code}   # ${w.name}, ${created ? 'created' : 'already existed'}`);
}
