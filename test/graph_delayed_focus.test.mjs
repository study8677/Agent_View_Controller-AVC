import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

function loadGraphHarness() {
  const timers = [];
  const focused = [];
  const selected = [];
  const nodes = [
    { id: 'n1', label: 'First', x: 100, y: 100 },
    { id: 'n2', label: 'Second', x: 300, y: 100 },
  ];
  const edges = [{ from: 'n1', to: 'n2' }];
  const context = vm.createContext({
    currentState: { data: { nodes, edges } },
    t: { graphNewNode: 'New node' },
    registerView() {},
    registerKeyHandler() {},
    registerInfoUpdater() {},
    updateInfo() {},
    selectAll(el) { selected.push(el.id); },
    setTimeout(fn, ms) { timers.push({ fn, ms }); return timers.length; },
    document: {
      querySelector(selector) {
        const m = selector.match(/^\.graph-node\[data-node-index="(\d+)"\] \.graph-node-label$/);
        if (!m || !nodes[m[1]]) return null;
        const { id } = nodes[m[1]];
        return { id, focus() { focused.push(id); } };
      },
      querySelectorAll() { return []; },
      getElementById() { return null; },
      body: { classList: { add() {}, remove() {} } },
    },
  });
  vm.runInContext(fs.readFileSync(new URL('../ui/views/graph.js', import.meta.url), 'utf8'), context);
  context.renderGraphContent = () => {};
  return {
    context, timers, focused, selected, nodes,
    selection: () => vm.runInContext('graphState.selectedNodeId', context),
  };
}

test('graph normally focuses and selects the new node label after a delay', () => {
  const h = loadGraphHarness();
  h.context.graphAddNode();
  const id = h.nodes.at(-1).id;
  assert.equal(h.selection(), id);
  assert.equal(h.timers.length, 1);
  assert.equal(h.timers[0].ms, 30);
  h.timers[0].fn();
  assert.deepEqual(h.focused, [id]);
  assert.deepEqual(h.selected, [id]);
});

for (const [name, change, selectedNodeId] of [
  ['a different node', h => h.context.graphFocusNode('n1'), 'n1'],
  ['the new node itself', h => h.context.graphFocusNode(h.nodes.at(-1).id), 'node-3'],
  ['an edge', h => h.context.graphSelectEdge(0), null],
  ['the background', h => h.context.graphViewportClick({ target: { id: 'graph-world' } }), null],
  ['another node followed by the new node', h => {
    h.context.graphFocusNode('n1');
    h.context.graphFocusNode(h.nodes.at(-1).id);
  }, 'node-3'],
]) {
  test('graph pending node edit respects later selection of ' + name, () => {
    const h = loadGraphHarness();
    h.context.graphAddNode();
    change(h);
    h.timers[0].fn();
    assert.equal(h.selection(), selectedNodeId);
    assert.deepEqual(h.focused, []);
    assert.deepEqual(h.selected, []);
  });
}

test('graph deleting the new node prevents a delayed editor', () => {
  const h = loadGraphHarness();
  h.context.graphAddNode();
  h.context.graphDeleteNode(h.nodes.at(-1).id);
  h.timers[0].fn();
  assert.equal(h.nodes.length, 2);
  assert.deepEqual(h.focused, []);
  assert.deepEqual(h.selected, []);
});

test('graph consecutive additions focus only the latest new node', () => {
  const h = loadGraphHarness();
  h.context.graphAddNode();
  h.context.graphAddNode();
  const id = h.nodes.at(-1).id;
  h.timers[0].fn();
  assert.deepEqual(h.focused, []);
  h.timers[1].fn();
  assert.deepEqual(h.focused, [id]);
  assert.deepEqual(h.selected, [id]);
});

test('graph deleting and adding a node with a reused ID ignores the old timer', () => {
  const h = loadGraphHarness();
  h.context.graphAddNode();
  const id = h.nodes.at(-1).id;
  h.context.graphDeleteNode(id);
  h.context.graphAddNode();
  assert.equal(h.nodes.at(-1).id, id);
  h.timers[0].fn();
  assert.deepEqual(h.focused, []);
  h.timers[1].fn();
  assert.deepEqual(h.focused, [id]);
  assert.deepEqual(h.selected, [id]);
});

test('graph starting edge mode supersedes pending label focus', () => {
  const h = loadGraphHarness();
  h.context.graphAddNode();
  h.context.graphStartEdge();
  h.timers[0].fn();
  assert.deepEqual(h.focused, []);
  assert.deepEqual(h.selected, []);
  assert.equal(vm.runInContext('graphState.drawingEdge', h.context), true);
});

test('graph explicitly editing another node supersedes pending label focus', () => {
  const h = loadGraphHarness();
  h.context.graphAddNode();
  h.context.graphEditNodeLabel('n1');
  h.timers[0].fn();
  assert.deepEqual(h.focused, ['n1']);
  assert.deepEqual(h.selected, ['n1']);
});

test('graph clicking an existing contenteditable label supersedes pending label focus', () => {
  const h = loadGraphHarness();
  h.context.graphAddNode();
  h.context.graphNodeMouseDown({
    button: 0,
    target: { classList: { contains: key => key === 'graph-node-label' }, isContentEditable: true },
  }, 'n1');
  h.timers[0].fn();
  assert.deepEqual(h.focused, []);
  assert.deepEqual(h.selected, []);
});
