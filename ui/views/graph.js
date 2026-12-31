// ===== Graph View =====
// Renders a node-edge topology diagram (architecture / dependency / ER / flow).
// Reads/writes currentState.data.{nodes, edges}.
//
// Schema:
//   nodes: [{ id, label, type?, x?, y? }]
//     type ∈ { service, gateway, database, external, default } — color hint
//     x/y in world coordinates (px); auto-assigned (circular) when missing
//   edges: [{ from, to, label? }]
//
// Interactions:
//   • drag a node            → reposition (x/y persisted)
//   • double-click node      → edit label
//   • click edge             → select (Delete removes)
//   • + Node toolbar         → place at viewport center w/ spiral offset
//   • + Edge toolbar         → click 2 nodes to connect; Esc cancels
//   • Tab / Shift+Tab        → cycle node focus
//   • Enter on focused node  → edit label
//   • Delete                 → remove focused node (with incident edges) or selected edge
//   • A                      → add new node, focus + edit
//
// Coordinate system: nodes are positioned by their CENTER in a fixed "world"
// (the .graph-world div). The SVG layer shares the same world, so edges are
// drawn between node centers directly without per-frame coordinate math.

const GRAPH_WORLD = { width: 1600, height: 900 };
const GRAPH_NODE = { width: 140, height: 56 };
const GRAPH_KNOWN_TYPES = new Set(['service', 'gateway', 'database', 'external', 'default']);

const graphState = {
  frozen: false,
  selectedNodeId: null,     // focus / arrow-key selection
  selectedEdge: null,       // { from, to } or null
  pendingLabelEdit: null,   // new node object awaiting its delayed editor
  pendingEdgeStart: null,   // node id, set while in "+ Edge" mode after first pick
  drawingEdge: false,       // true between toolbar click and first node pick
  draggingNodeId: null,
  dragOffsetX: 0,
  dragOffsetY: 0,
  // Track listener pair so we always remove the SAME function refs on mouseup.
  dragMoveFn: null,
  dragUpFn: null,
};

// ===== Render =====

function renderGraphView() {
  currentState.data ??= {};
  const data = currentState.data;
  data.nodes ??= [];
  data.edges ??= [];

  ensureNodePositions(data.nodes);

  // First-render: focus the first node so keyboard nav has a starting point.
  if (graphState.selectedNodeId == null && data.nodes.length > 0) {
    graphState.selectedNodeId = data.nodes[0].id;
  }

  const container = document.getElementById('content');
  if (!container) return;
  container.innerHTML = `
    <div class="graph-shell">
      <div class="graph-toolbar">
        <button class="graph-tool-btn" onclick="graphAddNode()">${escHtml(t.graphAddNode)}</button>
        <button class="graph-tool-btn" id="graph-edge-btn" onclick="graphStartEdge()">${escHtml(t.graphAddEdge)}</button>
        <span class="graph-mode-hint" id="graph-mode-hint"></span>
      </div>
      <div class="graph-viewport" id="graph-viewport">
        <div class="graph-world" id="graph-world"
             style="width:${GRAPH_WORLD.width}px;height:${GRAPH_WORLD.height}px;"
             onclick="graphViewportClick(event)">
          <svg class="graph-edges" id="graph-edges-svg"
               width="${GRAPH_WORLD.width}" height="${GRAPH_WORLD.height}"
               viewBox="0 0 ${GRAPH_WORLD.width} ${GRAPH_WORLD.height}">
            <defs>
              <marker id="graph-arrow" markerWidth="10" markerHeight="10"
                      refX="9" refY="5" orient="auto" markerUnits="userSpaceOnUse">
                <path d="M0,0 L10,5 L0,10 z" fill="currentColor"/>
              </marker>
              <marker id="graph-arrow-selected" markerWidth="10" markerHeight="10"
                      refX="9" refY="5" orient="auto" markerUnits="userSpaceOnUse">
                <path d="M0,0 L10,5 L0,10 z" fill="var(--accent)"/>
              </marker>
            </defs>
          </svg>
          <div class="graph-nodes" id="graph-nodes"></div>
        </div>
      </div>
    </div>
  `;

  renderGraphContent();
  updateInfo();
}

