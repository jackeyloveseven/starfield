/**
 * node-shims.d.ts — dump-programs.ts 只需要这两个 Node 符号，
 * 这里手写最小声明，避免为了跑验证而给整个库引入 @types/node 依赖。
 * 注意：tsconfig 里 "types": [] 会屏蔽全局类型包，所以这里显式 declare。
 */
declare module 'node:fs' {
  export function writeFileSync(path: string, data: string, encoding?: string): void;
}

declare const process: { argv: string[]; exit(code: number): never };
