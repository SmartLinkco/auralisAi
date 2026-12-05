// Tests for validateTradeLevels() in backend/SignalGenerator.gs: every saved
// trade signal must have a valid SL/TP on the correct side of entry.
// backend/ is gitignored: if the files are missing the suite is skipped.
//
// Usage: node tests/signal-validation.test.cjs
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const crypto = require('crypto');

const files = ['Code.gs', 'SignalGenerator.gs'].map(f => path.join(__dirname, '..', 'backend', f));
const missing = files.filter(f => !fs.existsSync(f));
if (missing.length) {
  console.log('SKIPPED signal validation tests: missing ' + missing.join(', '));
  process.exit(0);
}

const savedRows = [];
const sheet = {
  appendRow: r => savedRows.push(r),
  getDataRange: () => ({ getValues: () => [[]] })
};
const ctx = {
  Logger: { log() {} },
  Utilities: { getUuid: () => crypto.randomUUID() },
  PropertiesService: { getScriptProperties: () => ({ getProperty: () => null }) },
  SpreadsheetApp: { openById: () => ({ getSheetByName: () => sheet }) }
};
vm.createContext(ctx);
vm.runInContext(files.map(f => fs.readFileSync(f, 'utf8')).join('\n'), ctx);

let pass = 0, fail = 0;
function check(label, cond) {
  if (cond) { pass++; console.log('PASS', label); }
  else { fail++; console.log('FAIL', label); }
}
function rejects(signal, pattern) {
  try {
    ctx.validateTradeLevels(signal);
    return false;
  } catch (e) {
    return pattern.test(e.message);
  }
}

check('missing SL rejected',
  rejects({ pair: 'EUR/USD', direction: 'BUY', entry: 1.08, takeProfit: 1.09 }, /stop loss/));
check('BUY with SL above entry rejected',
  rejects({ pair: 'EUR/USD', direction: 'BUY', entry: 1.08, stopLoss: 1.09, takeProfit: 1.1 }, /SL < entry < TP/));
check('SELL with TP above entry rejected',
  rejects({ pair: 'EUR/USD', direction: 'SELL', entry: 1.08, stopLoss: 1.09, takeProfit: 1.085 }, /TP < entry < SL/));
check('R:R below 1 rejected',
  rejects({ pair: 'EUR/USD', direction: 'BUY', entry: 1.08, stopLoss: 1.07, takeProfit: 1.085 }, /below 1:1/));
check('bad direction rejected',
  rejects({ pair: 'EUR/USD', direction: 'LONG', entry: 1, stopLoss: 0.9, takeProfit: 1.2 }, /BUY or SELL/));

const s = ctx.validateTradeLevels({
  pair: 'xau/usd', direction: 'sell', entry: '2650.5', stopLoss: '2660.5', takeProfit: '2625.5', riskRewardRatio: '1:9'
});
check('valid SELL normalized; R:R computed from prices, not the AI claim',
  s.direction === 'SELL' && s.pair === 'XAU/USD' && s.riskReward === '1:2.5' && s.riskRewardRatio === '1:2.5');
check('pips filled', s.stopLossPips === 1000 && s.takeProfitPips === 2500);
check('id and status filled', /^SIG_/.test(s.id) && s.status === 'live' && s.profitLoss === 0);

ctx.saveSignal(s);
const row = savedRows[savedRows.length - 1];
check('saved row has ID, R:R and status', row[0] === s.id && row[7] === '1:2.5' && row[10] === 'live');

let threw = false;
try {
  ctx.createSignalFromAnalysis({ pair: 'EUR/USD', direction: 'BUY', entry: 1.08, stopLoss: 1.09, takeProfit: 1.1 }, {});
} catch (e) {
  threw = true;
}
check('legacy generator rejects invalid levels', threw);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
