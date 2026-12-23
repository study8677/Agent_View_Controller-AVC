import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');

function createHarness(steps) {
  const docListeners = new Map();
  const elements = new Map();

  function makeClassList() {
    const set = new Set();
    return {
      add: (c) => set.add(c),
      remove: (c) => set.delete(c),
      contains: (c) => set.has(c),
      toggle: (c, force) => {
        if (force === undefined) {
          if (set.has(c)) { set.delete(c); return false; }
          set.add(c); return true;
        }
        if (force) set.add(c); else set.delete(c);
        return !!force;
      },
    };
  }

  function makeButton(id, onClick) {
    return {
      id,
      tagName: 'BUTTON',
      isContentEditable: false,
      classList: makeClassList(),
      closest(sel) { return sel === 'button' ? this : null; },
      click() { onClick(); },
      focus() { document.activeElement = this; },
      blur() {},
    };
  }

  const state = {
    canceled: 0,
    confirmed: 0,
    renderPlanCalls: 0,
    edited: 0,
  };

  function getElement(id) {
    if (!elements.has(id)) {
      elements.set(id, {
        id,
        textContent: '',
        innerHTML: '',
        style: {},
        classList: makeClassList(),
        setAttribute() {},
        getAttribute() { return null; },
        appendChild() {},
        addEventListener() {},
        focus() { state.edited++; },
        blur() {},
        querySelector() { return null; },
        querySelectorAll() { return []; },
      });
    }
    return elements.get(id);
  }

  const document = {
    activeElement: { tagName: 'BODY', isContentEditable: false, closest: () => null, blur() {} },
    body: { classList: makeClassList() },
    addEventListener(type, fn) {
      if (!docListeners.has(type)) docListeners.set(type, []);
      docListeners.get(type).push(fn);
    },
    removeEventListener() {},
    getElementById: getElement,
    querySelector: (sel) => (sel.includes('.step-label') ? { focus() { state.edited++; } } : null),
    querySelectorAll: () => [],
    createElement: (tag) => ({
      tagName: tag.toUpperCase(),
      textContent: '',
      innerHTML: '',
      style: {},
      classList: makeClassList(),
      setAttribute() {},
      appendChild() {},
    }),
  };

  const sandbox = {
    console,
    document,
    window: { getSelection: () => ({ removeAllRanges() {}, addRange() {} }) },
    setTimeout: () => 0,
    clearTimeout: () => {},
    Math, JSON, Object, Array, Map, Set, Number, String, parseInt,
    CSS: { escape: (s) => String(s) },
  };
  const context = vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(path.join(repoRoot, 'ui/app.js'), 'utf8'), context, { filename: 'ui/app.js' });
  vm.runInContext(fs.readFileSync(path.join(repoRoot, 'ui/views/plan.js'), 'utf8'), context, { filename: 'ui/views/plan.js' });
  vm.runInContext(fs.readFileSync(path.join(repoRoot, 'ui/views/graph.js'), 'utf8'), context, { filename: 'ui/views/graph.js' });

  vm.runInContext(`
    handleCancel = () => { __state.canceled++; };
    handleConfirm = () => { __state.confirmed++; };
    t = I18N.en;
    inputData = { view: 'plan', editable: true, data: { steps: ${JSON.stringify(steps)} } };
    currentState = JSON.parse(JSON.stringify(inputData));
    renderPlanView = () => { __state.renderPlanCalls++; };
    updateInfo = () => {};
    focusedIndex = currentState.data.steps.length > 0 ? 0 : -1;
    installKeyboardShortcuts();
  `, Object.assign(context, { __state: state }));

  const cancelBtn = makeButton('btn-cancel', () => state.canceled++);
  const confirmBtn = makeButton('btn-confirm', () => state.confirmed++);

  function pressOnElement(el, key, extra = {}) {
    document.activeElement = el;
    let defaultPrevented = false;
    const evt = {
      key,
      metaKey: false,
      ctrlKey: false,
      altKey: false,
      shiftKey: false,
      ...extra,
      preventDefault() { defaultPrevented = true; },
    };
    for (const fn of docListeners.get('keydown') || []) fn(evt);
    // Simulate native browser activation when keydown was not prevented
    if (!defaultPrevented && el.tagName === 'BUTTON' && (key === 'Enter' || key === ' ')) {
      el.click();
    }
    return { defaultPrevented };
  }

  return { context, state, cancelBtn, confirmBtn, document, pressOnElement };
}

for (const [label, steps] of [
  ['populated plan', [{ id: 1, label: 'Step 1', status: 'pending', skipped: false }]],
  ['empty plan', []],
]) {
  test(`Cancel button with ${label}: Enter and Space cancel once without confirming or mutating`, () => {
    const h = createHarness(steps);
    const before = vm.runInContext('JSON.stringify(currentState.data.steps)', h.context);

    const enterRes = h.pressOnElement(h.cancelBtn, 'Enter');
    assert.equal(enterRes.defaultPrevented, false);
    assert.equal(h.state.canceled, 1);
    assert.equal(h.state.confirmed, 0);
    assert.equal(h.state.edited, 0);
    assert.equal(h.state.renderPlanCalls, 0);

    const spaceRes = h.pressOnElement(h.cancelBtn, ' ');
    assert.equal(spaceRes.defaultPrevented, false);
    assert.equal(h.state.canceled, 2);
    assert.equal(h.state.confirmed, 0);
    assert.equal(h.state.edited, 0);
    assert.equal(h.state.renderPlanCalls, 0);
    assert.equal(vm.runInContext('JSON.stringify(currentState.data.steps)', h.context), before);
  });
}

