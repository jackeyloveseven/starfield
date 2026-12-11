/** Minimal node globals for the headless test entry (keeps lib DOM out of the build). */

declare const console: {
  log(...args: unknown[]): void;
  error(...args: unknown[]): void;
};

declare const process: {
  readonly argv: string[];
  readonly version: string;
  exit(code: number): never;
};
