/** Premium prices in pesewas (GHS minor units). Same as the live site: GH₵120/month, GH₵1,152/year. */
export const PLANS = {
  monthly: { amountMinor: 12_000, days: 30 },
  annual: { amountMinor: 115_200, days: 365 }
} as const;

export type Billing = keyof typeof PLANS;
export const CURRENCY = 'GHS';

export const isBilling = (v: unknown): v is Billing => v === 'monthly' || v === 'annual';
