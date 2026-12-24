/**
 * Order types and when a trade is still valid to place. Plain rules, the same for the hourly
 * engine, research trades and manual signals.
 *
 * Order type, from where the entry sits against the price when the trade is sent:
 *  - within MARKET_BAND_R of the stop distance: a market order (take it now)
 *  - BUY below the price / SELL above it: a limit order (price has to come back to the entry)
 *  - BUY above the price / SELL below it: a stop order (price has to break through the entry)
 *
 * Valid to place until:
 *  - market: MARKET_VALID_HOURS after it was sent, and only while the price is within CHASE_R of
 *    the stop distance from the entry (further away, the risk and reward no longer match the levels)
 *  - limit and stop: until the entry is reached, or PENDING_VALID_HOURS of open market (weekends
 *    don't count) have passed
 *  - any type: if the price reaches the take profit or the stop loss before the entry, the trade is
 *    cancelled (the move it was waiting for happened without it, or the idea failed)
 * Prices are checked from hourly candles, so a status can be up to an hour old: it says when.
 */
import { calculatePips } from './levels.js';
import { isForexClosed } from './marketData.js';

export type OrderType = 'market' | 'buy_limit' | 'sell_limit' | 'buy_stop' | 'sell_stop';

export const MARKET_BAND_R = 0.1;
export const CHASE_R = 0.25;
export const MARKET_VALID_HOURS = 1;
export const PENDING_VALID_HOURS = 24;
const HOUR = 3600e3;

export const ORDER_LABEL: Record<OrderType, string> = {
  market: 'Market order',
  buy_limit: 'Buy limit',
  sell_limit: 'Sell limit',
  buy_stop: 'Buy stop',
  sell_stop: 'Sell stop'
};

export function orderTypeFor(direction: 'BUY' | 'SELL', entry: number, stopLoss: number, price: number): OrderType {
  const risk = Math.abs(entry - stopLoss);
  if (Math.abs(price - entry) <= risk * MARKET_BAND_R) return 'market';
  if (direction === 'BUY') return entry < price ? 'buy_limit' : 'buy_stop';
  return entry > price ? 'sell_limit' : 'sell_stop';
}

/** Adds hours of open market to a time, skipping the weekend close. */
export function addMarketHours(from: Date, hours: number) {
  let t = from.getTime();
  let left = hours * HOUR;
  // walk in steps up to the next whole hour, counting only open time
  while (left > 0) {
    const next = Math.min(Math.floor(t / HOUR) * HOUR + HOUR, t + left);
    if (!isForexClosed(new Date(t))) left -= next - t;
    t = next;
  }
  return new Date(t);
}

export function validUntilFor(type: OrderType, sentAt: Date) {
  return type === 'market' ? new Date(sentAt.getTime() + MARKET_VALID_HOURS * HOUR) : addMarketHours(sentAt, PENDING_VALID_HOURS);
}

/** The order columns stored with a new trade, from the price when it was sent. */
export function orderPlan(t: { direction: 'BUY' | 'SELL'; entry: number; stopLoss: number }, price: number | null | undefined, sentAt: Date) {
  if (!price || !Number.isFinite(price)) return {};
  const orderType = orderTypeFor(t.direction, t.entry, t.stopLoss, price);
  return { orderType, refPrice: String(price), validUntil: validUntilFor(orderType, sentAt) };
}

export type OrderStateName = 'valid' | 'waiting' | 'filled' | 'invalid';

export interface OrderState {
  state: OrderStateName;
  /** one sentence for members */
  text: string;
}

/** Whether a trade with no result yet is still worth placing, from what the hourly check last saw. */
export function orderState(
  t: {
    orderType: OrderType;
    direction: 'BUY' | 'SELL';
    entry: number;
    stopLoss: number;
    validUntil: Date;
    filledAt: Date | null;
    lastPrice: number | null;
    refPrice: number | null;
  },
  now: Date,
  pipsBetween: (a: number, b: number) => number
): OrderState {
  if (t.filledAt) return { state: 'filled', text: 'The entry was reached: the trade is running. Too late to place it now.' };
  if (now >= t.validUntil) return { state: 'invalid', text: 'No longer valid: its time ran out before the entry was reached. Don’t place it.' };
  if (t.orderType === 'market') {
    const price = t.lastPrice ?? t.refPrice;
    if (price !== null && Math.abs(price - t.entry) > Math.abs(t.entry - t.stopLoss) * CHASE_R) {
      return {
        state: 'invalid',
        text: `Price has moved ${pipsBetween(price, t.entry)} pips from the entry: don’t chase it.`
      };
    }
    return { state: 'valid', text: 'Valid to place now at market, close to the entry.' };
  }
  const how = t.orderType.endsWith('limit') ? 'comes back to' : 'breaks through to';
  return { state: 'waiting', text: `Waiting for the entry. Place it as a ${ORDER_LABEL[t.orderType].toLowerCase()}: it fills only if price ${how} the entry.` };
}

/** orderState for a stored signal or research trade row (numeric columns arrive as strings). */
export function orderStateOf(
  r: {
    pair: string | null;
    orderType: OrderType | null;
    direction: 'BUY' | 'SELL' | null;
    entry: string | null;
    stopLoss: string | null;
    validUntil: Date | null;
    filledAt: Date | null;
    lastPrice: string | null;
    refPrice: string | null;
  },
  now: Date
): OrderState | null {
  if (!r.orderType || !r.validUntil || !r.direction || r.entry === null || r.stopLoss === null) return null;
  const num = (v: string | null) => (v === null ? null : Number(v));
  return orderState(
    {
      orderType: r.orderType,
      direction: r.direction,
      entry: Number(r.entry),
      stopLoss: Number(r.stopLoss),
      validUntil: r.validUntil,
      filledAt: r.filledAt,
      lastPrice: num(r.lastPrice),
      refPrice: num(r.refPrice)
    },
    now,
    (a, b) => calculatePips(r.pair ?? '', a, b)
  );
}

/** "14:00 UTC on Thu 24 Dec": when a trade stops being valid, for messages. */
export function validText(t: Date) {
  const hm = t.toISOString().slice(11, 16);
  const day = t.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
  return `${hm} UTC on ${day}`;
}
