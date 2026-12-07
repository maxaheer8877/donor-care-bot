// `npm run check`: pre-deploy gate = strict KB lint (Day 23) + unit/QA suite + browser E2E. Exits non-zero on any failure.
import { spawnSync } from 'node:child_process';
const steps = [['kb lint (strict)', ['src/kblint.js', '--strict']], ['unit + QA', ['test/run.mjs']], ['browser e2e', ['test/e2e/run-all.mjs']]];
if (process.env.CHECK_SKIP_E2E) steps.pop();
const res = [];
for (const [name, args] of steps) {
  const t = Date.now(); const r = spawnSync(process.execPath, args, { stdio: 'inherit' });
  res.push({ name, ok: r.status === 0, s: ((Date.now() - t) / 1000).toFixed(1) });
  if (r.status !== 0) break;
}
console.log('\n== check summary ==');
for (const r of res) console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.name} (${r.s}s)`);
const ok = res.length === steps.length && res.every(r => r.ok);
console.log(ok ? 'READY TO DEPLOY' : 'NOT READY — fix failures above');
process.exit(ok ? 0 : 1);
