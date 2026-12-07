// `npm test` entry: runs node --test with a throwaway DATA_DIR (unless one is set),
// so test chats/tickets/outbox never land in the real data/ folder.
import { mkdtempSync, rmSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
const here = dirname(fileURLToPath(import.meta.url));
const own = !process.env.DATA_DIR;
const dir = own ? mkdtempSync(join(tmpdir(), 'dcb-test-')) : process.env.DATA_DIR;
const files = readdirSync(here).filter(f => f.endsWith('.test.js')).sort().map(f => join(here, f));
const r = spawnSync(process.execPath, ['--test', ...files], { stdio: 'inherit', env: { ...process.env, DATA_DIR: dir } });
if (own && !process.env.TEST_KEEP) rmSync(dir, { recursive: true, force: true });
process.exit(r.status ?? 1);
