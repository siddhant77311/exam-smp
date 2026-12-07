/* Boot smoke test: runs index.js in a child process with a fake token and
 * asserts the banner renders and no ReferenceError/TypeError happens. */
'use strict';
const { spawnSync } = require('child_process');
const path = require('path');
const root = path.join(__dirname, '..');

const res = spawnSync(process.execPath, ['index.js'], {
  cwd: root,
  timeout: 25000,
  env: { ...process.env, TOKEN: 'MTIzNDU2Nzg5MDEyMzQ1Njc4.GaBcDe.fake', CLIENT_ID: '123456789012345678', NO_LOG_FILE: '1', PORT: '' },
  encoding: 'utf8',
});
const out = `${res.stdout || ''}${res.stderr || ''}`;
const fatal = /ReferenceError|TypeError|SyntaxError|is not defined|Cannot read/.test(out);
const booted = /All-in-One Discord Bot/.test(out);
const dbReady = /\[DB\]/.test(out);
console.log(`[${booted && !fatal ? 'PASS' : 'FAIL'}] boot smoke (exit=${res.status})`);
if (!booted) console.log(out.slice(-1500));
if (fatal) { console.log('FATAL PATTERN FOUND:'); console.log(out.slice(-1500)); }
if (dbReady) console.log('[PASS] database auto-init on boot');
process.exit(booted && !fatal ? 0 : 1);
