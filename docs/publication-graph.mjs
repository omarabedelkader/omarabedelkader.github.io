// Perspective-projected 3D graph. Canvas avoids a WebGL/CDN dependency; all
// positions, camera rotations and depth sorting are genuinely three-dimensional.
const COLORS = { paper: "#69a7ff", author: "#4ed4bd", topic: "#c4a0ff", venue: "#ffca77" };
const normalize = text => String(text).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

export function filterGraph(graph, { year = "", query = "", types = new Set(Object.keys(COLORS)) } = {}) {
  const byId = new Map(graph.nodes.map(node => [node.id, node]));
  const terms = normalize(query).trim().split(/\s+/).filter(Boolean);
  const papers = new Set(graph.nodes.filter(node => {
    if (node.type !== "paper" || (year && node.year !== year)) return false;
    const neighbors = graph.edges.filter(edge => edge.source === node.id).map(edge => byId.get(edge.target));
    const text = normalize([node, ...neighbors].map(n => `${n.label} ${n.label_fr || ""} ${n.year || ""}`).join(" "));
    return terms.every(term => text.includes(term));
  }).map(node => node.id));
  const edges = graph.edges.filter(edge => papers.has(edge.source) && types.has(byId.get(edge.target)?.type));
  const ids = new Set([...papers, ...edges.map(edge => edge.target)]);
  return { nodes: graph.nodes.filter(node => ids.has(node.id)), edges };
}

export function layoutGraph(graph) {
  const positions = new Map(graph.nodes.map((node, i) => {
    const y = 1 - (2 * i + 1) / graph.nodes.length;
    const radius = Math.sqrt(1 - y * y);
    const angle = i * Math.PI * (3 - Math.sqrt(5));
    return [node.id, [Math.cos(angle) * radius * 180, y * 180, Math.sin(angle) * radius * 180]];
  }));
  // Deterministic force layout, settled once. No permanent animation loop.
  for (let step = 0; step < 180; step++) {
    const forces = new Map([...positions].map(([id, p]) => [id, p.map(v => -v * 0.008)]));
    const ids = [...positions.keys()];
    for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++) {
      const delta = positions.get(ids[i]).map((v, axis) => v - positions.get(ids[j])[axis]);
      const dist = Math.max(12, Math.hypot(...delta));
      const strength = 900 / (dist * dist);
      delta.forEach((v, axis) => {
        forces.get(ids[i])[axis] += v / dist * strength;
        forces.get(ids[j])[axis] -= v / dist * strength;
      });
    }
    for (const edge of graph.edges) {
      const a = positions.get(edge.source), b = positions.get(edge.target);
      const delta = a.map((v, axis) => b[axis] - v);
      const dist = Math.max(1, Math.hypot(...delta));
      delta.forEach((v, axis) => {
        const force = v / dist * (dist - 115) * 0.012;
        forces.get(edge.source)[axis] += force;
        forces.get(edge.target)[axis] -= force;
      });
    }
    for (const [id, p] of positions) p.forEach((v, axis) => { p[axis] = v + Math.max(-3, Math.min(3, forces.get(id)[axis])); });
  }
  const extent = Math.max(1, ...[...positions.values()].map(p => Math.hypot(...p)));
  for (const p of positions.values()) p.forEach((v, axis) => { p[axis] = v * 195 / extent; });
  return positions;
}

export function projectPoint([x, y, z], yaw, pitch, zoom, width, height) {
  const rx = x * Math.cos(yaw) + z * Math.sin(yaw);
  const rz = -x * Math.sin(yaw) + z * Math.cos(yaw);
  const ry = y * Math.cos(pitch) - rz * Math.sin(pitch);
  const depth = y * Math.sin(pitch) + rz * Math.cos(pitch);
  const scale = 620 / (620 + depth) * zoom * Math.min(width, height) / 520;
  return { x: width / 2 + rx * scale, y: height / 2 + ry * scale, depth, scale };
}

