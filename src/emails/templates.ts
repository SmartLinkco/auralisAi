/**
 * Transactional and signal emails (P1-06). Plain text always; simple HTML for signals.
 * Everything that comes from users or the AI is escaped before it goes into HTML.
 */
import type { Mail } from '../services/mailer.js';

export const esc = (v: unknown) =>
  String(v ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]!);

const RISK =
  'Trading forex and gold carries a high level of risk and may not be suitable for every investor. ' +
  'Signals are analysis, not financial advice. Never risk money you cannot afford to lose.';

export function loginCodeEmail(to: string, code: string, minutes: number): Mail {
  return {
    to,
    subject: `${code} is your Auralis AI login code`,
    text: `Your Auralis AI login code is ${code}\n\nIt expires in ${minutes} minutes. If you didn't ask for it, you can ignore this email.`
  };
}

export function welcomeEmail(to: string, name: string, code: string, minutes: number): Mail {
  const hi = name ? `Hi ${name},` : 'Hi,';
  return {
    to,
    subject: `Welcome to Auralis AI: your code is ${code}`,
    text:
      `${hi}\n\nWelcome to Auralis AI. Your account is on the Free plan: the first trade signal each day, ` +
      `plus trading tips.\n\nYour login code is ${code}. It expires in ${minutes} minutes.\n\n${RISK}`
  };
}

export interface SignalEmailData {
  type: 'signal' | 'tip';
  pair: string | null;
  direction: string | null;
  entry: string | null;
  stopLoss: string | null;
  takeProfit: string | null;
  confidence: number | null;
  title: string | null;
  insight: string;
}

export function signalEmail(to: string, s: SignalEmailData, links: { dashboard: string; unsubscribe: string }): Mail {
  const footerText = `\n\n${RISK}\n\nStop signal emails: ${links.unsubscribe}`;
  const footerHtml =
    `<p style="color:#888;font-size:12px">${esc(RISK)}</p>` +
    `<p style="color:#888;font-size:12px"><a href="${esc(links.unsubscribe)}">Stop signal emails</a></p>`;
  const headers = {
    'List-Unsubscribe': `<${links.unsubscribe}>`,
    'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click'
  };

  if (s.type === 'tip') {
    const title = s.title || 'Trading tip';
    return {
      to,
      subject: `Auralis tip: ${title}`,
      text: `${title}\n\n${s.insight}${footerText}`,
      html: `<h2>${esc(title)}</h2><p>${esc(s.insight).replace(/\n/g, '<br>')}</p>${footerHtml}`,
      headers
    };
  }

  const rows: Array<[string, unknown]> = [
    ['Entry', s.entry],
    ['Stop loss', s.stopLoss],
    ['Take profit', s.takeProfit],
    ['Confidence', s.confidence === null ? '' : `${s.confidence}%`]
  ];
  return {
    to,
    subject: `${s.direction} ${s.pair}: new Auralis signal`,
    text:
      `${s.direction} ${s.pair}\n\n` +
      rows.map(([k, v]) => `${k}: ${v}`).join('\n') +
      `\n\n${s.insight}\n\nDashboard: ${links.dashboard}${footerText}`,
    html:
      `<h2>${esc(s.direction)} ${esc(s.pair)}</h2>` +
      `<table cellpadding="4">${rows.map(([k, v]) => `<tr><td>${esc(k)}</td><td><b>${esc(v)}</b></td></tr>`).join('')}</table>` +
      `<p>${esc(s.insight).replace(/\n/g, '<br>')}</p>` +
      `<p><a href="${esc(links.dashboard)}">Open your dashboard</a></p>${footerHtml}`,
    headers
  };
}
