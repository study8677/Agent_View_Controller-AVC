import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

// Renders synthetic graphs through renderGraphEdges() with an in-memory SVG
// stub and captures the label <text> positions, so reciprocal-edge label
// staggering (#38) can be asserted geometrically without a native GUI.
const source = fs.readFileSync(new URL('../ui/views/graph.js', import.meta.url), 'utf8');

function renderLabels(nodes, edges) {
  const created = [];
  const svg = {
    lastChild: null,
    removeChild() {},
    appendChild(el) { created.push(el); },
  };
  const document = {
    getElementById: (id) => (id === 'graph-edges-svg' ? svg : null),
    createElementNS: (_ns, tag) => {
      const el = {
        tag,
        attrs: {},
        dataset: {},
        addEventListener() {},
        setAttribute(k, v) { this.attrs[k] = v; },
      };
      return el;
    },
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
    setTimeout() {},
    document,
  });
  vm.runInContext(source, context);
  vm.runInContext('renderGraphEdges()', context);
  return created.filter((el) => el.tag === 'text');
}

const N = (id, x, y) => ({ id, label: `n-${id}`, type: 'default', x, y });
const pos = (el) => [Number(el.attrs.x), Number(el.attrs.y)];

test('horizontal reciprocal edges place their labels apart', () => {
  const labels = renderLabels(
    [N('a', 100, 100), N('b', 500, 100)],
    [
      { from: 'a', to: 'b', label: 'request' },
      { from: 'b', to: 'a', label: 'response' },
    ],
  );
  assert.equal(labels.length, 2);
  const [p1, p2] = labels.map(pos);
  assert.equal(p1[0], 300); // same midpoint x
  assert.equal(p2[0], 300);
  assert.notEqual(p1[1], p2[1], 'reciprocal labels must not stack');
  assert.equal(Math.abs(p1[1] - p2[1]), 14);
});

test('vertical reciprocal edges place their labels apart', () => {
  const labels = renderLabels(
    [N('a', 100, 100), N('b', 100, 500)],
    [
      { from: 'a', to: 'b', label: 'up' },
      { from: 'b', to: 'a', label: 'down' },
    ],
  );
  const [p1, p2] = labels.map(pos);
  assert.equal(p1[1], 300);
  assert.equal(p2[1], 300);
  assert.notEqual(p1[0], p2[0], 'reciprocal labels must not stack');
  assert.equal(Math.abs(p1[0] - p2[0]), 14);
});

test('diagonal reciprocal edges place their labels apart', () => {
  const labels = renderLabels(
    [N('a', 100, 100), N('b', 500, 500)],
    [
      { from: 'a', to: 'b', label: 'x' },
      { from: 'b', to: 'a', label: 'y' },
    ],
  );
  const [p1, p2] = labels.map(pos);
  const dist = Math.hypot(p1[0] - p2[0], p1[1] - p2[1]);
  assert.ok(dist > 5, `labels separated by ${dist}, expected the full 14px offset`);
});

test('same-direction parallel edges keep their stagger', () => {
  const labels = renderLabels(
    [N('a', 100, 100), N('b', 500, 100)],
    [
      { from: 'a', to: 'b', label: 'one' },
      { from: 'a', to: 'b', label: 'two' },
    ],
  );
  const [p1, p2] = labels.map(pos);
  assert.equal(p1[0], 300);
  assert.equal(p2[0], 300);
  assert.equal(Math.abs(p1[1] - p2[1]), 14);
});

test('a single labeled edge stays centered on the midpoint', () => {
  const labels = renderLabels(
    [N('a', 100, 100), N('b', 500, 100)],
    [{ from: 'a', to: 'b', label: 'solo' }],
  );
  assert.equal(labels.length, 1);
  const [x, y] = pos(labels[0]);
  assert.equal(x, 300);
  assert.equal(y, 100);
});

test('numeric node ids also separate reciprocal labels', () => {
  const labels = renderLabels(
    [N(1, 100, 100), N(2, 500, 100)],
    [
      { from: 1, to: 2, label: 'p' },
      { from: 2, to: 1, label: 'q' },
    ],
  );
  const [p1, p2] = labels.map(pos);
  assert.equal(p1[0], 300);
  assert.equal(p2[0], 300);
  assert.equal(Math.abs(p1[1] - p2[1]), 14);
});