function renderGraphContent() {
  renderGraphNodes();
  renderGraphEdges();
  updateGraphModeHint();
}

function renderGraphNodes() {
  const container = document.getElementById('graph-nodes');
  if (!container) return;
  const nodes = currentState.data.nodes;
  const readonly = currentState.editable === false;

  const half = GRAPH_NODE.width / 2;
  const halfH = GRAPH_NODE.height / 2;

  let html = '';
  nodes.forEach((n, index) => {
    const typeCls = GRAPH_KNOWN_TYPES.has(n.type) ? n.type : 'default';
    const selectedCls = n.id === graphState.selectedNodeId ? ' selected' : '';
    const pendingCls = n.id === graphState.pendingEdgeStart ? ' pending-edge' : '';
    // Only generated indexes enter markup. Resolve the original typed ID
    // from the model, including zero, quotes and other arbitrary text.
    const nodeId = `currentState.data.nodes[${index}].id`;
    html += `
      <div class="graph-node type-${typeCls}${selectedCls}${pendingCls}"
           data-node-index="${index}"
           style="left:${n.x - half}px;top:${n.y - halfH}px;
                  width:${GRAPH_NODE.width}px;height:${GRAPH_NODE.height}px;"
           onmousedown="graphNodeMouseDown(event, ${nodeId})"
           ondblclick="graphEditNodeLabel(${nodeId})">
        <span class="graph-node-label"
              contenteditable="${readonly ? 'false' : 'true'}"
              onfocus="graphFocusNode(${nodeId})"
              onblur="graphSaveNodeLabel(${nodeId}, this)"
              onkeydown="graphLabelKey(event)">${escHtml(n.label || n.id)}</span>
        <span class="graph-node-type">${escHtml(n.type || 'node')}</span>
      </div>`;
  });
  container.innerHTML = html;
}

function renderGraphEdges() {
  const svg = document.getElementById('graph-edges-svg');
  if (!svg) return;
  const nodes = currentState.data.nodes;
  const edges = currentState.data.edges;
  const nodeById = new Map(nodes.map((n) => [n.id, n]));

  const labelGroups = new Map();

  // Wipe everything but <defs> (defs is the first child we rendered).
  while (svg.lastChild && svg.lastChild.tagName !== 'defs') {
    svg.removeChild(svg.lastChild);
  }

  const NS = 'http://www.w3.org/2000/svg';

  edges.forEach((e, idx) => {
    const from = nodeById.get(e.from);
    const to = nodeById.get(e.to);
    if (!from || !to) return; // orphan edge — skip silently

    const isSelected =
      graphState.selectedEdge &&
      graphState.selectedEdge.from === e.from &&
      graphState.selectedEdge.to === e.to &&
      graphState.selectedEdge.idx === idx;

    // Shorten line so arrowhead sits on the node boundary, not the center.
    const [x1, y1, x2, y2] = shortenLineToNodeEdge(from.x, from.y, to.x, to.y);

    const line = document.createElementNS(NS, 'line');
    line.setAttribute('x1', x1);
    line.setAttribute('y1', y1);
    line.setAttribute('x2', x2);
    line.setAttribute('y2', y2);
    line.setAttribute('class', 'graph-edge' + (isSelected ? ' selected' : ''));
    line.setAttribute('marker-end', isSelected ? 'url(#graph-arrow-selected)' : 'url(#graph-arrow)');
    line.dataset.edgeIdx = String(idx);
    line.addEventListener('click', (ev) => {
      ev.stopPropagation();
      graphSelectEdge(idx);
    });
    svg.appendChild(line);

    // Wider invisible hit-area so thin edges are clickable.
    const hit = document.createElementNS(NS, 'line');
    hit.setAttribute('x1', x1);
    hit.setAttribute('y1', y1);
    hit.setAttribute('x2', x2);
    hit.setAttribute('y2', y2);
    hit.setAttribute('class', 'graph-edge-hit');
    hit.addEventListener('click', (ev) => {
      ev.stopPropagation();
      graphSelectEdge(idx);
    });
    svg.appendChild(hit);

    if (e.label) {
      // Keep numeric and string IDs distinct, including IDs containing '|'.
      const fromKey = JSON.stringify([typeof e.from, e.from]);
      const toKey = JSON.stringify([typeof e.to, e.to]);
      const canonical = fromKey <= toKey;
      const key = JSON.stringify(canonical ? [fromKey, toKey] : [toKey, fromKey]);
      let group = labelGroups.get(key);
      if (!group) {
        const dx = canonical ? to.x - from.x : from.x - to.x;
        const dy = canonical ? to.y - from.y : from.y - to.y;
        const len = Math.hypot(dx, dy);
        group = {
          x: (x1 + x2) / 2, y: (y1 + y2) / 2,
          nx: len ? -dy / len : 0, ny: len ? dx / len : 1,
          labels: [],
        };
        labelGroups.set(key, group);
      }

      const text = document.createElementNS(NS, 'text');
      text.setAttribute('x', group.x);
      text.setAttribute('y', group.y);
      text.setAttribute('class', 'graph-edge-label' + (isSelected ? ' selected' : ''));
      text.setAttribute('text-anchor', 'middle');
      text.setAttribute('dominant-baseline', 'central');
      text.textContent = e.label;
      svg.appendChild(text);
      group.labels.push(text);
    }
  });

  labelGroups.forEach(spaceGraphEdgeLabels);
}

