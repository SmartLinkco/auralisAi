import { fetchWithRetry } from '../lib/retry.js';
import { qualifyingDirection, type PairAnalysis, type Zone } from './smc.js';

/** What the model proposes. Every number is checked afterwards; nothing here is trusted. */
export interface AiProposal {
  pair: string;
  direction: 'BUY' | 'SELL' | 'NONE';
  entry: number;
  stopLoss: number;
  takeProfit: number;
  confidence: number;
  insight: string;
  smcFactors: string[];
}

export interface SignalAI {
  readonly model: string;
  propose(a: PairAnalysis): Promise<AiProposal | null>;
}

const digits = (pair: string) => (pair.includes('JPY') ? 3 : 5);

/** The analysis as text. Zones that were not found are stated as such, never invented. */
export function describeSetup(a: PairAnalysis) {
  const f = (n: number) => n.toFixed(digits(a.pair));
  const zones = (list: Zone[]) =>
    list.length ? list.map(z => `${f(z.low)} - ${f(z.high)}${z.strength ? ` (strength ${z.strength})` : ''}`).join('; ') : 'none found near price';
  const levels = (list: number[]) => (list.length ? list.map(f).join(', ') : 'none found');
  return `SMART MONEY CONCEPTS ANALYSIS - ${a.pair}
Data: real hourly candles to ${a.asOf.toISOString()}; H4 and D1 built from them.

Market structure:
- H4 trend: ${a.h4.trend.toUpperCase()} (strength ${a.h4.strength})
- D1 trend: ${a.d1.trend.toUpperCase()} (strength ${a.d1.strength})
- Aligned: ${a.aligned ? 'YES' : 'NO'}

Order blocks (H1):
- Bullish: ${zones(a.orderBlocks.bullish)}
- Bearish: ${zones(a.orderBlocks.bearish)}

Fair value gaps (H1):
- Bullish: ${zones(a.fvgs.bullish)}
- Bearish: ${zones(a.fvgs.bearish)}

Liquidity (H4 equal highs/lows):
- Buy-side: ${levels(a.liquidity.buySide)}
- Sell-side: ${levels(a.liquidity.sellSide)}
- Recent sweep: ${a.liquidity.recentSweep ?? 'none'}

Premium/discount (last 20 days):
${a.pd ? `- Zone: ${a.pd.zone.toUpperCase()}, price at ${a.pd.position}% of range, equilibrium ${f(a.pd.equilibrium)}` : '- not enough data'}

Current price: ${f(a.price)}`;
}

/**
 * The rule checks the code has already done exactly (structure alignment, equilibrium, location).
 * Stating them as settled stops the model re-deriving them loosely (in testing it rejected a SELL
 * "for being in discount" although price was at a bearish order block, which the rules allow).
 */
function directionLine(a: PairAnalysis) {
  const q = qualifyingDirection(a);
  if (!q.direction) return `PRE-CHECK (done in code): no direction qualifies (${q.reason}). Answer NONE.`;
  return `PRE-CHECK (done in code, already verified, do not re-judge): H4 and D1 aligned, price not at equilibrium, and the ${q.direction} location rule is met (${q.reason}). Only a ${q.direction} can qualify. Your job: judge the remaining confluence and build the trade (entry, stop, target) under rules 3 and 5, or answer NONE if it does not meet them.`;
}

export function buildPrompt(a: PairAnalysis) {
  return `You are an expert Smart Money Concepts (SMC) trader. Decide whether there is ONE high-probability trade on ${a.pair} right now, using only the analysis below.

${describeSetup(a)}

${directionLine(a)}

SMC TRADING RULES:
1. BUY only if ALL hold: location is right, meaning price is in DISCOUNT or at a bullish order block (within 0.1%; either one is enough, a bullish order block at price qualifies even outside discount); bullish H4/D1 structure (aligned is best); a sell-side liquidity sweep is strong confirmation; entry at the order block, stop below the order block or liquidity; take profit at the next liquidity level or gap.
2. SELL only if ALL hold: location is right, meaning price is in PREMIUM or at a bearish order block (within 0.1%; either one is enough, a bearish order block at price qualifies even outside premium); bearish H4/D1 structure (aligned is best); a buy-side liquidity sweep is strong confirmation; entry at the order block, stop above the order block or liquidity; take profit at the next liquidity level or gap.
3. Risk: reward at least 3 times the risk; confidence must be 85 or more; the stop must be beyond the order block AND the liquidity level.
4. Answer direction "NONE" if: H4 and D1 are not aligned, price is near equilibrium (45-55%), there is no clear order block, reward is under 3 times risk, or confidence is under 85.
5. Entry must be within 0.3% of the current price. Use only levels from the analysis; do not invent levels.

"insight" is 2-3 sentences for subscribers explaining the setup. "smcFactors" lists the confluence factors present.`;
}

const responseSchema = {
  type: 'OBJECT',
  properties: {
    pair: { type: 'STRING' },
    direction: { type: 'STRING', enum: ['BUY', 'SELL', 'NONE'] },
    entry: { type: 'NUMBER' },
    stopLoss: { type: 'NUMBER' },
    takeProfit: { type: 'NUMBER' },
    confidence: { type: 'INTEGER' },
    insight: { type: 'STRING' },
    smcFactors: { type: 'ARRAY', items: { type: 'STRING' } }
  },
  required: ['pair', 'direction', 'entry', 'stopLoss', 'takeProfit', 'confidence', 'insight', 'smcFactors']
};

export function gemini(apiKey: string, model: string): SignalAI {
  return {
    model,
    async propose(a) {
      const res = await fetchWithRetry(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
        method: 'POST',
        headers: { 'x-goog-api-key': apiKey, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ role: 'user', parts: [{ text: buildPrompt(a) }] }],
          generationConfig: { temperature: 0.4, responseMimeType: 'application/json', responseSchema }
        })
      });
      const body = (await res.json().catch(() => ({}))) as {
        candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
        error?: { message?: string };
      };
      if (!res.ok) throw new Error(`Gemini ${res.status}: ${body.error?.message ?? ''}`);
      const text = body.candidates?.[0]?.content?.parts?.map(p => p.text ?? '').join('') ?? '';
      try {
        const p = JSON.parse(text) as AiProposal;
        return p.direction === 'NONE' ? null : p;
      } catch {
        throw new Error(`Gemini returned unparseable JSON: ${text.slice(0, 200)}`);
      }
    }
  };
}
