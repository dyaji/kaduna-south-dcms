// Small single-series SVG charts: thin marks, recessive grid, hover tooltip, and a table view toggle.
import { esc, fmt } from './lib.js';

const NS = 'http://www.w3.org/2000/svg';
function niceMax(v) {
  if (v <= 0) return 1;
  const p = 10 ** Math.floor(Math.log10(v)); const m = v / p;
  return (m <= 1 ? 1 : m <= 2 ? 2 : m <= 2.5 ? 2.5 : m <= 5 ? 5 : 10) * p;
}
const short = (n) => (n >= 1e6 ? (n / 1e6).toFixed(n >= 1e7 ? 0 : 1) + 'M' : n >= 1e3 ? (n / 1e3).toFixed(n >= 1e4 ? 0 : 1) + 'k' : String(Math.round(n)));
const dayLabel = (d) => new Date(d + 'T12:00:00').toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });

function frame(el, title, rowsForTable, cols) {
  el.classList.add('chart', 'viz-root');
  el.innerHTML = `<div class="chart-head"><h3>${esc(title)}</h3><button class="link small" type="button" data-t>Show table</button></div><div class="plot"></div><div class="tbl hidden tablewrap"></div>`;
  const tbl = el.querySelector('.tbl');
  tbl.innerHTML = `<table><thead><tr>${cols.map((c) => `<th class="${c.r ? 'r' : ''}">${esc(c.label)}</th>`).join('')}</tr></thead><tbody>${rowsForTable.map((r) => `<tr>${cols.map((c) => `<td class="${c.r ? 'r' : ''}">${esc(c.f ? c.f(r[c.k]) : r[c.k])}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
  el.querySelector('[data-t]').onclick = (e) => {
    const plot = el.querySelector('.plot'); const showing = tbl.classList.toggle('hidden');
    plot.classList.toggle('hidden', !showing); e.target.textContent = showing ? 'Show table' : 'Show chart';
  };
  return el.querySelector('.plot');
}
function tipper(host) {
  const tip = document.createElement('div'); tip.className = 'tip hidden'; host.style.position = 'relative'; host.append(tip);
  return {
    show(htmlStr, x, y) {
      tip.innerHTML = htmlStr; tip.classList.remove('hidden');
      const w = tip.offsetWidth; const hw = host.clientWidth;
      tip.style.left = Math.min(Math.max(0, x - w / 2), hw - w) + 'px'; tip.style.top = Math.max(0, y - tip.offsetHeight - 10) + 'px';
    },
    hide() { tip.classList.add('hidden'); },
  };
}
function svg(w, h) { const s = document.createElementNS(NS, 'svg'); s.setAttribute('viewBox', `0 0 ${w} ${h}`); s.setAttribute('role', 'img'); return s; }
function el(tag, attrs, parent) { const e = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v); parent?.append(e); return e; }

// Fills gaps so every day in [from, to] has a point.
export function fillDays(rows, from, to, key) {
  const m = new Map(rows.map((r) => [r.date, r])); const out = [];
  for (let t = Date.parse(from + 'T00:00:00Z'); t <= Date.parse(to + 'T00:00:00Z'); t += 86400e3) {
    const d = new Date(t).toISOString().slice(0, 10); out.push({ date: d, [key]: Number(m.get(d)?.[key] || 0) });
  }
  return out;
}

// Time series. kind: 'line' (continuous measure) or 'bar' (daily counts).
export function timeChart(host, { title, data, key, label, kind = 'line' }) {
  const plot = frame(host, title, data, [{ k: 'date', label: 'Date', f: fmt.date }, { k: key, label, r: true, f: fmt.n }]);
  if (!data.length || data.every((d) => !d[key])) { plot.innerHTML = '<div class="empty">No data in this period yet</div>'; return; }
  const W = 640; const H = 220; const L = 44; const R = 10; const T = 10; const B = 26;
  const max = niceMax(Math.max(...data.map((d) => d[key])));
  const s = svg(W, H); s.setAttribute('aria-label', `${title}: ${label} per day`);
  const x = (i) => L + (data.length === 1 ? (W - L - R) / 2 : (i * (W - L - R)) / (data.length - 1));
  const y = (v) => T + (H - T - B) * (1 - v / max);
  const g = el('g', { class: 'axis' }, s);
  for (let k = 0; k <= 4; k++) {
    const v = (max * k) / 4;
    el('line', { class: k ? 'gridline' : 'baseline', x1: L, x2: W - R, y1: y(v), y2: y(v) }, g);
    el('text', { x: L - 6, y: y(v) + 4, 'text-anchor': 'end' }, g).textContent = short(v);
  }
  const step = Math.max(1, Math.ceil(data.length / 7));
  data.forEach((d, i) => { if (i % step === 0 || i === data.length - 1) el('text', { x: x(i), y: H - 6, 'text-anchor': 'middle' }, g).textContent = dayLabel(d.date); });
  const bw = Math.max(2, Math.min(18, ((W - L - R) / data.length) * 0.65));
  if (kind === 'line') {
    const pts = data.map((d, i) => `${x(i)},${y(d[key])}`);
    el('path', { class: 'area', d: `M${x(0)},${y(0)} L${pts.join(' L')} L${x(data.length - 1)},${y(0)} Z` }, s);
    el('path', { class: 'line', d: `M${pts.join(' L')}` }, s);
  } else {
    data.forEach((d, i) => {
      if (!d[key]) return;
      const top = y(d[key]); const h = y(0) - top; const r = Math.min(4, bw / 2, h);
      // rounded data-end, square at the baseline
      el('path', { class: 'bar', d: `M${x(i) - bw / 2},${y(0)} V${top + r} Q${x(i) - bw / 2},${top} ${x(i) - bw / 2 + r},${top} H${x(i) + bw / 2 - r} Q${x(i) + bw / 2},${top} ${x(i) + bw / 2},${top + r} V${y(0)} Z` }, s);
    });
  }
  const cross = el('line', { class: 'cross hidden', y1: T, y2: H - B }, s);
  const dot = el('circle', { class: 'dot hidden', r: 4 }, s);
  const hit = el('rect', { class: 'hit', x: L, y: T, width: W - L - R, height: H - T - B }, s);
  plot.append(s);
  const tip = tipper(plot);
  const move = (ev) => {
    const box = s.getBoundingClientRect(); const px = ((ev.clientX - box.left) / box.width) * W;
    const i = Math.max(0, Math.min(data.length - 1, Math.round(((px - L) / (W - L - R)) * (data.length - 1))));
    const d = data[i];
    cross.setAttribute('x1', x(i)); cross.setAttribute('x2', x(i)); cross.classList.remove('hidden');
    if (kind === 'line') { dot.setAttribute('cx', x(i)); dot.setAttribute('cy', y(d[key])); dot.classList.remove('hidden'); }
    tip.show(`<strong>${esc(fmt.date(d.date))}</strong><br>${esc(label)}: <span class="num">${esc(fmt.n(d[key]))}</span>`, (x(i) / W) * box.width, (y(d[key]) / H) * box.height);
  };
  hit.addEventListener('pointermove', move); hit.addEventListener('pointerdown', move);
  hit.addEventListener('pointerleave', () => { tip.hide(); cross.classList.add('hidden'); dot.classList.add('hidden'); });
  [cross, dot].forEach((n) => n.classList.add('hidden'));
}

// Horizontal bars by category (e.g. LGAs). One series, sorted by value.
export function barList(host, { title, data, key, label, name = 'name' }) {
  const rows = [...data].sort((a, b) => (b[key] || 0) - (a[key] || 0));
  const plot = frame(host, title, rows, [{ k: name, label: 'LGA' }, { k: key, label, r: true, f: fmt.n }]);
  if (!rows.some((r) => r[key])) { plot.innerHTML = '<div class="empty">No data in this period yet</div>'; return; }
  const W = 640; const L = 110; const R = 56; const rowH = 26; const H = rows.length * rowH + 6;
  const max = niceMax(Math.max(...rows.map((r) => r[key] || 0)));
  const s = svg(W, H); s.setAttribute('aria-label', `${title}: ${label} by LGA`);
  const g = el('g', { class: 'axis' }, s);
  const tip = tipper(plot);
  rows.forEach((r, i) => {
    const yy = i * rowH + 4; const v = r[key] || 0; const w = ((W - L - R) * v) / max; const bh = 14;
    el('text', { x: L - 8, y: yy + bh - 2, 'text-anchor': 'end' }, g).textContent = r[name];
    if (w > 0) { const rr = Math.min(4, w); el('path', { class: 'bar', d: `M${L},${yy} H${L + w - rr} Q${L + w},${yy} ${L + w},${yy + rr} V${yy + bh - rr} Q${L + w},${yy + bh} ${L + w - rr},${yy + bh} H${L} Z` }, s); }
    el('text', { class: 'vlabel', x: L + w + 6, y: yy + bh - 2 }, s).textContent = short(v);
    const hit = el('rect', { class: 'hit', x: 0, y: yy - 4, width: W, height: rowH }, s);
    hit.addEventListener('pointermove', () => { const b = s.getBoundingClientRect(); tip.show(`<strong>${esc(r[name])}</strong><br>${esc(label)}: <span class="num">${esc(fmt.n(v))}</span>`, ((L + w) / W) * b.width, (yy / H) * b.height); });
    hit.addEventListener('pointerleave', () => tip.hide());
  });
  el('line', { class: 'baseline', x1: L, x2: L, y1: 0, y2: H }, s);
  plot.append(s);
}
