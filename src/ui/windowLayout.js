// Окна: свободное перемещение за заголовком и изменение размеров за ручками.
// Позицию и размер окна запоминаем (win._userRect) и пере-зажимаем в рабочую
// область (ниже тулбара, внутри экрана) при ресайзе окна браузера.
// Максимизация/восстановление работают как раньше; при открытии окно ставится
// поверх остальных (z-index), но ниже слоя поповеров (z-index 80).
// Размер/позицию можно отключить для конкретного окна через options.resizable.

const reduced = () =>
  window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

export function createWindowLayout({ gap = 10, margin = 10, topIs = null } = {}) {
  const windows = [];
  const order = [];
  let maxWin = null;

  function workspace() {
    const top = topIs ? topIs() : 0;
    const x = margin;
    const y = Math.round(top + margin);
    return { x, y, w: Math.max(240, window.innerWidth - margin * 2), h: Math.max(180, window.innerHeight - y - margin) };
  }

  function winMin(w) { return w.minSize || { w: 200, h: 150 }; }
  function winMax(w) { return w.maxSize || { w: window.innerWidth, h: window.innerHeight }; }

  // Зажать прямоугольник в рабочую область и в пределах min/max размера.
  function clampRect(r, ws, min, max) {
    const w = Math.max(min.w, Math.min(r.w, max.w, ws.w));
    const h = Math.max(min.h, Math.min(r.h, max.h, ws.h));
    const x = Math.max(ws.x, Math.min(r.x, ws.x + ws.w - w));
    const y = Math.max(ws.y, Math.min(r.y, ws.y + ws.h - h));
    return { x, y, w, h };
  }

  // Окна с avoidOverlap не должны перекрывать видимые окна: сдвигаем их
  // на свободное место (с зазором), иначе — по оси минимального перекрытия.
  function pushOutOf(win, r, other, ws) {
    const gap = 8;
    const o = other._layoutRect || rectOf(other);
    const tries = [
      { x: o.x + o.w + gap, y: r.y, w: r.w, h: r.h },
      { x: o.x - r.w - gap, y: r.y, w: r.w, h: r.h },
      { x: r.x, y: o.y + o.h + gap, w: r.w, h: r.h },
      { x: r.x, y: o.y - r.h - gap, w: r.w, h: r.h },
    ];
    let best = null;
    for (const c of tries) {
      const cc = clampRect(c, ws, winMin(win), winMax(win));
      const blocked = windows.some((o2) => o2 !== win && isVisible(o2) &&
        rectsOverlap(cc, o2._layoutRect || rectOf(o2)));
      if (blocked) continue;
      const dist = Math.abs(cc.x - r.x) + Math.abs(cc.y - r.y);
      if (!best || dist < best.dist) best = { x: cc.x, y: cc.y, dist };
    }
    if (best) return { x: best.x, y: best.y, w: r.w, h: r.h };
    const ovW = Math.min(r.x + r.w, o.x + o.w) - Math.max(r.x, o.x);
    const ovH = Math.min(r.y + r.h, o.y + o.h) - Math.max(r.y, o.y);
    let dx = 0, dy = 0;
    if (ovW <= ovH) dx = (r.x < o.x ? o.x - r.w - gap : o.x + o.w + gap) - r.x;
    else dy = (r.y < o.y ? o.y - r.h - gap : o.y + o.h + gap) - r.y;
    return clampRect({ x: r.x + dx, y: r.y + dy, w: r.w, h: r.h }, ws, winMin(win), winMax(win));
  }

  function clearAgainst(win, r0, ws) {
    let r = { ...r0 };
    for (let i = 0; i < 16; i++) {
      const hit = windows.find((o) => o !== win && isVisible(o) &&
        rectsOverlap(r, o._layoutRect || rectOf(o)));
      if (!hit) break;
      const next = pushOutOf(win, r, hit, ws);
      if (next.x === r.x && next.y === r.y && next.w === r.w && next.h === r.h) break;
      r = next;
    }
    return r;
  }

  function applyAvoid(win) {
    if (!win || !win.avoidOverlap) return;
    if (!isVisible(win) || win.state.minimized || win.maximized) return;
    const ws = workspace();
    const r0 = win._layoutRect || rectOf(win);
    const r = clearAgainst(win, r0, ws);
    if (r.x !== r0.x || r.y !== r0.y || r.w !== r0.w || r.h !== r0.h) {
      win._userRect = { ...r };
      applyRect(win, r);
    }
  }

  function refreshAvoidance() {
    // Итеративно: сначала двинем flagged-окна, затем — остальные, которые
    // мешают им, и повторяем, пока не перестанут меняться позиции.
    for (let iter = 0; iter < 24; iter++) {
      let changed = false;
      for (const w of windows) applyAvoid(w);
      let moved = false;
      for (const w of windows) {
        if (!w.avoidOverlap || !isVisible(w) || w.state.minimized || w.maximized) continue;
        const rw = w._layoutRect || rectOf(w);
        for (const o of windows) {
          if (o === w || !isVisible(o) || o.avoidOverlap || o.pinned) continue;
          if (o.state.minimized || o.maximized) continue;
          const ro = o._layoutRect || rectOf(o);
          if (!rectsOverlap(rw, ro)) continue;
          const r2 = clearAgainst(o, ro, workspace());
          if (r2.x === ro.x && r2.y === ro.y && r2.w === ro.w && r2.h === ro.h) continue;
          o._userRect = { ...r2 };
          applyRect(o, r2);
          moved = true;
          break;
        }
        if (moved) break;
      }
      if (!moved) break;
    }
  }

  function rectOf(win) {
    if (win._layoutRect) return { ...win._layoutRect };
    const b = win.el.getBoundingClientRect();
    return { x: b.left, y: b.top, w: b.width, h: b.height };
  }

  function rectsOverlap(a, b) {
    return !(
      a.x + a.w <= b.x || b.x + b.w <= a.x ||
      a.y + a.h <= b.y || b.y + b.h <= a.y
    );
  }

  function isVisible(win) {
    return !!(win && win.el.classList.contains('open') &&
      !win.el.classList.contains('layout-hidden') &&
      !(maxWin && maxWin !== win && maxWin.maximized));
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

  // Высота шапки — на которую сжимается свёрнутое окно.
  function headerHeight(win) {
    const h = win.header && win.header.offsetHeight;
    if (Number.isFinite(h) && h > 0) return h;
    // В заглушках/тестах offsetHeight может быть недоступен.
    const r = win.header && win.header.getBoundingClientRect && win.header.getBoundingClientRect();
    if (r && Number.isFinite(r.height) && r.height > 0 && win.header && win.header.tagName) return r.height;
    return 50;
  }

  function relayoutNow() {
    const ws = workspace();
    window.__winRects = {};

    // Развёрнутое окно — одна на весь экран, остальные скрыты.
    if (maxWin && maxWin.el.classList.contains('open') && maxWin.maximized) {
      for (const w of windows) setHidden(w, w !== maxWin);
      setHidden(maxWin, false);
      const r = { x: 0, y: Math.round(topIs ? topIs() : 0), w: window.innerWidth, h: Math.max(160, window.innerHeight - Math.round(topIs ? topIs() : 0)) };
      applyRect(maxWin, r);
      window.__winRects[maxWin.id] = r;
      return;
    }

    for (const w of windows) setHidden(w, false);
    const minimized = order.filter((w) => w.el.classList.contains('open') && w.state.minimized && w !== maxWin);
    const normal = order.filter((w) => w.el.classList.contains('open') && !w.state.minimized && w !== maxWin);

    // Помним полный прямоугольник развёрнутого окна: при сворачивании оно
    // схлопывается в шапку на тех же left/top, а при разворачивании
    // возвращается именно в этот прямоугольник.
    for (const w of order) {
      if (!w.el.classList.contains('open') || w === maxWin || w.state.minimized) continue;
      const full = w._userRect || w._layoutRect;
      if (full) w._preMinRect = { ...full };
    }

    // Свёрнутые окна остаются на своих координатах: .win-body скрыт (CSS),
    // окно сжимается до высоты шапки, ширина и left/top сохраняются.
    for (const w of minimized) {
      const full = w._userRect || w._preMinRect || w._layoutRect;
      if (!full) continue;
      const hh = headerHeight(w);
      const r = clampRect(
        { x: full.x, y: full.y, w: full.w, h: hh },
        ws,
        { w: winMin(w).w, h: 0 },
        { w: Math.max(winMin(w).w, full.w), h: hh }
      );
      // Для разворачивания нужен исходный полный прямоугольник.
      w._userRect = { ...full };
      applyRect(w, r);
      window.__winRects[w.id] = r;
    }

    if (normal.length) {
      for (const w of normal) {
        if (w._userRect) {
          // Позицию/размер задал пользователь — оставляем, лишь пере-зажимая.
          const r = clampRect(w._userRect, ws, winMin(w), winMax(w));
          applyRect(w, r);
          window.__winRects[w.id] = r;
          continue;
        }
        const dw = (w.defaultSize && w.defaultSize.w) || 420;
        const dh = (w.defaultSize && w.defaultSize.h) || 400;
        const base = w.defaultPos
          ? { x: w.defaultPos.x, y: w.defaultPos.y, w: dw, h: dh }
          : { x: ws.x + (ws.w - dw) / 2, y: ws.y + (ws.h - dh) / 2, w: dw, h: dh };
        const r = clampRect(base, ws, winMin(w), winMax(w));
        applyRect(w, r);
        window.__winRects[w.id] = r;
      }
    }

    // Окна с avoidOverlap не должны перекрывать видимые окна.
    refreshAvoidance();
  }

  function relayout() {
    // Синхронно: применяется и в фоновой вкладке, где rAF не вызывается.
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
    // Запоминаем прямоугольник до развёртывания — для восстановления.
    win._preMaxRect = rectOf(win);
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
    // Возвращаем сохранённый (до максимизации) прямоугольник.
    if (win._preMaxRect) win._userRect = { ...win._preMaxRect };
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

  function bring(win) {
    const i = order.indexOf(win);
    if (i >= 0) { order.splice(i, 1); order.push(win); }
  }

  // Направление для ручки resize: lf/tf — тянут левый/верхний край.
  function resolveDir(h) {
    const c = h.classList;
    const left = c.contains('win-resize-w') || c.contains('win-resize-nw') || c.contains('win-resize-sw');
    const top = c.contains('win-resize-n') || c.contains('win-resize-ne') || c.contains('win-resize-nw');
    return { lf: left, tf: top };
  }

  // ── Свободное перетаскивание за заголовком (пиксельное) ──
  function bindDrag(win) {
    const header = win.header;
    let drag = null;
    header.addEventListener('pointerdown', (e) => {
      if (e.target.closest('.win-controls')) return;
      if (win.pinned || win.state.minimized || win.maximized) return;
      const r = rectOf(win);
      drag = {
        id: e.pointerId, startX: e.clientX, startY: e.clientY,
        ox: r.x, oy: r.y, ow: r.w, oh: r.h, moved: false,
      };
      win.focus();
      win.header.classList.add('dragging');
      win.el.classList.add('dragging');
      try { header.setPointerCapture(e.pointerId); } catch { /* ignore */ }
      e.preventDefault();
    });
    header.addEventListener('pointermove', (e) => {
      if (!drag || e.pointerId !== drag.id) return;
      const nx = e.clientX - drag.startX;
      const ny = e.clientY - drag.startY;
      if (!drag.moved && Math.hypot(nx, ny) > 3) drag.moved = true;
      if (!drag.moved) return;
      const ws = workspace();
      const r = clampRect({ x: drag.ox + nx, y: drag.oy + ny, w: drag.ow, h: drag.oh }, ws, winMin(win), winMax(win));
      win._userRect = { ...r };
      win._preMinRect = { ...r };
      applyRect(win, r);
      refreshAvoidance();
    });
    const end = (e) => {
      if (!drag || e.pointerId !== drag.id) return;
      drag = null;
      win.header.classList.remove('dragging');
      win.el.classList.remove('dragging');
    };
    header.addEventListener('pointerup', end);
    header.addEventListener('pointercancel', end);
  }

  // ── Изменение размера за ручками ──
  function bindResize(win) {
    if (win.resizable === false) return;
    const handles = win.el.querySelectorAll(
      '.win-resize, .win-resize-n, .win-resize-s, .win-resize-e, .win-resize-w, .win-resize-ne, .win-resize-nw, .win-resize-se, .win-resize-sw'
    );
    for (const h of handles) {
      const dir = resolveDir(h);
      let drag = null;
      h.addEventListener('pointerdown', (e) => {
        if (win.state.minimized || win.maximized || win.pinned) return;
        const r = rectOf(win);
        drag = {
          id: e.pointerId, startX: e.clientX, startY: e.clientY,
          ox: r.x, oy: r.y, ow: r.w, oh: r.h, dir,
        };
        win.focus();
        win.el.classList.add('resizing');
        try { h.setPointerCapture(e.pointerId); } catch { /* ignore */ }
        e.preventDefault();
      });
      h.addEventListener('pointermove', (e) => {
        if (!drag || e.pointerId !== drag.id) return;
        const ws = workspace();
        const dx = e.clientX - drag.startX;
        const dy = e.clientY - drag.startY;
        const lf = drag.dir.lf, tf = drag.dir.tf;
        const w = Math.max(winMin(win).w, Math.min(drag.ow + (lf ? -dx : dx), winMax(win).w));
        const h = Math.max(winMin(win).h, Math.min(drag.oh + (tf ? -dy : dy), winMax(win).h));
        const x = lf ? drag.ox + dx : drag.ox;
        const y = tf ? drag.oy + dy : drag.oy;
        const r = clampRect({ x, y, w, h }, ws, winMin(win), winMax(win));
        win._userRect = { ...r };
        win._preMinRect = { ...r };
        applyRect(win, r);
        if (win.onResize) win.onResize(r.w, r.h);
        refreshAvoidance();
      });
      const end = (e) => {
        if (!drag || e.pointerId !== drag.id) return;
        drag = null;
        win.el.classList.remove('resizing');
      };
      h.addEventListener('pointerup', end);
      h.addEventListener('pointercancel', end);
    }
  }

  function register(win) {
    windows.push(win);
    order.push(win);
    win._layout = api;
    if (win.el.parentNode !== document.body) document.body.appendChild(win.el);
    bindDrag(win);
    bindResize(win);
    return win;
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