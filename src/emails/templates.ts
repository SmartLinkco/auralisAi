/**
 * Transactional and signal emails (P1-06), in the website's look: light ground, white card, the
 * cyan-to-violet field as a thin band, navy ink, monospace prices, green/red for take profit/stop loss.
 * Plain text always goes with the HTML. Everything from users or the AI is escaped before it goes in.
 * Email HTML is table-based with inline styles: that is what Gmail, Outlook and phone clients render.
 */
import type { Mail } from '../services/mailer.js';
import { ORDER_LABEL, validText, type OrderType } from '../signals/orders.js';

export const esc = (v: unknown) =>
  String(v ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]!);

const SITE = 'https://auralis.thetradinghouracademy.live';

const RISK =
  'Trading forex carries a high level of risk and may not be suitable for everyone. ' +
  'Signals are analysis, not financial advice. Never risk money you cannot afford to lose.';

/* ---------- Brand ---------- */

const C = {
  bg: '#f7f8fc',
  card: '#ffffff',
  ink: '#0d1330',
  ink2: '#4a5373',
  ink3: '#6b7391',
  line: '#e3e6f0',
  soft: '#f1f3f9',
  buy: '#0f7a4a',
  buyBg: '#e3f5ec',
  sell: '#c2341f',
  sellBg: '#fbe9e6',
  violet: '#5f7cf2'
};
const SANS = "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";
const MONO = "'SFMono-Regular',Menlo,Consolas,'Liberation Mono',monospace";

/** Split a tip written as "Intro. • point • point" (or with "- " lines) into its intro and points. */
export function tipParts(text: string): { intro: string; points: string[] } {
  const parts = text
    .split(/\s*•\s*|\n\s*[-*]\s+/)
    .map(p => p.trim())
    .filter(Boolean);
  return { intro: parts[0] ?? '', points: parts.slice(1) };
}

