// Library entry: exposes the engine namespace on window for integration pages, the demo and the
// verification canaries. The demo entry (src/demo/main.ts) is the assembled app; this one is the
// raw module surface.
import * as engine from './engine';

(window as unknown as { SFEngine: typeof engine }).SFEngine = engine;
