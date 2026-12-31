import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');

function createHarness(viewName, realConfirm = false) {
  const docListeners = new Map();
  const bodyClasses = new Set();
  const btnClasses = new Set();
  const elements = new Map();

  function makeClassList(set) {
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

  const timers = [];
  const stepItems = new Map();
  function getStepItem(index) {
    if (!stepItems.has(index)) {
      stepItems.set(index, {
        dataset: { index: String(index) },
        classList: makeClassList(new Set()),
        scrollIntoView() {},
      });
    }
    return stepItems.get(index);
  }

  function getElement(id) {
    if (!elements.has(id)) {
      elements.set(id, {
        id,
        textContent: '',
        innerHTML: '',
        style: {},
        classList: makeClassList(id === 'graph-edge-btn' ? btnClasses : new Set()),
        setAttribute() {},
        getAttribute() { return null; },
        appendChild() {},
        addEventListener() {},
        blur() { this.blurred = true; },
        focus() {},
        querySelector() { return null; },
        querySelectorAll() { return []; },
      });
    }
    return elements.get(id);
  }

  const state = {
    canceled: 0,
    confirmed: 0,
    results: [],
    renderGraphCalls: 0,
  };

  const document = {
    activeElement: { tagName: 'BODY', isContentEditable: false, blur() {} },
    body: { classList: makeClassList(bodyClasses), appendChild() {} },
    addEventListener(type, fn) {
      if (!docListeners.has(type)) docListeners.set(type, []);
      docListeners.get(type).push(fn);
    },
    removeEventListener(type, fn) {
      const list = docListeners.get(type);
      if (!list) return;
      const idx = list.indexOf(fn);
      if (idx >= 0) list.splice(idx, 1);
    },
    getElementById: getElement,
    querySelector: (selector) => {
      const step = /^\.step-item\[data-index="(\d+)"\]$/.exec(selector);
      return step ? getStepItem(Number(step[1])) : null;
    },
    querySelectorAll: () => [],
    createElement: (tag) => ({
      tagName: tag.toUpperCase(),
      textContent: '',
      innerHTML: '',
      style: {},
      classList: makeClassList(new Set()),
      setAttribute() {},
      appendChild() {},
    }),
  };

  const sandbox = {
    console,
    document,
    window: { getSelection: () => ({ removeAllRanges() {}, addRange() {} }),
      confirmResult: (json) => { state.results.push(JSON.parse(json)); } },
    setTimeout: (fn) => { timers.push(fn); return timers.length; },
    clearTimeout: () => {},
    Math,
    JSON,
    Object,
    Array,
    Map,
    Set,
    Number,
    String,
    parseInt,
    CSS: { escape: (s) => String(s) },
  };

  const context = vm.createContext(sandbox);

  const appCode = fs.readFileSync(path.join(repoRoot, 'ui/app.js'), 'utf8');
  const planCode = fs.readFileSync(path.join(repoRoot, 'ui/views/plan.js'), 'utf8');
  const graphCode = fs.readFileSync(path.join(repoRoot, 'ui/views/graph.js'), 'utf8');

  vm.runInContext(appCode, context, { filename: 'ui/app.js' });
  vm.runInContext(planCode, context, { filename: 'ui/views/plan.js' });
  vm.runInContext(graphCode, context, { filename: 'ui/views/graph.js' });

  // Override handleCancel / handleConfirm and supply synthetic inputData/currentState
  vm.runInContext(`
    handleCancel = () => { __state.canceled++; };
    ${realConfirm ? "" : "handleConfirm = () => { __state.confirmed++; };"}
    t = I18N.en;
    inputData = {
      view: ${JSON.stringify(viewName)},
      editable: true,
      data: ${viewName === 'graph'
        ? JSON.stringify({
            nodes: [
              { id: 'n1', label: 'Start', x: 100, y: 100 },
              { id: 'n2', label: 'End', x: 300, y: 100 },
            ],
            edges: [],
          })
        : JSON.stringify({
            steps: [
              { id: 1, label: 'Step 1', status: 'pending' },
              { id: 2, label: 'Step 2', status: 'pending' },
            ],
          })},
    };
    currentState = JSON.parse(JSON.stringify(inputData));
    renderGraphContent = () => { __state.renderGraphCalls++; };
    updateInfo = () => {};
    installKeyboardShortcuts();
  `, Object.assign(context, { __state: state }));

  function dispatchKey(key, extra = {}) {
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
    for (const fn of docListeners.get('keydown') || []) {
      fn(evt);
    }
    return { defaultPrevented };
  }

  return { context, state, bodyClasses, btnClasses, elements, dispatchKey, document, timers };
}

test('graph: Escape cancels Add Edge before selecting first node without cancelling review', () => {
  const h = createHarness('graph');
  vm.runInContext(`
    currentState.data.nodes[0].label = 'Edited Start';
    graphStartEdge();
  `, h.context);

  assert.equal(vm.runInContext('graphState.drawingEdge', h.context), true);
  assert.equal(h.bodyClasses.has('graph-edge-mode'), true);
  assert.equal(h.btnClasses.has('active'), true);

  const evt = h.dispatchKey('Escape');
  assert.equal(evt.defaultPrevented, true);
  assert.equal(h.state.canceled, 0);
  assert.equal(vm.runInContext('graphState.drawingEdge', h.context), false);
  assert.equal(vm.runInContext('graphState.pendingEdgeStart', h.context), null);
  assert.equal(h.bodyClasses.has('graph-edge-mode'), false);
  assert.equal(h.btnClasses.has('active'), false);
  assert.equal(vm.runInContext('currentState.data.nodes[0].label', h.context), 'Edited Start');
  assert.ok(h.state.renderGraphCalls >= 1);
});

test('graph: Escape cancels Add Edge after selecting first node without cancelling review', () => {
  const h = createHarness('graph');
  vm.runInContext(`
    currentState.data.nodes[1].label = 'Edited End';
    graphStartEdge();
    graphHandleEdgeModeClick('n1');
  `, h.context);

  assert.equal(vm.runInContext('graphState.drawingEdge', h.context), true);
  assert.equal(vm.runInContext('graphState.pendingEdgeStart', h.context), 'n1');

  const evt = h.dispatchKey('Escape');
  assert.equal(evt.defaultPrevented, true);
  assert.equal(h.state.canceled, 0);
  assert.equal(vm.runInContext('graphState.drawingEdge', h.context), false);
  assert.equal(vm.runInContext('graphState.pendingEdgeStart', h.context), null);
  assert.equal(h.bodyClasses.has('graph-edge-mode'), false);
  assert.equal(h.btnClasses.has('active'), false);
  assert.equal(vm.runInContext('currentState.data.nodes[1].label', h.context), 'Edited End');
  assert.equal(vm.runInContext('currentState.data.edges.length', h.context), 0);
});

test('graph: Escape outside edge mode still cancels the review', () => {
  const h = createHarness('graph');
  const evt = h.dispatchKey('Escape');
  assert.equal(evt.defaultPrevented, true);
  assert.equal(h.state.canceled, 1);
});

for (const [shiftKey, order] of [
  [false, ['n1', 'n2', 'n3', 'n1']],
  [true, ['n3', 'n2', 'n1', 'n3']],
]) {
  test(`graph: ${shiftKey ? 'Shift+Tab' : 'Tab'} enters and cycles nodes after deselection`, () => {
    const h = createHarness('graph');
    vm.runInContext(`
      currentState.data.nodes.push({ id: 'n3', label: 'Third', x: 500, y: 100 });
      graphFocusNode('n2');
      graphViewportClick({ target: { id: 'graph-world' } });
    `, h.context);
    assert.equal(vm.runInContext('graphState.selectedNodeId', h.context), null);

    for (const id of order) {
      assert.equal(h.dispatchKey('Tab', { shiftKey }).defaultPrevented, true);
      assert.equal(vm.runInContext('graphState.selectedNodeId', h.context), id);
    }
  });
}

for (const target of ['graph-world', 'graph-edges-svg', 'graph-nodes']) {
  for (const key of ['Delete', 'Backspace']) {
    test(`graph: ${target} click clears node selection before ${key}`, () => {
      const h = createHarness('graph');
      vm.runInContext(`
        currentState.data.edges = [{ from: 'n1', to: 'n2' }];
        graphFocusNode('n1');
        graphStartEdge();
        graphHandleEdgeModeClick('n2');
      `, h.context);
      const before = vm.runInContext('JSON.stringify(currentState.data)', h.context);
      vm.runInContext('graphViewportClick', h.context)({ target: { id: target } });

      assert.equal(h.dispatchKey(key).defaultPrevented, false);
      assert.equal(vm.runInContext('JSON.stringify(currentState.data)', h.context), before);
      assert.equal(vm.runInContext('graphState.selectedNodeId', h.context), null);
      assert.equal(vm.runInContext('graphState.pendingEdgeStart', h.context), null);
      assert.equal(vm.runInContext('graphState.drawingEdge', h.context), false);

      vm.runInContext("graphFocusNode('n1')", h.context);
      assert.equal(h.dispatchKey(key).defaultPrevented, true);
      assert.equal(vm.runInContext('currentState.data.nodes.length', h.context), 1);
      assert.equal(vm.runInContext('currentState.data.nodes[0].id', h.context), 'n2');
    });
  }

  test(`graph: ${target} click clears edge selection until the edge is selected again`, () => {
    const h = createHarness('graph');
    vm.runInContext("currentState.data.edges = [{ from: 'n1', to: 'n2' }]; graphSelectEdge(0);", h.context);
    vm.runInContext('graphViewportClick', h.context)({ target: { id: target } });
    assert.equal(vm.runInContext('graphState.selectedEdge', h.context), null);
    assert.equal(h.dispatchKey('Delete').defaultPrevented, false);
    assert.equal(vm.runInContext('currentState.data.edges.length', h.context), 1);

    vm.runInContext('graphSelectEdge(0)', h.context);
    assert.equal(h.dispatchKey('Delete').defaultPrevented, true);
    assert.equal(vm.runInContext('currentState.data.edges.length', h.context), 0);
    assert.equal(vm.runInContext('currentState.data.nodes.length', h.context), 2);
  });
}

test('graph: Escape while editing a label blurs active element without cancelling review or edge mode', () => {
  const h = createHarness('graph');
  let blurred = false;
  h.document.activeElement = { tagName: 'SPAN', isContentEditable: true, blur() { blurred = true; } };
  vm.runInContext('graphStartEdge();', h.context);

  const evt = h.dispatchKey('Escape');
  assert.equal(evt.defaultPrevented, true);
  assert.equal(blurred, true);
  assert.equal(h.state.canceled, 0);
  assert.equal(vm.runInContext('graphState.drawingEdge', h.context), true);
});

test('plan: Escape still cancels review and Cmd/Ctrl+Enter still confirms', () => {
  const h = createHarness('plan');
  const esc = h.dispatchKey('Escape');
  assert.equal(esc.defaultPrevented, true);
  assert.equal(h.state.canceled, 1);

  const confirm = h.dispatchKey('Enter', { ctrlKey: true });
  assert.equal(confirm.defaultPrevented, true);
  assert.equal(h.state.confirmed, 1);
});


function planWithABC(h) {
  vm.runInContext(`
    currentState.data.steps = [
      { id: 1, label: 'A', status: 'pending' },
      { id: 2, label: 'B', status: 'pending' },
      { id: 3, label: 'C', status: 'pending' },
    ];
    focusedIndex = 0;
  `, h.context);
}
const stepLabels = (h) => JSON.parse(vm.runInContext('JSON.stringify(currentState.data.steps.map(s => s.label))', h.context));

for (const key of ['Delete', 'Backspace']) test(`plan: ${key} removes the step that was targeted before focus moved`, () => {
  const h = createHarness('plan');
  planWithABC(h);
  h.dispatchKey(key);
  assert.equal(h.timers.length, 1);
  h.dispatchKey('ArrowDown');
  assert.equal(vm.runInContext('focusedIndex', h.context), 1);
  h.timers.shift()();
  assert.deepEqual(stepLabels(h), ['B', 'C']);
  assert.equal(vm.runInContext('focusedIndex', h.context), 0);
});

test('plan: reordering during the removal delay still deletes the original step', () => {
  const h = createHarness('plan');
  planWithABC(h);
  h.dispatchKey('Delete');
  h.dispatchKey('ArrowDown');
  h.dispatchKey('ArrowUp', { altKey: true }); // move focused B above A
  assert.deepEqual(stepLabels(h), ['B', 'A', 'C']);
  h.timers.shift()();
  assert.deepEqual(stepLabels(h), ['B', 'C']);
});

test('plan: a delayed delete does nothing when its step is already gone', () => {
  const h = createHarness('plan');
  planWithABC(h);
  h.dispatchKey('Delete');
  vm.runInContext('deleteStep(0)', h.context); // A is removed before the timer fires
  assert.deepEqual(stepLabels(h), ['B', 'C']);
  h.timers.shift()();
  assert.deepEqual(stepLabels(h), ['B', 'C']);
});

test('graph: label editor stops Escape and ordinary Enter from propagating after blur', () => {
  const h = createHarness('graph');
  let blurs = 0;
  let editReopens = 0;
  let submittedLabel = null;
  vm.runInContext(`
    handleConfirm = () => {
      __state.confirmed++;
      __state.submittedLabel = currentState.data.nodes[0].label;
    };
  `, h.context);
  const onblur = graphNodeHandler(h, 'onblur');
  const labelEl = {
    tagName: 'SPAN',
    isContentEditable: true,
    textContent: 'Start',
    blur() {
      blurs += 1;
      onblur.call(this);
      // Simulate focus loss during blur before propagation would reach document.
      h.document.activeElement = { tagName: 'BODY', isContentEditable: false, blur() {} };
    },
  };
  h.document.activeElement = labelEl;
  vm.runInContext('graphStartEdge();', h.context);

  function replayLabelKey(key, extra = {}) {
    let defaultPrevented = false;
    let propagationStopped = false;
    const evt = {
      key,
      metaKey: false,
      ctrlKey: false,
      altKey: false,
      shiftKey: false,
      target: labelEl,
      ...extra,
      preventDefault() { defaultPrevented = true; },
      stopPropagation() { propagationStopped = true; },
    };
    vm.runInContext('graphLabelKey', h.context)(evt);
    if (!propagationStopped) {
      h.dispatchKey(key, extra);
    }
    return { defaultPrevented, propagationStopped };
  }

  const esc = replayLabelKey('Escape');
  assert.equal(esc.defaultPrevented, true);
  assert.equal(esc.propagationStopped, true);
  assert.equal(blurs, 1);
  assert.equal(h.state.canceled, 0);
  assert.equal(vm.runInContext('graphState.drawingEdge', h.context), true);

  h.document.activeElement = labelEl;
  const enter = replayLabelKey('Enter');
  assert.equal(enter.defaultPrevented, true);
  assert.equal(enter.propagationStopped, true);
  assert.equal(blurs, 2);
  assert.equal(h.state.confirmed, 0);
  assert.equal(editReopens, 0);

  // Explicit Ctrl/Cmd+Enter confirmation commits the edited label before bubbling.
  for (const mod of [{ ctrlKey: true }, { metaKey: true }]) {
    const nextLabel = mod.ctrlKey ? 'Revised Ctrl' : 'Revised Cmd';
    labelEl.textContent = nextLabel;
    h.document.activeElement = labelEl;
    const beforeConfirmed = h.state.confirmed;
    const beforeBlurs = blurs;
    const confirmEvt = replayLabelKey('Enter', mod);
    assert.equal(confirmEvt.defaultPrevented, true);
    assert.equal(confirmEvt.propagationStopped, false);
    assert.equal(blurs, beforeBlurs + 1);
    assert.equal(h.state.confirmed, beforeConfirmed + 1);
    submittedLabel = h.state.submittedLabel;
    assert.equal(submittedLabel, nextLabel);
  }
});

function graphNodeHandler(h, attribute, index = 0) {
  const markup = vm.runInContext(
    "renderGraphNodes(); document.getElementById('graph-nodes').innerHTML",
    h.context,
  );
  const match = [...markup.matchAll(new RegExp(`${attribute}="([^"]+)"`, 'g'))][index];
  assert.ok(match, `rendered graph node has an ${attribute} handler`);
  return vm.runInContext(`(function (event) { ${match[1]} })`, h.context);
}

function pressGraphNode(h, index) {
  const press = graphNodeHandler(h, 'onmousedown', index);
  press({
    button: 0, clientX: 300, clientY: 100,
    target: h.document.getElementById('graph-nodes'),
    preventDefault() {},
  });
}

for (const id of [0, 7]) {
  test(`graph: dragging numeric ${id} leaves the matching string ID in place`, () => {
    const h = createHarness('graph', true);
    h.document.getElementById('graph-world').getBoundingClientRect = () => ({ left: 0, top: 0 });
    vm.runInContext(`
      currentState.data.nodes[0].id = '${id}';
      currentState.data.nodes[1].id = ${id};
      renderGraphEdges = () => {};
    `, h.context);
    pressGraphNode(h, 1);
    assert.equal(vm.runInContext('graphState.selectedNodeId', h.context), id);
    vm.runInContext(`
      graphOnMouseMove({ clientX: 340, clientY: 120 });
      graphOnMouseUp();
      handleConfirm();
    `, h.context);
    h.timers.shift()();
    assert.deepEqual(h.state.results[0].data.nodes.map(n => [n.id, n.x, n.y]), [
      [String(id), 100, 100], [id, 340, 120],
    ]);
  });
}

test('graph: an edge from numeric zero to string zero keeps both endpoint types', () => {
  const h = createHarness('graph', true);
  vm.runInContext(`
    currentState.data.nodes[0].id = 0;
    currentState.data.nodes[1].id = '0';
    graphStartEdge();
  `, h.context);
  pressGraphNode(h, 0);
  const hint = h.document.getElementById('graph-mode-hint');
  assert.equal(hint.textContent, vm.runInContext('t.graphPickSecondNode', h.context));
  pressGraphNode(h, 1);
  vm.runInContext('handleConfirm()', h.context);
  h.timers.shift()();
  assert.deepEqual(h.state.results[0].data.edges, [{ from: 0, to: '0' }]);
});

test('graph: deleting the selected node can move focus to numeric zero', () => {
  const h = createHarness('graph');
  vm.runInContext("currentState.data.nodes[1].id = 0; graphFocusNode('n1')", h.context);
  h.dispatchKey('Delete');
  assert.equal(vm.runInContext('graphState.selectedNodeId', h.context), 0);
});

for (const [id, neighbor, text, expected] of [
  [7, 'other', 'After', 'After'],
  [7, '7', '  Numeric  ', 'Numeric'],
  ['7', 7, '  String  ', 'String'],
  [0, '0', 'Zero', 'Zero'],
  [0, '0', '   ', 0],
  ['0', 0, '   ', '0'],
]) {
  test(`graph: confirm label ${JSON.stringify(text)} for ID ${JSON.stringify(id)}`, () => {
    const h = createHarness('graph', true);
    const nodes = [{ id: neighbor, label: 'Keep' }, { id, label: 'Before' }];
    const edges = [{ from: neighbor, to: id, label: 'calls' }];
    vm.runInContext(`
      currentState.data = ${JSON.stringify({ nodes, edges })};
      renderGraphEdges = () => {};
    `, h.context);

    const editor = { textContent: text };
    graphNodeHandler(h, 'onblur', 1).call(editor);
    vm.runInContext('handleConfirm()', h.context);
    h.timers.shift()();

    const result = h.state.results[0].data;
    assert.deepEqual(result.nodes, [nodes[0], { id, label: expected }]);
    assert.deepEqual(result.edges, edges);
    assert.equal(String(editor.textContent), String(expected));
  });
}

for (const [label, expected] of [
  ['', 'n1'],
  ['  \t ', 'n1'],
  ['  API  ', 'API'],
  ['API', 'API'],
]) {
  test(`graph: blur displays the saved label for ${JSON.stringify(label)}`, () => {
    const h = createHarness('graph');
    vm.runInContext(`
      currentState.data.edges = [{ from: 'n1', to: 'n2', label: 'calls' }];
      graphState.selectedNodeId = 'n1';
      __state.edgeDraws = 0;
      renderGraphEdges = () => { __state.edgeDraws++; };
    `, h.context);
    const onblur = graphNodeHandler(h, 'onblur');
    const labelEl = { textContent: label, isContentEditable: true };
    const nextFocus = { tagName: 'BUTTON', isContentEditable: false };
    h.document.activeElement = nextFocus;

    onblur.call(labelEl);

    assert.equal(vm.runInContext('currentState.data.nodes[0].label', h.context), expected);
    assert.equal(labelEl.textContent, expected);
    assert.equal(h.document.activeElement, nextFocus);
    assert.equal(vm.runInContext('graphState.selectedNodeId', h.context), 'n1');
    assert.equal(vm.runInContext('JSON.stringify(currentState.data.edges)', h.context),
      JSON.stringify([{ from: 'n1', to: 'n2', label: 'calls' }]));
    assert.equal(h.state.edgeDraws, 0, 'blur must not replace an edge receiving the click');
    assert.equal(h.state.renderGraphCalls, 0);
    assert.equal(h.state.confirmed, 0);
    assert.equal(h.state.canceled, 0);
  });
}

for (const view of ['plan', 'graph']) {
  for (const [modifier, flags] of [['Ctrl', { ctrlKey: true }], ['Cmd', { metaKey: true }]]) {
    test(`${view}: ${modifier}+A leaves the view unchanged and allows native selection`, () => {
      const h = createHarness(view);
      vm.runInContext('renderPlanView = () => {};', h.context);
      const before = vm.runInContext('JSON.stringify(currentState)', h.context);
      for (const key of ['a', 'A']) {
        const event = h.dispatchKey(key, flags);
        assert.equal(event.defaultPrevented, false);
        assert.equal(vm.runInContext('JSON.stringify(currentState)', h.context), before);
        assert.equal(h.timers.length, 0);
        assert.equal(h.state.confirmed, 0);
        assert.equal(h.state.canceled, 0);
      }
    });
  }

  test(`${view}: plain A/a adds items but typing and confirmation keep their behavior`, () => {
    const h = createHarness(view);
    vm.runInContext('renderPlanView = () => {};', h.context);
    const itemCount = () => vm.runInContext(
      view === 'plan' ? 'currentState.data.steps.length' : 'currentState.data.nodes.length',
      h.context,
    );
    const before = itemCount();
    assert.equal(h.dispatchKey('a').defaultPrevented, true);
    assert.equal(h.dispatchKey('A', { shiftKey: true }).defaultPrevented, true);
    assert.equal(itemCount(), before + 2);

    h.document.activeElement = { tagName: 'INPUT', isContentEditable: false };
    assert.equal(h.dispatchKey('a').defaultPrevented, false);
    assert.equal(h.dispatchKey('a', { ctrlKey: true }).defaultPrevented, false);
    assert.equal(h.dispatchKey('a', { metaKey: true }).defaultPrevented, false);
    assert.equal(itemCount(), before + 2);
    assert.equal(h.state.confirmed, 0);

    assert.equal(h.dispatchKey('Enter', { ctrlKey: true }).defaultPrevented, true);
    assert.equal(h.dispatchKey('Enter', { metaKey: true }).defaultPrevented, true);
    assert.equal(h.state.confirmed, 2);
    assert.equal(itemCount(), before + 2);
  });
}

test('plan: Alt+arrow reorder remains active', () => {
  const h = createHarness('plan');
  vm.runInContext('renderPlanView = () => {}; focusedIndex = 0;', h.context);
  assert.equal(h.dispatchKey('ArrowDown', { altKey: true }).defaultPrevented, true);
  assert.equal(vm.runInContext('currentState.data.steps[0].id', h.context), 2);
  assert.equal(vm.runInContext('currentState.data.steps[1].id', h.context), 1);
});

function focusSyntheticEditor(h, index, text, className = 'step-label') {
  const el = {
    tagName: 'SPAN',
    textContent: text,
    isContentEditable: true,
    classList: { contains: (name) => name === className },
    blurCalls: 0,
    blur() {
      if (h.document.activeElement !== this) return;
      this.blurCalls++;
      h.document.activeElement = { tagName: 'BODY', isContentEditable: false };
      if (className === 'step-label') {
        h.context.__editText = this.textContent;
        vm.runInContext(`onStepEdit(${index}, __editText)`, h.context);
      } else if (className === 'graph-node-label') {
        graphNodeHandler(h, 'onblur', index).call(this);
      }
    },
  };
  h.document.activeElement = el;
  return el;
}

for (const [modifier, field, value] of [
  ['ctrlKey', 'label', 'Updated step'],
  ['metaKey', 'name', '新しい手順 ✅'],
]) {
  test(`plan: ${modifier}+Enter commits focused ${field} once before confirming`, () => {
    const h = createHarness('plan', true);
    vm.runInContext(`currentState.data.steps[1] = { id: 2, ${field}: 'old', status: 'pending' }`, h.context);
    const editor = focusSyntheticEditor(h, 1, value);
    assert.equal(h.dispatchKey('Enter', { [modifier]: true }).defaultPrevented, true);
    assert.equal(vm.runInContext(`currentState.data.steps[1].${field}`, h.context), value);
    assert.equal(editor.blurCalls, 1);
    // Repeat the shortcut and simulate a later ordinary blur.
    h.dispatchKey('Enter', { [modifier]: true });
    editor.blur();
    assert.equal(h.timers.length, 1);
    h.timers.shift()();
    assert.equal(h.state.results.length, 1);
    assert.equal(h.state.results[0].data.steps[1][field], value);
    assert.equal(h.state.results[0].data.steps[0].label, 'Step 1');
    assert.equal(editor.blurCalls, 1);
    if (field === 'name') assert.equal('label' in h.state.results[0].data.steps[1], false);
  });
}

test('plan: ordinary editing and Escape still leave confirmation untouched', () => {
  const h = createHarness('plan', true);
  const editor = focusSyntheticEditor(h, 0, 'typing');
  assert.equal(h.dispatchKey('a').defaultPrevented, false);
  assert.equal(h.dispatchKey('Enter').defaultPrevented, false);
  assert.equal(editor.blurCalls, 0);
  assert.equal(vm.runInContext('currentState.data.steps[0].label', h.context), 'Step 1');
  assert.equal(h.dispatchKey('Escape').defaultPrevented, true);
  assert.equal(editor.blurCalls, 1);
  assert.equal(vm.runInContext('currentState.data.steps[0].label', h.context), 'typing');
  assert.equal(h.timers.length, 0);
  assert.equal(h.state.canceled, 0);
});

test('graph: Ctrl+Enter commits the focused node label once before confirming', () => {
  const h = createHarness('graph', true);
  const editor = focusSyntheticEditor(h, 0, 'graph edit', 'graph-node-label');
  assert.equal(h.dispatchKey('Enter', { ctrlKey: true }).defaultPrevented, true);
  assert.equal(editor.blurCalls, 1);
  assert.equal(h.timers.length, 1);
  h.timers.shift()();
  assert.equal(h.state.results.length, 1);
  assert.equal(h.state.results[0].data.nodes[0].label, 'graph edit');
});

function graphWithSelectedEdge(h) {
  vm.runInContext(`
    currentState.data.edges = [{ from: 'n1', to: 'n2' }];
    graphSelectEdge(0);
  `, h.context);
  assert.equal(vm.runInContext('graphState.selectedEdge.idx', h.context), 0);
}
const graphIds = (h) => JSON.parse(vm.runInContext('JSON.stringify(currentState.data.nodes.map(n => n.id))', h.context));
const graphEdges = (h) => JSON.parse(vm.runInContext('JSON.stringify(currentState.data.edges)', h.context));

test('graph: adding a node clears the previous edge selection', () => {
  const h = createHarness('graph');
  graphWithSelectedEdge(h);
  vm.runInContext('graphAddNode();', h.context);
  assert.equal(vm.runInContext('graphState.selectedEdge', h.context), null);
  assert.equal(vm.runInContext('graphState.selectedNodeId', h.context), graphIds(h)[2]);
});

for (const key of ['Delete', 'Backspace']) {
  test(`graph: A then ${key} removes the new node and keeps the previously selected edge`, () => {
    const h = createHarness('graph');
    graphWithSelectedEdge(h);
    assert.equal(h.dispatchKey('a').defaultPrevented, true);
    const added = graphIds(h)[2];
    assert.ok(added);
    assert.equal(h.dispatchKey(key).defaultPrevented, true);
    assert.deepEqual(graphIds(h), ['n1', 'n2']);
    assert.deepEqual(graphEdges(h), [{ from: 'n1', to: 'n2' }]);
  });

  test(`graph: ${key} still deletes an explicitly selected edge`, () => {
    const h = createHarness('graph');
    graphWithSelectedEdge(h);
    assert.equal(h.dispatchKey(key).defaultPrevented, true);
    assert.deepEqual(graphEdges(h), []);
    assert.deepEqual(graphIds(h), ['n1', 'n2']);
  });
}

test('graph: deleting a node in draw mode exits draw mode when fewer than two nodes remain', () => {
  const h = createHarness('graph', true);
  vm.runInContext('graphStartEdge()', h.context);
  assert.equal(vm.runInContext('graphState.drawingEdge', h.context), true);
  assert.equal(h.bodyClasses.has('graph-edge-mode'), true);
  assert.equal(h.btnClasses.has('active'), true);

  vm.runInContext("graphDeleteNode('n1')", h.context);
  assert.equal(vm.runInContext('currentState.data.nodes.length', h.context), 1);
  assert.equal(vm.runInContext('graphState.drawingEdge', h.context), false);
  assert.equal(vm.runInContext('graphState.pendingEdgeStart', h.context), null);
  assert.equal(h.bodyClasses.has('graph-edge-mode'), false);
  assert.equal(h.btnClasses.has('active'), false);
});
