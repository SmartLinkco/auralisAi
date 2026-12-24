export const PRICE = { monthly: 299, annual: 2870.4 } as const;

/** 299 -> "299", 2870.4 -> "2,870.40" */
export function ghs(amount: number) {
  const whole = Number.isInteger(amount);
  return amount.toLocaleString('en-GH', { minimumFractionDigits: whole ? 0 : 2, maximumFractionDigits: 2 });
}

/** Prices keep the precision the pair is quoted in: gold 2 places, JPY pairs 3, others 5. */
export function price(pair: string | null, v: number | null) {
  if (v === null) return '—';
  return v.toFixed(pair?.includes('XAU') ? 2 : pair?.includes('JPY') ? 3 : 5);
}

export function dateTime(iso: string | null) {
  if (!iso) return '—';
  return new Date(iso).toLocaleString('en-GB', {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'UTC',
    timeZoneName: 'short'
  });
}

export function date(iso: string | null) {
  if (!iso) return '—';
  return new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
}

export function ago(iso: string, now = Date.now()) {
  const m = Math.round((now - new Date(iso).getTime()) / 60000);
  if (m < 1) return 'just now';
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} h ago`;
  const d = Math.round(h / 24);
  return `${d} day${d === 1 ? '' : 's'} ago`;
}

export const RESULT_LABEL: Record<string, string> = {
  tp_hit: 'Take profit hit',
  sl_hit: 'Stop loss hit',
  expired: 'Expired',
  cancelled: 'Cancelled',
  not_filled: 'Not filled'
};

/** Ghana mobile: 02x / 05x, local or +233 (landlines refused, as the server does). */
export const validPhone = (v: string) => /^(\+233|0)[25]\d{8}$/.test(v.replace(/[\s-]/g, ''));
export const validEmail = (v: string) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v.trim());

/** Split a tip written as "Intro. • point • point" (or with "- " lines) into its intro and points. */
export function tipParts(text: string | null): { intro: string; points: string[] } {
  const parts = (text ?? '')
    .split(/\s*•\s*|\n\s*[-*]\s+/)
    .map(p => p.trim())
    .filter(Boolean);
  return { intro: parts[0] ?? '', points: parts.slice(1) };
}

export const ORDER_LABEL: Record<string, string> = {
  market: 'Market order',
  buy_limit: 'Buy limit',
  sell_limit: 'Sell limit',
  buy_stop: 'Buy stop',
  sell_stop: 'Sell stop'
};

/** Short status names for a trade not yet closed. */
export const ORDER_STATE_LABEL: Record<string, string> = {
  valid: 'Valid to place',
  waiting: 'Waiting for entry',
  filled: 'Running',
  invalid: 'No longer valid'
};
