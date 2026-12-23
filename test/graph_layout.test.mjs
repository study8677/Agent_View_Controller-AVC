import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const context = vm.createContext({
  registerView() {},
  registerKeyHandler() {},
  registerInfoUpdater() {},
});
vm.runInContext(fs.readFileSync(new URL('../ui/views/graph.js', import.meta.url), 'utf8'), context);
const layout = vm.runInContext('ensureNodePositions', context);
const { width, height } = vm.runInContext('GRAPH_NODE', context);
const world = vm.runInContext('GRAPH_WORLD', context);

function assertSeparated(nodes) {
  for (const [i, node] of nodes.entries()) {
    assert.ok(Number.isFinite(node.x) && Number.isFinite(node.y));
    assert.ok(node.x >= width / 2 && node.x <= world.width - width / 2);
    assert.ok(node.y >= height / 2 && node.y <= world.height - height / 2);
    for (const other of nodes.slice(i + 1)) {
      assert.ok(
        Math.abs(node.x - other.x) >= width || Math.abs(node.y - other.y) >= height,
        `nodes ${node.id} and ${other.id} overlap`
      );
    }
  }
}

test('new nodes do not cover an existing node at the original circular position', () => {
  const nodes = [{ id: 'saved', x: 800, y: 292 }, { id: 'new' }];
  layout(nodes);
  assert.deepEqual(nodes[0], { id: 'saved', x: 800, y: 292 });
  assertSeparated(nodes);
});

test('mixed graphs preserve saved coordinates and lay out multiple new nodes deterministically', () => {
  const fixture = [
    { id: 'saved-a', x: 800, y: 292 },
    { id: 'saved-b', x: 800, y: 608 },
    { id: 'new-a' },
    { id: 'new-b' },
    { id: 'partial', x: 12 },
  ];
  const a = structuredClone(fixture);
  const b = structuredClone(fixture);
  layout(a);
  layout(b);
  assert.deepEqual(a, b);
  assert.deepEqual(a.slice(0, 2), fixture.slice(0, 2));
  assertSeparated(a);
  const positions = structuredClone(a);
  layout(a);
  assert.deepEqual(a, positions);
});

test('all positions already saved remain unchanged, even if they overlap', () => {
  const nodes = [{ id: 'a', x: 0, y: 0 }, { id: 'b', x: 0, y: 0 }];
  const expected = structuredClone(nodes);
  layout(nodes);
  assert.deepEqual(nodes, expected);
});

test('a larger unpositioned graph can occupy available space without overlapping', () => {
  const nodes = Array.from({ length: 35 }, (_, i) => ({ id: String(i) }));
  layout(nodes);
  assertSeparated(nodes);
});

test('a clear circular layout stays at its original positions', () => {
  const nodes = [{ id: 'a' }, { id: 'b' }];
  layout(nodes);
  assert.equal(nodes[0].x, 800);
  assert.equal(nodes[0].y, 274);
  assert.equal(nodes[1].x, 800);
  assert.equal(nodes[1].y, 626);
});

test('when the fixed canvas is full, remaining nodes still get finite positions', () => {
  const nodes = [];
  for (let y = height / 2; y <= world.height - height / 2; y += height) {
    for (let x = width / 2; x <= world.width - width / 2; x += width) {
      nodes.push({ id: String(nodes.length), x, y });
    }
  }
  const saved = structuredClone(nodes);
  nodes.push({ id: 'overflow' });
  layout(nodes);
  assert.deepEqual(nodes.slice(0, -1), saved);
  assert.ok(Number.isFinite(nodes.at(-1).x) && Number.isFinite(nodes.at(-1).y));
});