function element(tag, className, text = "") {
  const el = document.createElement(tag);
  el.className = className;
  el.textContent = text;
  return el;
}

export async function mountPublicationGraph(host, { isFrench = false, dataUrl }) {
  const t = (en, fr) => isFrench ? fr : en;
  const response = await fetch(dataUrl, { signal: AbortSignal.timeout(10000) });
  if (!response.ok) throw new Error("Publication graph unavailable");
  const graph = await response.json();
  if (!Array.isArray(graph.nodes) || !Array.isArray(graph.edges)) throw new Error("Invalid publication graph");
  const positions = layoutGraph(graph);
  const labels = { paper: t("Papers", "Articles"), author: t("Authors", "Auteurs"), topic: t("Topics", "Thèmes"), venue: t("Venues", "Revues / conférences") };
  const singular = { paper: t("paper", "article"), author: t("author", "auteur"), topic: t("topic", "thème"), venue: t("venue", "revue / conférence") };
  const label = node => isFrench ? node.label_fr || node.label : node.label;
  const state = { year: "", query: "", types: new Set(Object.keys(COLORS)), yaw: 0.2, pitch: -0.12, zoom: 1, selected: null, hovered: null };
  let visible = filterGraph(graph, state), projected = [], frame = null;

  host.replaceChildren();
  const heading = element("div", "kg-heading");
  const title = element("h3", "", t("Publication knowledge graph", "Graphe de connaissances des publications"));
  const summary = element("p", "kg-summary");
  summary.setAttribute("role", "status");
  heading.append(title, summary);
  const filters = element("div", "kg-filters");
  const searchLabel = element("label", "kg-field", t("Explore connections", "Explorer les liens"));
  const search = element("input", "kg-search");
  search.type = "search";
  search.placeholder = t("Paper, author or topic…", "Article, auteur ou thème…");
  searchLabel.append(search);
  const yearLabel = element("label", "kg-field", t("Year", "Année"));
  const year = element("select", "kg-year");
  year.add(new Option(t("All years", "Toutes les années"), ""));
  [...new Set(graph.nodes.filter(n => n.type === "paper").map(n => n.year))].sort().reverse().forEach(value => year.add(new Option(value, value)));
  yearLabel.append(year);
  filters.append(searchLabel, yearLabel);

  const legend = element("div", "kg-legend");
  const paperKey = element("span", "kg-key", labels.paper);
  paperKey.style.setProperty("--node-color", COLORS.paper);
  legend.append(paperKey);
  for (const type of ["author", "topic", "venue"]) {
    const option = element("label", "kg-key", labels[type]);
    option.style.setProperty("--node-color", COLORS[type]);
    const checkbox = element("input", "");
    checkbox.type = "checkbox";
    checkbox.checked = true;
    checkbox.addEventListener("change", () => {
      if (checkbox.checked) state.types.add(type); else state.types.delete(type);
      update();
    });
    option.prepend(checkbox);
    legend.append(option);
  }

  const layout = element("div", "kg-layout");
  const stage = element("div", "kg-stage");
  const canvas = element("canvas", "kg-canvas");
  canvas.tabIndex = 0;
  canvas.setAttribute("role", "img");
  canvas.setAttribute("aria-label", t("3D publication graph. Arrow keys rotate, plus and minus zoom, Home resets. Use the node selector for accessible details.", "Graphe 3D. Les flèches tournent la vue, plus et moins zooment, Début réinitialise. Utilisez la liste des nœuds pour consulter les détails."));
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Canvas unavailable");
  const empty = element("p", "kg-empty", t("No papers match these filters.", "Aucun article ne correspond à ces filtres."));
  empty.hidden = true;
  const controls = element("div", "kg-camera");
  function cameraButton(text, aria, action) {
    const button = element("button", "", text);
    button.type = "button";
    button.setAttribute("aria-label", aria);
    button.title = aria;
    button.addEventListener("click", action);
    controls.append(button);
  }
  function zoomBy(amount) { state.zoom = Math.max(0.55, Math.min(2.3, state.zoom * amount)); schedule(); }
  function reset() { state.yaw = 0.2; state.pitch = -0.12; state.zoom = 1; schedule(); }
  cameraButton("−", t("Zoom out", "Dézoomer"), () => zoomBy(1 / 1.15));
  cameraButton("+", t("Zoom in", "Zoomer"), () => zoomBy(1.15));
  cameraButton("↺", t("Reset view", "Réinitialiser la vue"), reset);
  const hint = element("p", "kg-hint", t("Drag to rotate · Scroll or pinch to zoom · Select a node", "Glisser pour tourner · Molette ou pincement pour zoomer · Sélectionner un nœud"));
  stage.append(canvas, empty, controls, hint);

  const sidebar = element("aside", "kg-sidebar");
  const selectLabel = element("label", "kg-field", t("Select a node", "Sélectionner un nœud"));
  const select = element("select", "kg-node-select");
  selectLabel.append(select);
  const details = element("div", "kg-details");
  details.setAttribute("aria-live", "polite");
  sidebar.append(selectLabel, details);
  layout.append(stage, sidebar);
  host.append(heading, filters, legend, layout);

  function choose(id) {
    state.selected = id || null;
    select.value = id || "";
    renderDetails();
    schedule();
  }
  function renderDetails() {
    details.replaceChildren();
    const node = visible.nodes.find(n => n.id === state.selected);
    if (!node) {
      details.append(element("h4", "", t("Follow a connection", "Explorer un lien")), element("p", "", t("Choose a paper, author, topic or venue to see how the publications connect.", "Choisissez un article, un auteur, un thème ou un lieu pour explorer les liens entre les publications.")));
      return;
    }
    const kind = element("span", "kg-node-kind", labels[node.type]);
    kind.style.setProperty("--node-color", COLORS[node.type]);
    details.append(kind, element("h4", "", label(node)));
    if (node.year) details.append(element("p", "kg-year-detail", node.year));
    if (node.url && /^https?:\/\//.test(node.url)) {
      const link = element("a", "kg-paper-link", t("Read publication ↗", "Lire la publication ↗"));
      link.href = node.url;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      details.append(link);
    }
    const neighbors = new Set(visible.edges.flatMap(edge => edge.source === node.id ? [edge.target] : edge.target === node.id ? [edge.source] : []));
    for (const type of Object.keys(COLORS)) {
      const related = visible.nodes.filter(n => neighbors.has(n.id) && n.type === type);
      if (!related.length) continue;
      details.append(element("h5", "", `${labels[type]} · ${related.length}`));
      const list = element("ul", "kg-connections");
      related.forEach(other => {
        const li = element("li", "");
        const button = element("button", "", label(other));
        button.type = "button";
        button.addEventListener("click", () => { choose(other.id); select.focus({ preventScroll: true }); });
        li.append(button);
        list.append(li);
      });
      details.append(list);
    }
  }
  function update() {
    visible = filterGraph(graph, state);
    if (!visible.nodes.some(n => n.id === state.selected)) state.selected = null;
    state.hovered = null;
    const counts = Object.keys(COLORS).map(type => {
      const count = visible.nodes.filter(n => n.type === type).length;
      return `${count} ${count === 1 ? singular[type] : labels[type].toLowerCase()}`;
    });
    summary.textContent = counts.join(" · ");
    select.replaceChildren(new Option(t("Choose a node…", "Choisir un nœud…"), ""));
    for (const type of Object.keys(COLORS)) {
      const group = element("optgroup", "");
      group.label = labels[type];
      visible.nodes.filter(n => n.type === type).forEach(n => group.append(new Option(label(n), n.id)));
      if (group.children.length) select.append(group);
    }
    select.value = state.selected || "";
    empty.hidden = visible.nodes.length > 0;
    renderDetails();
    schedule();
  }
  function schedule() {
    if (frame !== null) return;
    frame = requestAnimationFrame(() => { frame = null; draw(); });
  }
  function draw() {
    const { width, height } = canvas.getBoundingClientRect();
    if (!width || !height) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.round(width * dpr), h = Math.round(height * dpr);
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
    context.setTransform(dpr, 0, 0, dpr, 0, 0);
    context.clearRect(0, 0, width, height);
    const gradient = context.createRadialGradient(width * 0.48, height * 0.44, 10, width / 2, height / 2, Math.max(width, height));
    gradient.addColorStop(0, "#152c49"); gradient.addColorStop(1, "#080f20");
    context.fillStyle = gradient;
    context.fillRect(0, 0, width, height);
    // A subtle 3D coordinate plane makes depth and camera rotation legible.
    context.strokeStyle = "rgba(123, 168, 213, 0.07)";
    context.lineWidth = 1;
    for (let line = -240; line <= 240; line += 60) {
      for (const pair of [[[line, 170, -240], [line, 170, 240]], [[-240, 170, line], [240, 170, line]]]) {
        const [a, b] = pair.map(p => projectPoint(p, state.yaw, state.pitch, state.zoom, width, height));
        context.beginPath(); context.moveTo(a.x, a.y); context.lineTo(b.x, b.y); context.stroke();
      }
    }
    const focus = state.hovered || state.selected;
    const neighbors = new Set(focus ? [focus] : []);
    visible.edges.forEach(edge => { if (edge.source === focus || edge.target === focus) { neighbors.add(edge.source); neighbors.add(edge.target); } });
    projected = visible.nodes.map(node => ({ ...node, ...projectPoint(positions.get(node.id), state.yaw, state.pitch, state.zoom, width, height) }));
    const byId = new Map(projected.map(n => [n.id, n]));
    for (const edge of visible.edges) {
      const a = byId.get(edge.source), b = byId.get(edge.target);
      const selected = edge.source === focus || edge.target === focus;
      context.globalAlpha = focus ? selected ? 0.85 : 0.08 : 0.28;
      context.strokeStyle = selected ? COLORS[b.type] : "#9ebad7";
      context.lineWidth = selected ? 1.8 : 0.8;
      context.beginPath(); context.moveTo(a.x, a.y); context.lineTo(b.x, b.y); context.stroke();
    }
    projected.sort((a, b) => b.depth - a.depth);
    for (const node of projected) {
      node.radius = Math.max(4, (node.type === "paper" ? 10 : 6) * node.scale);
      context.globalAlpha = focus && !neighbors.has(node.id) ? 0.25 : 1;
      context.fillStyle = COLORS[node.type];
      context.shadowColor = COLORS[node.type];
      context.shadowBlur = node.type === "paper" || node.id === focus ? 15 : 0;
      context.beginPath(); context.arc(node.x, node.y, node.radius, 0, Math.PI * 2); context.fill();
      context.shadowBlur = 0;
      if (node.id === focus) {
        context.strokeStyle = "#fff"; context.lineWidth = 1.4;
        context.beginPath(); context.arc(node.x, node.y, node.radius + 4, 0, Math.PI * 2); context.stroke();
      }
    }
    context.globalAlpha = 1;
    // Label the focused neighborhood; avoid overlapping labels in the overview.
    const occupied = [];
    const candidates = [...projected].sort((a, b) => Number(b.id === focus) - Number(a.id === focus) || Number(b.type === "paper") - Number(a.type === "paper"));
    for (const node of candidates) {
      if (focus && !neighbors.has(node.id)) continue;
      const full = label(node);
      const text = full.length > 34 ? full.slice(0, 31) + "…" : full;
      context.font = `${node.type === "paper" ? "600" : "400"} 11px system-ui, sans-serif`;
      const tw = context.measureText(text).width;
      const x = Math.max(10, Math.min(width - tw - 10, node.x + node.radius + 7));
      const y = Math.max(20, Math.min(height - 45, node.y + 4));
      const box = [x - 3, y - 12, tw + 6, 17];
      if (node.id !== focus && occupied.some(b => box[0] < b[0] + b[2] && box[0] + box[2] > b[0] && box[1] < b[1] + b[3] && box[1] + box[3] > b[1])) continue;
      occupied.push(box);
      context.fillStyle = "rgba(8,15,32,0.78)";
      context.fillRect(...box);
      context.fillStyle = node.type === "paper" ? "#f0f6ff" : "#c5d6eb";
      context.fillText(text, x, y);
    }
  }
  function hit(event) {
    const rect = canvas.getBoundingClientRect();
    return [...projected].reverse().find(node => Math.hypot(node.x - event.clientX + rect.left, node.y - event.clientY + rect.top) < node.radius + 8);
  }
  const pointers = new Map();
  let last = null, moved = false, pinch = null;
  canvas.addEventListener("pointerdown", event => {
    canvas.focus({ preventScroll: true });
    canvas.setPointerCapture(event.pointerId);
    pointers.set(event.pointerId, [event.clientX, event.clientY]);
    last = [event.clientX, event.clientY]; moved = false;
    if (pointers.size > 1) { pinch = Math.hypot(...[...pointers.values()][0].map((v, i) => v - [...pointers.values()][1][i])); moved = true; }
  });
  canvas.addEventListener("pointermove", event => {
    if (pointers.has(event.pointerId)) {
      const next = [event.clientX, event.clientY];
      pointers.set(event.pointerId, next);
      if (pointers.size > 1) {
        const [a, b] = [...pointers.values()];
        const distance = Math.hypot(a[0] - b[0], a[1] - b[1]);
        if (pinch > 0) zoomBy(distance / pinch);
        pinch = distance; moved = true;
      } else if (last) {
        const dx = next[0] - last[0], dy = next[1] - last[1];
        if (Math.abs(dx) + Math.abs(dy) > 1) moved = true;
        state.yaw += dx * 0.008;
        state.pitch = Math.max(-1.45, Math.min(1.45, state.pitch + dy * 0.008));
        schedule();
      }
      last = next;
    } else {
      const hovered = hit(event)?.id || null;
      if (hovered !== state.hovered) { state.hovered = hovered; canvas.style.cursor = hovered ? "pointer" : "grab"; schedule(); }
    }
  });
  function endPointer(event) {
    if (event.type === "pointerup" && !moved && pointers.size === 1) choose(hit(event)?.id || "");
    pointers.delete(event.pointerId);
    if (canvas.hasPointerCapture(event.pointerId)) canvas.releasePointerCapture(event.pointerId);
    last = pointers.size ? [...pointers.values()][0] : null;
    pinch = null;
    state.hovered = null;
    schedule();
  }
  canvas.addEventListener("pointerup", endPointer);
  canvas.addEventListener("pointercancel", endPointer);
  canvas.addEventListener("pointerleave", () => { state.hovered = null; schedule(); });
  canvas.addEventListener("wheel", event => { event.preventDefault(); zoomBy(Math.exp(-event.deltaY * 0.001)); }, { passive: false });
  canvas.addEventListener("keydown", event => {
    if (!["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "+", "=", "-", "Home", "Escape"].includes(event.key)) return;
    event.preventDefault();
    if (event.key === "Home") reset();
    else if (["+", "=", "-"].includes(event.key)) zoomBy(event.key === "-" ? 1 / 1.15 : 1.15);
    else if (event.key === "Escape") choose("");
    else {
      state.yaw += event.key === "ArrowLeft" ? -0.12 : event.key === "ArrowRight" ? 0.12 : 0;
      state.pitch = Math.max(-1.45, Math.min(1.45, state.pitch + (event.key === "ArrowUp" ? -0.12 : event.key === "ArrowDown" ? 0.12 : 0)));
      schedule();
    }
  });
  search.addEventListener("input", () => { state.query = search.value; update(); });
  year.addEventListener("change", () => { state.year = year.value; update(); });
  select.addEventListener("change", () => choose(select.value));
  const observer = new ResizeObserver(schedule);
  observer.observe(canvas);
  update();
}