/** The shared frame: logo, the field band, a white card, the risk line and optional footer links. */
function layout(o: { preheader: string; body: string; footer?: string }) {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light"><meta name="supported-color-schemes" content="light"><title>Auralis AI</title></head>
<body style="margin:0;padding:0;background:${C.bg};-webkit-text-size-adjust:100%">
<div style="display:none;max-height:0;overflow:hidden;opacity:0">${esc(o.preheader)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${C.bg}">
<tr><td align="center" style="padding:32px 16px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px">
<tr><td style="padding:0 4px 20px">
<a href="${SITE}" style="text-decoration:none;color:${C.ink};font:650 17px/1 ${SANS}">
<img src="${SITE}/auralis.png" width="28" height="27" alt="" style="vertical-align:middle;border:0;margin-right:8px">Auralis AI</a>
</td></tr>
<tr><td style="background:${C.card};border:1px solid ${C.line};border-radius:20px;overflow:hidden">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0">
<tr><td height="6" style="height:6px;line-height:6px;font-size:0;background:${C.violet};background-image:linear-gradient(90deg,#33c9ef,#5f7cf2,#7d5cf0)">&nbsp;</td></tr>
<tr><td style="padding:32px 32px 28px;font:400 16px/1.6 ${SANS};color:${C.ink}">${o.body}</td></tr>
</table>
</td></tr>
<tr><td style="padding:24px 8px 0;font:400 12px/1.6 ${SANS};color:${C.ink3}">
${esc(RISK)}${o.footer ? `<br><br>${o.footer}` : ''}<br><br>Auralis AI · Accra, Ghana
</td></tr>
</table>
</td></tr>
</table>
</body></html>`;
}

const h1 = (t: string) => `<h1 style="margin:0 0 12px;font:650 26px/1.2 ${SANS};letter-spacing:-0.5px;color:${C.ink}">${t}</h1>`;
const p = (t: string, color = C.ink2) => `<p style="margin:0 0 16px;font:400 16px/1.6 ${SANS};color:${color}">${t}</p>`;
const button = (href: string, label: string) =>
  `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:8px 0 4px"><tr><td style="border-radius:999px;background:${C.ink}">` +
  `<a href="${esc(href)}" style="display:inline-block;padding:14px 28px;font:600 15px/1 ${SANS};color:#ffffff;text-decoration:none;border-radius:999px">${label}</a>` +
  `</td></tr></table>`;

function codeBlock(code: string, minutes: number) {
  return (
    `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:8px 0 20px"><tr>` +
    `<td style="background:${C.soft};border:1px solid ${C.line};border-radius:14px;padding:18px 28px;font:600 32px/1 ${MONO};letter-spacing:8px;color:${C.ink}">${esc(code)}</td>` +
    `</tr></table>` +
    p(`It expires in ${minutes} minutes. If you didn&rsquo;t ask for it, you can ignore this email.`, C.ink3)
  );
}

/* ---------- Login and welcome ---------- */

export function loginCodeEmail(to: string, code: string, minutes: number): Mail {
  return {
    to,
    subject: `${code} is your Auralis AI login code`,
    text: `Your Auralis AI login code is ${code}\n\nIt expires in ${minutes} minutes. If you didn't ask for it, you can ignore this email.`,
    html: layout({
      preheader: `Your login code is ${code}`,
      body: h1('Your login code') + p('Enter this code on the Auralis AI login page.') + codeBlock(code, minutes)
    })
  };
}

/** Admin login (P5-02): kept apart from the member code so the subject makes the stakes plain. */
export function adminCodeEmail(to: string, code: string, minutes: number): Mail {
  return {
    to,
    subject: `${code} is your Auralis AI admin code`,
    text:
      `Your Auralis AI admin login code is ${code}\n\nIt expires in ${minutes} minutes. You will also need your authenticator app.\n\n` +
      `If you didn't try to log in to the admin, someone may know your email password: change it and tell the owner.`,
    html: layout({
      preheader: `Admin login code ${code}`,
      body:
        h1('Admin login code') +
        p('Enter this code on the Auralis AI admin login page. You will then need a code from your authenticator app.') +
        codeBlock(code, minutes) +
        p("If you didn't try to log in to the admin, someone may know your email password: change it and tell the owner.", C.ink2)
    })
  };
}

const ROLE_NAMES: Record<string, string> = {
  owner: 'Owner',
  support: 'Support',
  analyst: 'Signals analyst',
  finance: 'Finance',
  viewer: 'Read-only viewer'
};

export function adminInviteEmail(to: string, name: string, role: string, loginUrl: string): Mail {
  const hi = name ? `Hi ${name},` : 'Hi,';
  const roleName = ROLE_NAMES[role] ?? role;
  return {
    to,
    subject: `You've been added to the Auralis AI admin as ${roleName}`,
    text:
      `${hi}\n\nYou now have ${roleName} access to the Auralis AI admin. Log in at ${loginUrl} with this email. ` +
      `The first time, you'll set up an authenticator app (Google Authenticator, Microsoft Authenticator or 1Password) and save 10 recovery codes.`,
    html: layout({
      preheader: `${roleName} access to the Auralis AI admin`,
      body:
        h1('You have admin access') +
        p(`${esc(hi)} you now have <strong>${esc(roleName)}</strong> access to the Auralis AI admin.`) +
        p("Log in with this email. The first time, you'll set up an authenticator app (Google Authenticator, Microsoft Authenticator or 1Password) and save 10 recovery codes.") +
        button(loginUrl, 'Open the admin')
    })
  };
}

export function welcomeEmail(to: string, name: string, code: string, minutes: number): Mail {
  const hi = name ? `Hi ${name},` : 'Hi,';
  return {
    to,
    subject: `Welcome to Auralis AI: your code is ${code}`,
    text:
      `${hi}\n\nWelcome to Auralis AI. Your account is on the Free plan: the first trade signal each day, ` +
      `plus trading tips.\n\nYour login code is ${code}. It expires in ${minutes} minutes.\n\n${RISK}`,
    html: layout({
      preheader: `Welcome. Your login code is ${code}`,
      body:
        h1('Welcome to Auralis AI') +
        p(`${esc(hi)} your account is on the Free plan: the first trade signal of each day, plus trading tips, by email.`) +
        p('Your login code:', C.ink) +
        codeBlock(code, minutes)
    })
  };
}

/* ---------- Signals and tips ---------- */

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
  /** how to place it and until when (signals sent before order types have neither) */
  orderType?: OrderType | null;
  validUntil?: Date | null;
}

/** "Buy limit at 1.10030, valid until 14:00 UTC on Thu 24 Dec": how and until when to place it. */
function orderLine(s: SignalEmailData) {
  if (!s.orderType || !s.validUntil) return null;
  const how =
    s.orderType === 'market'
      ? `Place at market now, close to ${px(s.pair, s.entry)}`
      : `Place a ${ORDER_LABEL[s.orderType].toLowerCase()} at ${px(s.pair, s.entry)}`;
  const cancel = 'If price reaches the take profit or stop loss before the entry, skip it.';
  return `${how}, valid until ${validText(s.validUntil)}. ${cancel}`;
}

/** Prices as the site shows them: 3 decimals for yen pairs, 5 otherwise. */
const px = (pair: string | null, v: string | null) => {
  const n = Number(v);
  return v === null || v === '' || !Number.isFinite(n) ? (v ?? '') : n.toFixed(pair?.includes('JPY') ? 3 : 5);
};

function levels(s: SignalEmailData) {
  const cell = (label: string, value: unknown, color: string, edge: string) =>
    `<td width="50%" style="padding:14px 16px;${edge}">` +
    `<div style="font:400 12px/1.4 ${SANS};color:${C.ink3}">${label}</div>` +
    `<div style="font:600 20px/1.3 ${MONO};color:${color}">${esc(value)}</div></td>`;
  const b = `border-bottom:1px solid ${C.line};`;
  const r = `border-right:1px solid ${C.line};`;
  return (
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border:1px solid ${C.line};border-radius:14px;border-collapse:separate;margin:4px 0 20px">` +
    `<tr>${cell('Entry', px(s.pair, s.entry), C.ink, b + r)}${cell('Stop loss', px(s.pair, s.stopLoss), C.sell, b)}</tr>` +
    `<tr>${cell('Take profit', px(s.pair, s.takeProfit), C.buy, r)}${cell('Confidence', s.confidence === null ? '—' : `${s.confidence}%`, C.ink, '')}</tr>` +
    `</table>`
  );
}

function tipBody(title: string, insight: string) {
  const { intro, points } = tipParts(insight);
  const list = points.length
    ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:4px 0 8px">` +
      points
        .map(
          pt =>
            `<tr><td width="28" valign="top" style="padding:10px 0;border-top:1px solid ${C.line};font:700 15px/1.5 ${SANS};color:${C.buy}">&#10003;</td>` +
            `<td style="padding:10px 0;border-top:1px solid ${C.line};font:400 15px/1.5 ${SANS};color:${C.ink}">${esc(pt)}</td></tr>`
        )
        .join('') +
      `</table>`
    : '';
  return (
    `<div style="margin:0 0 10px;font:600 13px/1 ${SANS};color:${C.violet}">Trading tip</div>` +
    h1(esc(title)) +
    p(esc(intro).replace(/\n/g, '<br>')) +
    list
  );
}

export function signalEmail(to: string, s: SignalEmailData, links: { dashboard: string; unsubscribe: string }): Mail {
  const footerText = `\n\n${RISK}\n\nStop signal emails: ${links.unsubscribe}`;
  const footerHtml = `<a href="${esc(links.unsubscribe)}" style="color:${C.ink3};text-decoration:underline">Stop signal emails</a>`;
  const headers = {
    'List-Unsubscribe': `<${links.unsubscribe}>`,
    'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click'
  };

  if (s.type === 'tip') {
    const title = s.title || 'Trading tip';
    const { intro, points } = tipParts(s.insight);
    return {
      to,
      subject: `Auralis tip: ${title}`,
      text: `${title}\n\n${intro}${points.map(pt => `\n- ${pt}`).join('')}${footerText}`,
      html: layout({
        preheader: intro.slice(0, 120),
        body: tipBody(title, s.insight) + `<div style="height:8px"></div>` + button(links.dashboard, 'Open your dashboard'),
        footer: footerHtml
      }),
      headers
    };
  }

  const buy = s.direction === 'BUY';
  const badge =
    `<span style="display:inline-block;padding:5px 10px;border-radius:8px;font:700 12px/1 ${SANS};letter-spacing:0.5px;` +
    `background:${buy ? C.buyBg : C.sellBg};color:${buy ? C.buy : C.sell};vertical-align:middle">${esc(s.direction)}</span>`;
  const rows: Array<[string, unknown]> = [
    ['Entry', s.entry],
    ['Stop loss', s.stopLoss],
    ['Take profit', s.takeProfit],
    ['Confidence', s.confidence === null ? '' : `${s.confidence}%`]
  ];
  const order = orderLine(s);
  return {
    to,
    subject: `${s.direction} ${s.pair}: new Auralis signal`,
    text:
      `${s.direction} ${s.pair}\n\n` +
      rows.map(([k, v]) => `${k}: ${v}`).join('\n') +
      (order ? `\n\n${order}` : '') +
      `\n\n${s.insight}\n\nDashboard: ${links.dashboard}${footerText}`,
    html: layout({
      preheader: `${s.direction} ${s.pair} at ${s.entry}, stop loss ${s.stopLoss}, take profit ${s.takeProfit}`,
      body:
        `<div style="margin:0 0 14px">${badge}<span style="font:650 26px/1.2 ${SANS};letter-spacing:-0.5px;color:${C.ink};vertical-align:middle;margin-left:10px">${esc(s.pair)}</span></div>` +
        p('A new signal just passed every check.', C.ink3) +
        levels(s) +
        (order ? p(esc(order), C.ink) : '') +
        (s.insight
          ? `<div style="margin:0 0 6px;font:600 14px/1.4 ${SANS};color:${C.ink}">Why this setup</div>` + p(esc(s.insight).replace(/\n/g, '<br>'))
          : '') +
        button(links.dashboard, 'Open in your dashboard') +
        `<p style="margin:16px 0 0;font:400 13px/1.5 ${SANS};color:${C.ink3}">Size the trade so the stop loss costs no more than you can afford to lose.</p>`,
      footer: footerHtml
    }),
    headers
  };
}

/* ---------- Renewal reminders ---------- */

export interface RenewalReminderData {
  name: string;
  /** '7d' | '3d' | '1d' before the end, or 'ended' */
  kind: '7d' | '3d' | '1d' | 'ended';
  /** "today", "tomorrow" or "in 3 days" */
  when: string;
  /** "Fri 26 Dec at 14:00 GMT" */
  endsAt: string;
  billing: 'monthly' | 'annual';
  /** why it doesn't renew: paid by mobile money, the member cancelled card renewal, or the card charge failed */
  reason: 'mobile_money' | 'cancelled' | 'card_failed';
  /** has auto-trading switched on (it stops with Premium) */
  autotrade: boolean;
}

export function renewalReminderEmail(to: string, d: RenewalReminderData, link: string): Mail {
  const hi = d.name ? `Hi ${d.name},` : 'Hi,';
  const plan = d.billing === 'annual' ? 'GH₵2,870.40 for a year' : 'GH₵299 for 30 days';
  const footer = 'You get this email because your Auralis Premium plan is ending.';
  const auto = d.autotrade ? ' Auto-trading on your connected accounts stops with it.' : '';
  const autoEnded = d.autotrade ? ' Auto-trading on your connected accounts is paused until you renew.' : '';

  if (d.kind === 'ended') {
    const failed = d.reason === 'card_failed';
    const subject = failed ? 'We couldn’t renew your Auralis Premium' : 'Your Auralis Premium has ended';
    const lead = failed
      ? `Your card renewal didn’t go through, so your Premium plan ended on ${d.endsAt}.`
      : `Your Premium plan ended on ${d.endsAt}.`;
    const free = 'Your account is now on the Free plan: the first trade signal of each day, plus trading tips.';
    const how = failed ? 'You can renew by mobile money or with another card.' : 'You can renew by mobile money or card.';
    return {
      to,
      subject,
      text: `${hi}\n\n${lead} ${free}${autoEnded}\n\n${how} Premium is ${plan}.\n\nRenew Premium: ${link}\n\n${footer}\n\n${RISK}`,
      html: layout({
        preheader: lead,
        body:
          h1(failed ? 'We couldn’t renew your Premium' : 'Your Premium has ended') +
          p(`${esc(hi)} ${esc(lead)}`) +
          p(esc(free + autoEnded)) +
          p(`${esc(how)} Premium is ${esc(plan)}.`) +
          button(link, 'Renew Premium'),
        footer: esc(footer)
      })
    };
  }

  const subject = `Your Auralis Premium ends ${d.when}`;
  const lead = `Your Premium plan ends ${d.when}, on ${d.endsAt}.`;
  const why =
    d.reason === 'cancelled'
      ? 'You cancelled your card renewal, so it won’t renew automatically.'
      : 'Mobile money payments don’t renew automatically.';
  const early = 'If you extend now, the new period is added to the time you have left, so nothing is lost by paying early.';
  return {
    to,
    subject,
    text: `${hi}\n\n${lead} ${why}${auto}\n\n${early} Premium is ${plan}.\n\nExtend Premium: ${link}\n\n${footer}\n\n${RISK}`,
    html: layout({
      preheader: lead,
      body:
        h1(`Your Premium ends ${esc(d.when)}`) +
        p(`${esc(hi)} ${esc(lead)} ${esc(why)}${esc(auto)}`) +
        p(`${esc(early)} Premium is ${esc(plan)}.`) +
        button(link, 'Extend Premium'),
      footer: esc(footer)
    })
  };
}

/** The 1-day reminder by SMS (the sender ID already says Auralis). Under 160 characters. */
export const renewalReminderSms = (when: string, date: string, link: string) => `Your Auralis Premium ends ${when}, ${date}. Extend it here: ${link}`;
