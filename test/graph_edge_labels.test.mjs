import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const graphCode = fs.readFileSync(new URL('../ui/views/graph.js', import.meta.url), 'utf8');

// Capture actual SVG elements from renderGraphEdges; no rendering algorithm
// is duplicated here. Native/WebView testing is separate.
class Element {
  constructor(tagName) {
    this.tagName = tagName;
    this.children = [];
    this.attrs = {};
    this.dataset = {};
    this.listeners = {};
  }
  get lastChild() { return this.children.at(-1); }
  appendChild(child) { this.children.push(child); }
  removeChild(child) { this.children.splice(this.children.indexOf(child), 1); }
  setAttribute(name, value) { this.attrs[name] = String(value); }
  addEventListener(name, listener) { this.listeners[name] = listener; }
  // Model SVG measurement with deliberately wide labels and a baseline
  // offset. The browser fixture also checks real rendered text bounds.
  getBBox() {
    const width = this.textContent.length * 7;
    return { x: Number(this.attrs.x) - width / 2,
      y: Number(this.attrs.y) - 6, width, height: 12 };
  }
}

function render(end, edges, ids = ['n1', 'n2'], extraNodes = []) {
  const data = {
    nodes: [
      { id: ids[0], x: 100, y: 100 },
      { id: ids[1], x: end[0], y: end[1] },
      ...extraNodes,
    ],
    edges: edges.map(edge => ({ ...edge })),
  };
  const svg = new Element('svg');
  svg.appendChild(new Element('defs'));
  const handlers = {};
  const context = vm.createContext({
    currentState: { data },
    document: {
      getElementById: id => id === 'graph-edges-svg' ? svg : null,
      createElementNS: (_ns, tag) => new Element(tag),
    },
    registerView() {},
    registerKeyHandler(name, handler) { handlers[name] = handler; },
    registerInfoUpdater() {},
    updateInfo() {},
  });
  vm.runInContext(graphCode, context, { filename: 'ui/views/graph.js' });
  vm.runInContext('renderGraphEdges()', context);
  return {
    data,
    labels: () => svg.children.filter(element => element.tagName === 'text'),
    lines: () => svg.children.filter(element => element.tagName === 'line' && element.attrs.class.startsWith('graph-edge') && element.attrs.class !== 'graph-edge-hit'),
    hits: () => svg.children.filter(element => element.attrs.class === 'graph-edge-hit'),
    selection: () => JSON.parse(vm.runInContext('JSON.stringify(graphState.selectedEdge)', context)),
    key: key => handlers.graph({ key, preventDefault() {} }),
  };
}

const forward = { from: 'n1', to: 'n2', label: 'request' };
const reverse = { from: 'n2', to: 'n1', label: 'response' };
const coords = label => ['x', 'y'].map(key => Number(label.attrs[key]));
const endpoints = line => ['x1', 'y1', 'x2', 'y2'].map(key => Number(line.attrs[key]));
function assertCoords(actual, expected) {
  assert.equal(actual.length, expected.length);
  actual.forEach((value, index) => assert.ok(Math.abs(value - expected[index]) < 1e-9,
    'Expected ' + expected.join(', ') + '; got ' + actual.join(', ')));
}

function assertSeparated(a, b) {
  const x = a.getBBox(), y = b.getBBox();
  assert.ok(x.x + x.width <= y.x || y.x + y.width <= x.x ||
    x.y + x.height <= y.y || y.y + y.height <= x.y,
    'Label rectangles overlap: ' + JSON.stringify([x, y]));
}

for (const [name, end] of [
  ['horizontal', [500, 100]],
  ['vertical', [100, 500]],
  ['diagonal', [500, 500]],
]) {
  test(name + ' reciprocal labels occupy opposite sides without overlap', () => {
    const view = render(end, [forward, reverse]);
    const labels = view.labels();
    assert.deepEqual(labels.map(label => label.textContent), ['request', 'response']);
    assertSeparated(...labels);
    const midpoint = [(100 + end[0]) / 2, (100 + end[1]) / 2];
    const normal = [100 - end[1], end[0] - 100];
    const projection = label => coords(label).reduce((sum, value, i) =>
      sum + (value - midpoint[i]) * normal[i], 0);
    assert.ok(projection(labels[0]) < 0 && projection(labels[1]) > 0);
  });
}

