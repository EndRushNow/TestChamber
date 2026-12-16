// Панель телеметрии (правый нижний угол вьюпорта, как судейство): два
// скроллящихся графика — движение (скорость м/с, поворот °/с) и датчики.
// Сэмплы копятся в tick() с прореживанием до ~30 Гц, рисуются на канвасах
// с ×2 запасом чёткости. Каналы нормированы каждый к своей шкале: точные
// значения — в легенде.
// Н32-4: каналы датчиков строятся ДИНАМИЧЕСКИ по mounts.devices робота —
// как refreshDevices платы: штатные линия×3/сонар/бампер плюс ВСЕ датчики,
// добавленные в редакторе робота (линия/сонар/бампер сверх штатных, цвет
// R/G/B, свет, гироскоп). Состав пересобирается при изменении списка
// устройств; история существующих каналов сохраняется, выбор — в LS
// roboarena3d.teleChannels (id каналов стабильны: l0..l2/sonar/bump и
// line3/sonar1/bump1/color0_r/... — старые сохранённые выборы живут).
// Показ панели — кнопка-глаз в тулбаре (settings.js, LS roboarena3d.telemetry);
// при скрытой панели сэмплирование и отрисовка отключаются.
// Н31-7: шестерёнка в заголовке открывает выбор каналов; сэмплирование идёт
// по всем каналам всегда — история не теряется при выключении.
import { t } from './i18n.js';
import { hideAnimated, showAnimated } from './anim.js';

const N = 180;          // точек истории (~6 с при 30 Гц)
const SAMPLE_MS = 33;   // прореживание сэмплирования
const SONAR_MAX = 400;  // шкала сонара, см (HC-SR04)
const R2D = 180 / Math.PI;
const LS_CH = 'roboarena3d.teleChannels';

// Цвета каналов — одни и те же в легенде и на графиках. Палитра TESTCHAMBER:
// неоновый зелёный ведущий, бирюза и янтарь для различимости каналов.
const C = {
  speed: '#9ddd89', yaw: '#5eead4',
  line: ['#e8c34a', '#7bd88f', '#ff6b81'],
  sonar: '#4dd4ac', bump: '#ff4d4d',
  rgb: { r: '#ff6b6b', g: '#6bdc8f', b: '#6ba8ff' },
};
// Добавленные датчики раскрашиваются циклом по этой палитре
const EXTRA = ['#c084fc', '#f97316', '#60a5fa', '#f472b6', '#a3e635', '#e8c34a', '#5eead4', '#ff6b81', '#4dd4ac', '#9ddd89'];

function ring() { return new Array(N).fill(null); }

const fmtInt = (v) => (v === null ? '—' : String(Math.round(v)));
const fmtBool = (v) => (v === null ? '—' : (v ? 'ДА' : 'нет'));

