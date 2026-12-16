// Тайловая раскладка окон: окна никогда не перекрываются и между ними
// всегда остаётся одинаковый небольшой зазор. Свободное перетаскивание
// заменено на перемещение по ячейкам (бросил на другое окно — поменялись
// местами), изменение размера — на автоматическую подгонку под рабочую
// область. Развёрнутое окно занимает всю рабочую область, остальные
// временно скрываются (их состояние открытости сохраняется).

const reduced = () =>
  window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

export function createWindowLayout({ gap = 10, margin = 10, topIs = null } = {}) {
  const windows = [];
  const order = [];
  let root = null;
  let raf = 0;
  let maxWin = null;

  function workspace() {
    const top = topIs ? topIs() : 0;
    const x = margin;
    const y = Math.round(top + margin);
    return { x, y, w: Math.max(240, window.innerWidth - margin * 2), h: Math.max(180, window.innerHeight - y - margin) };
  }

  function isShown(win) {
    return !!(win && win.el.classList.contains('open') && !win.el.classList.contains('layout-hidden'));
  }

  function ensureRoot() {
    if (root) return root;
    root = document.createElement('div');
    root.id = 'win-drag-ghost';
    root.hidden = true;
    document.body.appendChild(root);
    return root;
  }

  // ── Squarified treemap: площадь ячейки пропорциональна «весу» окна ──
  function squarify(items, rect) {
    if (!items.length) return [];
    const total = items.reduce((s, it) => s + it.weight, 0) || 1;
    const scale = (rect.w * rect.h) / total;
    const rows = items.map((it) => ({ ...it, area: Math.max(1, it.weight * scale) }));
    const out = [];
    let x = rect.x, y = rect.y, w = rect.w, h = rect.h;

    const worst = (row, side) => {
      let sum = 0, max = 0, min = Infinity;
      for (const r of row) { sum += r.area; if (r.area > max) max = r.area; if (r.area < min) min = r.area; }
      return Math.max((side * side * max) / (sum * sum), (sum * sum) / (side * side * min));
    };

    let i = 0;
    while (i < rows.length) {
      const side = Math.min(w, h);
      const row = [rows[i]];
      let j = i + 1;
      while (j < rows.length && worst(row.concat(rows[j]), side) <= worst(row, side)) {
        row.push(rows[j]);
        j++;
      }
      const rowArea = row.reduce((s, r) => s + r.area, 0);
      if (w >= h) {
        const colW = w > 0 ? rowArea / h : 0;
        let cy = y;
        for (const r of row) {
          const rh = rowArea > 0 ? h * (r.area / rowArea) : 0;
          out.push({ item: r, rect: { x, y: cy, w: colW, h: rh } });
          cy += rh;
        }
        x += colW; w -= colW;
      } else {
        const rowH = w > 0 ? rowArea / w : 0;
        let cx = x;
        for (const r of row) {
          const rw = rowArea > 0 ? w * (r.area / rowArea) : 0;
          out.push({ item: r, rect: { x: cx, y, w: rw, h: rowH } });
          cx += rw;
        }
        y += rowH; h -= rowH;
      }
      i = j;
    }
    return out;
  }

  function applyRect(win, r, delay = 0) {
    win._layoutRect = r;
    const el = win.el;
    if (reduced()) el.style.transitionDelay = '';
    else el.style.transitionDelay = delay ? Math.min(delay, 80) + 'ms' : '';
    el.style.left = Math.round(r.x) + 'px';
    el.style.top = Math.round(r.y) + 'px';
    el.style.width = Math.round(r.w) + 'px';
    el.style.height = Math.round(r.h) + 'px';
  }

  function setHidden(win, hidden) {
    win.el.classList.toggle('layout-hidden', hidden);
  }

  function relayoutNow() {
    const ws = workspace();
    const open = windows.filter((w) => w.el.classList.contains('open'));
    window.__winRects = {};

    // Развёрнутое окно — одно на весь экран, остальные скрыты.
    if (maxWin && maxWin.el.classList.contains('open') && maxWin.maximized) {
      for (const w of open) {
        setHidden(w, w !== maxWin);
        w.el.classList.remove('opening');
      }
      setHidden(maxWin, false);
      const r = { x: 0, y: Math.round(topIs ? topIs() : 0), w: window.innerWidth, h: Math.max(160, window.innerHeight - Math.round(topIs ? topIs() : 0)) };
      applyRect(maxWin, r);
      return;
    }

    for (const w of open) setHidden(w, false);
    const minimized = order.filter((w) => open.includes(w) && w.state.minimized);
    const normal = order.filter((w) => open.includes(w) && !w.state.minimized);
    let area = { ...ws };

    // Свёрнутые окна — компактная полоса внизу рабочей области.
    if (minimized.length) {
      const rowH = 50;
      const rowY = area.y + area.h - rowH;
      const n = minimized.length;
      const cw = (area.w - gap * (n - 1)) / n;
      minimized.forEach((w, i) => {
        applyRect(w, { x: area.x + i * (cw + gap), y: rowY, w: Math.max(120, cw), h: rowH }, i * 8);
      });
      area = { x: area.x, y: area.y, w: area.w, h: Math.max(120, area.h - rowH - gap) };
    }

    if (!normal.length) return;

    // Колоночная упаковка по желаемым размерам: большие окна занимают свои
    // колонки слева, компактные утилиты (судейство/телеметрия) — общую
    // колонку справа. Свободное место остаётся вьюпорту, а не растягивается.
    const BIG = 100000;
    // Порядок колонок/окон следует order: его меняет перетаскивание заголовка.
    const big = normal.filter((w) => (w.weight || w.defaultSize.w * w.defaultSize.h) >= BIG);
    const small = normal.filter((w) => (w.weight || w.defaultSize.w * w.defaultSize.h) < BIG);
    const cols = big.map((w) => ({ wins: [w], w: Math.min(w.defaultSize.w, area.w) }));
    if (small.length) {
      cols.push({ wins: small, w: Math.min(Math.max(...small.map((w) => w.defaultSize.w)), area.w), small: true });
    }
    const nGaps = Math.max(0, cols.length - 1);
    let totalW = cols.reduce((sum, c) => sum + c.w, 0) + gap * nGaps;
    if (totalW > area.w) {
      const avail = area.w - gap * nGaps;
      for (const c of cols) c.w = Math.max(120, c.w * (avail / totalW));
      totalW = cols.reduce((sum, c) => sum + c.w, 0) + gap * nGaps;
    }
    // Раскладываем колонки: большие — слева, колонка утилит прижимается вправо,
    // если между ней и большими окнами остаётся свободное место.
    const freeX = area.w - totalW;
    let cx = area.x;
    for (const c of cols) {
      // Если все колонки уже помещаются, утилиты прижимаем к правому краю:
      // центр вьюпорта остаётся свободным для сцены.
      if (c.small && freeX > 1) cx = area.x + area.w - c.w;
      const winsC = c.wins;
      const availH = area.h - gap * Math.max(0, winsC.length - 1);
      const wantH = winsC.reduce((sum, w) => sum + w.defaultSize.h, 0);
      const k = wantH > availH ? availH / wantH : 1;
      let y = area.y;
      for (const w of winsC) {
        const h = Math.max(110, Math.min(area.h, w.defaultSize.h * k));
        applyRect(w, { x: cx + gap / 2, y: y + (winsC.length > 1 ? 0 : 0), w: Math.max(140, c.w), h }, 0);
        y += h + gap;
      }
      cx += c.w + gap;
    }
  }

  function relayout() {
    // Синхронно: раскладка должна применяться и в фоновой вкладке, где
    // requestAnimationFrame не вызывается.
    relayoutNow();
  }

  function maximize(win) {
    if (!win || !win.maximizable) return;
    if (maxWin && maxWin !== win && maxWin.maximized) {
      maxWin.maximized = false;
      maxWin.el.classList.remove('maximized');
      maxWin._syncMaxBtn && maxWin._syncMaxBtn();
      maxWin.onResize && maxWin.onResize(window.innerWidth, window.innerHeight);
    }
    maxWin = win;
    win.maximized = true;
    win.el.classList.add('maximized');
    win._syncMaxBtn && win._syncMaxBtn();
    relayoutNow();
    win.onResize && win.onResize(window.innerWidth, window.innerHeight);
  }

  function restore(win) {
    if (!win) return;
    win.maximized = false;
    win.el.classList.remove('maximized');
    win._syncMaxBtn && win._syncMaxBtn();
    if (maxWin === win) maxWin = null;
    for (const w of windows) setHidden(w, false);
    relayoutNow();
    win.onResize && win.onResize(window.innerWidth, window.innerHeight);
  }

  function anyMaximizedExcept(win) {
    if (maxWin && maxWin !== win && maxWin.maximized && maxWin.el.classList.contains('open')) {
      restore(maxWin);
      return true;
    }
    return false;
  }

  // ── Перестановка окон перетаскиванием заголовка ──
  function bindDrag(win) {
    const header = win.header;
    let drag = null;
    header.addEventListener('pointerdown', (e) => {
      if (e.target.closest('.win-controls')) return;
      if (win.pinned || win.state.minimized || win.maximized) return;
      drag = { x: e.clientX, y: e.clientY, sx: e.clientX, sy: e.clientY, moved: false, id: e.pointerId };
      try { header.setPointerCapture(e.pointerId); } catch { /* ignore */ }
    });
    header.addEventListener('pointermove', (e) => {
      if (!drag || e.pointerId !== drag.id) return;
      if (!drag.moved && Math.hypot(e.clientX - drag.sx, e.clientY - drag.sy) > 6) {
        drag.moved = true;
        win.el.classList.add('dragging-tile');
        const g = ensureRoot();
        g.textContent = win.titleText || win.el.querySelector('.win-header h4')?.textContent || 'окно';
        g.hidden = false;
      }
      if (drag.moved) {
        const g = ensureRoot();
        g.style.left = Math.max(6, e.clientX + 12) + 'px';
        g.style.top = Math.max(6, e.clientY + 12) + 'px';
      }
    });
    const finish = (e) => {
      if (!drag || e.pointerId !== drag.id) return;
      const d = drag; drag = null;
      win.el.classList.remove('dragging-tile');
      const g = ensureRoot(); g.hidden = true;
      if (!d.moved) return;
      const under = document.elementFromPoint(e.clientX, e.clientY);
      const targetEl = under && under.closest ? under.closest('.win') : null;
      const target = targetEl ? windows.find((w) => w.el === targetEl) : null;
      if (!target || target === win || !order.includes(target)) return;
      const tr = target.el.getBoundingClientRect();
      const horizontal = tr.width > tr.height * 0.9;
      const after = horizontal ? e.clientX > tr.left + tr.width / 2 : e.clientY > tr.top + tr.height / 2;
      const from = order.indexOf(win);
      order.splice(from, 1);
      let to = order.indexOf(target);
      if (after) to += 1;
      order.splice(to, 0, win);
      relayout();
    };
    header.addEventListener('pointerup', finish);
    header.addEventListener('pointercancel', finish);
  }

  function register(win) {
    windows.push(win);
    order.push(win);
    win._layout = api;
    if (win.el.parentNode !== document.body) document.body.appendChild(win.el);
    bindDrag(win);
    return win;
  }

  function bring(win) {
    const i = order.indexOf(win);
    if (i >= 0) { order.splice(i, 1); order.push(win); }
  }

  const api = {
    register, relayout, maximize, restore, anyMaximizedExcept, bring,
    maxWin: () => maxWin,
    workspace,
  };

  window.addEventListener('resize', () => relayout());
  // Шрифты/тулбар могли измениться после старта — пересчитать границы.
  window.addEventListener('load', () => relayout());
  return api;
}
