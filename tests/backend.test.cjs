// Backend security and flow tests for backend/Code.gs + backend/SignalGenerator.gs,
// run against a mock of the Google Apps Script services (Sheets, Cache, Lock,
// UrlFetch/Paystack, Gmail). backend/ is gitignored: if the files are missing
// the suite is skipped.
//
// Usage: node tests/backend.test.cjs [path/to/Code.gs path/to/SignalGenerator.gs]
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const crypto = require('crypto');

const files = process.argv.length > 2
  ? process.argv.slice(2)
  : ['Code.gs', 'SignalGenerator.gs'].map(f => path.join(__dirname, '..', 'backend', f));
const missing = files.filter(f => !fs.existsSync(f));
if (missing.length) {
  console.log('SKIPPED backend tests: missing ' + missing.join(', '));
  process.exit(0);
}
const code = files.map(p => fs.readFileSync(p, 'utf8')).join('\n');

// ---- mocks ----
const sheets = {};
function makeSheet(name) {
  const rows = [];
  return {
    name,
    rows,
    appendRow(r) { rows.push(r.slice()); },
    getDataRange() { return { getValues: () => rows.map(r => r.slice()) }; },
    getRange(row, col, nr = 1, nc = 1) {
      return {
        setValue(v) { while (rows.length < row) rows.push([]); rows[row - 1][col - 1] = v; },
        setValues(vals) {
          for (let i = 0; i < nr; i++) for (let j = 0; j < nc; j++) rows[row - 1 + i][col - 1 + j] = vals[i][j];
        }
      };
    }
  };
}
const ss = {
  getSheetByName: n => sheets[n] || null,
  insertSheet: n => (sheets[n] = makeSheet(n))
};
const cacheStore = new Map();
const sentMail = [];
let paystackTx = {}; // reference -> tx

const ctx = {
  console,
  Logger: { log: () => {} },
  SpreadsheetApp: { openById: () => ss, create: () => ss },
  PropertiesService: { getScriptProperties: () => ({ getProperty: k => (k === 'ADMIN_API_KEY' ? 'admin-secret' : null) }) },
  CacheService: { getScriptCache: () => ({
    get: k => (cacheStore.has(k) ? cacheStore.get(k) : null),
    put: (k, v) => cacheStore.set(k, v),
    remove: k => cacheStore.delete(k)
  }) },
  LockService: { getScriptLock: () => ({ tryLock: () => true, releaseLock: () => {} }) },
  Utilities: {
    getUuid: () => crypto.randomUUID(),
    computeDigest: (alg, text) => Array.from(crypto.createHash('sha256').update(text, 'utf8').digest()).map(b => (b > 127 ? b - 256 : b)),
    DigestAlgorithm: { SHA_256: 'sha256' },
    Charset: { UTF_8: 'utf8' },
    formatDate: d => d.toISOString().slice(0, 10)
  },
  UrlFetchApp: { fetch: url => {
    const ref = decodeURIComponent(url.split('/').pop());
    const tx = paystackTx[ref];
    return { getContentText: () => JSON.stringify(tx ? { status: true, data: tx } : { status: false, message: 'not found' }) };
  } },
  GmailApp: { sendEmail: (to, subject, body, opts) => sentMail.push({ to, subject, html: opts && opts.htmlBody }) },
  MailApp: { sendEmail: o => sentMail.push(o) },
  ContentService: { createTextOutput: t => ({ text: t, setMimeType() { return this; } }), MimeType: { JSON: 'json' } },
  HtmlService: { createHtmlOutput: h => h }
};
ctx.this = ctx;
vm.createContext(ctx);
vm.runInContext(code, ctx);

