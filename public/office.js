// Visão 3D "escritório isométrico" — Canvas 2D, sem dependências.
// Cada projeto é uma sala; cada sessão é uma estação de trabalho (monitor + agente); subagentes são robôs ao lado.
const TW = 32, TH = 16;                       // meia-largura / meia-altura do tile isométrico
const P = (gx, gy, z = 0) => [(gx - gy) * TW, (gx + gy) * TH - z];
const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

function cssRGB(name) {
  const el = document.createElement('i'); el.style.cssText = `color:var(${name});display:none`; document.body.appendChild(el);
  const v = getComputedStyle(el).color; el.remove();
  const n = (v.match(/[\d.]+/g) || []).map(Number);
  return v.startsWith('color(') ? n.slice(0, 3).map(x => Math.round(x * 255)) : n.slice(0, 3);
}
const mix = (a, b, t) => a.map((v, i) => Math.round(v + (b[i] - v) * t));
const css = (c, a = 1) => `rgba(${c[0]},${c[1]},${c[2]},${a})`;
const shade = (c, t) => mix(c, t < 0 ? [0, 0, 0] : [255, 255, 255], Math.abs(t));

export function createOffice(container, { onSelect, onHover }) {
  const canvas = document.createElement('canvas');
  canvas.tabIndex = 0; canvas.setAttribute('role', 'img'); canvas.style.cssText = 'display:block;width:100%;height:100%;touch-action:none;cursor:grab';
  container.appendChild(canvas);
  const ctx = canvas.getContext('2d');

  let K = {}, items = [], rooms = [], bounds = { x0: -100, y0: -100, x1: 100, y1: 100 };
  let selId = null, hoverId = null, visible = false, raf = 0, lastKey = '', userMoved = false, W = 600, H = 400, dpr = 1;
  const view = { x: 0, y: 0, s: 1 };

  function colors() {
    const g = n => cssRGB(n);
    K = { page: g('--surface-0'), card: g('--surface-1'), soft: g('--surface-2'), track: g('--surface-3'), line: g('--line-strong'),
      t1: g('--text-1'), t2: g('--text-2'), t3: g('--text-3'), accent: g('--accent'), warn: g('--warn') };
  }
  colors();
  matchMedia('(prefers-color-scheme: dark)').addEventListener?.('change', () => { colors(); });

  const statusColor = st => st === 'waiting' ? K.warn : st === 'busy' ? K.accent : K.t3;

  // ───────── layout ─────────
  function build(sessions) {
    items = []; rooms = [];
    const byProj = new Map();
    for (const s of sessions) { const k = s.project || '—'; (byProj.get(k) || byProj.set(k, []).get(k)).push(s); }
    const projs = [...byProj.entries()].sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]));
    const CW = 4, CH = 3;                        // célula de cada estação, em tiles
    let cursorX = 0, cursorY = 0, rowDepth = 0; const MAXW = 22;
    for (const [name, list] of projs) {
      const cols = Math.min(list.length, list.length > 6 ? 3 : 2), rws = Math.ceil(list.length / cols);
      const rw = cols * CW + 1, rd = rws * CH + 2;
      if (cursorX + rw > MAXW && cursorX > 0) { cursorX = 0; cursorY += rowDepth + 2; rowDepth = 0; }
      const room = { name, gx: cursorX, gy: cursorY, w: rw, d: rd, sessions: list };
      rooms.push(room);
      list.forEach((s, i) => {
        const c = i % cols, r = Math.floor(i / cols);
        const gx = room.gx + 1 + c * CW, gy = room.gy + 1.4 + r * CH;
        const [cx, cy] = P(gx + 1, gy + .5, 0);
        items.push({ id: s.id, s, gx, gy, cx, cy, bbox: [cx - 62, cy - 92, 140, 126], bob: i * 1.3 });
      });
      cursorX += rw + 2; rowDepth = Math.max(rowDepth, rd);
    }
    // limites no espaço da cena
    let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
    for (const r of rooms) for (const [gx, gy, z] of [[r.gx, r.gy, 70], [r.gx + r.w, r.gy, 0], [r.gx + r.w, r.gy + r.d, 0], [r.gx, r.gy + r.d, 0]]) {
      const [x, y] = P(gx, gy, z); x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y + 40);
    }
    bounds = rooms.length ? { x0: x0 - 30, y0: y0 - 40, x1: x1 + 30, y1: y1 + 30 } : { x0: -100, y0: -100, x1: 100, y1: 100 };
    if (!userMoved) fit();
  }
  function fit() {
    const bw = bounds.x1 - bounds.x0, bh = bounds.y1 - bounds.y0;
    view.s = clamp(Math.min(W / bw, H / bh), .35, 1.6);
    view.x = W / 2 - ((bounds.x0 + bounds.x1) / 2) * view.s; view.y = H / 2 - ((bounds.y0 + bounds.y1) / 2) * view.s;
  }

  function update(sessions, selectedId) {
    selId = selectedId;
    const key = sessions.map(s => `${s.id}|${s.project}|${Math.min(s.agentCount || 0, 5)}`).join(',');
    if (key !== lastKey) { lastKey = key; build(sessions); } else for (const it of items) { const s = sessions.find(x => x.id === it.id); if (s) it.s = s; }
    const w = sessions.filter(s => s.status === 'waiting').length, b = sessions.filter(s => s.status === 'busy').length;
    canvas.setAttribute('aria-label', `Escritório: ${sessions.length} sessões, ${w} aguardando você, ${b} trabalhando. Use a lista para o detalhe.`);
  }

  // ───────── desenho ─────────
  function poly(pts, fill, stroke) {
    ctx.beginPath(); pts.forEach(([x, y], i) => i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)); ctx.closePath();
    if (fill) { ctx.fillStyle = fill; ctx.fill(); } if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = 1; ctx.stroke(); }
  }
  function box(gx, gy, gw, gd, h, z0, top, left, right) {
    const A = P(gx, gy, z0 + h), B = P(gx + gw, gy, z0 + h), C = P(gx + gw, gy + gd, z0 + h), D = P(gx, gy + gd, z0 + h);
    const Bb = P(gx + gw, gy, z0), Cb = P(gx + gw, gy + gd, z0), Db = P(gx, gy + gd, z0);
    poly([D, C, Cb, Db], left); poly([B, C, Cb, Bb], right); poly([A, B, C, D], top);
  }
  function fitText(text, maxW) {
    text = String(text || ''); if (ctx.measureText(text).width <= maxW) return text;
    while (text.length > 1 && ctx.measureText(text + '…').width > maxW) text = text.slice(0, -1); return text + '…';
  }
  function rrect(x, y, w, h, r) { ctx.beginPath(); ctx.roundRect ? ctx.roundRect(x, y, w, h, r) : ctx.rect(x, y, w, h); }

  function drawRoom(r, t) {
    const floorTop = mix(K.card, K.soft, .55);
    const x0 = r.gx, y0 = r.gy;
    // laje
    box(x0, y0, r.w, r.d, 7, -7, css(floorTop), css(shade(floorTop, -.35)), css(shade(floorTop, -.5)));
    // grade de tiles
    ctx.strokeStyle = css(K.line, .22); ctx.lineWidth = 1; ctx.beginPath();
    for (let i = 1; i < r.w; i++) { const a = P(x0 + i, y0), b = P(x0 + i, y0 + r.d); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); }
    for (let j = 1; j < r.d; j++) { const a = P(x0, y0 + j), b = P(x0 + r.w, y0 + j); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); }
    ctx.stroke();
    // paredes de fundo (baixas)
    const wall = mix(K.soft, K.track, .5), wh = 34;
    poly([P(x0, y0, wh), P(x0 + r.w, y0, wh), P(x0 + r.w, y0, 0), P(x0, y0, 0)], css(shade(wall, -.1)));
    poly([P(x0, y0, wh), P(x0, y0 + r.d, wh), P(x0, y0 + r.d, 0), P(x0, y0, 0)], css(shade(wall, -.25)));
    ctx.strokeStyle = css(K.line, .5); ctx.lineWidth = 1.5; ctx.beginPath();
    let p = P(x0, y0 + r.d, wh); ctx.moveTo(p[0], p[1]); p = P(x0, y0, wh); ctx.lineTo(p[0], p[1]); p = P(x0 + r.w, y0, wh); ctx.lineTo(p[0], p[1]); ctx.stroke();
    // placa do projeto na parede de fundo
    const sp = P(x0 + r.w / 2, y0 + r.d + 1.4, -2); ctx.font = '500 13px ui-sans-serif, system-ui, sans-serif';
    const label = fitText(r.name, 170), tw = ctx.measureText(label).width;
    const waiting = r.sessions.filter(s => s.status === 'waiting').length;
    rrect(sp[0] - tw / 2 - 12, sp[1] - 12, tw + 24, 24, 6); ctx.fillStyle = css(K.card, .96); ctx.fill(); ctx.strokeStyle = css(waiting ? K.warn : K.line, waiting ? .8 : .8); ctx.lineWidth = 1; ctx.stroke();
    ctx.fillStyle = css(K.t1); ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(label, sp[0], sp[1] + .5);
  }

  function drawStation(it, t, calm) {
    const s = it.s, st = s.status, col = statusColor(st), hov = it.id === hoverId, sel = it.id === selId;
    const gx = it.gx, gy = it.gy, ended = st === 'ended';
    const a = ended ? .45 : 1; ctx.globalAlpha = a;

    // ping no chão quando precisa de você
    if (st === 'waiting' && !calm) {
      const ph = (t * .55 + it.bob) % 1, [fx, fy] = P(gx + 1, gy + 1.3, 0);
      ctx.strokeStyle = css(K.warn, .55 * (1 - ph)); ctx.lineWidth = 2; ctx.beginPath(); ctx.ellipse(fx, fy, 22 + ph * 52, (22 + ph * 52) / 2, 0, 0, Math.PI * 2); ctx.stroke();
    }
    if (sel || hov) { const q = [P(gx - .4, gy - .3), P(gx + 2.4, gy - .3), P(gx + 2.4, gy + 2.1), P(gx - .4, gy + 2.1)]; poly(q, css(sel ? K.accent : K.t2, sel ? .16 : .08), css(sel ? K.accent : K.t2, sel ? .9 : .5)); }

    // mesa
    const wood = mix(K.track, K.t3, .22);
    box(gx, gy, 2, 1, 12, 0, css(shade(wood, .12)), css(shade(wood, -.25)), css(shade(wood, -.4)));
    // luz de status na quina da mesa
    const [lx, ly] = P(gx + 2, gy + 1, 12); ctx.fillStyle = css(col, 1); ctx.beginPath(); ctx.arc(lx - 2, ly + 2, 2.4, 0, 7); ctx.fill();

    // cadeira
    const [chx, chy] = P(gx + 1, gy + 1.6, 0);
    ctx.fillStyle = css(shade(K.track, -.2)); ctx.beginPath(); ctx.ellipse(chx, chy + 1, 11, 5.5, 0, 0, 7); ctx.fill();

    // monitor (billboard)
    const [mx, my] = P(gx + 1, gy + .3, 12);
    const mw = 118, mh = 50, mxx = mx - mw / 2, myy = my - mh - 12;
    ctx.fillStyle = css(shade(K.track, -.45)); ctx.fillRect(mx - 3, my - 12, 6, 12);
    rrect(mxx, myy, mw, mh, 5); ctx.fillStyle = '#101114'; ctx.fill(); ctx.strokeStyle = css(col, st === 'busy' || st === 'waiting' ? .95 : .45); ctx.lineWidth = 1.5; ctx.stroke();
    ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
    ctx.font = '600 9.5px ui-sans-serif, system-ui, sans-serif'; ctx.fillStyle = '#f1f1f4';
    ctx.fillText(fitText(s.title, mw - 24), mxx + 8, myy + 15);
    ctx.fillStyle = css(col, 1); ctx.beginPath(); ctx.arc(mxx + mw - 9, myy + 11.5, 3, 0, 7); ctx.fill();
    ctx.font = '8.5px ui-monospace, Menlo, monospace';
    const cur = s.current;
    const line2 = cur ? `${VERBS[cur.cat] || 'usando'} ${cur.target}` : st === 'busy' ? 'pensando…' : st === 'idle' ? 'aguardando prompt' : st === 'ended' ? 'encerrada' : '—';
    ctx.fillStyle = cur ? css(mix(col, [255, 255, 255], .35)) : '#8c8c95';
    ctx.fillText(fitText(line2, mw - 16), mxx + 8, myy + 29);
    ctx.fillStyle = '#8c8c95'; ctx.fillText(fitText(document.documentElement.dataset.hideMoney === '1' ? '••••' : s.cost == null ? '—' : `$${s.cost.toFixed(2)}`, mw - 16), mxx + 8, myy + 42);
    if (st === 'busy' && !calm && Math.floor(t * 2) % 2 === 0) { ctx.fillStyle = css(K.accent); ctx.fillRect(mxx + mw - 14, myy + 38, 5, 3); }

    // agente (sentado)
    const [ax, ay] = P(gx + 1, gy + 1.5, 4);
    const body = st === 'waiting' ? K.warn : st === 'busy' ? mix(K.accent, K.t1, .15) : mix(K.t3, K.soft, .3);
    const sway = calm || st === 'idle' || ended ? 0 : Math.sin(t * (st === 'waiting' ? 3 : 9) + it.bob) * (st === 'waiting' ? 1.2 : .8);
    ctx.fillStyle = css(shade(body, -.2)); rrect(ax - 7, ay - 22 + sway, 14, 20, 5); ctx.fill();   // torso
    ctx.fillStyle = css(body); rrect(ax - 7, ay - 22 + sway, 14, 18, 5); ctx.fill();
    ctx.fillStyle = css(mix([240, 214, 190], K.t1, .15)); ctx.beginPath(); ctx.arc(ax, ay - 29 + sway, 6.2, 0, 7); ctx.fill();               // cabeça
    ctx.fillStyle = css(shade(K.page, .0), .9); ctx.beginPath(); ctx.arc(ax, ay - 31 + sway, 6.4, Math.PI, 0); ctx.fill();                     // cabelo
    ctx.strokeStyle = css(shade(body, -.1)); ctx.lineWidth = 3.2; ctx.lineCap = 'round'; ctx.beginPath();
    if (st === 'waiting') { const wv = calm ? 0 : Math.sin(t * 6 + it.bob) * 4; ctx.moveTo(ax + 6, ay - 18); ctx.lineTo(ax + 12 + wv, ay - 36); ctx.moveTo(ax - 6, ay - 17); ctx.lineTo(ax - 10, ay - 8); }
    else { const k = st === 'busy' && !calm ? Math.sin(t * 14 + it.bob) * 2 : 0; ctx.moveTo(ax - 6, ay - 17); ctx.lineTo(ax - 11, ay - 7 + k); ctx.moveTo(ax + 6, ay - 17); ctx.lineTo(ax + 11, ay - 7 - k); }
    ctx.stroke();
    if (st === 'waiting') {                                                                                                                   // balão "!"
      const by = ay - 36 + (calm ? 0 : Math.sin(t * 4 + it.bob) * 2); ctx.fillStyle = css(K.warn); rrect(ax + 62, by - 11, 18, 18, 9); ctx.fill();
      ctx.fillStyle = '#17171a'; ctx.font = '700 12px ui-sans-serif, system-ui'; ctx.textAlign = 'center'; ctx.fillText('!', ax + 71, by + 3);
    }
    if (st === 'idle' && !calm) { ctx.fillStyle = css(K.t3, .8); ctx.font = '600 9px ui-sans-serif'; ctx.textAlign = 'left'; const z = (t * .5 + it.bob) % 1; ctx.globalAlpha = a * (1 - z); ctx.fillText('z', ax + 8 + z * 6, ay - 38 - z * 10); ctx.globalAlpha = a; }

    // subagentes: robôs ao lado da mesa
    const n = Math.min(s.agentCount || 0, 5), run = s.agentsRunning || 0;
    for (let k = 0; k < n; k++) {
      const running = k < run, [rx, ry] = P(gx + 2.7 + (k % 2) * .6, gy + .2 + Math.floor(k / 2) * .8, 0);
      const hop = running && !calm ? Math.abs(Math.sin(t * 5 + k)) * 4 : 0, rc = running ? K.accent : K.t3;
      ctx.fillStyle = css(shade(rc, -.3)); ctx.fillRect(rx - 5, ry - 10 - hop, 10, 8);
      ctx.fillStyle = css(rc); ctx.fillRect(rx - 5, ry - 10 - hop, 10, 6);
      ctx.fillStyle = css(shade(rc, .25)); ctx.fillRect(rx - 4, ry - 17 - hop, 8, 6);
      ctx.fillStyle = '#101114'; ctx.fillRect(rx - 2.5, ry - 15 - hop, 1.8, 1.8); ctx.fillRect(rx + .8, ry - 15 - hop, 1.8, 1.8);
      ctx.strokeStyle = css(rc); ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(rx, ry - 17 - hop); ctx.lineTo(rx, ry - 21 - hop); ctx.stroke();
      ctx.fillStyle = css(running && !calm && Math.floor(t * 3 + k) % 2 ? K.t1 : rc); ctx.beginPath(); ctx.arc(rx, ry - 22 - hop, 1.6, 0, 7); ctx.fill();
    }
    ctx.globalAlpha = 1;
    it.bbox = [it.cx - 62, it.cy - 92, 140, 126];
  }

  const VERBS = { read: 'lendo', edit: 'editando', write: 'criando', run: 'rodando', search: 'buscando', web: 'consultando', agent: 'delegando', skill: 'invocando', ask: 'perguntando', other: 'usando' };

  function frame(now) {
    raf = visible && !document.hidden ? requestAnimationFrame(frame) : 0;
    const t = now / 1000, calm = reduced();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, W, H);
    ctx.save(); ctx.translate(view.x, view.y); ctx.scale(view.s, view.s);
    // salas de trás para frente; estações ordenadas por profundidade
    const sorted = [...rooms].sort((a, b) => (a.gx + a.gy) - (b.gx + b.gy));
    for (const r of sorted) {
      drawRoom(r, t);
      items.filter(i => r.sessions.includes(i.s) || r.sessions.some(x => x.id === i.id)).sort((a, b) => (a.gx + a.gy) - (b.gx + b.gy)).forEach(i => drawStation(i, t, calm));
    }
    ctx.restore();
    if (!rooms.length) { ctx.fillStyle = css(K.t3); ctx.font = '14px ui-sans-serif, system-ui'; ctx.textAlign = 'center'; ctx.fillText('Nenhuma sessão para mostrar', W / 2, H / 2); }
  }

  // ───────── interação ─────────
  const toScene = e => { const r = canvas.getBoundingClientRect(); return [(e.clientX - r.left - view.x) / view.s, (e.clientY - r.top - view.y) / view.s, e.clientX - r.left, e.clientY - r.top]; };
  function hit(e) {
    const [x, y] = toScene(e);
    const order = [...items].sort((a, b) => (b.gx + b.gy) - (a.gx + a.gy));
    for (const it of order) { const [bx, by, bw, bh] = it.bbox; if (x >= bx && x <= bx + bw && y >= by && y <= by + bh) return it; }
    return null;
  }
  let drag = null;
  canvas.addEventListener('pointerdown', e => { drag = { x: e.clientX, y: e.clientY, moved: 0 }; canvas.setPointerCapture(e.pointerId); canvas.style.cursor = 'grabbing'; });
  canvas.addEventListener('pointermove', e => {
    if (drag) { const dx = e.clientX - drag.x, dy = e.clientY - drag.y; drag.x = e.clientX; drag.y = e.clientY; drag.moved += Math.abs(dx) + Math.abs(dy); view.x += dx; view.y += dy; userMoved = true; return; }
    const it = hit(e), id = it ? it.id : null; hoverId = id; canvas.style.cursor = id ? 'pointer' : 'grab';
    const [, , px, py] = toScene(e); onHover?.(it ? it.s : null, px, py);
  });
  canvas.addEventListener('pointerup', e => { if (drag && drag.moved < 5) { const it = hit(e); if (it) onSelect?.(it.id); } drag = null; canvas.style.cursor = hoverId ? 'pointer' : 'grab'; });
  canvas.addEventListener('pointerleave', () => { hoverId = null; onHover?.(null, 0, 0); });
  canvas.addEventListener('wheel', e => {
    e.preventDefault(); const [sx, sy, px, py] = toScene(e), ns = clamp(view.s * (e.deltaY < 0 ? 1.1 : 1 / 1.1), .3, 3);
    view.s = ns; view.x = px - sx * ns; view.y = py - sy * ns; userMoved = true;
  }, { passive: false });
  canvas.addEventListener('dblclick', () => { userMoved = false; fit(); });
  canvas.addEventListener('keydown', e => {
    const k = e.key, d = 40; let used = true;
    if (k === 'ArrowLeft') view.x += d; else if (k === 'ArrowRight') view.x -= d; else if (k === 'ArrowUp') view.y += d; else if (k === 'ArrowDown') view.y -= d;
    else if (k === '+' || k === '=') view.s = clamp(view.s * 1.12, .3, 3); else if (k === '-') view.s = clamp(view.s / 1.12, .3, 3); else if (k === '0') { userMoved = false; fit(); }
    else used = false;
    if (used) { e.preventDefault(); userMoved = true; }
  });

  function resize() {
    W = container.clientWidth || 600; H = container.clientHeight || 400; dpr = Math.min(devicePixelRatio || 1, 2);
    canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr); if (!userMoved) fit();
  }
  const ro = new ResizeObserver(resize); ro.observe(container); resize();
  document.addEventListener('visibilitychange', () => { if (visible && !raf && !document.hidden) raf = requestAnimationFrame(frame); });

  return {
    update,
    setVisible(v) { visible = v; if (v) { resize(); colors(); if (!raf) raf = requestAnimationFrame(frame); } },
    destroy() { visible = false; cancelAnimationFrame(raf); ro.disconnect(); canvas.remove(); },
  };
}