// Shorten a line so its endpoint sits at the bounding box edge of the target
// node (approximated as a rectangle). Returns [x1, y1, x2', y2']. Cheap and
// good enough for v1 — we just intersect with the rect's edges.
function shortenLineToNodeEdge(x1, y1, x2, y2) {
  const halfW = GRAPH_NODE.width / 2 + 4; // +4 px breathing room for arrow tip
  const halfH = GRAPH_NODE.height / 2 + 4;
  const dx = x2 - x1;
  const dy = y2 - y1;
  if (dx === 0 && dy === 0) return [x1, y1, x2, y2];
  // Scale factor where the line first crosses the target rectangle.
  const sx = halfW / Math.abs(dx || 1e-9);
  const sy = halfH / Math.abs(dy || 1e-9);
  const s = Math.min(sx, sy);
  const newX2 = x2 - dx * s;
  const newY2 = y2 - dy * s;
  // Similar shortening at the source end so the line doesn't sit on top of
  // the source node either.
  const sx0 = halfW / Math.abs(dx || 1e-9);
  const sy0 = halfH / Math.abs(dy || 1e-9);
  const s0 = Math.min(sx0, sy0);
  const newX1 = x1 + dx * s0;
  const newY1 = y1 + dy * s0;
  return [newX1, newY1, newX2, newY2];
}

// Pack measured text bounds along the shared perpendicular. Projecting
// each rectangle onto that axis guarantees non-overlap even on diagonals;
// the gap also leaves room for the 4px background stroke around the text.
function spaceGraphEdgeLabels({ x, y, nx, ny, labels }) {
  if (labels.length < 2) return;

  const gap = 6;
  let cursor = 0;
  const offsets = labels.map((label) => {
    const box = label.getBBox();
    const left = (box.x - x) * nx;
    const top = (box.y - y) * ny;
    const width = box.width * nx;
    const height = box.height * ny;
    const min = left + top + Math.min(0, width) + Math.min(0, height);
    const max = left + top + Math.max(0, width) + Math.max(0, height);
    const offset = cursor - min;
    cursor += max - min + gap;
    return offset;
  });
  const center = (cursor - gap) / 2;
  labels.forEach((label, i) => {
    const offset = offsets[i] - center;
    label.setAttribute('x', x + nx * offset);
    label.setAttribute('y', y + ny * offset);
  });
}

// ===== Layout =====

function ensureNodePositions(nodes) {
  const hasPosition = n => Number.isFinite(n.x) && Number.isFinite(n.y);
  const missing = nodes.filter(n => !hasPosition(n));
  if (missing.length === 0) return;

  const positioned = nodes.filter(hasPosition);
  const cx = GRAPH_WORLD.width / 2;
  const cy = GRAPH_WORLD.height / 2;
  const radius = Math.min(360, 140 + missing.length * 18);

  missing.forEach((n, i) => {
    const angle = (i / missing.length) * Math.PI * 2 - Math.PI / 2;
    const x = cx + Math.cos(angle) * radius;
    const y = cy + Math.sin(angle) * radius;
    const position = findInitialPosition(positioned, x, y);
    n.x = position.x;
    n.y = position.y;
    positioned.push(n);
  });
}

