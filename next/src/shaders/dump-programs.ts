/**
 * dump-programs.ts — 把 SHADER_PROGRAMS 导出成 JSON，供 verify_shaders.py 在浏览器里编译。
 *
 * 只在构建/验证时用 node 直接跑（Node 22 的 --experimental-strip-types 能直接吃 .ts），
 * 不参与浏览器运行时。用法：
 *   node --experimental-strip-types src/shaders/dump-programs.ts out.json
 */
import { writeFileSync } from 'node:fs';
import { SHADER_PROGRAMS } from './index.ts';

declare const process: { argv: string[]; exit(code: number): never };

const outPath = process.argv[2];
if (!outPath) {
  console.error('usage: dump-programs.ts <output.json>');
  process.exit(2);
}

const payload = SHADER_PROGRAMS.map((p) => ({
  name: p.name,
  vertex: p.vertex,
  fragment: p.fragment,
  uniforms: p.uniforms,
}));

writeFileSync(outPath, JSON.stringify(payload, null, 2), 'utf8');
console.log('dump-programs: wrote ' + payload.length + ' programs -> ' + outPath);
