import { runTests } from '../tests/run-typescript.mjs';

await runTests(import.meta.dirname, ['source/tests', 'tests']);
