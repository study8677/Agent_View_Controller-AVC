import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

function loadPlanHarness() {
  const timers = [];
  const focused = [];
  const selected = [];
  const elements = new Map();
  const getLabel = (idx) => {
    if (!elements.has(idx)) {
      elements.set(idx, {
        focus() { focused.push(idx); },
      });
    }
    return elements.get(idx);
  };

  const context = vm.createContext({
    currentState: {
      data: { steps: [{ id: 1, label: 'Existing', status: 'pending' }] },
    },
    focusedIndex: 0,
    t: { newStep: 'New' },
    registerView() {},
    registerKeyHandler() {},
    registerInfoUpdater() {},
    setFocusedIndex(i) { context.focusedIndex = i; },
    scrollFocusedIntoView() {},
    selectAll(el) { selected.push(el); },
    setTimeout(fn, ms) { timers.push({ fn, ms }); return timers.length; },
    document: {
      querySelectorAll() { return []; },
      querySelector(sel) {
        const m = sel.match(/\.step-item\[data-index="(\d+)"\] \.step-label/);
        if (!m) return null;
        return getLabel(Number(m[1]));
      },
    },
  });

  const source = fs.readFileSync(new URL('../ui/views/plan.js', import.meta.url), 'utf8');
  vm.runInContext(source, context);
  context.renderPlanView = () => {};
  return { context, timers, focused, selected, getLabel };
}

test('addStep selects the new placeholder normally when focus stays on it', () => {
  const { context, timers, focused, selected, getLabel } = loadPlanHarness();
  context.addStep();
  assert.equal(timers.length, 1);
  assert.equal(timers[0].ms, 50);
  timers[0].fn();
  assert.deepEqual(focused, [1]);
  assert.deepEqual(selected, [getLabel(1)]);
});

test('addStep delayed callback does not focus or select an existing step after ArrowUp', () => {
  const { context, timers, focused, selected } = loadPlanHarness();
  context.addStep();
  context.handlePlanKey({ key: 'ArrowUp', altKey: false, preventDefault() {} });
  assert.equal(context.focusedIndex, 0);
  timers[0].fn();
  assert.deepEqual(focused, []);
  assert.deepEqual(selected, []);
});

test('addStep delayed callback is a no-op if the new step was removed or replaced', () => {
  const removed = loadPlanHarness();
  removed.context.addStep();
  removed.context.currentState.data.steps.pop();
  removed.timers[0].fn();
  assert.deepEqual(removed.focused, []);
  assert.deepEqual(removed.selected, []);

  const replaced = loadPlanHarness();
  replaced.context.addStep();
  replaced.context.currentState.data.steps[1] = { id: 99, label: 'Other', status: 'pending' };
  replaced.timers[0].fn();
  assert.deepEqual(replaced.focused, []);
  assert.deepEqual(replaced.selected, []);
});

test('addStep delayed callback ignores a replacement step created by add -> delete -> add', () => {
  const { context, timers, focused, selected, getLabel } = loadPlanHarness();
  context.addStep();
  const firstStepId = context.currentState.data.steps[1].id;
  context.deleteStep(1);
  context.addStep();
  const replacementStep = context.currentState.data.steps[1];
  assert.equal(replacementStep.id, firstStepId);
  assert.equal(vm.runInContext('focusedIndex', context), 1);

  // Original timer fires first: must NOT focus or select the replacement step.
  timers[0].fn();
  assert.deepEqual(focused, []);
  assert.deepEqual(selected, []);

  // Replacement step's own timer should still work normally.
  timers[1].fn();
  assert.deepEqual(focused, [1]);
  assert.deepEqual(selected, [getLabel(1)]);
});
