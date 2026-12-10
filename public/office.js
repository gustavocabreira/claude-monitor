// Visão 3D "escritório isométrico" — Canvas 2D, sem dependências.
// Cada sessão é um escritório (nome = projeto · branch); a mesa grande é a do gerente (sessão); cada subagente ocupa uma mesa.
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

  let alerts = {}, links = [], K = {}, groups = [], inactive = [], chips = [], rooms = [], bounds = { x0: -100, y0: -100, x1: 100, y1: 100 };
  let selId = null, hoverIt = null, visible = false, raf = 0, lastKey = '', userMoved = false, W = 600, H = 400, dpr = 1;
  const view = { x: 0, y: 0, s: 1 };

  function colors() {
    const g = n => cssRGB(n);
    K = { page: g('--surface-0'), card: g('--surface-1'), soft: g('--surface-2'), track: g('--surface-3'), line: g('--line-strong'),
      t1: g('--text-1'), t2: g('--text-2'), t3: g('--text-3'), accent: g('--accent'), warn: g('--warn'), alert: g('--alert'), perm: g('--perm'), ok: g('--ok') };
  }
  colors();
  matchMedia('(prefers-color-scheme: dark)').addEventListener?.('change', () => { colors(); });

  const statusColor = st => st === 'waiting' ? K.warn : st === 'busy' ? K.accent : K.t3;

  // ───────── layout ─────────
  // Cada sessão é um escritório; mesa do gerente na cabeceira, uma mesa por subagente (máx. MAX_DESKS).
  const MAX_DESKS = 8, COLS = 4, DW = 3, DD = 3;
  const slots = new Map();                       // sessionId -> Array(MAX_DESKS) de agentId|null (mesa fixa até o fim da sessão)

  function assign(s) {
    let sl = slots.get(s.id); if (!sl) slots.set(s.id, sl = Array(MAX_DESKS).fill(null));
    const list = s.agentList || [], byId = new Map(list.map(a => [a.id, a]));
    sl.forEach((id, i) => { if (id && !byId.has(id)) sl[i] = null; });
    const have = new Set(sl.filter(Boolean)); let over = 0;
    for (const a of [...list].sort((x, y) => x.lastTs - y.lastTs)) {            // mais antigos primeiro: estáveis
      if (have.has(a.id)) continue;
      let i = sl.indexOf(null);
      if (i < 0) {                                                                 // sem mesa livre: toma a concluída mais antiga
        let best = -1, bt = Infinity;
        sl.forEach((id, k) => { const o = byId.get(id); if (o && !o.running && o.lastTs < bt) { bt = o.lastTs; best = k; } });
        if (best < 0) { if (a.running) over++; continue; }
        have.delete(sl[best]); i = best;
      }
      sl[i] = a.id; have.add(a.id);
    }
    const last = sl.reduce((m, id, i) => id ? i : m, -1);
    return { desks: sl.map((id, i) => id ? { i, a: byId.get(id) } : null).filter(Boolean), rows: last < 0 ? 0 : Math.ceil((last + 1) / COLS), cols: Math.min(COLS, Math.max(1, last + 1)), over };
  }
  // nome do escritório: só a branch (o projeto vai na placa do grupo); repetidos ganham #id
  function nameOf(list) {
    const base = s => s.branch || String(s.title || '—').slice(0, 30);
    const cnt = new Map(); for (const s of list) { const k = (s.project || '') + '|' + base(s); cnt.set(k, (cnt.get(k) || 0) + 1); }
    return new Map(list.map(s => [s.id, cnt.get((s.project || '') + '|' + base(s)) > 1 ? `${base(s)} #${String(s.id).slice(0, 4)}` : base(s)]));
  }
  // relevante = mostra no mapa; o resto vai para a fila de inativas
  function isActive(s, selectedId) { return s.id === selectedId || s.status !== 'ended'; }   // Claude vivo (mesmo ocioso) fica no mapa; encerradas vão para a fila

  function build(active, info) {
    rooms = []; groups = [];
    const names = nameOf(active), byP = new Map();
    for (const s of active) { const k = s.project || '—'; (byP.get(k) || byP.set(k, []).get(k)).push(s); }
    const score = l => l.reduce((n, s) => n + (s.status === 'waiting' ? 4 : s.status === 'busy' ? 2 : 0) + (s.agentsRunning || 0), 0);
    const projs = [...byP.entries()].sort((a, b) => score(b[1]) - score(a[1]) || a[0].localeCompare(b[0]));
    const MAXW = 44; let cx = 0, cy = 0, rowDepth = 0;
    for (const [pname, list] of projs) {
      list.sort((a, b) => (a.startTs || 0) - (b.startTs || 0) || String(a.id).localeCompare(String(b.id)));
      const sizes = list.map(s => { const inf = info.get(s.id); const w = inf.rows ? Math.max(7, inf.cols * DW + 1) : 7; return { s, inf, w, d: inf.rows ? 5 + inf.rows * DD : 4.6 }; });
      const total = sizes.reduce((n, z) => n + z.w + 1.5, 0);
      if (cx > 0 && cx + Math.min(total, MAXW) > MAXW) { cx = 0; cy += rowDepth + 5; rowDepth = 0; }
      const g = { name: pname, gx: cx, gy: cy, n: list.length }; groups.push(g); const startX = cx; let sx = cx, sy = cy, rd = 0;
      for (const z of sizes) {
        if (sx > startX && sx + z.w > startX + MAXW) { sx = startX; sy += rd + 3; rd = 0; }
        const room = { id: z.s.id, name: names.get(z.s.id), gx: sx, gy: sy, w: z.w, d: z.d, s: z.s, cols: z.inf.cols, desks: [], over: 0 };
        const mgx = sx + z.w / 2 - 1, mgy = sy + 1.2, [mcx, mcy] = P(mgx + 1, mgy + .5, 0);
        room.mgr = { id: z.s.id, s: z.s, gx: mgx, gy: mgy, cx: mcx, cy: mcy, bbox: [mcx - 62, mcy - 92, 140, 126], bob: rooms.length * 1.3, mgr: true };
        rooms.push(room); sx += z.w + 1.5; rd = Math.max(rd, z.d); rowDepth = Math.max(rowDepth, sy - cy + z.d);
      }
      if (sy > cy) { cx = 0; cy = sy + rd + 5; rowDepth = 0; } else cx = sx + 1.5;
    }
    let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
    for (const r of rooms) for (const [gx, gy, z] of [[r.gx, r.gy - 1.5, 70], [r.gx + r.w, r.gy, 0], [r.gx + r.w, r.gy + r.d, 0], [r.gx, r.gy + r.d, 0]]) {
      const [x, y] = P(gx, gy, z); x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y + 40);
    }
    bounds = rooms.length ? { x0: x0 - 30, y0: y0 - 40, x1: x1 + 30, y1: y1 + 50 } : { x0: -100, y0: -100, x1: 100, y1: 100 };
    if (!userMoved) fit();
  }
  function fit() {
    const bw = bounds.x1 - bounds.x0, bh = bounds.y1 - bounds.y0;
    view.s = clamp(Math.min(W / bw, (H - 40) / bh), .3, 1.4);
    view.x = W / 2 - ((bounds.x0 + bounds.x1) / 2) * view.s; view.y = (H - 40) / 2 - ((bounds.y0 + bounds.y1) / 2) * view.s;
  }

  function update(sessions, selectedId) {
    selId = selectedId;
    const active = sessions.filter(s => isActive(s, selectedId));
    inactive = sessions.filter(s => !active.includes(s)).sort((a, b) => (b.lastTs || 0) - (a.lastTs || 0));
    const info = new Map(active.map(s => [s.id, assign(s)])), names = nameOf(active);
    const key = active.map(s => `${s.id}|${s.project}|${names.get(s.id)}|${info.get(s.id).rows}|${info.get(s.id).cols}`).join(',');
    if (key !== lastKey) { lastKey = key; build(active, info); }
    for (const r of rooms) {
      const s = active.find(x => x.id === r.id); if (!s) continue; const inf = info.get(r.id);
      r.s = s; r.mgr.s = s; r.over = inf.over;
      r.desks = inf.desks.map(({ i, a }) => {
        const c = i % COLS, rw = Math.floor(i / COLS), gx = r.gx + (r.w - r.cols * DW) / 2 + .5 + c * DW, gy = r.gy + 5 + rw * DD, [cx, cy] = P(gx + 1, gy + .5, 0);
        return { id: r.id, s, a, gx, gy, cx, cy, bbox: [cx - 48, cy - 62, 98, 96], bob: i * 1.7 };
      });
    }
    const w = active.filter(s => s.status === 'waiting').length, b = active.filter(s => s.status === 'busy').length;
    canvas.setAttribute('aria-label', `Escritórios: ${active.length} ativos (${w} aguardando você, ${b} trabalhando), ${inactive.length} inativos na fila. Use a lista para o detalhe.`);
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
    const label = fitText(r.name, 260), tw = ctx.measureText(label).width;
    const waiting = r.s.status === 'waiting' ? 1 : 0;
    rrect(sp[0] - tw / 2 - 12, sp[1] - 12, tw + 24, 24, 6); ctx.fillStyle = css(K.card, .96); ctx.fill(); ctx.strokeStyle = css(waiting ? K.warn : K.line, waiting ? .8 : .8); ctx.lineWidth = 1; ctx.stroke();
    ctx.fillStyle = css(K.t1); ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(label, sp[0], sp[1] + .5);
  }

  function drawStation(it, t, calm) {
    const s = it.s, st = s.status, col = statusColor(st), hov = it === hoverIt, sel = it.id === selId;
    const gx = it.gx, gy = it.gy, ended = st === 'ended';
    const a = ended ? .45 : 1; ctx.globalAlpha = a;

    // ping no chão quando precisa de você
    if (st === 'waiting' && !calm) {
      const ph = (t * .55 + it.bob) % 1, [fx, fy] = P(gx + 1, gy + 1.3, 0);
      ctx.strokeStyle = css(K.warn, .55 * (1 - ph)); ctx.lineWidth = 2; ctx.beginPath(); ctx.ellipse(fx, fy, 22 + ph * 52, (22 + ph * 52) / 2, 0, 0, Math.PI * 2); ctx.stroke();
    }
    if (sel || hov) { const q = [P(gx - .4, gy - .3), P(gx + 2.4, gy - .3), P(gx + 2.4, gy + 2.1), P(gx - .4, gy + 2.1)]; poly(q, css(sel ? K.accent : K.t2, sel ? .16 : .08), css(sel ? K.accent : K.t2, sel ? .9 : .5)); }

    const al = it.mgr ? alerts[it.id] : null;                                    // alerta sonoro disparado por esta sessão
    const AC = al ? (al.kind === 'perm' || al.kind === 'ask' ? K.perm : al.kind === 'done' ? K.ok : K.warn) : K.alert;
    if (al && !ended) {
      const ph = calm ? .5 : (t * .8) % 1, [fx, fy] = P(gx + 1, gy + 1.2, 0), rr = 30 + ph * 46;
      ctx.strokeStyle = css(AC, .85 * (1 - ph) + .1); ctx.lineWidth = 3; ctx.beginPath(); ctx.ellipse(fx, fy, rr, rr / 2, 0, 0, Math.PI * 2); ctx.stroke();
      poly([P(gx - .5, gy - .4), P(gx + 2.5, gy - .4), P(gx + 2.5, gy + 2.2), P(gx - .5, gy + 2.2)], css(AC, .16), css(AC, .95));
    }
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
    const line2 = s.blocked?.kind === 'permission' ? `aprovação: ${s.blocked.tool}` : s.blocked?.kind === 'question' ? 'pergunta ao usuário' : cur ? `${VERBS[cur.cat] || 'usando'} ${cur.target}` : st === 'busy' ? 'pensando…' : st === 'idle' ? 'aguardando prompt' : st === 'ended' ? 'encerrada' : '—';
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

    if (al && !ended) {                                                            // selo acima do monitor (vermelho = permissão, verde = concluiu)
      const lb = al.kind === 'perm' ? 'pede permissão' : al.kind === 'ask' ? 'tem uma pergunta' : al.kind === 'waiting' ? 'precisa de você' : 'concluiu', by = myy - 14 - (calm ? 0 : Math.abs(Math.sin(t * 5)) * 4);
      ctx.font = '700 11px ui-sans-serif, system-ui'; const w = ctx.measureText(lb).width + 18;
      rrect(mx - w / 2, by - 11, w, 22, 11); ctx.fillStyle = css(AC); ctx.fill();
      ctx.fillStyle = '#fff'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(lb, mx, by + .5);
    }
    ctx.globalAlpha = 1;
    it.bbox = [it.cx - 62, it.cy - 92, 140, 126];
  }


  // mesa de subagente: monitor pequeno com tipo/ferramenta, plaquinha com a descrição, pessoa sentada enquanto roda
  function drawDesk(it, t, calm) {
    const a = it.a, run = a.running, col = run ? K.accent : K.t3, hov = it === hoverIt, gx = it.gx, gy = it.gy;
    ctx.globalAlpha = run ? 1 : .6;
    if (hov) poly([P(gx - .4, gy - .3), P(gx + 2.4, gy - .3), P(gx + 2.4, gy + 2.9), P(gx - .4, gy + 2.9)], css(K.t2, .1), css(K.t2, .6));
    const wood = mix(K.track, K.t3, .22);
    box(gx, gy, 2, 1, 10, 0, css(shade(wood, .12)), css(shade(wood, -.25)), css(shade(wood, -.4)));
    const [chx, chy] = P(gx + 1, gy + 1.6, 0);
    ctx.fillStyle = css(shade(K.track, -.2)); ctx.beginPath(); ctx.ellipse(chx, chy + 1, 9, 4.5, 0, 0, 7); ctx.fill();
    const [mx, my] = P(gx + 1, gy + .3, 10), mw = 82, mh = 34, mxx = mx - mw / 2, myy = my - mh - 8;
    ctx.fillStyle = css(shade(K.track, -.45)); ctx.fillRect(mx - 2, my - 8, 4, 8);
    rrect(mxx, myy, mw, mh, 4); ctx.fillStyle = '#101114'; ctx.fill(); ctx.strokeStyle = css(col, run ? .95 : .4); ctx.lineWidth = 1.2; ctx.stroke();
    ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
    ctx.font = '600 9px ui-sans-serif, system-ui, sans-serif'; ctx.fillStyle = '#f1f1f4'; ctx.fillText(fitText(a.type || 'subagente', mw - 20), mxx + 6, myy + 12);
    ctx.fillStyle = css(col); ctx.beginPath(); ctx.arc(mxx + mw - 8, myy + 9, 2.6, 0, 7); ctx.fill();
    ctx.font = '8px ui-monospace, Menlo, monospace'; ctx.fillStyle = run ? css(mix(col, [255, 255, 255], .35)) : '#8c8c95';
    ctx.fillText(fitText(run ? (a.last ? `${VERBS[a.last.cat] || 'usando'} ${a.last.target}` : 'pensando…') : 'concluído', mw - 12), mxx + 6, myy + 26);
    if (run) {                                                                                                                               // pessoa sentada
      const [ax, ay] = P(gx + 1, gy + 1.5, 3), sway = calm ? 0 : Math.sin(t * 9 + it.bob) * .7, body = mix(K.accent, K.t1, .15);
      ctx.fillStyle = css(body); rrect(ax - 5.5, ay - 18 + sway, 11, 15, 4); ctx.fill();
      ctx.fillStyle = css(mix([240, 214, 190], K.t1, .15)); ctx.beginPath(); ctx.arc(ax, ay - 23 + sway, 5, 0, 7); ctx.fill();
      ctx.fillStyle = css(K.page, .9); ctx.beginPath(); ctx.arc(ax, ay - 24.6 + sway, 5.2, Math.PI, 0); ctx.fill();
      const k = calm ? 0 : Math.sin(t * 14 + it.bob) * 1.6; ctx.strokeStyle = css(shade(body, -.1)); ctx.lineWidth = 2.6; ctx.lineCap = 'round'; ctx.beginPath();
      ctx.moveTo(ax - 5, ay - 13); ctx.lineTo(ax - 9, ay - 5 + k); ctx.moveTo(ax + 5, ay - 13); ctx.lineTo(ax + 9, ay - 5 - k); ctx.stroke();
    }
    // plaquinha com a descrição
    const [px, py] = P(gx + 1, gy + 2.45, 0); ctx.font = '500 9px ui-sans-serif, system-ui, sans-serif';
    const lab = fitText(a.desc || a.type || '', 88), tw = ctx.measureText(lab).width;
    rrect(px - tw / 2 - 6, py - 8, tw + 12, 16, 4); ctx.fillStyle = css(K.card, .95); ctx.fill(); ctx.strokeStyle = css(K.line, .7); ctx.lineWidth = 1; ctx.stroke();
    ctx.fillStyle = css(K.t2); ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(lab, px, py + .5);
    ctx.globalAlpha = 1;
  }


  // ───────── conexões (bridge): cartas voando entre as mesas dos gerentes ─────────
  const LINK_TTL = 600e3, FLIGHT = 2500;
  function drawLinks(t, calm) {
    if (!links.length) return;
    const now = Date.now(), pairs = new Map(), at = new Map();
    for (const r of rooms) { at.set(r.id, [r.mgr.cx, r.mgr.cy - 74]); for (const d of r.desks) at.set(r.id + '/' + d.a.id, [d.cx, d.cy - 50]); }
    const pos = id => at.get(id) || at.get(String(id).split('/')[0]);                                                   // subagente sem mesa → mesa do gerente
    for (const m of links) {
      if (now - m.ts > LINK_TTL || !pos(m.from) || !pos(m.to)) continue;
      const k = m.from + '>' + m.to, p = pairs.get(k) || { from: m.from, to: m.to, n: 0, unread: 0, last: 0, flight: -1 };
      p.n++; if (!m.readTs) p.unread++; p.last = Math.max(p.last, m.ts);
      if (!m.readTs) p.flight = calm ? .5 : (t * .45 + m.id * .37) % 1; else if (now - m.ts < FLIGHT && p.flight < 0) p.flight = (now - m.ts) / FLIGHT;
      pairs.set(k, p);
    }
    for (const p of pairs.values()) {
      const [x0, y0] = pos(p.from), [x1, y1] = pos(p.to), cx = (x0 + x1) / 2, cy = Math.min(y0, y1) - 40 - Math.hypot(x1 - x0, y1 - y0) * .18;
      const age = clamp((now - p.last) / LINK_TTL, 0, 1), a = p.unread ? 1 : .75 - age * .5;
      ctx.lineCap = 'round'; ctx.strokeStyle = css(K.accent, .22 * a + .08); ctx.lineWidth = 5; ctx.setLineDash([]);
      ctx.beginPath(); ctx.moveTo(x0, y0); ctx.quadraticCurveTo(cx, cy, x1, y1); ctx.stroke();                         // halo
      ctx.strokeStyle = css(K.accent, a); ctx.lineWidth = 1.6; ctx.setLineDash([6, 5]); ctx.lineDashOffset = calm ? 0 : -t * 14;
      ctx.beginPath(); ctx.moveTo(x0, y0); ctx.quadraticCurveTo(cx, cy, x1, y1); ctx.stroke(); ctx.setLineDash([]);
      const ang = Math.atan2(y1 - cy, x1 - cx);                                                                           // ponta da seta
      ctx.fillStyle = css(K.accent, a); ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x1 - 11 * Math.cos(ang - .45), y1 - 11 * Math.sin(ang - .45)); ctx.lineTo(x1 - 11 * Math.cos(ang + .45), y1 - 11 * Math.sin(ang + .45)); ctx.closePath(); ctx.fill();
      for (const [x, y] of [[x0, y0], [x1, y1]]) { ctx.beginPath(); ctx.arc(x, y, 4, 0, 7); ctx.fillStyle = css(K.accent, a); ctx.fill(); }
      if (p.flight >= 0) {                                                                                                // carta em trânsito
        const u = p.flight, v = 1 - u, ex = v * v * x0 + 2 * v * u * cx + u * u * x1, ey = v * v * y0 + 2 * v * u * cy + u * u * y1;
        rrect(ex - 9, ey - 6, 18, 12, 2.5); ctx.fillStyle = css(K.card); ctx.fill(); ctx.strokeStyle = css(K.accent); ctx.lineWidth = 1.4; ctx.stroke();
        ctx.beginPath(); ctx.moveTo(ex - 8, ey - 5); ctx.lineTo(ex, ey + 1); ctx.lineTo(ex + 8, ey - 5); ctx.stroke();
      }
      if (p.unread || p.n > 1) {                                                                                          // contador no destino
        const lb = p.unread ? `✉ ${p.unread}` : `${p.n}×`; ctx.font = '700 10px ui-sans-serif, system-ui'; const w = ctx.measureText(lb).width + 12;
        rrect(x1 + 8, y1 - 22, w, 16, 8); ctx.fillStyle = css(p.unread ? K.warn : K.card, .97); ctx.fill(); ctx.strokeStyle = css(p.unread ? K.warn : K.line); ctx.lineWidth = 1; ctx.stroke();
        ctx.fillStyle = p.unread ? '#17171a' : css(K.t2); ctx.textAlign = 'left'; ctx.textBaseline = 'middle'; ctx.fillText(lb, x1 + 14, y1 - 13.5);
      }
    }
  }

  const VERBS = { read: 'lendo', edit: 'editando', write: 'criando', run: 'rodando', search: 'buscando', web: 'consultando', agent: 'delegando', skill: 'invocando', ask: 'perguntando', other: 'usando' };


  // fila de inativas (espaço da tela, fixa embaixo): chips clicáveis
  function drawChips() {
    chips = []; if (!inactive.length) return;
    const y = H - 30, h = 22; let x = 12; ctx.font = '500 11px ui-sans-serif, system-ui'; ctx.textBaseline = 'middle'; ctx.textAlign = 'left';
    ctx.fillStyle = css(K.t3); ctx.fillText(`${inactive.length} inativa${inactive.length > 1 ? 's' : ''}`, x, y + h / 2); x += ctx.measureText(`${inactive.length} inativas`).width + 12;
    for (const s of inactive) {
      const lb = fitText(`${s.project || '—'}${s.branch ? ' · ' + s.branch : ''}`, 150), w = ctx.measureText(lb).width + 24;
      if (x + w > W - 12) { ctx.fillStyle = css(K.t3); ctx.fillText('…', x, y + h / 2); break; }
      rrect(x, y, w, h, 11); ctx.fillStyle = css(K.card, .95); ctx.fill(); ctx.strokeStyle = css(K.line, .8); ctx.lineWidth = 1; ctx.stroke();
      ctx.fillStyle = css(s.status === 'ended' ? K.t3 : K.t2, 1); ctx.beginPath(); ctx.arc(x + 9, y + h / 2, 2.5, 0, 7); ctx.fill();
      ctx.fillStyle = css(K.t2); ctx.fillText(lb, x + 17, y + h / 2 + .5); chips.push({ x, y, w, h, s }); x += w + 6;
    }
  }
  const chipAt = e => { const r = canvas.getBoundingClientRect(), px = e.clientX - r.left, py = e.clientY - r.top; return chips.find(c => px >= c.x && px <= c.x + c.w && py >= c.y && py <= c.y + c.h) || null; };

  function frame(now) {
    raf = visible && !document.hidden ? requestAnimationFrame(frame) : 0;
    const t = now / 1000, calm = reduced();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, W, H);
    ctx.save(); ctx.translate(view.x, view.y); ctx.scale(view.s, view.s);
    for (const g of groups) {                                                                                                               // placa do projeto (grupo)
      const [gx, gy] = P(g.gx, g.gy - 1.3, 0); ctx.font = '700 12px ui-sans-serif, system-ui'; const lb = fitText(g.name.toUpperCase(), 220), tw = ctx.measureText(lb).width;
      ctx.fillStyle = css(K.accent, .9); rrect(gx - 8, gy - 11, tw + 40, 22, 5); ctx.fill();
      ctx.fillStyle = '#101114'; ctx.textAlign = 'left'; ctx.textBaseline = 'middle'; ctx.fillText(lb, gx, gy + .5);
      ctx.font = '600 10px ui-sans-serif'; ctx.fillText(String(g.n), gx + tw + 8, gy + .5);
    }
    // escritórios de trás para frente; mesas ordenadas por profundidade
    const sorted = [...rooms].sort((a, b) => (a.gx + a.gy) - (b.gx + b.gy));
    for (const r of sorted) {
      drawRoom(r, t); drawStation(r.mgr, t, calm);
      [...r.desks].sort((a, b) => (a.gx + a.gy) - (b.gx + b.gy)).forEach(d => drawDesk(d, t, calm));
      if (r.over) { const [ox, oy] = P(r.gx + r.w - 1.5, r.gy + r.d - .8, 0); ctx.font = '600 11px ui-sans-serif, system-ui'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillStyle = css(K.accent); ctx.fillText(`+${r.over}`, ox, oy); }
    }
    drawLinks(t, calm);
    ctx.restore();
    drawChips();
    if (!rooms.length) { ctx.fillStyle = css(K.t3); ctx.font = '14px ui-sans-serif, system-ui'; ctx.textAlign = 'center'; ctx.fillText(inactive.length ? 'Nenhuma sessão aberta — veja as encerradas abaixo' : 'Nenhuma sessão para mostrar', W / 2, H / 2); }
  }

  // ───────── interação ─────────
  const toScene = e => { const r = canvas.getBoundingClientRect(); return [(e.clientX - r.left - view.x) / view.s, (e.clientY - r.top - view.y) / view.s, e.clientX - r.left, e.clientY - r.top]; };
  const all = () => rooms.flatMap(r => [r.mgr, ...r.desks]);
  function hit(e) {
    const [x, y] = toScene(e);
    const order = all().sort((a, b) => (b.gx + b.gy) - (a.gx + a.gy));
    for (const it of order) { const [bx, by, bw, bh] = it.bbox; if (x >= bx && x <= bx + bw && y >= by && y <= by + bh) return it; }
    return null;
  }
  let drag = null;
  canvas.addEventListener('pointerdown', e => { if (chipAt(e)) { drag = { x: e.clientX, y: e.clientY, moved: 99, chip: true }; return; } drag = { x: e.clientX, y: e.clientY, moved: 0 }; canvas.setPointerCapture(e.pointerId); canvas.style.cursor = 'grabbing'; });
  canvas.addEventListener('pointermove', e => {
    if (drag?.chip) return;
    if (drag) { const dx = e.clientX - drag.x, dy = e.clientY - drag.y; drag.x = e.clientX; drag.y = e.clientY; drag.moved += Math.abs(dx) + Math.abs(dy); view.x += dx; view.y += dy; userMoved = true; return; }
    if (chipAt(e)) { hoverIt = null; canvas.style.cursor = 'pointer'; onHover?.(null, 0, 0); return; }
    const it = hit(e); hoverIt = it; canvas.style.cursor = it ? 'pointer' : 'grab';
    const [, , px, py] = toScene(e); onHover?.(it ? it.s : null, px, py, it?.a || null);
  });
  canvas.addEventListener('pointerup', e => { if (drag?.chip) { const c = chipAt(e); if (c) onSelect?.(c.s.id); drag = null; return; }
    if (drag && drag.moved < 5) { const it = hit(e); if (it) onSelect?.(it.id, it.a?.id); } drag = null; canvas.style.cursor = hoverIt ? 'pointer' : 'grab'; });
  canvas.addEventListener('pointerleave', () => { hoverIt = null; onHover?.(null, 0, 0); });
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
    setAlerts(o) { alerts = o || {}; },
    // posição (px no contêiner) do topo da mesa da sessão — ou da mesa do subagente `aid`, se informado; null se não está no mapa
    screenPos(id, aid) { const r = rooms.find(x => x.id === id); if (!r) return null; const it = (aid && r.desks.find(d => d.a.id === aid)) || r.mgr; if (!it) return null;
      const [bx, by, bw] = it.bbox || [it.cx - 62, it.cy - 92, 140]; return [(bx + bw / 2) * view.s + view.x, by * view.s + view.y]; },
    setBridge(list) { links = Array.isArray(list) ? list : []; },
    setVisible(v) { visible = v; if (v) { resize(); colors(); if (!raf) raf = requestAnimationFrame(frame); } },
    destroy() { visible = false; cancelAnimationFrame(raf); ro.disconnect(); canvas.remove(); },
  };
}
