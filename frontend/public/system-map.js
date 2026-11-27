// What the company's own teams have built, one box per project with its team's name, and what passes between them as
// lines. Drawn from what the "시스템 연결" node wrote. One project's map, or several projects' maps joined where they
// name the same thing. Used by the result window of a project (main.tsx) and by the 현황판 page
// (board-prototype.html), so both draw it the same way.
// drawSystemMap(container, projects, {single, openProject}): projects = [{id, name, systems: [{name, owner, state,
// progress, does}], links: [{from, to, what, now, then}]}].
(() => {
  const STATES = [['안 이어짐', 'off'], ['손으로 옮김', 'hand'], ['요청함', 'asked'], ['확인 필요', 'unsure'], ['이어져 있음', 'on']];
  const stateOf = text => (STATES.find(([name]) => String(text || '').includes(name)) || STATES[3]);
  const plain = name => String(name || '').replace(/\s*\([^)]*\)\s*/g, ' ').trim();
  // The same thing under the names people use for it.
  const ALIASES = [[/^(xems|엑스이엠에스)$/, 'xems'], [/^(maxgauge|맥스게이지)$/, 'maxgauge']];
  const keyOf = name => { const key = plain(name).toLowerCase().replace(/[\s\-·._]/g, ''); return (ALIASES.find(([test]) => test.test(key)) || [0, key])[1]; };
  // The 본부, team or group in what was written as the place that built something.
  const placeOf = text => { const clean = plain(text); return (clean.match(/[가-힣A-Za-z0-9]+(?:본부|그룹|센터|팀)/) || [clean])[0]; };
  const el = (tag, className, text) => { const node = document.createElement(tag); if (className) node.className = className; if (text !== undefined) node.textContent = text; return node; };
  const svg = (tag, attrs) => { const node = document.createElementNS('http://www.w3.org/2000/svg', tag); for (const [name, value] of Object.entries(attrs || {})) node.setAttribute(name, value); return node; };
  const W = 232, H = 112, GAP_X = 220, GAP_Y = 44, PAD = 32, PAD_Y = 56, MIN_H = 300;
  const TONE = {on: '#3182f6', hand: '#b76e00', off: '#8b95a1', asked: '#8b95a1', unsure: '#b0b8c1'};

  function styles() {
    if (document.getElementById('sysmap-style')) return;
    const sheet = el('style'); sheet.id = 'sysmap-style';
    sheet.textContent = `
.sysmap{position:relative;border:1px solid #e5e8eb;border-radius:14px;background:#fff;color:#191f28;font-size:13px;line-height:1.45;word-break:keep-all;overflow-wrap:anywhere}
.sysmap-scroll{overflow:auto;border-radius:14px 14px 0 0;background:#f2f4f6}
.sysmap-scroll:focus-visible{outline:2px solid #3182f6;outline-offset:2px}
.sysmap-area{position:relative}
.sysmap-area svg{position:absolute;left:0;top:0;pointer-events:none}
.sysmap-area svg>path{fill:none;stroke:#3182f6;stroke-width:2;transition:opacity .15s}
.sysmap-area svg>path[data-state="hand"]{stroke:#b76e00;stroke-dasharray:8 5}
.sysmap-area svg>path[data-state="off"],.sysmap-area svg>path[data-state="asked"]{stroke:#8b95a1;stroke-width:1.6;stroke-dasharray:3 5}
.sysmap-area svg>path[data-state="asked"]{stroke-dasharray:10 5}
.sysmap-area svg>path[data-state="unsure"]{stroke:#b0b8c1;stroke-width:1.4;stroke-dasharray:2 5}
.sysmap-node{position:absolute;display:grid;align-content:center;justify-items:start;gap:4px;width:${W}px;height:${H}px;margin:0;padding:14px 16px;border:1px solid #e5e8eb;border-radius:14px;background:#fff;box-shadow:0 2px 8px #191f280a;color:inherit;font:inherit;text-align:left;cursor:pointer;transition:opacity .15s}
.sysmap-node:hover{border-color:#b0b8c1}
.sysmap-node:focus-visible{outline:2px solid #3182f6;outline-offset:2px}
.sysmap-node[aria-pressed="true"]{border-color:#3182f6;box-shadow:0 0 0 3px #e8f3ff}
.sysmap-team{max-width:100%;padding:1px 8px;border-radius:999px;background:#f2f4f6;color:#4e5968;font-size:11px;font-weight:700;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.sysmap-node>b{max-width:100%;font-size:15px;font-weight:700;line-height:1.35;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.sysmap-node small{max-width:100%;color:#6b7684;font-size:12px;line-height:1.35;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.sysmap-foot{display:flex;align-items:center;gap:6px;width:100%;min-width:0}
.sysmap-bar{flex:1;height:5px;border-radius:3px;background:#e5e8eb;overflow:hidden}
.sysmap-bar span{display:block;height:100%;border-radius:3px;background:#3182f6}
.sysmap-foot b{color:#333d4b;font-size:12px;font-variant-numeric:tabular-nums}
.sysmap-tag{flex:none;padding:1px 7px;border-radius:999px;background:#f2f4f6;color:#4e5968;font-size:11px;font-weight:700;white-space:nowrap}
.sysmap-tag[data-kind="making"]{background:#e8f3ff;color:#1b64da}
.sysmap-tag[data-kind="shared"]{background:#191f28;color:#fff}
.sysmap-tag[data-kind="todo"]{background:#fff6e0;color:#8b6a1c}
.sysmap-label{position:absolute;display:grid;gap:1px;max-width:${GAP_X - 56}px;padding:4px 10px;border-radius:8px;background:#fff;box-shadow:0 0 0 1px #e5e8eb;color:#333d4b;font-size:11px;font-weight:600;line-height:1.35;transform:translate(-50%,-50%);transition:opacity .15s}
.sysmap-label span{display:flex;align-items:center;gap:6px;white-space:nowrap}
.sysmap-label span>b{overflow:hidden;text-overflow:ellipsis;font-weight:600}
.sysmap-label i{flex:none;width:6px;height:6px;border-radius:50%;background:#3182f6}
.sysmap-label i[data-state="hand"]{background:#b76e00}.sysmap-label i[data-state="off"],.sysmap-label i[data-state="asked"]{background:#8b95a1}.sysmap-label i[data-state="unsure"]{background:#b0b8c1}
.sysmap-label em{color:#6b7684;font-style:normal;font-weight:400}
.sysmap [data-dim="true"]{opacity:.28}
.sysmap-legend{display:flex;flex-wrap:wrap;gap:6px 14px;margin:0;padding:10px 14px;border-top:1px solid #e5e8eb;color:#4e5968;font-size:12px;list-style:none}
.sysmap-legend li{display:flex;align-items:center;gap:6px;min-height:0;margin:0;padding:0;border:0;background:none}
.sysmap-legend svg{width:30px;height:8px}
.sysmap-legend path{fill:none;stroke:#3182f6;stroke-width:2}
.sysmap-legend path[data-state="hand"]{stroke:#b76e00;stroke-dasharray:8 5}.sysmap-legend path[data-state="off"]{stroke:#8b95a1;stroke-width:1.6;stroke-dasharray:3 5}
.sysmap-legend path[data-state="asked"]{stroke:#8b95a1;stroke-width:1.6;stroke-dasharray:10 5}.sysmap-legend path[data-state="unsure"]{stroke:#b0b8c1;stroke-width:1.4;stroke-dasharray:2 5}
.sysmap-detail{padding:14px 16px;border-top:1px solid #e5e8eb}
.sysmap-detail h4{display:flex;flex-wrap:wrap;align-items:center;gap:6px 8px;margin:0 0 4px;font-size:15px;font-weight:700}
.sysmap-detail p{margin:0 0 8px;color:#4e5968}
.sysmap-detail ul{display:grid;gap:6px;margin:0;padding:0;list-style:none}
.sysmap-detail li{display:grid;grid-template-columns:auto minmax(0,1fr);gap:2px 8px;min-height:0;margin:0;padding:8px 10px;border:0;border-radius:10px;background:#f7f8fa}
.sysmap-detail li small{grid-column:2;color:#6b7684;font-size:12px}
.sysmap-detail button{justify-self:start;min-height:28px;margin:0;padding:0 10px;border:0;border-radius:8px;background:#e8f3ff;color:#1b64da;font:inherit;font-size:12px;font-weight:700;cursor:pointer}
.sysmap-list{display:grid;gap:8px;margin:0;padding:12px;list-style:none}
.sysmap-list>li{display:grid;gap:4px;justify-items:start;min-height:0;margin:0;padding:12px;border:1px solid #e5e8eb;border-radius:12px;background:#fff}
.sysmap-list b{font-size:15px}.sysmap-list small{color:#6b7684;font-size:12px}
.sysmap-list ul{display:grid;gap:4px;width:100%;margin:4px 0 0;padding:0;list-style:none}
.sysmap-list ul li{display:block;min-height:0;margin:0;padding:6px 8px;border:0;border-radius:8px;background:#f7f8fa;font-size:12px}
.sysmap-empty{margin:0;padding:24px 16px;color:#6b7684;text-align:center}
@media (prefers-reduced-motion:reduce){.sysmap-area svg>path,.sysmap-node,.sysmap-label{transition:none}}`;
    document.head.append(sheet);
  }

  // The same thing named in several projects is one box; what passes the same way between two boxes is one line.
  function join(projects) {
    const nodes = new Map(), links = new Map();
    const node = (name, from) => {
      const key = keyOf(name); if (!key) return null;
      if (!nodes.has(key)) nodes.set(key, {key, name: plain(name), unsure: false, owners: new Set(), states: new Set(), does: new Set(), progress: null, projects: new Map(), out: [], into: []});
      const found = nodes.get(key); if (/확인 필요/.test(name)) found.unsure = true; if (from) found.projects.set(from.id, from.name);
      return found;
    };
    for (const project of projects || []) {
      const named = new Set((project.systems || []).map(system => keyOf(system.name)));
      for (const system of project.systems || []) {
        const found = node(system.name, project); if (!found) continue;
        if (system.owner) found.owners.add(system.owner); if (system.state) found.states.add(system.state); if (system.does) found.does.add(system.does);
        const share = String(system.progress || '').match(/(\d{1,3})\s*%/); if (share && found.progress === null) found.progress = Math.min(100, Number(share[1]));
      }
      for (const link of project.links || []) {
        // A line only between two things the project listed: nothing outside the company's own work is drawn.
        if (!named.has(keyOf(link.from)) || !named.has(keyOf(link.to))) continue;
        const from = node(link.from, project), to = node(link.to, project); if (!from || !to || from === to) continue;
        const key = from.key + '>' + to.key;
        if (!links.has(key)) { const made = {from, to, items: []}; links.set(key, made); from.out.push(made); to.into.push(made); }
        links.get(key).items.push({what: link.what || '', now: stateOf(link.now), then: /^[-–—]?$/.test((link.then || '').trim()) ? '' : link.then, project});
      }
    }
    for (const found of nodes.values()) found.team = placeOf([...found.owners].find(text => !/^확인 필요$/.test(plain(text))) || '') || '만든 곳 확인 필요';
    return {nodes: [...nodes.values()], links: [...links.values()]};
  }

  // Columns from left to right in the direction things pass. A line that would close a loop does not push its end further right.
  // The columns spread to fill the room there is (up to a point), so a small map does not sit cramped in a wide box.
  function place(nodes, room) {
    const rank = new Map(), state = new Map(), forward = new Set();
    const visit = node => { state.set(node, 1); for (const link of node.out) { const seen = state.get(link.to); if (seen === 1) continue; forward.add(link); if (!seen) visit(link.to); } state.set(node, 2); };
    [...nodes].sort((a, b) => a.into.length - b.into.length || b.out.length - a.out.length).forEach(node => { if (!state.get(node)) visit(node); });
    const depth = node => { if (rank.has(node)) return rank.get(node); rank.set(node, 0); const value = Math.max(0, ...node.into.filter(link => forward.has(link)).map(link => depth(link.from) + 1)); rank.set(node, value); return value; };
    nodes.forEach(depth);
    // What nothing is joined to stands in a last column of its own, so it does not sit among the joined ones.
    const loose = nodes.filter(node => !node.out.length && !node.into.length), joined = nodes.filter(node => !loose.includes(node));
    const columns = []; joined.forEach(node => (columns[rank.get(node)] = columns[rank.get(node)] || []).push(node));
    const filled = columns.filter(Boolean); if (loose.length) filled.push(loose);
    filled.forEach((column, index) => {
      const weight = node => { const near = [...node.into.map(link => link.from), ...node.out.map(link => link.to)].filter(other => other.row !== undefined); return near.length ? near.reduce((sum, other) => sum + other.row, 0) / near.length : 1e6; };
      if (index) column.sort((a, b) => weight(a) - weight(b) || a.team.localeCompare(b.team, 'ko')); else column.sort((a, b) => b.out.length + b.into.length - a.out.length - a.into.length);
      column.forEach((node, row) => { node.row = row; node.column = index; });
    });
    const tallest = Math.max(1, ...filled.map(column => column.length)), stack = tallest * H + (tallest - 1) * GAP_Y, height = Math.max(MIN_H, PAD_Y * 2 + stack);
    const gaps = Math.max(1, filled.length - 1), gap = Math.max(GAP_X, Math.min(360, ((room || 0) - PAD * 2 - filled.length * W) / gaps));
    const width = PAD * 2 + filled.length * W + (filled.length - 1) * gap, left = Math.max(0, ((room || 0) - width) / 2);
    filled.forEach((column, index) => { const own = column.length * H + (column.length - 1) * GAP_Y; column.forEach((node, row) => { node.x = left + PAD + index * (W + gap); node.y = (height - own) / 2 + row * (H + GAP_Y); }); });
    return {width: Math.max(width, room || 0), height};
  }

  const worst = link => STATES.find(([, id]) => link.items.some(item => item.now[1] === id)) || STATES[4];
  const tagKind = text => /만드는/.test(text) ? 'making' : '';

  function detail(box, node, options) {
    box.replaceChildren(); if (!node) { box.hidden = true; return; }
    box.hidden = false;
    const head = el('h4'); head.append(el('span', 'sysmap-team', node.team), node.name);
    [...node.states].forEach(text => { const tag = el('span', 'sysmap-tag', text); tag.dataset.kind = tagKind(text); head.append(tag); });
    if (node.unsure) head.append(el('span', 'sysmap-tag', '이름 확인 필요'));
    box.append(head, el('p', '', [...node.does].join(' · ') || '하는 일 확인 필요'));
    if (!options.single && node.projects.size) {
      const where = el('p', '', `${node.projects.size}개 과제에 나옵니다. `);
      for (const [id, name] of node.projects) { const open = el('button', '', name); open.type = 'button'; if (options.openProject) open.onclick = () => options.openProject(id); else open.disabled = true; where.append(open, ' '); }
      box.append(where);
    }
    const list = el('ul');
    for (const [link, way] of [...node.out.map(link => [link, 'out']), ...node.into.map(link => [link, 'in'])]) for (const item of link.items) {
      const row = el('li'), other = way === 'out' ? link.to : link.from;
      row.append(el('b', '', way === 'out' ? `→ ${other.team} · ${other.name}` : `← ${other.team} · ${other.name}`), el('span', '', `${item.what || '오가는 것 확인 필요'} · ${item.now[0]}`));
      if (item.then || !options.single) row.append(el('small', '', [item.then && '이으면: ' + item.then, !options.single && item.project.name].filter(Boolean).join(' · ')));
      list.append(row);
    }
    box.append(list.children.length ? list : el('p', '', '아직 다른 것과 이어진 곳이 없습니다.'));
  }

  function list(root, graph, options) {
    const items = el('ul', 'sysmap-list');
    for (const node of [...graph.nodes].sort((a, b) => b.projects.size - a.projects.size || b.out.length + b.into.length - a.out.length - a.into.length)) {
      const item = el('li');
      item.append(el('span', 'sysmap-team', node.team), el('b', '', node.name), el('small', '', [[...node.does][0], [...node.states].join(', '), node.progress !== null && node.progress + '%', !options.single && node.projects.size > 1 && `${node.projects.size}개 과제에 나옴`].filter(Boolean).join(' · ')));
      const lines = el('ul');
      for (const link of node.out) for (const part of link.items) lines.append(el('li', '', `→ ${link.to.team} · ${link.to.name}: ${part.what} (${part.now[0]})`));
      for (const link of node.into) for (const part of link.items) lines.append(el('li', '', `← ${link.from.team} · ${link.from.name}: ${part.what} (${part.now[0]})`));
      if (lines.children.length) item.append(lines);
      items.append(item);
    }
    root.append(items);
  }

  function graphView(root, graph, options) {
    const size = place(graph.nodes, root.clientWidth);
    const scroll = el('div', 'sysmap-scroll'); scroll.tabIndex = 0; scroll.setAttribute('role', 'group');
    scroll.setAttribute('aria-label', `팀이 만든 것 ${graph.nodes.length}개와 그 사이의 연결 ${graph.links.length}개의 그림. 상자를 누르면 이어진 곳만 또렷해집니다.`);
    const area = el('div', 'sysmap-area'); area.style.width = size.width + 'px'; area.style.height = size.height + 'px';
    const lines = svg('svg', {width: size.width, height: size.height, 'aria-hidden': 'true'}), marks = svg('defs');
    for (const [, id] of STATES) { const mark = svg('marker', {id: options.id + id, viewBox: '0 0 8 8', refX: 7, refY: 4, markerWidth: 8, markerHeight: 8, orient: 'auto-start-reverse'});
      mark.append(svg('path', {d: 'M0 0L8 4L0 8z', style: `fill:${TONE[id]};stroke:none`})); marks.append(mark); }
    lines.append(marks); area.append(lines);
    const drawn = [];
    for (const link of graph.links) {
      const {from, to} = link, [, id] = worst(link), back = graph.links.some(other => other.from === to && other.to === from);
      let path, mid;
      if (to.column > from.column) {
        const y1 = from.y + H / 2 + (back ? -22 : 0), y2 = to.y + H / 2 + (back ? -22 : 0), x1 = from.x + W, x2 = to.x - 2, bend = (x2 - x1) / 2;
        path = `M${x1} ${y1} C${x1 + bend} ${y1} ${x2 - bend} ${y2} ${x2} ${y2}`; mid = [(x1 + x2) / 2, (y1 + y2) / 2];
      } else if (to.column < from.column) {
        const y1 = from.y + H / 2 + 22, y2 = to.y + H / 2 + 22, x1 = from.x, x2 = to.x + W + 2, bend = (x1 - x2) / 2;
        path = `M${x1} ${y1} C${x1 - bend} ${y1} ${x2 + bend} ${y2} ${x2} ${y2}`; mid = [(x1 + x2) / 2, (y1 + y2) / 2];
      } else {
        const x = from.x + W, y1 = from.y + H / 2, y2 = to.y + H / 2, out = 60;
        path = `M${x} ${y1} C${x + out} ${y1} ${x + out} ${y2} ${x + 2} ${y2}`; mid = [x + out * .75, (y1 + y2) / 2];
      }
      const line = svg('path', {d: path, 'data-state': id, 'marker-end': `url(#${options.id + id})`}); lines.append(line);
      const label = el('div', 'sysmap-label'); label.style.left = mid[0] + 'px'; label.style.top = mid[1] + 'px';
      for (const item of link.items.filter((item, index, all) => all.findIndex(other => other.what === item.what) === index)) {
        const row = el('span'), dot = el('i'); dot.dataset.state = item.now[1]; row.append(dot, el('b', '', item.what || '확인 필요'), el('em', '', item.now[0])); label.append(row); }
      area.append(label); drawn.push({link, line, label});
    }
    const box = el('div', 'sysmap-detail'); box.hidden = true; box.setAttribute('aria-live', 'polite');
    let picked = null; const buttons = new Map();
    const pick = node => {
      picked = picked === node ? null : node;
      const near = new Set(picked ? [picked, ...picked.out.map(link => link.to), ...picked.into.map(link => link.from)] : []);
      for (const [other, button] of buttons) { button.setAttribute('aria-pressed', other === picked); button.dataset.dim = Boolean(picked) && !near.has(other); }
      for (const {link, line, label} of drawn) { const off = Boolean(picked) && link.from !== picked && link.to !== picked; line.dataset.dim = off; label.dataset.dim = off; }
      detail(box, picked, options);
    };
    for (const node of graph.nodes) {
      const button = el('button', 'sysmap-node'); button.type = 'button'; button.style.left = node.x + 'px'; button.style.top = node.y + 'px'; button.setAttribute('aria-pressed', 'false');
      button.append(el('span', 'sysmap-team', node.team), el('b', '', node.name), el('small', '', [...node.does][0] || '하는 일 확인 필요'));
      const foot = el('span', 'sysmap-foot'), state = [...node.states].find(text => !/확인/.test(text));
      if (node.progress !== null) { const bar = el('span', 'sysmap-bar'), fill = el('span'); fill.style.width = node.progress + '%'; bar.append(fill); foot.append(bar, el('b', '', node.progress + '%')); }
      if (state) { const tag = el('span', 'sysmap-tag', state); tag.dataset.kind = tagKind(state); foot.append(tag); }
      if (!options.single && node.projects.size > 1) { const tag = el('span', 'sysmap-tag', `${node.projects.size}개 과제`); tag.dataset.kind = 'shared'; foot.append(tag); }
      const todo = [...node.out, ...node.into].filter(link => ['off', 'hand'].includes(worst(link)[1])).length;
      if (todo && node.progress === null) { const tag = el('span', 'sysmap-tag', `이어야 할 곳 ${todo}`); tag.dataset.kind = 'todo'; foot.append(tag); }
      if (foot.children.length) button.append(foot);
      button.onclick = () => pick(node); buttons.set(node, button); area.append(button);
    }
    scroll.append(area);
    const legend = el('ul', 'sysmap-legend'); legend.setAttribute('aria-label', '선의 뜻');
    for (const [name, id] of [...STATES].reverse()) { if (!graph.links.some(link => link.items.some(item => item.now[1] === id))) continue;
      const item = el('li'), sample = svg('svg', {viewBox: '0 0 30 8', 'aria-hidden': 'true'}); sample.append(svg('path', {d: 'M1 4H29', 'data-state': id})); item.append(sample, name); legend.append(item); }
    root.append(scroll); if (legend.children.length) root.append(legend); root.append(box);
  }

  window.drawSystemMap = (container, projects, options = {}) => {
    styles();
    const graph = join(projects), settings = {single: false, id: 'sysmap' + Math.random().toString(36).slice(2, 8) + '-', ...options};
    container.replaceChildren();
    const root = el('div', 'sysmap'); container.append(root);
    if (!graph.nodes.length) { root.append(el('p', 'sysmap-empty', '아직 정리된 것이 없습니다. 프로젝트에서 "시스템 연결" 노드를 실행하면 팀이 만든 것과 그 연결이 여기에 모입니다.')); return graph; }
    let narrow = null;
    let wide = -1;
    const draw = () => { const room = container.clientWidth, now = room < 720; if (now === narrow && (now || Math.abs(room - wide) < 24)) return; narrow = now; wide = room; root.replaceChildren(); (now ? list : graphView)(root, graph, settings); };
    draw();
    if (window.ResizeObserver) new ResizeObserver(draw).observe(container);
    return graph;
  };
  window.systemMapKey = keyOf;
})();
