import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  failPluginReport,
  finishPluginWorkload,
} from './plugin-performance.mjs';

for (const [ms, expected] of [
  [999, 'passed'],
  [1001, 'failed'],
]) {
  test(`a ${ms} ms recovery records matching workload and overall outcomes`, () => {
    const workload = { status: 'running', timings: { recoveryOpenMs: ms } };
    const report = { status: 'running', workloads: [workload] };
    try {
      finishPluginWorkload(workload);
      report.status = 'passed';
    } catch (error) {
      failPluginReport(report, workload, error);
    }
    assert.equal(report.status, expected);
    assert.equal(workload.status, expected);
    assert.equal(workload.timings.recoveryOpenMs, ms);
    if (expected === 'failed') {
      assert.match(workload.error, /recoveryOpenMs exceeded budget: 1001ms/);
      assert.equal(workload.error, report.error);
    }
  });
}
