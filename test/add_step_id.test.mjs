import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

// Loads ui/views/plan.js in a VM context with the minimum globals addStep()
// touches, so ID generation can be tested without any real DOM (see #47).
function loadPlanHarness(steps) {
  const timers = [];
  const context = vm.createContext({
    currentState: { data: { steps: steps.map(s => ({ ...s })) } },
    focusedIndex: 0,
    t: { newStep: 'New' },
    registerView() {},
    registerKeyHandler() {},
    registerInfoUpdater() {},
    setTimeout(fn, ms) { timers.push({ fn, ms }); return timers.length; },
    document: {
      querySelectorAll() { return []; },
      querySelector() { return null; },
    },
  });
  const source = fs.readFileSync(new URL('../ui/views/plan.js', import.meta.url), 'utf8');
  vm.runInContext(source, context);
  context.renderPlanView = () => {};
  return { context, timers };
}

// Serialize the steps the way app.js confirmation does
// (window.confirmResult(JSON.stringify(currentState))) and return the
// parsed steps, so the null-serialization bug is exercised end-to-end.
function serializedSteps(context) {
  return JSON.parse(JSON.stringify(context.currentState)).data.steps;
}

test('numeric IDs keep the max+1 sequence across two additions', () => {
  const { context } = loadPlanHarness([
    { id: 1, label: 'first', status: 'pending' },
    { id: 2, label: 'second', status: 'pending' },
  ]);
  context.addStep();
  context.addStep();
  assert.deepEqual(serializedSteps(context).map(s => s.id), [1, 2, 3, 4]);
});

test('ids at Number.MAX_SAFE_INTEGER fall back to unused ids across two additions', () => {
  // +1 past 2^53-1 no longer advances the number, so a naive max+1 assigns
  // the same id twice. Both additions must still produce distinct ids.
  const { context } = loadPlanHarness([
    { id: Number.MAX_SAFE_INTEGER, label: 'huge', status: 'pending' },
  ]);
  context.addStep();
  context.addStep();
  const ids = serializedSteps(context).map(s => s.id);
  assert.equal(ids.length, 3);
  assert.ok(ids.every(id => id !== null && Number.isSafeInteger(id)),
    `ids must stay safe integers after two additions: ${JSON.stringify(ids)}`);
  assert.equal(new Set(ids).size, 3, 'the two new ids must not collide');
  assert.equal(ids[0], Number.MAX_SAFE_INTEGER);
});

test('string IDs get distinct non-null IDs across two additions', () => {
  const { context } = loadPlanHarness([
    { id: 'prepare', label: 'a', status: 'pending' },
    { id: 'deploy', label: 'b', status: 'pending' },
  ]);
  context.addStep();
  context.addStep();
  const steps = serializedSteps(context);
  assert.deepEqual(steps.slice(0, 2).map(s => s.id), ['prepare', 'deploy']);
  const ids = steps.map(s => s.id);
  assert.ok(ids.every(id => id !== null),
    `no null IDs after JSON serialization: ${JSON.stringify(ids)}`);
  assert.equal(new Set(ids).size, ids.length, 'generated IDs must be distinct');
});

test('mixed IDs get distinct non-null string IDs', () => {
  const { context } = loadPlanHarness([
    { id: 1, label: 'a', status: 'pending' },
    { id: 'deploy', label: 'b', status: 'pending' },
  ]);
  context.addStep();
  context.addStep();
  const steps = serializedSteps(context);
  assert.deepEqual(steps.slice(0, 2).map(s => s.id), [1, 'deploy']);
  const ids = steps.map(s => s.id);
  assert.ok(ids.every(id => id !== null),
    `no null IDs after JSON serialization: ${JSON.stringify(ids)}`);
  assert.equal(new Set(ids.map(String)).size, ids.length, 'generated IDs must be distinct');
  assert.ok(ids.slice(2).every(id => typeof id === 'string'));
});

test('generated step-N IDs never collide with existing step-N IDs', () => {
  const { context } = loadPlanHarness([
    { id: 'step-1', label: 'a', status: 'pending' },
    { id: 'step-2', label: 'b', status: 'pending' },
  ]);
  context.addStep();
  assert.equal(context.currentState.data.steps[2].id, 'step-3');
});

test('empty plan still starts the numeric sequence at 1', () => {
  const { context } = loadPlanHarness([]);
  context.addStep();
  assert.deepEqual(serializedSteps(context).map(s => s.id), [1]);
});

test('steps without an ID are treated as numeric 0, preserving old behavior', () => {
  const { context } = loadPlanHarness([{ label: 'a', status: 'pending' }]);
  context.addStep();
  const ids = serializedSteps(context).map(s => s.id);
  assert.ok(ids.every(id => id !== null));
  assert.equal(ids[1], 1);
});
