import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

// Loads ui/views/graph.js in a VM context with stubbed DOM so the
// stringified-id paths used by inline HTML handlers (onblur, onmousedown)
// can be replayed without a native GUI (see #45).
const source = fs.readFileSync(new URL('../ui/views/graph.js', import.meta.url), 'utf8');

function createGraphHarness(nodes, edges = []) {
  const timers = [];
  const svg = { lastChild: null, removeChild() {}, appendChild() {} };
  const world = { getBoundingClientRect: () => ({ left: 0, top: 0, width: 1600, height: 900 }) };
  const elements = new Map();
  function el(id) {
    if (id === 'graph-edges-svg') return svg;
    if (id === 'graph-world') return world;
    if (!elements.has(id)) {
      elements.set(id, {
        id,
        textContent: '',
        innerHTML: '',
        style: {},
        classList: { add() {}, remove() {}, contains: () => false },
        setAttribute() {},
        appendChild() {},
        addEventListener() {},
        removeEventListener() {},
        getBoundingClientRect: () => ({ left: 0, top: 0 }),
      });
    }
    return elements.get(id);
  }
  const document = {
    body: { classList: { add() {}, remove() {}, contains: () => false } },
    getElementById: el,
    querySelector: () => null,
    querySelectorAll: () => [],
    createElement: () => ({ classList: { add() {}, remove() {} } }),
    createElementNS: () => ({ setAttribute() {}, dataset: {}, addEventListener() {} }),
    addEventListener() {},
    removeEventListener() {},
  };
  const context = vm.createContext({
    currentState: { editable: true, data: { nodes, edges } },
    t: {
      graphNewNode: 'New node', graphAddNode: 'Add', graphAddEdge: 'Edge',
      graphPickFirstNode: 'first', graphPickSecondNode: 'second',
      graphInfo: () => '',
    },
    escHtml: String,
    updateInfo() {},
    registerView() {},
    registerKeyHandler() {},
    registerInfoUpdater() {},
    selectAll() {},
    setTimeout(fn) { timers.push(fn); },
    document,
  });
  vm.runInContext(source, context);
  return { context, timers };
}

// Serialize the graph the way app.js confirmation does
// (window.confirmResult(JSON.stringify(currentState))).
function confirmedNodes(context) {
  return JSON.parse(JSON.stringify(context.currentState)).data.nodes;
}

test('numeric node id label edits persist through confirmation', () => {
  const nodes = [{ id: 7, label: 'Before', type: 'default', x: 100, y: 100 }];
  const { context } = createGraphHarness(nodes);
  // The inline onblur handler passes jsId(n.id) — a string.
  context.graphSaveNodeLabel('7', { textContent: 'After' });
  assert.equal(nodes[0].label, 'After');
  assert.equal(nodes[0].id, 7, 'original numeric id type must be preserved');
  const confirmed = confirmedNodes(context);
  assert.equal(confirmed[0].label, 'After');
  assert.equal(confirmed[0].id, 7);
});

test('string node id label edits keep working', () => {
  const nodes = [{ id: '7', label: 'Before', type: 'default', x: 100, y: 100 }];
  const { context } = createGraphHarness(nodes);
  context.graphSaveNodeLabel('7', { textContent: 'After' });
  assert.equal(nodes[0].label, 'After');
  assert.equal(nodes[0].id, '7');
  assert.equal(confirmedNodes(context)[0].label, 'After');
});

test('numeric zero id label edits persist', () => {
  const nodes = [{ id: 0, label: 'Before', type: 'default', x: 100, y: 100 }];
  const { context } = createGraphHarness(nodes);
  context.graphSaveNodeLabel('0', { textContent: 'After' });
  assert.equal(nodes[0].label, 'After');
  assert.equal(nodes[0].id, 0);
});

test('label trimming and blank fallback behavior is preserved', () => {
  const nodes = [{ id: 7, label: 'Before', type: 'default', x: 1, y: 1 }];
  const { context } = createGraphHarness(nodes);
  context.graphSaveNodeLabel('7', { textContent: '  Trimmed  ' });
  assert.equal(nodes[0].label, 'Trimmed');
  // Blank input falls back to the node id, as before.
  context.graphSaveNodeLabel('7', { textContent: '   ' });
  assert.equal(nodes[0].label, 7);
});

test('same-spelling numeric and string ids resolve deterministically', () => {
  const nodes = [
    { id: 7, label: 'Numeric', type: 'default', x: 1, y: 1 },
    { id: '7', label: 'String', type: 'default', x: 2, y: 2 },
  ];
  const { context } = createGraphHarness(nodes);
  // The exact (string) match wins for the stringified inline id.
  context.graphSaveNodeLabel('7', { textContent: 'Edited' });
  assert.equal(nodes[1].label, 'Edited');
  assert.equal(nodes[0].label, 'Numeric');
});

test('mousedown on a numeric-id node selects and drags it with its original id', () => {
  const nodes = [
    { id: 7, label: 'A', type: 'default', x: 200, y: 200 },
    { id: 8, label: 'B', type: 'default', x: 400, y: 300 },
  ];
  const { context } = createGraphHarness(nodes);
  const evt = {
    button: 0,
    target: { classList: { contains: () => false }, isContentEditable: false },
    preventDefault() {},
    clientX: 250,
    clientY: 250,
  };
  context.graphNodeMouseDown(evt, '7');
  assert.equal(vm.runInContext('graphState.selectedNodeId', context), 7);
  assert.equal(vm.runInContext('graphState.draggingNodeId', context), 7);
  // A drag move updates the node position — the find succeeds only when the
  // dragging id kept its original numeric type.
  context.event = { clientX: 300, clientY: 260 };
  vm.runInContext('graphOnMouseMove(event)', context);
  assert.equal(nodes[0].x, 250);
  assert.equal(nodes[0].y, 210);
});

test('edge drawing stores original id types for numeric ids', () => {
  const nodes = [
    { id: 7, label: 'A', type: 'default', x: 100, y: 100 },
    { id: 8, label: 'B', type: 'default', x: 300, y: 200 },
  ];
  const edges = [];
  const { context } = createGraphHarness(nodes, edges);
  vm.runInContext('graphState.drawingEdge = true', context);
  const mkEvt = () => ({
    button: 0,
    target: { classList: { contains: () => false }, isContentEditable: false },
    preventDefault() {},
    clientX: 0,
    clientY: 0,
  });
  // Real inline path: node mousedown handlers receive the stringified id and
  // edge mode hijacks the click instead of starting a drag.
  context.graphNodeMouseDown(mkEvt(), '7');
  assert.equal(vm.runInContext('graphState.pendingEdgeStart', context), 7);
  context.graphNodeMouseDown(mkEvt(), '8');
  assert.equal(edges.length, 1);
  // Field-wise strict equality: the edge object is created inside the vm
  // realm, so deepStrictEqual against a main-realm literal would fail on
  // prototypes, not values.
  assert.equal(edges[0].from, 7);
  assert.equal(edges[0].to, 8);
  assert.equal(vm.runInContext('graphState.drawingEdge', context), false);
});