function call(action, data) {
  const out = ctx.doPost({ parameter: { action }, postData: { contents: JSON.stringify(data || {}) } });
  return JSON.parse(out.text);
}
let pass = 0, fail = 0;
function check(label, cond, extra) {
  if (cond) { pass++; console.log('PASS', label); }
  else { fail++; console.log('FAIL', label, extra !== undefined ? JSON.stringify(extra) : ''); }
}
function lastOtpFor(email) {
  const m = sentMail.filter(x => x.to === email && /Login Code/.test(x.subject)).pop();
  return m && m.html.match(/letter-spacing: 8px;">(\d+)</)[1];
}

// seed signals: 3 on one day, 1 on another
const ssh = ctx.getSheet('Signals');
const d1 = new Date('2026-12-01T08:00:00Z'), d1b = new Date('2026-12-01T12:00:00Z'), d1c = new Date('2026-12-01T15:00:00Z'), d2 = new Date('2026-12-02T09:00:00Z');
[[d1, 'EUR/USD'], [d1b, 'GBP/USD'], [d1c, 'XAU/USD'], [d2, 'USD/JPY']].forEach(([t, p], i) =>
  ssh.appendRow(['SIG_' + i, t, p, 'BUY', '1', '0.9', '1.2', '1:2', 80, '<img src=x onerror=alert(1)>', 'closed', 'win', 20]));
ssh.appendRow(['TIP_1', new Date('2026-12-01T07:00:00Z'), 'EDUCATION', 'TIP', '', '', '', '', '', 'Risk: never risk more than 1%', 'educational', '', 0]);
ssh.appendRow(['', '', '', '', '', '', '', '', '', '', '', '', '']); // blank row must not crash

// 1. removed actions
check('getAllEmails removed', call('getAllEmails').message === 'Unknown action');
check('legacy login removed', call('login', { email: 'a@b.co', phone: '0241234567' }).message === 'Unknown action');
check('verifyPayment removed', call('verifyPayment', { reference: 'x' }).message === 'Unknown action');

// 2. free signup
const free = call('subscribe', { email: 'Free@Test.com ', name: '<b>Kofi</b>', plan: 'free' });
check('free signup ok + token', free.success && free.sessionToken && free.user.plan === 'free', free);
check('welcome email name escaped', sentMail.some(m => m.html && m.html.includes('&lt;b&gt;Kofi&lt;/b&gt;') && !m.html.includes('<b>Kofi</b>')));
check('duplicate email rejected (case-insensitive)', !call('subscribe', { email: 'free@test.com', name: 'x', plan: 'free' }).success);

// 3. entitlement spoofing
check('getSignals without token -> AUTH_REQUIRED', call('getSignals', { userId: free.userId, plan: 'premium' }).code === 'AUTH_REQUIRED');
const spoof = call('getSignals', { sessionToken: free.sessionToken, plan: 'premium', limit: 50 });
check('free user spoofing plan=premium still filtered', spoof.success && spoof.plan === 'free' && spoof.signals.length === 3 && spoof.signals.filter(s => s.type === 'tip').length === 1, spoof);
check('bad token rejected', call('getUserData', { sessionToken: 'f'.repeat(64) }).code === 'AUTH_REQUIRED');

// 4. premium without valid payment
check('premium signup w/o reference rejected', !call('subscribe', { email: 'p@test.com', name: 'P', phone: '0241234567', plan: 'premium' }).success);
check('premium signup fake reference rejected', !call('subscribe', { email: 'p@test.com', name: 'P', phone: '0241234567', plan: 'premium', paymentReference: 'FAKE_123456' }).success);
paystackTx['REF_LOW_1'] = { status: 'success', currency: 'GHS', amount: 100, customer: { email: 'p@test.com' } };
check('underpayment rejected', !call('subscribe', { email: 'p@test.com', name: 'P', phone: '0241234567', plan: 'premium', paymentReference: 'REF_LOW_1' }).success);
paystackTx['REF_OTHER_1'] = { status: 'success', currency: 'GHS', amount: 12000, customer: { email: 'someoneelse@test.com' } };
check('payment by other email rejected', !call('subscribe', { email: 'p@test.com', name: 'P', phone: '0241234567', plan: 'premium', paymentReference: 'REF_OTHER_1' }).success);
paystackTx['REF_USD_1'] = { status: 'success', currency: 'USD', amount: 12000, customer: { email: 'p@test.com' } };
check('wrong currency rejected', !call('subscribe', { email: 'p@test.com', name: 'P', phone: '0241234567', plan: 'premium', paymentReference: 'REF_USD_1' }).success);

// 5. valid premium signup + replay
paystackTx['REF_GOOD_1'] = { status: 'success', currency: 'GHS', amount: 12000, customer: { email: 'P@test.com' } };
const prem = call('subscribe', { email: 'p@test.com', name: 'P', phone: '0241234567', plan: 'premium', paymentReference: 'REF_GOOD_1' });
check('valid premium signup', prem.success && prem.user.plan === 'premium' && prem.sessionToken, prem);
const premSig = call('getSignals', { sessionToken: prem.sessionToken, limit: 50 });
check('premium sees all signals', premSig.plan === 'premium' && premSig.signals.length === 5, premSig.signals && premSig.signals.length);
check('reference replay rejected', !call('subscribe', { email: 'p2@test.com', name: 'P2', phone: '0241234567', plan: 'premium', paymentReference: 'REF_GOOD_1' }).success);

// 6. upgrade free user
check('upgrade w/o token rejected', call('upgradeToPremium', { userId: free.userId, paymentReference: 'X' }).code === 'AUTH_REQUIRED');
check('upgrade with used ref rejected', !call('upgradeToPremium', { sessionToken: free.sessionToken, paymentReference: 'REF_GOOD_1' }).success);
paystackTx['REF_UPG_1'] = { status: 'success', currency: 'GHS', amount: 115200, customer: { email: 'free@test.com' } };
const upg = call('upgradeToPremium', { sessionToken: free.sessionToken, paymentReference: 'REF_UPG_1' });
check('annual upgrade ok', upg.success && upg.user.plan === 'premium', upg);
const exp = new Date(upg.user.subscription.expiresAt);
check('annual = ~365 days', Math.round((exp - Date.now()) / 864e5) === 365, Math.round((exp - Date.now()) / 864e5));

// 7. OTP
check('OTP unknown email', !call('requestOTP', { email: 'nobody@test.com' }).success);
check('OTP request ok', call('requestOTP', { email: 'p@test.com' }).success);
const otp = lastOtpFor('p@test.com');
check('OTP is 6 digits', /^\d{6}$/.test(otp), otp);
check('OTP not stored in plaintext', !JSON.stringify(ctx.getSheet('Logs').rows).includes('"otp":"' + otp));
check('OTP cooldown enforced', /wait/.test(call('requestOTP', { email: 'p@test.com' }).message));
const wrong = otp === '000000' ? '111111' : '000000';
let r;
for (let i = 0; i < 4; i++) r = call('verifyOTP', { email: 'p@test.com', otp: wrong });
check('wrong OTP shows attempts left', /1 attempt/.test(r.message), r);
r = call('verifyOTP', { email: 'p@test.com', otp: wrong });
check('5th wrong attempt locks', /Too many/.test(r.message), r);
check('correct OTP after lock rejected', !call('verifyOTP', { email: 'p@test.com', otp }).success);
cacheStore.forEach((v, k) => { if (k.startsWith('otp_cool_')) cacheStore.delete(k); });
call('requestOTP', { email: 'p@test.com' });
const otp2 = lastOtpFor('p@test.com');
const login = call('verifyOTP', { email: 'P@TEST.com', otp: otp2 });
check('fresh OTP logs in with token', login.success && login.sessionToken && login.user.plan === 'premium', login);
check('used OTP cannot be reused', !call('verifyOTP', { email: 'p@test.com', otp: otp2 }).success);

// 8. cancel / logout / delete
const c = call('cancelSubscription', { sessionToken: login.sessionToken });
check('cancel ok with expiry date', c.success && c.expiryDate, c);
check('cancelled premium keeps access until expiry', call('getSignals', { sessionToken: login.sessionToken }).plan === 'premium');
call('logout', { sessionToken: login.sessionToken });
check('logout revokes token', call('getUserData', { sessionToken: login.sessionToken }).code === 'AUTH_REQUIRED');
const del = call('deleteAccount', { sessionToken: prem.sessionToken });
check('delete ok', del.success, del);
check('deleted: token revoked', call('getUserData', { sessionToken: prem.sessionToken }).code === 'AUTH_REQUIRED');
check('deleted: email freed / PII gone', !JSON.stringify(ctx.getSheet('Users').rows).includes('p@test.com'));

// 9. expiry downgrade
const users = ctx.getSheet('Users').rows;
const subs = ctx.getSheet('Subscriptions').rows;
const freeRowSub = subs.find(s => s[1] === free.userId);
freeRowSub[5] = new Date(Date.now() - 1000);
const afterExp = call('getSignals', { sessionToken: free.sessionToken, limit: 50 });
check('expired premium downgraded to free', afterExp.plan === 'free' && users.find(u => u[0] === free.userId)[4] === 'free', afterExp.plan);

// 10. admin + enterprise
check('generateSignal blocked without admin key', call('generateSignal', {}).message === 'Unauthorized');
check('generateSignal w/ key but no generator handled', call('generateSignal', { adminKey: 'admin-secret' }).message !== 'Unauthorized');
const ent = call('enterpriseInquiry', { name: 'Ama', email: 'ama@firm.com', company: 'Firm\nBcc: x@y.z', message: '<script>' });
check('enterprise inquiry sent', ent.success && sentMail.some(m => m.replyTo === 'ama@firm.com' && !/\n/.test(m.subject)), ent);
check('enterprise duplicate rate-limited', !call('enterpriseInquiry', { name: 'Ama', email: 'ama@firm.com', company: 'Firm' }).success);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
