import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { after, before, test } from 'node:test';

// Optional browser regression (no runtime dependency):
//   npm install --no-save --no-package-lock playwright
//   npx playwright install chromium
//   node --test browser-tests/graph_edge_hit.browser.mjs
// Set CHROMIUM_PATH to use an existing Chromium executable.
const { chromium } = createRequire(import.meta.url)('playwright');
const read = path => fs.readFileSync(new URL('../' + path, import.meta.url), 'utf8');
const input = {
  view: 'graph', title: 'Synthetic graph', editable: true,
  data: {
    nodes: [
      { id: 'n1', label: 'Node 1', x: 100, y: 100 },
      { id: 'n2', label: 'Node 2', x: 500, y: 100 },
      { id: 'n3', label: 'Node 3', x: 500, y: 300 },
    ],
    edges: [{ from: 'n1', to: 'n2', label: 'First edge' }, { from: 'n2', to: 'n3' }],
  },
};
const html = read('ui/index.html')
  .replace('/*__STYLES__*/', () => read('ui/styles.css') + '\n\n' + read('ui/views/graph.css'))
  .replace('/*__APP_JS__*/', () => read('ui/app.js'))
  .replace('/*__VIEWS_JS__*/', () => read('ui/views/plan.js') + '\n\n' + read('ui/views/graph.js'))
  .replace('<script>init();</script>', () => `<script>
    window.getInputData = async () => ${JSON.stringify(JSON.stringify(input))};
    window.confirmResult = window.cancelAction = () => { throw Error('Unexpected bridge call'); };
    init();
  </script>`);

let browser;
before(async () => {
  browser = await chromium.launch({ headless: true, ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}) });
});
after(async () => { await browser?.close(); });
async function withGraph(run) {
  const page = await browser.newPage({ viewport: { width: 1000, height: 720 } });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  try {
    await page.setContent(html);
    await page.locator('.graph-node').first().waitFor();
    await run(page);
    assert.deepEqual(errors, []);
  } finally { await page.close(); }
}
async function worldPoint(page, x, y) {
  const world = await page.locator('#graph-world').boundingBox();
  return { x: world.x + x, y: world.y + y };
}
async function click(page, x, y) {
  const p = await worldPoint(page, x, y);
  await page.mouse.click(p.x, p.y);
}
async function hit(page, x, y) {
  const p = await worldPoint(page, x, y);
  return page.evaluate(({ x, y }) => {
    const el = document.elementFromPoint(x, y);
    const index = el.closest('.graph-node')?.dataset.nodeIndex;
    return { id: el.id, edge: el.classList.contains('graph-edge-hit'), node: currentState.data.nodes[index]?.id ?? null };
  }, p);
}
const snapshot = page => page.evaluate(() => ({
  nodes: currentState.data.nodes.map(n => n.id),
  edges: currentState.data.edges.map(e => [e.from, e.to]),
  selectedNode: graphState.selectedNodeId,
  selectedEdge: graphState.selectedEdge?.idx ?? null,
}));

for (const [key, dy] of [['Delete', 0], ['Backspace', 4]]) {
  test(`real click ${dy}px off edge midpoint + ${key} removes only that edge`, async () => withGraph(async page => {
    await click(page, 100, 120);
    assert.equal((await snapshot(page)).selectedNode, 'n1');
    const target = await hit(page, 300, 100 + dy);
    await click(page, 300, 100 + dy);
    const selected = await snapshot(page);
    const visibleSelection = await page.locator('.graph-edge.selected').count();
    await page.keyboard.press(key);
    const remaining = await snapshot(page);
    assert.deepEqual({ target: target.edge, selected, visibleSelection, remaining }, {
      target: true,
      selected: { nodes: ['n1', 'n2', 'n3'], edges: [['n1', 'n2'], ['n2', 'n3']], selectedNode: null, selectedEdge: 0 },
      visibleSelection: 1,
      remaining: { nodes: ['n1', 'n2', 'n3'], edges: [['n2', 'n3']], selectedNode: null, selectedEdge: null },
    });
  }));
}

test('node body remains draggable above SVG', async () => withGraph(async page => {
  assert.equal((await hit(page, 100, 120)).node, 'n1');
  const p = await worldPoint(page, 100, 120);
  await page.mouse.move(p.x, p.y);
  await page.mouse.down();
  await page.mouse.move(p.x + 60, p.y + 40, { steps: 5 });
  await page.mouse.up();
  assert.deepEqual(await page.evaluate(() => ({ x: currentState.data.nodes[0].x, y: currentState.data.nodes[0].y, dragging: graphState.draggingNodeId })), { x: 160, y: 140, dragging: null });
  assert.deepEqual((await snapshot(page)).edges, [['n1', 'n2'], ['n2', 'n3']]);
}));

test('node label remains a separate editable target', async () => withGraph(async page => {
  const label = page.locator('.graph-node[data-node-index="0"] .graph-node-label');
  await label.click();
  assert.ok(await label.evaluate(el => document.activeElement === el));
  await label.fill('Edited node');
  await label.press('Enter');
  assert.deepEqual(await page.evaluate(() => ({ label: currentState.data.nodes[0].label, x: currentState.data.nodes[0].x, y: currentState.data.nodes[0].y, dragging: graphState.draggingNodeId })), { label: 'Edited node', x: 100, y: 100, dragging: null });
  assert.deepEqual((await snapshot(page)).edges, [['n1', 'n2'], ['n2', 'n3']]);
}));

test('empty world clicks clear edge selection and cancel pending edge drawing', async () => withGraph(async page => {
  await click(page, 300, 100);
  assert.equal((await snapshot(page)).selectedEdge, 0);
  assert.equal((await hit(page, 300, 250)).id, 'graph-world');
  await click(page, 300, 250);
  assert.equal((await snapshot(page)).selectedEdge, null);
  await page.locator('#graph-edge-btn').click();
  await click(page, 100, 120);
  assert.deepEqual(await page.evaluate(() => [graphState.drawingEdge, graphState.pendingEdgeStart]), [true, 'n1']);
  await click(page, 300, 250);
  assert.deepEqual(await page.evaluate(() => [graphState.drawingEdge, graphState.pendingEdgeStart, document.body.classList.contains('graph-edge-mode')]), [false, null, false]);
  assert.deepEqual((await snapshot(page)).edges, [['n1', 'n2'], ['n2', 'n3']]);
}));