// Keep the circular position if it fits. Otherwise, try positions alongside
// occupied rectangles and the world edges. Those boundaries include a free
// position whenever another node can fit amongst the current fixed positions.
function findInitialPosition(positioned, preferredX, preferredY) {
  const { width, height } = GRAPH_NODE;
  const fits = (x, y) => positioned.every((n) =>
    Math.abs(n.x - x) >= width || Math.abs(n.y - y) >= height
  );
  if (fits(preferredX, preferredY)) return { x: preferredX, y: preferredY };

  const minX = width / 2;
  const maxX = GRAPH_WORLD.width - minX;
  const ys = new Set([height / 2, GRAPH_WORLD.height - height / 2, preferredY]);
  for (const n of positioned) {
    ys.add(n.y - height);
    ys.add(n.y + height);
  }
  const rows = [...ys]
    .filter((y) => y >= height / 2 && y <= GRAPH_WORLD.height - height / 2)
    .sort((a, b) => Math.abs(a - preferredY) - Math.abs(b - preferredY) || a - b);

  const byX = [...positioned].sort((a, b) => a.x - b.x);
  for (const y of rows) {
    // Only nodes whose vertical spans intersect this row block its x positions.
    // Sweep their horizontal intervals instead of testing a cartesian grid.
    let x = minX;
    for (const n of byX) {
      if (Math.abs(n.y - y) >= height) continue;
      if (x <= n.x - width) break;
      if (x < n.x + width) x = n.x + width;
    }
    if (x <= maxX && fits(x, y)) return { x, y };
  }
  // The canvas is full; preserve the previous circular fallback.
  return { x: preferredX, y: preferredY };
}

// Find a roughly-empty spot near the canvas center for a new node. Spirals
// outward checking minimum distance to existing nodes; deterministic so two
// quick clicks don't drop nodes on top of each other.
function findEmptyPosition(nodes) {
  const cx = GRAPH_WORLD.width / 2;
  const cy = GRAPH_WORLD.height / 2;
  const minDistSq = (GRAPH_NODE.width + 20) * (GRAPH_NODE.width + 20);
  for (let i = 0; i < 200; i++) {
    const r = Math.sqrt(i) * 30;
    const angle = i * 0.6;
    const x = cx + Math.cos(angle) * r;
    const y = cy + Math.sin(angle) * r;
    if (x < GRAPH_NODE.width || x > GRAPH_WORLD.width - GRAPH_NODE.width) continue;
    if (y < GRAPH_NODE.height || y > GRAPH_WORLD.height - GRAPH_NODE.height) continue;
    const collides = nodes.some((n) => {
      const dx = n.x - x;
      const dy = n.y - y;
      return dx * dx + dy * dy < minDistSq;
    });
    if (!collides) return { x, y };
  }
  // Pathological fallback.
  return { x: cx + (nodes.length * 30) % 300, y: cy };
}

// ===== Mutations =====

function freezeGraph() {
  graphState.frozen = true;
  graphState.pendingLabelEdit = null;
  if (graphState.draggingNodeId != null) graphOnMouseUp();
  const content = document.getElementById('content');
  if (content) content.inert = true;
}

function graphCanEdit() {
  return !graphState.frozen && currentState.editable !== false;
}

function graphAddNode() {
  if (!graphCanEdit()) return;
  const nodes = currentState.data.nodes;
  const id = freshNodeId(nodes);
  const { x, y } = findEmptyPosition(nodes);
  const node = { id, label: t.graphNewNode, type: 'default', x, y };
  nodes.push(node);
  graphState.selectedNodeId = id;
  graphState.selectedEdge = null;
  renderGraphContent();
  updateInfo();
  graphState.pendingLabelEdit = node;
  setTimeout(() => {
    // A newer selection or addition supersedes this timer. Compare the node
    // object too, since a deleted node's ID can be reused by another addition.
    if (graphState.pendingLabelEdit !== node) return;
    graphState.pendingLabelEdit = null;
    if (graphState.selectedNodeId === id && currentState.data?.nodes?.includes(node)) {
      graphEditNodeLabel(id);
    }
  }, 30);
}

