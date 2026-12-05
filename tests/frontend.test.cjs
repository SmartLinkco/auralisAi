// Frontend rendering tests for assets/js/main.js: signal and tip cards must
// escape untrusted text (AI output, sheet data) and show pips correctly.
//
// Usage: node tests/frontend.test.cjs
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const noop = () => {};
const el = () => ({
  addEventListener: noop, appendChild: noop, classList: { add: noop, remove: noop },
  style: {}, querySelector: () => null, querySelectorAll: () => []
});
const ctx = {
  console,
  window: { location: { pathname: '/' } },
  document: {
    addEventListener: noop, querySelector: () => el(), querySelectorAll: () => [],
    getElementById: () => null, createElement: el, body: el(), head: el()
  },
  localStorage: { getItem: () => null, setItem: noop, removeItem: noop }
};
vm.createContext(ctx);
vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'assets', 'js', 'main.js'), 'utf8'), ctx);

let pass = 0, fail = 0;
function check(label, cond) {
  if (cond) { pass++; console.log('PASS', label); }
  else { fail++; console.log('FAIL', label); }
}

const card = ctx.renderSignalCard({
  id: "a')alert(1)//",
  pair: '<b>EUR</b>',
  direction: 'sell',
  entry: 1, stopLoss: 2, takeProfit: 3, riskReward: '1:2',
  confidence: '150',
  insight: '<img src=x onerror=alert(1)>',
  status: 'closed',
  profitLoss: -12,
  timestamp: new Date()
});
check('AI insight escaped', !/<img/.test(card));
check('pair escaped', !/<b>EUR/.test(card));
check('closed signal shows profitLoss pips', /CLOSED -12 PIPS/.test(card));
check('confidence clamped to 100%', /width: 100%/.test(card));
check('no "undefined" in output', !/undefined/.test(card));
check('signal id escaped in data attribute', /data-signal-id="a&#39;\)alert/.test(card));

const tip = ctx.renderSignalCard({
  type: 'tip', id: 'TIP_1', pair: 'EDUCATION', direction: 'TIP',
  insight: 'Risk: <i>never</i> over-leverage', timestamp: new Date()
});
check('tip renders as a tip card, not a trade card',
  /TRADING TIP/.test(tip) && />Risk</.test(tip) && !/Stop Loss/.test(tip));
check('tip text escaped', /&lt;i&gt;never/.test(tip));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
