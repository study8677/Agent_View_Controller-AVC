import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const source = fs.readFileSync(new URL('../ui/views/plan.js', import.meta.url), 'utf8');

function createHarness(labels) {
  const steps = labels.map((label, i) => ({ id: i + 1, label, status: 'pending' }));
  let rows = [];
  let skipButtons = [];
  let activeElement = null;
  let edited = null;
  let renders = 0;
  const scrolled = [];
  const container = {
    set innerHTML(html) {
      renders++;
      activeElement = null;
      rows = Array.from(html.matchAll(/<li class="([^"]+)" draggable="true" data-index="(\d+)"/g),
        ([, classes, index]) => {
          const flags = new Set(classes.split(' '));
          return {
            dataset: { index },
            classList: {
              contains: name => flags.has(name),
              toggle(name, on) { if (on) flags.add(name); else flags.delete(name); },
            },
            scrollIntoView() { scrolled.push(Number(index)); },
          };
        });
      skipButtons = rows.map(row => {
        const idx = Number(row.dataset.index);
        const btn = {
          dataset: { index: String(idx) },
          focus() { activeElement = btn; },
        };
        return btn;
      });
    },
  };
  const context = vm.createContext({
    currentState: { editable: true, data: { steps } },
    document: {
      get activeElement() { return activeElement; },
      set activeElement(el) { activeElement = el; },
      getElementById: () => container,
      querySelectorAll: () => rows,
      querySelector(selector) {
        const match = selector.match(/data-index="(\d+)"/);
        if (!match) return null;
        const index = Number(match[1]);
        if (selector.includes('.skip-btn')) return skipButtons[index] || null;
        if (selector.includes('.step-label')) return { focus() { edited = index; } };
        return rows[index];
      },
    },
    t: { addStep: 'Add', newStep: 'New', restore: 'Restore', skip: 'Skip', delete: 'Delete' },
    escHtml: String,
    updateInfo() {},
    registerView() {},
    registerKeyHandler() {},
    registerInfoUpdater() {},
    setTimeout(fn) { fn(); },
  });
  vm.runInContext(source, context);
  vm.runInContext('renderPlanView()', context);
  return {
    steps, scrolled,
    get rows() { return rows; },
    get skipButtons() { return skipButtons; },
    get activeElement() { return activeElement; },
    get renders() { return renders; },
    get edited() { return edited; },
    focused: () => rows.filter(row => row.classList.contains('focused')).map(row => Number(row.dataset.index)),
    select: i => vm.runInContext('setFocusedIndex(' + i + ')', context),
    focusSkipButton: i => skipButtons[i].focus(),
    toggleSkip: i => vm.runInContext('toggleSkip(' + i + ')', context),
    press(key, options = {}) {
      const event = { key, altKey: false, metaKey: false, ctrlKey: false, shiftKey: false, ...options,
        preventDefault() {} };
      context.event = event;
      return vm.runInContext('handlePlanKey(event)', context);
    },
  };
}

test('Arrow and J/K navigation move exactly one highlight without rerendering', () => {
  const h = createHarness(['A', 'B', 'C']);
  const rows = h.rows;
  for (const [key, selected] of [['ArrowUp', 0], ['ArrowDown', 1], ['J', 2],
    ['ArrowDown', 2], ['k', 1], ['ArrowUp', 0], ['K', 0]]) {
    assert.equal(h.press(key), true);
    assert.deepEqual(h.focused(), [selected], key);
  }
  assert.equal(h.rows, rows);
  assert.equal(h.renders, 1);
  assert.deepEqual(h.scrolled, [1, 2, 1, 0]);
});

test('Space toggles only the visibly highlighted row after keyboard navigation', () => {
  const h = createHarness(['A', 'B']);
  h.press('ArrowDown');
  assert.deepEqual(h.focused(), [1]);
  h.press(' ');
  assert.equal(h.steps[0].skipped, undefined);
  assert.equal(h.steps[1].skipped, true);
  assert.deepEqual(h.focused(), [1]);
  h.press(' ');
  assert.equal(h.steps[1].skipped, false);
});

test('mouse selection, label editing and Alt reorder preserve focus', () => {
  const h = createHarness(['A', 'B', 'C']);
  h.select(2);
  assert.deepEqual(h.focused(), [2]);
  h.press('Enter');
  assert.equal(h.edited, 2);
  h.press('ArrowUp', { altKey: true });
  assert.deepEqual(h.steps.map(s => s.label), ['A', 'C', 'B']);
  assert.deepEqual(h.focused(), [1]);
  h.press('ArrowDown');
  assert.deepEqual(h.focused(), [2]);
});

test('empty and single-step plans do not create extra highlights', () => {
  const empty = createHarness([]);
  assert.equal(empty.press('ArrowDown'), false);
  assert.deepEqual(empty.focused(), []);
  const single = createHarness(['A']);
  single.press('ArrowDown');
  single.press('ArrowUp');
  assert.deepEqual(single.focused(), [0]);
  assert.equal(single.renders, 1);
});

