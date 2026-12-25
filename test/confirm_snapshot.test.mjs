import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');

// Loads ui/app.js + ui/views/plan.js in a VM context with fake timers and a
// stubbed window.confirmResult, so the confirmation lifecycle (#29) can be
// replayed without a native GUI: confirm, mutate during the animation, then
// fire the animation timer and inspect the exact JSON that was sent back.
function createHarness({ animatedRows = false } = {}) {
  const docListeners = new Map();
  const timers = [];
  const state = { results: [], canceled: 0 };

  const document = {
    activeElement: {
      tagName: 'BODY',
      isContentEditable: false,
      classList: { contains: () => false },
      blur() {},
    },
    documentElement: { lang: '' },
    body: { appendChild() {} },
    addEventListener(type, fn) {
      if (!docListeners.has(type)) docListeners.set(type, []);
      docListeners.get(type).push(fn);
    },
    removeEventListener() {},
    getElementById: () => ({
      textContent: '', innerHTML: '', style: {},
      classList: { add() {}, remove() {}, contains: () => false },
    }),
    querySelector: selector => animatedRows && /^\.step-item\[data-index="\d+"\]$/.test(selector)
      ? { classList: { add() {} } }
      : null,
    querySelectorAll: () => [],
    createElement: () => ({
      tagName: 'DIV', className: '', textContent: '', innerHTML: '',
      classList: { add() {}, remove() {} }, appendChild() {},
    }),
  };

  const sandbox = {
    console,
    document,
    window: {
      confirmResult: (json) => { state.results.push(JSON.parse(json)); },
      cancelAction: () => { state.canceled++; },
      getSelection: () => ({ removeAllRanges() {}, addRange() {} }),
    },
    setTimeout: (fn, ms) => { timers.push({ fn, ms }); return timers.length; },
    clearTimeout: () => {},
    Math, JSON, Object, Array, Map, Set, Number, String, parseInt,
    CSS: { escape: (s) => String(s) },
  };
  const context = vm.createContext(sandbox);

  vm.runInContext(fs.readFileSync(path.join(repoRoot, 'ui/app.js'), 'utf8'), context, { filename: 'ui/app.js' });
  vm.runInContext(fs.readFileSync(path.join(repoRoot, 'ui/views/plan.js'), 'utf8'), context, { filename: 'ui/views/plan.js' });

  vm.runInContext(`
    inputData = {
      view: 'plan',
      editable: true,
      data: { steps: [
        { id: 1, label: 'Step 1', status: 'pending' },
        { id: 2, label: 'Step 2', status: 'pending' },
      ] },
    };
    currentState = JSON.parse(JSON.stringify(inputData));
    t = I18N.en;
    renderPlanView = () => {};
    updateInfo = () => {};
    installKeyboardShortcuts();
  `, context);

  function dispatchKey(key, extra = {}) {
    let defaultPrevented = false;
    const evt = {
      key,
      metaKey: false, ctrlKey: false, altKey: false, shiftKey: false,
      ...extra,
      preventDefault() { defaultPrevented = true; },
    };
    for (const fn of docListeners.get('keydown') || []) fn(evt);
    return { defaultPrevented };
  }

  return { context, state, timers, dispatchKey };
}

test('keyboard input during the success animation cannot change the accepted plan', () => {
  const h = createHarness();
  // An edit committed before confirmation must be retained.
  vm.runInContext("currentState.data.steps[0].label = 'Edited before confirm'", h.context);

  h.dispatchKey('Enter', { ctrlKey: true }); // confirm -> animation timer queued
  assert.equal(h.timers.length, 1, 'confirmation queues exactly one timer');
  assert.equal(h.timers[0].ms, 600);

  // Input during the animation still runs (view shortcuts are not blocked),
  // so currentState really does change — proving the freeze is what protects
  // the result, not input suppression. The added step stays in live state
  // until the animation timer fires; undoing it with Delete would make the
  // test pass even on unpatched main (PR review).
  h.dispatchKey('a'); // addStep
  assert.equal(vm.runInContext('currentState.data.steps.length', h.context), 3,
    'animation-period input mutated currentState as before');

  h.timers[0].fn(); // animation ends, result is sent
  assert.equal(h.state.results.length, 1, 'exactly one result is sent back');
  const result = h.state.results[0];
  assert.equal(result.data.steps.length, 2, 'accepted plan has the pre-animation step count');
  assert.equal(result.data.steps[0].label, 'Edited before confirm');
  assert.deepEqual(result.data.steps.map(s => s.id), [1, 2]);
});

