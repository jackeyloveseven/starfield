// Build + typecheck + line-budget gate for the M1 engine base. Writes only inside next/.
//   node tools/build.mjs            bundle + typecheck + html + line gate
//   node tools/build.mjs --no-check bundle + html + line gate only
// The gate covers this task's own files (src/engine, src/demo, src/lib.ts, src/types, tools/);
// sibling Wave 6 agents own the other next/src directories and their own line budgets.
import { execFileSync } from 'node:child_process';
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..');
const dist = join(root, 'dist');
const skipTypecheck = process.argv.includes('--no-check');
const MAX_LINES = 350;
const OWNED = ['src/engine', 'src/demo', 'src/types', 'src/lib.ts', 'tools/build.mjs', 'tools/verify_engine.py', 'tools/verify'];

function walk(dir, out = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === 'node_modules' || entry.name === '_tmp' || entry.name === 'dist') continue;
      walk(full, out);
    } else if (/\.(ts|mjs|py)$/.test(entry.name)) {
      out.push(full);
    }
  }
  return out;
}

function lineCount(file) {
  return readFileSync(file, 'utf8').split(/\r?\n/).length;
}

function ebuild(entry, outfile) {
  execFileSync('npx', ['-y', 'esbuild@0.28.2', entry, '--bundle', '--format=iife', '--target=es2020', '--log-level=warning', '--outfile=' + outfile], {
    cwd: root,
    stdio: 'inherit',
    shell: process.platform === 'win32',
  });
}

mkdirSync(dist, { recursive: true });
console.log('[build] bundling demo entry');
ebuild(join(root, 'src', 'demo', 'main.ts'), join(dist, 'engine-demo.js'));
console.log('[build] bundling library entry');
ebuild(join(root, 'src', 'lib.ts'), join(dist, 'engine-lib.js'));

if (!skipTypecheck) {
  console.log('[build] typecheck (tsc --noEmit)');
  execFileSync('npx', ['-y', '-p', 'typescript@5.6.3', 'tsc', '-p', join(root, 'tsconfig.json'), '--noEmit'], {
    cwd: root,
    stdio: 'inherit',
    shell: process.platform === 'win32',
  });
}

const html = [
  '<!doctype html>',
  '<html lang="en">',
  '<head><meta charset="utf-8" />',
  '<title>Starfield engine demo (M1)</title>',
  '<style>html,body{margin:0;padding:0;background:#05060a;overflow:hidden}',
  'canvas{display:block;width:640px;height:360px}</style></head>',
  '<body>',
  '<canvas id="gl" width="640" height="360"></canvas>',
  '<script src="../../libs/three.min.js"></' + 'script>',
  '<script src="engine-demo.js"></' + 'script>',
  '</body></html>',
  '',
].join('\n');
writeFileSync(join(dist, 'engine-demo.html'), html);

const files = walk(root).filter((file) => {
  const rel = relative(root, file).replace(/\\/g, '/');
  return OWNED.some((prefix) => rel === prefix || rel.startsWith(prefix + '/'));
});
const violations = [];
const rows = [];
for (const file of files) {
  const rel = relative(root, file).replace(/\\/g, '/');
  const lines = lineCount(file);
  rows.push([rel, lines]);
  if (lines > MAX_LINES) violations.push(rel + ' = ' + lines + ' lines (> ' + MAX_LINES + ')');
}
rows.sort((a, b) => a[0].localeCompare(b[0]));
console.log('[build] line budget (max ' + MAX_LINES + ' per source file, M1 files only):');
for (const [name, lines] of rows) console.log('  ' + String(lines).padStart(4) + '  ' + name);
if (violations.length > 0) {
  console.error('[build] FAIL line budget:');
  for (const violation of violations) console.error('  ' + violation);
  process.exit(1);
}
console.log('[build] OK: ' + rows.length + ' source files, all <= ' + MAX_LINES + ' lines');