test('clearing label- or name-based steps normalizes visible text and confirmed JSON', () => {
  const appSource = fs.readFileSync(new URL('../ui/app.js', import.meta.url), 'utf8');
  const confirmMatch = appSource.match(/let confirming = false;[\s\S]*?function handleConfirm\(\) \{[\s\S]*?\n\}/);
  assert.ok(confirmMatch, 'handleConfirm found in ui/app.js');

  const steps = [
    { id: 10, label: 'Review', status: 'pending', skipped: false },
    { id: 20, name: 'Deploy', status: 'pending' },
    { id: 30, label: '   ', status: 'pending', skipped: true },
    { id: 40, label: '  Ship  ', name: 'legacy', status: 'pending' },
  ];
  let lastHtml = '';
  let confirmed = null;
  const labelNodes = steps.map(() => ({ textContent: '' }));
  const activeEl = {
    isContentEditable: true,
    blur() {
      vm.runInContext("onStepEdit(0, '')", context);
    },
  };
  const context = vm.createContext({
    currentState: { editable: true, data: { steps } },
    inputData: { view: 'plan' },
    readOnlyJSON: null,
    document: {
      activeElement: activeEl,
      body: { appendChild() {} },
      createElement: () => ({ className: '', innerHTML: '' }),
      getElementById: () => ({
        set innerHTML(html) { lastHtml = html; },
      }),
      querySelectorAll: () => [],
      querySelector(selector) {
        const match = selector.match(/data-index="(\d+)"/);
        if (!match) return null;
        return selector.includes('.step-label') ? labelNodes[Number(match[1])] : null;
      },
    },
    window: { confirmResult(payload) { confirmed = JSON.parse(payload); } },
    t: { addStep: 'Add', newStep: 'New', restore: 'Restore', skip: 'Skip', delete: 'Delete', doneMessage: 'Done' },
    escHtml: String,
    updateInfo() {},
    registerView() {},
    registerKeyHandler() {},
    registerInfoUpdater() {},
    setTimeout(fn) { fn(); },
  });

  vm.runInContext(source, context);
  vm.runInContext(confirmMatch[0], context);
  vm.runInContext('renderPlanView()', context);

  // Clearing a name-based step updates name without adding label.
  vm.runInContext("onStepEdit(1, '   ')", context);
  assert.equal(steps[1].name, 'Step 2');
  assert.equal('label' in steps[1], false);
  assert.equal(labelNodes[1].textContent, 'Step 2');

  // Toggle skip triggers rerender; blank pre-existing label renders as Step 3.
  vm.runInContext('toggleSkip(0)', context);
  assert.match(lastHtml, />Step 2</);
  assert.match(lastHtml, />Step 3</);

  // Confirm blurs active editor (clears step 0) and normalizes all remaining steps.
  vm.runInContext('handleConfirm()', context);
  assert.ok(confirmed);
  assert.deepEqual(confirmed.data.steps, [
    { id: 10, label: 'Step 1', status: 'pending', skipped: true },
    { id: 20, name: 'Step 2', status: 'pending' },
    { id: 30, label: 'Step 3', status: 'pending', skipped: true },
    { id: 40, label: 'Ship', name: 'legacy', status: 'pending' },
  ]);
});

test('skip button retains focus across redraws without affecting highlighted row', () => {
  const h = createHarness(['A', 'B']);
  // Highlight row 1, then focus row 0's skip button.
  h.press('ArrowDown');
  assert.deepEqual(h.focused(), [1]);
  h.focusSkipButton(0);
  const firstBtnBefore = h.skipButtons[0];
  assert.equal(h.activeElement, firstBtnBefore);

  // First activation toggles row 0 and moves focus to the newly rendered button for row 0.
  h.toggleSkip(0);
  assert.equal(h.steps[0].skipped, true);
  assert.equal(h.steps[1].skipped, undefined);
  assert.notEqual(h.skipButtons[0], firstBtnBefore);
  assert.equal(h.activeElement, h.skipButtons[0]);

  // Second consecutive activation restores row 0 and keeps row 1 untouched.
  const firstBtnMid = h.skipButtons[0];
  h.toggleSkip(0);
  assert.equal(h.steps[0].skipped, false);
  assert.equal(h.steps[1].skipped, undefined);
  assert.notEqual(h.skipButtons[0], firstBtnMid);
  assert.equal(h.activeElement, h.skipButtons[0]);
});

test('toggling skip via highlighted-row Space does not steal focus onto the skip button', () => {
  const h = createHarness(['A', 'B']);
  h.press('ArrowDown');
  assert.equal(h.activeElement, null);
  h.press(' ');
  assert.equal(h.steps[1].skipped, true);
  assert.equal(h.activeElement, null);
});
