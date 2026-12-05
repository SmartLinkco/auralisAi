// Run every *.test.cjs in this folder; exit non-zero if any suite fails.
// Usage: node tests/run-all.cjs
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const suites = fs.readdirSync(__dirname).filter(f => f.endsWith('.test.cjs')).sort();
let failed = 0;

for (const suite of suites) {
  const result = spawnSync(process.execPath, [path.join(__dirname, suite)], { encoding: 'utf8' });
  const lines = (result.stdout || '').trim().split('\n');
  const summary = lines[lines.length - 1] || '';
  const ok = result.status === 0;
  if (!ok) {
    failed++;
    process.stdout.write(lines.filter(l => l.startsWith('FAIL')).join('\n') + '\n');
    if (result.stderr) process.stdout.write(result.stderr);
  }
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${suite}: ${summary}`);
}

process.exit(failed ? 1 : 0);
