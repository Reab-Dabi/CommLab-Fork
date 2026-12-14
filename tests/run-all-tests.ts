import { runAmLabTestSuite } from '../src/dsp/amTests';
import { runContinuousTimeTestSuite } from '../src/dsp/continuousTimeTests';
import { runDsbFullTestSuite } from '../src/dsp/dsbScTests';
import { runFmTestSuite } from '../src/dsp/fmTests';
import { runMultimediaTestSuite } from '../src/dsp/multimediaTests';
import { runPmTestSuite } from '../src/dsp/pmTests';
import { runSsbScTestSuite } from '../src/dsp/ssbScTests';
import { runMathVerificationSuite } from '../src/dsp/verification';

const [multimediaRows, dsbRows] = await Promise.all([
  runMultimediaTestSuite(),
  runDsbFullTestSuite(),
]);

const suites = [
  { name: 'Lab 1: Continuous-Time Signals, Channel & Transforms', rows: runContinuousTimeTestSuite() },
  { name: 'Lab 1 Multimedia: Full-Duration Audio (11) & Video (15) Superheterodyne', rows: multimediaRows },
  { name: 'Lab 2: AM Modulation & Demodulation', rows: runAmLabTestSuite() },
  { name: 'Lab 3: DSB-SC Modulation & Demodulation', rows: dsbRows },
  { name: 'Lab 4: SSB-SC Modulation & Demodulation', rows: runSsbScTestSuite() },
  { name: 'Lab 5: PM Modulation & Demodulation', rows: runPmTestSuite() },
  { name: 'Lab 6: FM Modulation & Demodulation', rows: runFmTestSuite() },
  { name: 'Core Dashboard Math Suite', rows: runMathVerificationSuite() },
];

let total = 0;
let failures = 0;

for (const suite of suites) {
  let suiteFail = 0;
  console.log(`\n=== ${suite.name} (${suite.rows.length} tests) ===`);
  for (const r of suite.rows) {
    total++;
    const ok = r.passed;
    if (!ok) {
      failures++;
      suiteFail++;
    }
    console.log(`[${ok ? 'PASS' : 'FAIL'}] ${r.id} — ${r.name} | ${r.measured}`);
  }
  console.log(`Summary: ${suite.rows.length - suiteFail}/${suite.rows.length} passed`);
}

if (failures > 0) {
  console.error(`\n${failures} of ${total} total verification tests FAILED.`);
  process.exit(1);
} else {
  console.log(`\nALL ${total} VERIFICATION TESTS ACROSS ALL 6 LABS PASSED.`);
}