test('reversing reciprocal insertion order keeps a common perpendicular', () => {
  const labels = render([500, 100], [reverse, forward]).labels();
  assert.deepEqual(labels.map(label => label.textContent), ['response', 'request']);
  assertSeparated(...labels);
  assert.ok(coords(labels[0])[1] < 100 && coords(labels[1])[1] > 100);
});

test('same-direction parallel labels remain separated', () => {
  for (const edge of [forward, reverse]) {
    const labels = render([500, 100], [edge, { ...edge, label: 'another' }]).labels();
    assert.deepEqual(labels.map(label => label.textContent), [edge.label, 'another']);
    assertSeparated(...labels);
    assert.ok(coords(labels[0])[1] < 100 && coords(labels[1])[1] > 100);
  }
});

test('numeric and string IDs remain distinct in either edge order', () => {
  const a = { from: 7, to: '7', label: 'request' };
  const b = { from: '7', to: 7, label: 'response' };
  for (const edges of [[a, b], [b, a]]) {
    const labels = render([100, 500], edges, [7, '7']).labels();
    assertSeparated(...labels);
    assert.ok(coords(labels[0])[0] > 100 && coords(labels[1])[0] < 100);
  }
});

test('edge groups do not collide when IDs contain separators', () => {
  const labels = render([500, 100], [
    { from: 'a|b', to: 'c', label: 'first' },
    { from: 'a', to: 'b|c', label: 'second' },
  ], ['a|b', 'c'], [
    { id: 'a', x: 100, y: 500 }, { id: 'b|c', x: 500, y: 500 },
  ]).labels();
  assertCoords(coords(labels[0]), [300, 100]);
  assertCoords(coords(labels[1]), [300, 500]);
});

test('unlabelled edges do not shift a single visible label', () => {
  const labels = render([100, 500], [forward, { from: 'n2', to: 'n1' }]).labels();
  assertCoords(coords(labels[0]), [100, 300]);
});

test('three labels with unequal widths are separated on a vertical pair', () => {
  const labels = render([100, 500], [
    { ...forward, label: 'x' }, { ...reverse, label: 'a considerably wider response' },
    { ...forward, label: 'done' },
  ]).labels();
  for (let i = 0; i < labels.length; i++) {
    for (let j = i + 1; j < labels.length; j++) assertSeparated(labels[i], labels[j]);
  }
});

test('coincident node centers use a finite fallback perpendicular', () => {
  const labels = render([100, 100], [forward, reverse]).labels();
  assertSeparated(...labels);
  assert.ok(labels.every(label => coords(label).every(Number.isFinite)));
});

test('single label stays centered regardless of direction', () => {
  for (const edge of [forward, reverse]) {
    const labels = render([500, 100], [edge]).labels();
    assert.equal(labels.length, 1);
    assertCoords(coords(labels[0]), [300, 100]);
  }
});

test('reciprocal lines retain direction and markers, and selection and Delete target the same edge', () => {
  const view = render([500, 100], [forward, reverse]);
  assert.deepEqual(view.lines().map(endpoints), [[174, 100, 426, 100], [426, 100, 174, 100]]);
  assert.deepEqual(view.lines().map(line => line.attrs['marker-end']), ['url(#graph-arrow)', 'url(#graph-arrow)']);

  // Invoke the actual second SVG hit target listener rather than replacing
  // graphSelectEdge; pointer hit-testing itself is covered by issue #37.
  view.hits()[1].listeners.click({ stopPropagation() {} });
  assert.deepEqual(view.selection(), { from: 'n2', to: 'n1', idx: 1 });
  assert.deepEqual(view.lines().map(line => line.attrs['marker-end']), ['url(#graph-arrow)', 'url(#graph-arrow-selected)']);
  assert.deepEqual(view.labels().map(label => label.attrs.class), ['graph-edge-label', 'graph-edge-label selected']);

  assert.equal(view.key('Delete'), true);
  assert.deepEqual(view.data.nodes.map(node => node.id), ['n1', 'n2']);
  assert.deepEqual(view.data.edges, [forward]);
  assert.equal(view.selection(), null);
  assert.deepEqual(view.lines().map(endpoints), [[174, 100, 426, 100]]);
  assertCoords(coords(view.labels()[0]), [300, 100]);
});