function graphSaveNodeLabel(id, labelEl) {
  if (!graphCanEdit()) return;
  const node = currentState.data.nodes.find((n) => n.id === id);
  if (!node) return;
  const trimmed = (labelEl.textContent || '').trim();
  node.label = trimmed || node.id;
  // Keep the editor in sync without replacing nodes or edges. Replacing
  // the SVG on blur can remove a click target between mousedown and click.
  if (labelEl.textContent !== node.label) labelEl.textContent = node.label;
  updateInfo();
}

function graphEditNodeLabel(id) {
  if (!graphCanEdit()) return;
  graphState.pendingLabelEdit = null;
  const index = currentState.data.nodes.findIndex(n => n.id === id);
  if (index < 0) return;
  const el = document.querySelector(`.graph-node[data-node-index="${index}"] .graph-node-label`);
  if (!el) return;
  el.focus();
  selectAll(el);
}

function graphDeleteNode(id) {
  if (!graphCanEdit()) return;
  const data = currentState.data;
  const idx = data.nodes.findIndex((n) => n.id === id);
  if (idx === -1) return;
  if (graphState.draggingNodeId === id) graphOnMouseUp();
  if (graphState.pendingLabelEdit === data.nodes[idx]) graphState.pendingLabelEdit = null;
  data.nodes.splice(idx, 1);
  data.edges = data.edges.filter((e) => e.from !== id && e.to !== id);
  if (graphState.selectedNodeId === id) {
    graphState.selectedNodeId = data.nodes[Math.min(idx, data.nodes.length - 1)]?.id ?? null;
  }
  if (graphState.drawingEdge && (graphState.pendingEdgeStart === id || data.nodes.length < 2)) {
    graphCancelEdgeMode();
  }
  graphState.selectedEdge = null;
  renderGraphContent();
  updateInfo();
}

function graphDeleteEdge(idx) {
  if (!graphCanEdit()) return;
  currentState.data.edges.splice(idx, 1);
  graphState.selectedEdge = null;
  renderGraphContent();
  updateInfo();
}

// ===== Selection =====

function graphFocusNode(id) {
  if (graphState.frozen) return;
  graphState.pendingLabelEdit = null;
  if (graphState.selectedNodeId === id) return;
  graphState.selectedNodeId = id;
  if (graphState.selectedEdge) {
    graphState.selectedEdge = null;
    renderGraphEdges();
  }
  // Keep the focused editor and the target of a double-click mounted.
  const nodes = currentState.data.nodes;
  document.querySelectorAll('.graph-node').forEach((el, index) => {
    el.classList.toggle('selected', nodes[index].id === id);
  });
}

function graphSelectEdge(idx) {
  if (graphState.frozen) return;
  const e = currentState.data.edges[idx];
  if (!e) return;
  if (graphState.drawingEdge) graphCancelEdgeMode();
  graphState.pendingLabelEdit = null;
  graphState.selectedEdge = { from: e.from, to: e.to, idx };
  graphState.selectedNodeId = null;
  renderGraphContent();
}

// Background click → deselect everything and cancel pending edge.
function graphViewportClick(event) {
  if (graphState.frozen) return;
  const { id } = event.target;
  if (id !== 'graph-world' && id !== 'graph-edges-svg' && id !== 'graph-nodes') return;
  graphState.pendingLabelEdit = null;
  graphCancelEdgeMode();
  graphState.selectedNodeId = null;
  graphState.selectedEdge = null;
  renderGraphContent();
}

// ===== "+ Edge" mode =====

function graphStartEdge() {
  if (!graphCanEdit() || currentState.data.nodes.length < 2) {
    return; // nothing meaningful to connect
  }
  graphState.pendingLabelEdit = null;
  graphState.drawingEdge = true;
  if (graphState.pendingEdgeStart != null) {
    graphState.pendingEdgeStart = null;
    renderGraphNodes();
  }
  updateGraphModeHint();
  document.body.classList.add('graph-edge-mode');
  const btn = document.getElementById('graph-edge-btn');
  if (btn) btn.classList.add('active');
}

