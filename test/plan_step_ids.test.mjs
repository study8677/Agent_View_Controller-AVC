import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const appSource = fs.readFileSync(new URL('../ui/app.js', import.meta.url), 'utf8');
const planSource = fs.readFileSync(new URL('../ui/views/plan.js', import.meta.url), 'utf8');

function confirmAddedSteps(ids) {
  const original = ids.map((id, index) => ({ id, label: 'Step ' + index, status: 'pending' }));
  const timers = [];
  let confirmed;
  const context = vm.createContext({
    document: {
      createElement() { return {}; },
      body: { appendChild() {} },
    },
    window: { confirmResult(json) { confirmed = JSON.parse(json); } },
    setTimeout(fn, ms) { timers.push({ fn, ms }); },
    original,
  });
  vm.runInContext(appSource, context);
  vm.runInContext(planSource, context);
  vm.runInContext(`
    currentState = { view: 'plan', data: { steps: JSON.parse(JSON.stringify(original)) } };
    renderPlanView = () => {};
    editFocusedStep = () => {};
    addStep();
    handlePlanKey({ key: 'a', altKey: false, preventDefault() {} });
    handleConfirm();
  `, context);
  for (const { fn } of timers) fn();
  assert.deepEqual(confirmed.data.steps.slice(0, original.length), original);
  const added = confirmed.data.steps.slice(original.length);
  assert.equal(added.length, 2);
  assert.ok(added.every(step => Number.isSafeInteger(step.id)));
  assert.equal(new Set([...ids, ...added.map(step => step.id)].map(String)).size,
    new Set(ids.map(String)).size + 2);
  return added.map(step => step.id);
}

for (const [name, ids, expected] of [
  ['empty plan', [], [1, 2]],
  ['numeric plan', [1, 2], [3, 4]],
  ['nonconsecutive numeric plan', [9, 2], [10, 11]],
  ['negative integer IDs', [-3, -2], [-1, 0]],
  ['string plan', ['prepare', 'deploy'], [1, 2]],
  ['mixed plan', [1, 'deploy'], [2, 3]],
  ['numeric strings mixed with names', ['4', 1, 'deploy'], [5, 6]],
  ['safe integer limit with occupied low IDs', [Number.MAX_SAFE_INTEGER, '1', 2], [3, 4]],
  ['unsafe or fractional numeric IDs', [Number.MAX_SAFE_INTEGER + 1, 2.5, 'deploy'], [1, 2]],
]) {
  test('Add Step and confirm preserve valid IDs: ' + name, () => {
    assert.deepEqual(confirmAddedSteps(ids), expected);
  });
}
