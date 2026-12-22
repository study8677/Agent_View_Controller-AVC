import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const source = fs.readFileSync(new URL('../ui/views/plan.js', import.meta.url), 'utf8');

function createHarness(labels) {
  const steps = labels.map((label, i) => ({ id: i + 1, label, status: 'pending' }));
  let rows = [];
  let edited = null;
  let renders = 0;
  const scrolled = [];
  const container = {
    set innerHTML(html) {
      renders++;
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
    },
  };
  const context = vm.createContext({
    currentState: { editable: true, data: { steps } },
    document: {
      getElementById: () => container,
      querySelectorAll: () => rows,
      querySelector(selector) {
        const match = selector.match(/data-index="(\d+)"/);
        if (!match) return null;
        const index = Number(match[1]);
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
    get renders() { return renders; },
    get edited() { return edited; },
    focused: () => rows.filter(row => row.classList.contains('focused')).map(row => Number(row.dataset.index)),
    select: i => vm.runInContext('setFocusedIndex(' + i + ')', context),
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