function graphCancelEdgeMode() {
  graphState.drawingEdge = false;
  graphState.pendingEdgeStart = null;
  updateGraphModeHint();
  document.body.classList.remove('graph-edge-mode');
  const btn = document.getElementById('graph-edge-btn');
  if (btn) btn.classList.remove('active');
}

// Called from node mousedown; if we're in edge-draw mode we hijack the click
// instead of starting a drag. Returns true when consumed.
function graphHandleEdgeModeClick(nodeId) {
  if (!graphCanEdit() || !graphState.drawingEdge) return false;
  const { nodes, edges } = currentState.data;
  if (!nodes.some(n => n.id === nodeId)) return true;
  if (graphState.pendingEdgeStart == null) {
    graphState.selectedNodeId = nodeId;
    graphState.selectedEdge = null;
    graphState.pendingEdgeStart = nodeId;
    updateGraphModeHint();
    renderGraphContent();
    return true;
  }
  // Avoid adding the same unlabelled connection twice. Preserve parallel
  // labelled edges and connections in the opposite direction.
  const from = graphState.pendingEdgeStart;
  if (from !== nodeId && !edges.some(e => e.from === from && e.to === nodeId && !e.label)) {
    edges.push({ from, to: nodeId });
  }
  graphCancelEdgeMode();
  renderGraphContent();
  updateInfo();
  return true;
}

function updateGraphModeHint() {
  const hint = document.getElementById('graph-mode-hint');
  if (!hint) return;
  if (!graphState.drawingEdge) {
    hint.textContent = '';
    return;
  }
  hint.textContent = graphState.pendingEdgeStart != null
    ? t.graphPickSecondNode
    : t.graphPickFirstNode;
}

// ===== Drag =====

function graphNodeMouseDown(event, nodeId) {
  if (graphState.frozen || event.button !== 0) return;
  graphState.pendingLabelEdit = null;
  if (!graphCanEdit()) {
    graphFocusNode(nodeId);
    return;
  }

  // Edge mode must also work over the editable part of the node.
  if (!graphState.drawingEdge && event.target.isContentEditable) return;
  // Replacing the node DOM on mousedown can drop the editor before blur.
  const active = document.activeElement;
  if (active?.classList?.contains('graph-node-label')) commitLabelEdit(active);

  // Edge-draw mode swallows the click.
  if (graphHandleEdgeModeClick(nodeId)) {
    event.preventDefault();
    return;
  }

  graphFocusNode(nodeId);
  event.preventDefault();

  const world = document.getElementById('graph-world');
  const worldRect = world.getBoundingClientRect();
  const node = currentState.data.nodes.find((n) => n.id === nodeId);
  if (!node) return;

  graphState.draggingNodeId = nodeId;
  graphState.dragOffsetX = event.clientX - worldRect.left - node.x;
  graphState.dragOffsetY = event.clientY - worldRect.top - node.y;

  graphState.dragMoveFn = graphOnMouseMove;
  graphState.dragUpFn = graphOnMouseUp;
  document.addEventListener('mousemove', graphState.dragMoveFn);
  document.addEventListener('mouseup', graphState.dragUpFn);
}

function graphOnMouseMove(event) {
  const id = graphState.draggingNodeId;
  if (id == null) return;
  const index = currentState.data.nodes.findIndex(n => n.id === id);
  if (index < 0) return;
  const node = currentState.data.nodes[index];
  const world = document.getElementById('graph-world');
  if (!world) return;
  const r = world.getBoundingClientRect();
  let nx = event.clientX - r.left - graphState.dragOffsetX;
  let ny = event.clientY - r.top - graphState.dragOffsetY;
  // Clamp inside the world.
  const halfW = GRAPH_NODE.width / 2;
  const halfH = GRAPH_NODE.height / 2;
  nx = Math.max(halfW, Math.min(GRAPH_WORLD.width - halfW, nx));
  ny = Math.max(halfH, Math.min(GRAPH_WORLD.height - halfH, ny));
  node.x = nx;
  node.y = ny;

  // Hot path — avoid full re-render. Just move the dragged node DOM and
  // redraw edges (cheap because edges are SVG primitives).
  const div = document.querySelector(`.graph-node[data-node-index="${index}"]`);
  if (div) {
    div.style.left = nx - halfW + 'px';
    div.style.top = ny - halfH + 'px';
  }
  renderGraphEdges();
}