test('confirming twice returns the accepted plan exactly once', () => {
  const h = createHarness();
  h.dispatchKey('Enter', { ctrlKey: true });
  h.dispatchKey('Enter', { ctrlKey: true }); // double-confirm via keyboard spam
  assert.equal(h.timers.length, 1, 'guard blocks a second confirmation timer');
  h.timers[0].fn();
  assert.equal(h.state.results.length, 1);
});

test('Escape during the animation does not cancel an already accepted plan', () => {
  const h = createHarness();
  h.dispatchKey('Enter', { ctrlKey: true });
  h.dispatchKey('Escape'); // must not cancel after acceptance
  assert.equal(h.state.canceled, 0);
  h.timers[0].fn();
  assert.equal(h.state.results.length, 1);
});

test('Escape before confirmation still cancels', () => {
  const h = createHarness();
  h.dispatchKey('Escape');
  assert.equal(h.state.canceled, 1);
  assert.equal(h.state.results.length, 0);
  assert.equal(h.timers.length, 0);
});

for (const key of ['Delete', 'Backspace']) {
  test(`${key} before confirmation is included even while removal animation is pending`, () => {
    const h = createHarness({ animatedRows: true });
    h.dispatchKey(key);
    assert.equal(h.timers[0].ms, 160);
    assert.equal(vm.runInContext('currentState.data.steps.length', h.context), 2);
    h.dispatchKey('Enter', { ctrlKey: true });
    h.dispatchKey('Enter', { ctrlKey: true });
    assert.deepEqual(h.timers.map(timer => timer.ms), [160, 600]);
    h.timers[0].fn();
    h.timers[1].fn();
    assert.equal(h.state.results.length, 1);
    assert.deepEqual(h.state.results[0].data.steps.map(s => s.id), [2]);
    assert.equal(vm.runInContext('currentState.data.steps[0].id', h.context), 2);
  });

  test(`${key} before confirmation also works after removal animation settles`, () => {
    const h = createHarness({ animatedRows: true });
    h.dispatchKey(key);
    h.timers[0].fn();
    vm.runInContext('handleConfirm()', h.context);
    h.timers[1].fn();
    assert.deepEqual(h.state.results[0].data.steps.map(s => s.id), [2]);
  });

  test(`${key} after confirmation cannot change the accepted plan`, () => {
    const h = createHarness({ animatedRows: true });
    h.dispatchKey('Enter', { ctrlKey: true });
    h.dispatchKey(key);
    h.timers[1].fn();
    assert.equal(vm.runInContext('currentState.data.steps.length', h.context), 1);
    h.timers[0].fn();
    assert.deepEqual(h.state.results[0].data.steps.map(s => s.id), [1, 2]);
  });
}

test('confirmation settles the original targets despite reordering, focus changes, and repeated deletes', () => {
  const h = createHarness({ animatedRows: true });
  vm.runInContext("currentState.data.steps.push({ id: 3, label: 'Step 3', status: 'pending' })", h.context);
  h.dispatchKey('Delete');
  h.dispatchKey('Delete'); // same target must not remove a neighbour
  h.dispatchKey('ArrowDown', { altKey: true }); // move step 1 past step 2
  h.dispatchKey('ArrowDown'); // focus step 3
  h.dispatchKey('Backspace');
  vm.runInContext('handleConfirm()', h.context); // confirm button entry point
  for (const timer of h.timers.filter(timer => timer.ms < 600)) timer.fn();
  h.timers.find(timer => timer.ms === 600).fn();
  assert.equal(h.state.results.length, 1);
  assert.deepEqual(h.state.results[0].data.steps.map(s => s.id), [2]);
  assert.deepEqual(vm.runInContext('JSON.stringify(currentState.data.steps.map(s => s.id))', h.context), '[2]');
});

test('a pending target removed through another control does not delete its replacement on confirm', () => {
  const h = createHarness({ animatedRows: true });
  h.dispatchKey('Backspace');
  vm.runInContext('deleteStep(0)', h.context);
  vm.runInContext('handleConfirm()', h.context);
  h.timers[0].fn();
  h.timers[1].fn();
  assert.deepEqual(h.state.results[0].data.steps.map(s => s.id), [2]);
});