export function createTelemetry({ app }) {
  const box = document.getElementById('telemetry');
  const cvMove = document.getElementById('tele-move');
  const cvSens = document.getElementById('tele-sens');
  const ctxMove = cvMove.getContext('2d');
  const ctxSens = cvSens.getContext('2d');
  const lg1 = document.getElementById('tele-lg1');
  const lg2 = document.getElementById('tele-lg2');
  const cfgBtn = document.getElementById('tele-cfg');

  // ── Определение каналов ──
  // def: { id, group:'move'|'sens', labelKey, labelSuffix, color, scale,
  //        zeroMid, min (для автомасштаба движения), fmt, bool, read(r,s) }
  function motionDefs() {
    return [
      {
        id: 'speed', group: 'move', labelKey: 'tele.speed', color: C.speed,
        zeroMid: true, min: 0.4, fmt: (v) => (v === null ? '—' : v.toFixed(2)),
        read: (r) => Math.hypot(r.body.velocity.x, r.body.velocity.z),
      },
      {
        id: 'yaw', group: 'move', labelKey: 'tele.yaw', color: C.yaw,
        zeroMid: true, min: 60, fmt: (v) => (v === null ? '—' : v.toFixed(0)),
        read: (r) => r.body.angularVelocity.y * R2D,
      },
    ];
  }

  // Н32-4: перечисление устройств ТО ЖЕ, что refreshDevices платы: счётчики
  // по типу, первые line×3/sonar/bumper — штатные (readLine/readSonarCm/
  // bumperPressed), остальные — per-device методы датчиков.
  function sensorDefs() {
    const r = app.robot;
    const devs = (r && r.mounts && Array.isArray(r.mounts.devices)) ? r.mounts.devices : [];
    const out = [];
    const cnt = {};
    let extra = 0;
    const num = (k) => (cnt[k] = (cnt[k] || 0) + 1) - 1; // 0-based индекс внутри типа
    for (const d of devs) {
      const k = num(d.type);
      if (d.type === 'line') {
        const core = k < 3;
        out.push({
          id: core ? 'l' + k : 'line' + k, group: 'sens',
          labelKey: core ? 'tele.l' + k : 'tele.t.line', labelSuffix: core ? '' : ' ' + (k + 1),
          color: core ? C.line[k] : EXTRA[extra++ % EXTRA.length],
          scale: 1023, fmt: fmtInt,
          read: core ? ((r2, s) => s.readLine(k)) : ((r2, s) => s.readLineDevice(d)),
        });
      } else if (d.type === 'sonar') {
        const core = k === 0;
        out.push({
          id: core ? 'sonar' : 'sonar' + k, group: 'sens',
          labelKey: core ? 'tele.sonar' : 'tele.t.sonar', labelSuffix: core ? '' : ' ' + (k + 1),
          color: core ? C.sonar : EXTRA[extra++ % EXTRA.length],
          scale: SONAR_MAX, fmt: (v) => (v === null ? '—' : (v === 0 ? '∞' : v.toFixed(0))),
          read: core ? ((r2, s) => s.readSonarCm()) : ((r2, s) => s.readSonarDevice(d)),
        });
      } else if (d.type === 'bumper') {
        const core = k === 0;
        out.push({
          id: core ? 'bump' : 'bump' + k, group: 'sens',
          labelKey: core ? 'tele.bump' : 'tele.t.bumper', labelSuffix: core ? '' : ' ' + (k + 1),
          color: core ? C.bump : EXTRA[extra++ % EXTRA.length],
          scale: 1, fmt: fmtBool, bool: true,
          read: core ? ((r2, s) => s.bumperPressed()) : ((r2, s) => s.bumperDevice(d)),
        });
      } else if (d.type === 'color') {
        // датчик цвета — три канала R/G/B (0..1023), свои цвета в легенде
        for (const comp of ['r', 'g', 'b']) {
          out.push({
            id: 'color' + k + '_' + comp, group: 'sens',
            labelKey: 'tele.t.color', labelSuffix: ' ' + (k + 1) + ' ' + comp.toUpperCase(),
            color: C.rgb[comp], scale: 1023, fmt: fmtInt,
            read: (r2, s) => { const c = s.readColorDevice(d); return c ? c[comp] : null; },
          });
        }
      } else if (d.type === 'light') {
        out.push({
          id: 'light' + k, group: 'sens',
          labelKey: 'tele.t.light', labelSuffix: ' ' + (k + 1),
          color: EXTRA[extra++ % EXTRA.length], scale: 1023, fmt: fmtInt,
          read: (r2, s) => s.readLightDevice(d),
        });
      } else if (d.type === 'gyro') {
        // гироскоп: как analogRead платы — 512 + (°/с)×4, кламп 0..1023
        out.push({
          id: 'gyro' + k, group: 'sens',
          labelKey: 'tele.t.gyro', labelSuffix: ' ' + (k + 1),
          color: EXTRA[extra++ % EXTRA.length], scale: 1023, fmt: fmtInt,
          read: (r2) => Math.max(0, Math.min(1023, 512 + r2.body.angularVelocity.y * R2D * 4)),
        });
      }
      // servo — исполнительное устройство, не датчик: канала нет
    }
    return out;
  }

  // ── Состояние каналов: определения + история + выбор ──
  let chans = [];
  let sig = null;
  const saved = (() => {
    try {
      const o = JSON.parse(localStorage.getItem(LS_CH) || 'null');
      return (o && typeof o === 'object') ? o : {};
    } catch { return {}; }
  })();
  function saveChannels() {
    const o = {};
    for (const c of chans) o[c.id] = c.on;
    try { localStorage.setItem(LS_CH, JSON.stringify(o)); } catch { /* пусто */ }
  }

  // ── Легенды и поповер выбора ──
  function legend(el, list) {
    el.innerHTML = '';
    for (const c of list) {
      const s = document.createElement('span');
      const i = document.createElement('i');
      i.style.background = c.color;
      const lbl = document.createElement('span');
      // вложенный data-i18n: смена языка переводит тип, суффикс (« 4», « 1 R»)
      // остаётся — i18n.apply трогает только сам span с ключом
      const key = document.createElement('span');
      key.dataset.i18n = c.labelKey;
      key.textContent = t(c.labelKey);
      lbl.appendChild(key);
      if (c.labelSuffix) lbl.appendChild(document.createTextNode(c.labelSuffix));
      const b = document.createElement('b');
      b.style.color = c.color;
      b.textContent = '—';
      c.b = b;
      c.row = s;
      s.append(i, lbl, b);
      el.appendChild(s);
    }
  }

  // Simple draggable helper for popovers (inline to avoid circular imports)
  function makeDraggable(el, handle) {
    if (!el || !handle) return;
    let dragging = false;
    let startX = 0, startY = 0, origX = 0, origY = 0;

    handle.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      if (e.target.closest('.pop-x, button, input, select, label')) return;
      dragging = true;
      const rect = el.getBoundingClientRect();
      startX = e.clientX;
      startY = e.clientY;
      origX = rect.left;
      origY = rect.top;
      handle.style.cursor = 'grabbing';
      el.style.transition = 'none';
      el.style.zIndex = 1000;
      try { handle.setPointerCapture(e.pointerId); } catch { }
      e.preventDefault();
    });

    const onMove = (e) => {
      if (!dragging) return;
      const dx = e.clientX - startX;
      const dy = e.clientY - startY;
      const newX = Math.max(0, Math.min(origX + dx, window.innerWidth - el.offsetWidth));
      const newY = Math.max(0, Math.min(origY + dy, window.innerHeight - el.offsetHeight));
      el.style.left = newX + 'px';
      el.style.top = newY + 'px';
      el.style.right = 'auto';
      el.style.bottom = 'auto';
    };

    const onUp = () => {
      if (!dragging) return;
      dragging = false;
      handle.style.cursor = 'move';
      el.style.transition = '';
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  }

  const pop = document.createElement('div');
  pop.id = 'tele-chpop';
  pop.style.display = 'none';
  // Поповер — в body, а не внутри окна: у .win есть overflow:hidden и
  // contain:paint, иначе он обрезается за пределами окна (и уходит за экран,
  // когда окно у самого верха). Позицию считаем в координатах вьюпорта.
  document.body.appendChild(pop);
  function renderPop() {
    pop.innerHTML =
      `<div class="pop-header" style="display:flex;align-items:center;justify-content:space-between;padding:4px 8px 8px;margin:-8px -11px 8px;border-bottom:1px solid var(--line);cursor:move;user-select:none;border-radius:11px 11px 0 0;background:rgba(0,0,0,.12);">
        <h6 style="margin:0;font-size:10px;text-transform:uppercase;letter-spacing:.6px;color:var(--muted);font-family:var(--mono);font-weight:700;"><span data-i18n="tele.channels">Каналы</span></h6>
        <button class="pop-x" data-i18n-tt="tt.close" style="width:22px;height:22px;padding:0;line-height:1;font-size:12px;color:var(--muted);background:transparent;border:none;cursor:pointer;border-radius:6px;display:flex;align-items:center;justify-content:center;"><svg width="15" height="15"><use href="#i-close"/></svg></button>
      </div>` +
      chans.map((c) =>
        `<label class="chk"><input type="checkbox" data-ch="${c.id}"${c.on ? ' checked' : ''}>` +
        `<i style="background:${c.color}"></i><span>${t(c.labelKey)}${c.labelSuffix || ''}</span></label>`).join('');
    // Make draggable after render
    makeDraggable(pop, pop.querySelector('.pop-header'));
    // Close button handler
    const closeBtn = pop.querySelector('.pop-x');
    if (closeBtn) {
      closeBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        setPop(false);
      });
    }
  }

  // Какие группы видны: график целиком прячется, когда в группе не осталось
  // ни одного включённого канала.
  function applyChannels() {
    for (const c of chans) c.row.style.display = c.on ? '' : 'none';
    const moveOn = chans.some((c) => c.group === 'move' && c.on);
    const sensOn = chans.some((c) => c.group === 'sens' && c.on);
    cvMove.style.display = moveOn ? 'block' : 'none';
    lg1.style.display = moveOn ? '' : 'none';
    cvSens.style.display = sensOn ? 'block' : 'none';
    lg2.style.display = sensOn ? '' : 'none';
  }

  // Пересборка состава каналов. Сигнатура — последовательность типов устройств
  // (id каналов выводятся из неё же): считается дёшево каждый такт, полные
  // определения строятся только при изменении. История существующих каналов
  // переносится, новые включены по умолчанию, выбор старых — из LS.
  function devicesSig() {
    const r = app.robot;
    const devs = (r && r.mounts && Array.isArray(r.mounts.devices)) ? r.mounts.devices : [];
    return devs.map((d) => d.type).join(',');
  }
  function rebuild() {
    const s = devicesSig();
    if (s === sig) return;
    sig = s;
    const defs = motionDefs().concat(sensorDefs());
    const old = new Map(chans.map((c) => [c.id, c]));
    chans = defs.map((d) => {
      const prev = old.get(d.id);
      const on = typeof saved[d.id] === 'boolean' ? saved[d.id]
        : (prev ? prev.on : true);
      return { ...d, on, hist: prev ? prev.hist : ring(), b: null, row: null };
    });
    legend(lg1, chans.filter((c) => c.group === 'move'));
    legend(lg2, chans.filter((c) => c.group === 'sens'));
    renderPop();
    applyChannels();
  }
  rebuild();

  // ── Попover выбора каналов ──
  // Позиционируем в координатах вьюпорта: под гаечкой, а если места нет —
  // над ней; всегда в границах окна браузера.
  function positionPop() {
    if (pop.style.display === 'none') return;
    const vw = window.innerWidth, vh = window.innerHeight;
    const gap = 8, margin = 8;
    const pw = pop.offsetWidth, ph = pop.offsetHeight;
    if (!pw || !ph) return;
    const br = cfgBtn.getBoundingClientRect();
    let x = br.right - pw;          // правый краем по гаечке
    let y = br.bottom + gap;        // сначала под гаечкой
    if (y + ph > vh - margin) y = br.top - ph - gap; // иначе над ней
    x = Math.max(margin, Math.min(x, vw - pw - margin));
    y = Math.max(margin, Math.min(y, vh - ph - margin));
    pop.style.left = `${Math.round(x)}px`;
    pop.style.top = `${Math.round(y)}px`;
  }

  function setPop(open) {
    if (open) {
      showAnimated(pop);
      positionPop();
    } else hideAnimated(pop);
    cfgBtn.classList.toggle('active', open);
  }
  cfgBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    setPop(pop.style.display === 'none');
  });
  pop.addEventListener('change', (e) => {
    const id = e.target.dataset.ch;
    if (!id) return;
    const c = chans.find((x) => x.id === id);
    if (!c) return;
    c.on = e.target.checked;
    saved[id] = c.on;
    applyChannels();
    saveChannels();
    draw(); // мгновенный отклик, не дожидаясь следующего сэмпла
  });
  // закрытие: клик мимо поповера / Esc / сворачивание-закрытие окна
  document.addEventListener('pointerdown', (e) => {
    if (pop.style.display !== 'none' && !pop.contains(e.target) && !cfgBtn.contains(e.target)) setPop(false);
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && pop.style.display !== 'none') setPop(false);
  });
  // при ресайзе окна браузера поповер должен пересидить рядом с гаечкой
  window.addEventListener('resize', positionPop);
  // если окно сворачивают/закрывают/разворачивают на весь экран — поповер не ждём
  new MutationObserver(() => {
    if (!box.classList.contains('open') || box.classList.contains('minimized') ||
        box.classList.contains('closing') || box.classList.contains('maximized')) {
      if (pop.style.display !== 'none') setPop(false);
    }
  }).observe(box, { attributes: true, attributeFilter: ['class'] });

  function visible() { return box.style.display !== 'none'; }

  // ── Сэмплирование: очередное значение каждого канала ──
  function sample() {
    const r = app.robot, s = app.sensors;
    if (!r || !r.body) return;
    for (const c of chans) {
      let v = null;
      try {
        v = c.read(r, s);
        if (v === undefined) v = null;
        if (c.bool && v !== null) v = v ? 1 : 0;
      } catch { /* нет датчика/сцены — пропуск */ }
      c.hist.push(v); c.hist.shift();
    }
  }

  // Пик видимого окна канала (игнорируя пропуски) — для автомасштаба.
  function peak(arr, min) {
    let m = min;
    for (const v of arr) if (v !== null && v !== undefined && Math.abs(v) > m) m = Math.abs(v);
    return m * 1.15;
  }

  // Ломаная канала: null = пропуск (нет данных), ведётся непрерывной линией
  // по соседним точкам, пропуск просто не рисуется.
  function stroke(ctx, w, h, arr, scale, color, zeroMid) {
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.2;
    ctx.lineJoin = 'round';
    ctx.beginPath();
    let started = false;
    for (let i = 0; i < N; i++) {
      const v = arr[i];
      if (v === null || v === undefined) { started = false; continue; }
      const x = (i / (N - 1)) * w;
      const y = zeroMid
        ? h / 2 - (v / scale) * (h / 2 - 3)
        : h - 3 - (Math.max(0, v) / scale) * (h - 6);
      if (!started) { ctx.moveTo(x, y); started = true; }
      else ctx.lineTo(x, y);
    }
    ctx.stroke();
  }

  function grid(ctx, w, h) {
    ctx.clearRect(0, 0, w, h);
    ctx.strokeStyle = 'rgba(127,127,127,.22)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (const k of [0.25, 0.5, 0.75]) {
      ctx.moveTo(0, h * k); ctx.lineTo(w, h * k);
    }
    ctx.stroke();
  }

  function draw() {
    const w = 216, h = 56; // логический размер (бэкинг ×2, ctx.scale)
    // ── Движение: автомасштаб по видимому окну (только выбранные каналы) ──
    const move = chans.filter((c) => c.group === 'move' && c.on);
    if (move.length) {
      ctxMove.setTransform(2, 0, 0, 2, 0, 0);
      grid(ctxMove, w, h);
      for (const c of move) stroke(ctxMove, w, h, c.hist, peak(c.hist, c.min), c.color, true);
    }
    // ── Датчики: фиксированные шкалы (каждый канал к своей) ──
    const sens = chans.filter((c) => c.group === 'sens' && c.on);
    if (sens.length) {
      ctxSens.setTransform(2, 0, 0, 2, 0, 0);
      grid(ctxSens, w, h);
      for (const c of sens) stroke(ctxSens, w, h, c.hist, c.scale, c.color, false);
    }
  }

  // Легенда: по последнему НЕпустому значению канала (панель живёт и до старта)
  function lastVal(arr) {
    for (let i = N - 1; i >= 0; i--) if (arr[i] !== null && arr[i] !== undefined) return arr[i];
    return null;
  }
  function updateLegend() {
    for (const c of chans) c.b.textContent = c.fmt(lastVal(c.hist));
  }

  // ── Такт из главного цикла: прореженное сэмплирование + отрисовка ──
  let acc = 0;
  function tick(dt) {
    if (!visible()) {
      // панель скрыли кнопкой-глазом — поповер выбора не должен «воскресать»
      if (pop.style.display !== 'none') setPop(false);
      return;
    }
    rebuild(); // Н32-4: состав датчиков мог измениться в редакторе робота
    acc += dt * 1000;
    let sampled = false;
    while (acc >= SAMPLE_MS) { acc -= SAMPLE_MS; sample(); sampled = true; }
    if (sampled) updateLegend();
    draw();
  }

  return { tick };
}