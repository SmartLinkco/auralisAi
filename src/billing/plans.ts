/**
 * Premium prices in pesewas (GHS minor units). Owner decision 2026-12-06: GH₵299/month; annual
 * keeps the 20% discount, GH₵2,870.40/year. Paystack plans must charge the same amounts
 * (scripts/paystack-plans.ts creates them; checkout refuses a plan whose amount differs).
 */
export const PLANS = {
  monthly: { amountMinor: 29_900, days: 30 },
  annual: { amountMinor: 287_040, days: 365 }
} as const;

export type Billing = keyof typeof PLANS;
export const CURRENCY = 'GHS';

export const isBilling = (v: unknown): v is Billing => v === 'monthly' || v === 'annual';
