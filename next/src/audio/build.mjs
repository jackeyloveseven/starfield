#!/usr/bin/env node
/**
 * Zero-dependency build for next/src/audio.
 *
 * The sources are TypeScript; the browser only runs JavaScript, and this
 * machine has node 22 but no tsc. Node's built-in stripTypeScriptTypes()
 * removes the (erasable-only) annotations without touching semantics, and the
 * build enforces the Wave-6 line budget at the same time.
 *
 * Usage:
 *   node next/src/audio/build.mjs            # build dist/ and verify/harness.js
 *   node next/src/audio/build.mjs --check    # fail if outputs are stale
 *
 * stdout is English-only.
 */

import { readdir, readFile, writeFile, mkdir } from 'node:fs/promises';
import { stripTypeScriptTypes } from 'node:module';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const SRC = path.dirname(fileURLToPath(import.meta.url));
const DIST = path.join(SRC, 'dist');
const VERIFY = path.join(SRC, 'verify');
const MAX_LINES = 350;

function countLines(text) {
  return text.split('\n').length;
}

async function collect() {
  const entries = await readdir(SRC, { withFileTypes: true });
  const jobs = entries
    .filter((entry) => entry.isFile() && entry.name.endsWith('.ts'))
    .map((entry) => ({
      source: path.join(SRC, entry.name),
      target: path.join(DIST, entry.name.replace(/\.ts$/, '.js')),
    }));
  const verifyEntries = await readdir(VERIFY, { withFileTypes: true }).catch(() => []);
  for (const entry of verifyEntries) {
    if (!entry.isFile() || !entry.name.endsWith('.ts')) continue;
    jobs.push({
      source: path.join(VERIFY, entry.name),
      target: path.join(VERIFY, entry.name.replace(/\.ts$/, '.js')),
    });
  }
  return jobs;
}

async function main() {
  const checkOnly = process.argv.includes('--check');
  const jobs = await collect();
  if (jobs.length === 0) {
    console.error('BUILD FAIL: no TypeScript sources found in ' + SRC);
    process.exit(1);
  }
  await mkdir(DIST, { recursive: true });
  const report = { files: [], maxLines: MAX_LINES, checkOnly };
  let stale = 0;
  let over = 0;

  for (const job of jobs) {
    const code = await readFile(job.source, 'utf8');
    const lines = countLines(code);
    const name = path.relative(SRC, job.source).replace(/\\/g, '/');
    report.files.push({ name, lines, target: path.relative(SRC, job.target).replace(/\\/g, '/') });
    if (lines > MAX_LINES) {
      console.error('BUILD FAIL: ' + name + ' has ' + lines + ' lines (> ' + MAX_LINES + ')');
      over += 1;
      continue;
    }
    const stripped = stripTypeScriptTypes(code, { mode: 'strip' });
    if (checkOnly) {
      const previous = await readFile(job.target, 'utf8').catch(() => null);
      if (previous !== stripped) {
        console.error('BUILD STALE: ' + name);
        stale += 1;
      }
      continue;
    }
    await writeFile(job.target, stripped, 'utf8');
  }

  if (over > 0) process.exit(1);
  if (checkOnly) {
    console.log('BUILD CHECK: ' + (stale === 0 ? 'PASS' : 'FAIL') + ' (stale=' + stale + ')');
    process.exit(stale === 0 ? 0 : 1);
  }
  console.log('BUILD OK: ' + jobs.length + ' files -> ' + path.relative(SRC, DIST));
  for (const file of report.files) {
    console.log('  ' + String(file.lines).padStart(3, ' ') + ' lines  ' + file.name);
  }
}

main().catch((error) => {
  console.error('BUILD FAIL: ' + (error && error.message ? error.message : String(error)));
  process.exit(1);
});