test('Confirm button: Enter and Space each confirm exactly once', () => {
  const h = createHarness([{ id: 1, label: 'Step 1', status: 'pending', skipped: false }]);

  const enterRes = h.pressOnElement(h.confirmBtn, 'Enter');
  assert.equal(enterRes.defaultPrevented, false);
  assert.equal(h.state.confirmed, 1);
  assert.equal(h.state.canceled, 0);

  const spaceRes = h.pressOnElement(h.confirmBtn, ' ');
  assert.equal(spaceRes.defaultPrevented, false);
  assert.equal(h.state.confirmed, 2);
  assert.equal(h.state.canceled, 0);
});

test('plan shortcuts still work when focus is not on a native button', () => {
  const h = createHarness([{ id: 1, label: 'Step 1', status: 'pending', skipped: false }]);
  const body = { tagName: 'BODY', isContentEditable: false, closest: () => null, blur() {} };

  const spaceRes = h.pressOnElement(body, ' ');
  assert.equal(spaceRes.defaultPrevented, true);
  assert.equal(vm.runInContext('currentState.data.steps[0].skipped', h.context), true);

  const enterRes = h.pressOnElement(body, 'Enter');
  assert.equal(enterRes.defaultPrevented, true);
  assert.equal(h.state.edited, 1);
  assert.equal(h.state.confirmed, 0);
});

for (const [label, nodes] of [
  ['populated graph', [{ id: 'a', label: 'A', x: 10, y: 10 }, { id: 'b', label: 'B', x: 120, y: 10 }]],
  ['empty graph', []],
]) {
  test(`graph toolbar and action buttons preserve native Tab and Shift+Tab on ${label}`, () => {
    const h = createHarness([]);
    vm.runInContext(`
      inputData = { view: 'graph', editable: true, data: { nodes: ${JSON.stringify(nodes)}, edges: [] } };
      currentState = JSON.parse(JSON.stringify(inputData));
      graphState.selectedNodeId = ${nodes.length ? JSON.stringify(nodes[0].id) : 'null'};
      graphState.selectedEdge = null;
      renderGraphContent = () => {};
    `, h.context);

    const addNodeBtn = {
      id: 'btn-add-node',
      tagName: 'BUTTON',
      isContentEditable: false,
      closest(sel) { return sel === 'button' ? this : null; },
      click() {},
    };
    const addEdgeBtn = {
      id: 'btn-add-edge',
      tagName: 'BUTTON',
      isContentEditable: false,
      closest(sel) { return sel === 'button' ? this : null; },
      click() {},
    };
    const iconChild = {
      tagName: 'SPAN',
      isContentEditable: false,
      closest(sel) { return sel === 'button' ? addEdgeBtn : null; },
    };

    const initialSelection = vm.runInContext('graphState.selectedNodeId', h.context);
    for (const el of [addNodeBtn, addEdgeBtn, iconChild, h.cancelBtn, h.confirmBtn]) {
      assert.equal(h.pressOnElement(el, 'Tab').defaultPrevented, false);
      assert.equal(vm.runInContext('graphState.selectedNodeId', h.context), initialSelection);
      assert.equal(h.pressOnElement(el, 'Tab', { shiftKey: true }).defaultPrevented, false);
      assert.equal(vm.runInContext('graphState.selectedNodeId', h.context), initialSelection);
    }

    // Outside native buttons, Tab and Shift+Tab still cycle graph nodes when present.
    const body = { tagName: 'BODY', isContentEditable: false, closest: () => null, blur() {} };
    if (nodes.length === 2) {
      assert.equal(h.pressOnElement(body, 'Tab').defaultPrevented, true);
      assert.equal(vm.runInContext('graphState.selectedNodeId', h.context), 'b');
      assert.equal(h.pressOnElement(body, 'Tab', { shiftKey: true }).defaultPrevented, true);
      assert.equal(vm.runInContext('graphState.selectedNodeId', h.context), 'a');
    } else {
      assert.equal(h.pressOnElement(body, 'Tab').defaultPrevented, false);
      assert.equal(vm.runInContext('graphState.selectedNodeId', h.context), null);
    }

    // Enter and Space on Cancel/Confirm still activate natively.
    assert.equal(h.pressOnElement(h.cancelBtn, 'Enter').defaultPrevented, false);
    assert.equal(h.pressOnElement(h.confirmBtn, ' ').defaultPrevented, false);
    assert.equal(h.state.canceled, 1);
    assert.equal(h.state.confirmed, 1);
  });
}
