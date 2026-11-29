// Keep the generation suites together to reuse the process-local transpilation cache.
require('./parts/generation-policy.cjs');
require('./parts/generation-parity.cjs');
require('./parts/drum-kit-rerolls.cjs');
require('./parts/accompaniment-rerolls.cjs');