function graphOnMouseUp() {
  graphState.draggingNodeId = null;
  document.removeEventListener('mousemove', graphState.dragMoveFn);
  document.removeEventListener('mouseup', graphState.dragUpFn);
  graphState.dragMoveFn = null;
  graphState.dragUpFn = null;
}

// ===== Label keydown (inside contenteditable) =====
// Keep Enter from inserting newlines into the label; commit on Enter / Esc.
function graphLabelKey(e) {
  // IME composition: Enter picks a candidate and Escape cancels the
  // composition — both must stay with the input method instead of blurring
  // the label and committing a half-composed edit. keyCode 229 covers older
  // engines that don't set isComposing (#41).
  if (e.isComposing || e.keyCode === 229) return;
  if (e.key === 'Enter') {
    e.preventDefault();
    if (!e.metaKey && !e.ctrlKey) e.stopPropagation();
    commitLabelEdit(e.target);
  } else if (e.key === 'Escape') {
    e.preventDefault();
    e.stopPropagation();
    commitLabelEdit(e.target);
  }
}

// ===== Keyboard handler (dispatched from app.js) =====
// Returns true if the key was consumed.
function handleGraphKey(e) {
  if (graphState.frozen || (currentState.editable === false && e.key !== 'Tab')) return false;
  // Esc cancels pending edge mode without deselecting everything.
  if (e.key === 'Escape' && graphState.drawingEdge) {
    e.preventDefault();
    graphCancelEdgeMode();
    renderGraphContent();
    return true;
  }

  const nodes = currentState.data?.nodes || [];

  // A — add node
  if (e.key === 'a' || e.key === 'A') {
    e.preventDefault();
    graphAddNode();
    return true;
  }

  // Delete — remove selected edge first, else focused node
  if (e.key === 'Delete' || e.key === 'Backspace') {
    if (graphState.selectedEdge) {
      e.preventDefault();
      graphDeleteEdge(graphState.selectedEdge.idx);
      return true;
    }
    if (graphState.selectedNodeId != null) {
      e.preventDefault();
      graphDeleteNode(graphState.selectedNodeId);
      return true;
    }
  }

  // Tab / Shift+Tab — cycle nodes
  if (e.key === 'Tab' && nodes.length > 0) {
    e.preventDefault();
    const curIdx = nodes.findIndex((n) => n.id === graphState.selectedNodeId);
    let next;
    if (curIdx === -1) {
      next = e.shiftKey ? nodes.length - 1 : 0;
    } else {
      next = e.shiftKey
        ? (curIdx - 1 + nodes.length) % nodes.length
        : (curIdx + 1) % nodes.length;
    }
    graphFocusNode(nodes[next].id);
    return true;
  }

  // Enter — edit focused node label
  if (e.key === 'Enter' && !e.shiftKey && graphState.selectedNodeId != null) {
    e.preventDefault();
    graphEditNodeLabel(graphState.selectedNodeId);
    return true;
  }

  return false;
}

// ===== Helpers =====

// Generate a unique node id like "node-7".
function freshNodeId(nodes) {
  const taken = new Set(nodes.map((n) => n.id));
  for (let i = nodes.length + 1; i < 9999; i++) {
    const candidate = 'node-' + i;
    if (!taken.has(candidate)) return candidate;
  }
  return 'node-' + Date.now();
}

// ===== Wire into app.js =====

registerView('graph', renderGraphView);
registerKeyHandler('graph', handleGraphKey);
registerInfoUpdater('graph', () => {
  const n = currentState.data?.nodes?.length || 0;
  const e = currentState.data?.edges?.length || 0;
  return t.graphInfo(n, e);
});
