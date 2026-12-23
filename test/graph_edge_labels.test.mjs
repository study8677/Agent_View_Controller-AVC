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
}

function render(end, edges) {
  const data = {
    nodes: [
      { id: 'n1', x: 100, y: 100 },
      { id: 'n2', x: end[0], y: end[1] },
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

const a = 7 / Math.sqrt(2);
for (const [name, end, expected] of [
  ['horizontal', [500, 100], [[300, 93], [300, 107]]],
  ['vertical', [100, 500], [[107, 300], [93, 300]]],
  ['diagonal', [500, 500], [[300 + a, 300 - a], [300 - a, 300 + a]]],
]) {
  test(name + ' reciprocal labels occupy opposite sides of the midpoint', () => {
    const view = render(end, [forward, reverse]);
    const labels = view.labels();
    assert.deepEqual(labels.map(label => label.textContent), ['request', 'response']);
    labels.forEach((label, index) => assertCoords(coords(label), expected[index]));
  });
}

test('reversing reciprocal insertion order keeps a common perpendicular', () => {
  const labels = render([500, 100], [reverse, forward]).labels();
  assert.deepEqual(labels.map(label => label.textContent), ['response', 'request']);
  assertCoords(coords(labels[0]), [300, 93]);
  assertCoords(coords(labels[1]), [300, 107]);
});

test('same-direction parallel labels remain separated', () => {
  for (const edge of [forward, reverse]) {
    const labels = render([500, 100], [edge, { ...edge, label: 'another' }]).labels();
    assert.deepEqual(labels.map(label => label.textContent), [edge.label, 'another']);
    assert.deepEqual(labels.map(label => coords(label)).sort((a, b) => a[1] - b[1]), [[300, 93], [300, 107]]);
  }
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
