/**
 * A connected account's auto-trading settings, chosen by the member. The server applies the pair and
 * confidence filters; the EA applies the rest (it knows the balance and live prices).
 */
import { z } from 'zod';
import { PAIRS } from '../signals/marketData.js';

export const settingsSchema = z.object({
  /** only signals on these pairs are traded */
  pairs: z.array(z.enum(PAIRS)).max(PAIRS.length),
  /** skip signals below this confidence */
  minConfidence: z.number().int().min(0).max(100),
  /** 'risk': lots so that the stop loss costs riskPct of the balance; 'fixed': always `lots` */
  sizing: z.enum(['risk', 'fixed']),
  riskPct: z.number().min(0.1).max(2),
  lots: z.number().min(0.01).max(10),
  /** Auralis trades open (positions and pending orders) at once */
  maxOpenTrades: z.number().int().min(1).max(10),
  /** stop new trades for the day once today's Auralis losses reach this % of the day's starting balance */
  maxDailyLossPct: z.number().min(1).max(20),
  /** 'pending': market order near the entry, otherwise a pending order at the entry; 'market': market order near the entry, otherwise skip */
  entry: z.enum(['pending', 'market']),
  /** "near the entry", in pips */
  maxSlippagePips: z.number().min(0.5).max(50),
  /** move the stop loss to the entry once the trade is halfway to its take profit */
  breakeven: z.boolean(),
  /** close the trade (or delete the pending order) when Auralis cancels or expires the signal */
  closeOnSignalEnd: z.boolean()
});

export type AutoSettings = z.infer<typeof settingsSchema>;

export const DEFAULT_SETTINGS: AutoSettings = {
  pairs: [...PAIRS],
  minConfidence: 0,
  sizing: 'risk',
  riskPct: 0.5,
  lots: 0.01,
  maxOpenTrades: 3,
  maxDailyLossPct: 3,
  entry: 'pending',
  maxSlippagePips: 5,
  breakeven: false,
  closeOnSignalEnd: true
};

/** Stored settings with any missing or invalid field put back to its default. */
export function readSettings(stored: unknown): AutoSettings {
  const merged = { ...DEFAULT_SETTINGS, ...(stored && typeof stored === 'object' ? stored : {}) };
  const parsed = settingsSchema.safeParse(merged);
  return parsed.success ? parsed.data : DEFAULT_SETTINGS;
}

/** At most this many connected accounts per member. */
export const MAX_ACCOUNTS = 3;
/** A signal is sent to an EA only within this many minutes of being published. */
export const MAX_SIGNAL_AGE_MIN = 30;
/** How often the EA checks in (a full sync), whatever the pulse says. */
export const POLL_SECONDS = 30;
/**
 * How often the EA asks /autotrade/ea/pulse whether anything changed (a new signal or outcome); a
 * change starts a full sync at once. The pulse is cached by the CDN for 2 seconds, so a signal
 * reaches an EA within about 2-5 seconds. 0 turns the pulse off (back to POLL_SECONDS only).
 * Each EA makes about 1.3 million pulse requests a month at 2 seconds: raise this to cut that.
 */
export const FAST_SECONDS = 2;
/** No check-in for this long: shown as offline. */
export const OFFLINE_AFTER_MIN = 5;
/** Latest EA version; older ones are told to update. */
export const EA_VERSION = '1.01';
