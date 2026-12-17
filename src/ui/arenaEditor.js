// Редактор арены — прямо в 3D-вьюпорте. Панель — только плашки:
// ➕ Объект · 🖌 Рисовать · 💾 Сохранить (+ 📏 Поле у песочницы и
// 🚩 Маршрут у Линии/Лабиринта) — просьба «плашки только по добавлению,
// рисованию и сохранению». Каждая плашка открывает выпадающее меню.
// Клик по объекту открывает ОТДЕЛЬНОЕ окно редактирования: размеры, цвет,
// XYZ относительно центра арены и повороты числами (просьбы 5, 9, 10).
// Двойной клик по выбранному объекту — стрелки ↔ кольца (просьба 12).
// Горячие клавиши: G — режим, Q/E — поворот, Del — удалить, Ctrl+S —
// сохранить, Esc — снять выбор (просьба 13).
// Кисть рисует по полу И по объектам; на объектах — по ячейке грани
// (атлас), размер кисти постоянный в мм на любой грани (просьба 1).
// Препятствия и краска сохраняются в localStorage по имени арены.
import * as THREE from 'three';
import { saveRoute, clearRoute, loadRoute, loadArenaSize, saveArenaSize, ARENA_SIZE_LIMITS, brushFromHit, remapBoxAtlasUV, makeWedgeGeometry, loadLights, saveLights, clearLights, LIGHT_LIMITS, loadArenaColors, saveArenaColors, clearArenaColors, ARENA_COLOR_DEFAULTS, hexCss } from '../world/arenas.js';
import { TransformGizmo } from './gizmo.js';
import { hideAnimated, showAnimated } from './anim.js';
import { isoBox, isoCyl, isoCone, isoBall, isoWedge } from './icons.js';
import { startGhostDrag, ghostAteClick } from './ghost.js';

const D2R = Math.PI / 180;
const R2D = 180 / Math.PI;

const PROP_TYPES = {
  crate:  { label: 'Ящик',       shape: 'box',  sx: 0.10, sz: 0.10, h: 0.10, color: 0xb08948, wall: false },
  block:  { label: 'Блок',       shape: 'box',  sx: 0.20, sz: 0.20, h: 0.10, color: 0x8a8f98, wall: false },
  wall:   { label: 'Стена 40×5', shape: 'box',  sx: 0.40, sz: 0.05, h: 0.10, color: 0x6b7383, wall: true },
  wallv:  { label: 'Стена 5×40', shape: 'box',  sx: 0.05, sz: 0.40, h: 0.10, color: 0x6b7383, wall: true },
  wall80: { label: 'Стена 80×5', shape: 'box',  sx: 0.80, sz: 0.05, h: 0.10, color: 0x6b7383, wall: true },
  curb:   { label: 'Бордюр',     shape: 'box',  sx: 0.30, sz: 0.03, h: 0.02, color: 0xb8bec9, wall: false },
  wedge:  { label: 'Рампа',      shape: 'wedge', sx: 0.30, sz: 0.15, h: 0.08, color: 0x7d8494, wall: false },
  ramp10: { label: 'Планка 10°', shape: 'box',  sx: 0.40, sz: 0.20, h: 0.07, color: 0x7d8494, wall: false, rotZ: 10 * Math.PI / 180 },
  plat:   { label: 'Платформа',  shape: 'box',  sx: 0.40, sz: 0.20, h: 0.08, color: 0x9aa2b1, wall: false },
  barrel: { label: 'Бочонок',    shape: 'cyl',  r: 0.05, hgt: 0.12, color: 0xa4693a, wall: false },
  cone:   { label: 'Конус',      shape: 'cone', r: 0.04, hgt: 0.12, color: 0xd95f2b, wall: false },
  ball:   { label: 'Шар',        shape: 'ball', r: 0.06, color: 0xc9564c, wall: false },
};

// Ключ штампа лампы: отдельный от препятствий тип (в PROP_TYPES его нет).
const LIGHT_STAMP_KEY = 'lamp';

// 3D-пиктограммы для чипов выбора объектов
const CHIP_ICON = {
  crate: isoBox, block: isoBox, wall: isoBox, wallv: isoBox, wall80: isoBox,
  curb: isoBox, wedge: isoWedge, ramp10: isoWedge, plat: isoBox,
  barrel: isoCyl, cone: isoCone, ball: isoBall,
};

const SHAPE_NAME = { box: 'Блок', cyl: 'Цилиндр', cone: 'Конус', ball: 'Шар', wedge: 'Рампа' };
// У каждого типа объекта — своя узнаваемая картинка (не общий значок).
const _svgInner = (svg) => svg.replace(/^<svg[^>]*>/, '').replace(/<\/svg>$/, '');
const _svgWrap = (inner) => `<svg viewBox="0 0 40 34" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">${inner}</svg>`;
const _svgExtra = (svg, extra) => svg.replace('</svg>', extra + '</svg>');
function typeIcon(key, color) {
  const dark = 'rgba(0,0,0,.38)';
  const light = 'rgba(255,255,255,.5)';
  switch (key) {
    case 'crate':
      return _svgExtra(isoBox(color),
        `<path d="M11 11 L29 6 M11 17 L29 11 M11 23 L29 17" fill="none" stroke="${dark}" stroke-width="1.1"/>
         <path d="M12 12 L26 27 M28 12 L14 27" fill="none" stroke="${dark}" stroke-width="1.1"/>`);
    case 'block':
      return _svgExtra(isoBox(color),
        `<ellipse cx="20" cy="10" rx="3.2" ry="1.6" fill="${light}"/>
         <path d="M9 17 L17 21 M23 21 L31 17" stroke="${dark}" stroke-width="1.1"/>`);
    case 'wall':
      return _svgExtra(isoBox(color),
        `<path d="M8 14 L20 20 M20 20 L33 13 M8 19 L20 25 M20 25 L33 18 M14 23 L14 28 M26 20 L26 25" fill="none" stroke="${dark}" stroke-width="1.1"/>`);
    case 'wallv':
      return _svgWrap(`<g transform="rotate(14 20 17)">${_svgInner(isoBox(color))}</g>
        <path d="M13 8 L13 28 M20 4 L20 32 M27 8 L27 28" fill="none" stroke="${dark}" stroke-width="1"/>`);
    case 'wall80':
      return _svgWrap(`<g transform="translate(0 7) scale(1 .62)">${_svgInner(isoBox(color))}</g>
        <path d="M6 20 L20 27 L34 20" fill="none" stroke="${dark}" stroke-width="1.2" stroke-dasharray="3 2"/>`);
    case 'curb':
      return _svgWrap(`<g transform="translate(0 11) scale(1 .42)">${_svgInner(isoBox(color))}</g>
        <path d="M10 28 L30 28" stroke="${light}" stroke-width="1.4" stroke-linecap="round"/>`);
    case 'wedge':
      return isoWedge(color);
    case 'ramp10':
      return _svgExtra(isoWedge(color),
        `<path d="M9 28 A11 11 0 0 1 15 17" fill="none" stroke="${light}" stroke-width="1.3"/>
         <path d="M12 14 L15 17 L11 19" fill="none" stroke="${light}" stroke-width="1.2"/>`);
    case 'plat':
      return _svgWrap(`<g transform="translate(0 8) scale(1 .55)">${_svgInner(isoBox(color))}</g>
        <path d="M12 9 L28 17 M28 9 L12 17" stroke="${light}" stroke-width="1" opacity=".65"/>`);
    case 'barrel':
      return _svgExtra(isoCyl(color),
        `<path d="M7 14 A13 4.5 0 0 0 33 14 M7 21 A13 4.5 0 0 0 33 21" fill="none" stroke="${dark}" stroke-width="1.1"/>`);
    case 'cone':
      return _svgExtra(isoCone(color),
        `<path d="M15 12 L25 12 M16 18 L24 18" stroke="${dark}" stroke-width="1.2" stroke-linecap="round"/>`);
    case 'ball':
      return _svgExtra(isoBall(color),
        `<path d="M9 20 Q20 26 31 20" fill="none" stroke="${dark}" stroke-width="1.2" opacity=".7"/>`);
    default:
      return isoBox(color);
  }
}


// Иконка лампы для чипа палитры (штамп/перетаскивание — как у объектов)
const LAMP_ICON = `<svg viewBox="0 0 40 34" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
  <path d="M20 4 L20 15" stroke="#8b96a5" stroke-width="2" stroke-linecap="round"/>
  <path d="M9 15 L31 15 L27 21 L13 21 Z" fill="#2a2a2a" stroke="#8b96a5" stroke-width="1" stroke-linejoin="round"/>
  <circle cx="20" cy="24.5" r="4" fill="#fff2d0"/>
  <circle cx="20" cy="24.5" r="7.5" fill="none" stroke="#fff2d0" stroke-opacity=".45" stroke-width="1.2"/>
</svg>`;

// ── 3D-миниатюры чипов «Объекты» ──
// makePropThumbnails() рисует каждый тип в офскрин-рендерере 96×96
// (изометрия + свет), заменяет плоские SVG-иконки на PNG и после генерации
// обязательно вызывает renderer.dispose(). Если WebGL недоступен — оставляет
// плоские иконки-фолбэк.
const THUMB_SIZE = 96;
const LAMP_THUMB = { label: 'Лампа', shape: 'lamp', color: 0xfff2d0 };

function disposeThumbObject(obj) {
  obj.traverse((o) => {
    if (o.geometry) o.geometry.dispose();
    if (o.material) {
      const ms = Array.isArray(o.material) ? o.material : [o.material];
      ms.forEach((m) => m.dispose());
    }
  });
}

function buildThumbObject(t) {
  if (t.shape === 'lamp') {
    const g = new THREE.Group();
    const pole = new THREE.Mesh(
      new THREE.CylinderGeometry(0.03, 0.045, 0.5, 12),
      new THREE.MeshStandardMaterial({ color: 0x3a3a3a, roughness: 0.6, metalness: 0.2 })
    );
    pole.position.y = 0.25;
    const shade = new THREE.Mesh(
      new THREE.SphereGeometry(0.13, 20, 14, 0, Math.PI * 2, 0, Math.PI / 2),
      new THREE.MeshStandardMaterial({ color: 0x2a2a2a, roughness: 0.4, metalness: 0.4, side: THREE.DoubleSide })
    );
    shade.rotation.x = Math.PI;
    shade.position.y = 0.5;
    const bulb = new THREE.Mesh(
      new THREE.SphereGeometry(0.06, 16, 12),
      new THREE.MeshBasicMaterial({ color: 0xfff2d0 })
    );
    bulb.position.y = 0.44;
    g.add(pole, shade, bulb);
    return g;
  }
  let geo;
  if (t.shape === 'ball') geo = new THREE.SphereGeometry(t.r, 24, 16);
  else if (t.shape === 'cyl') geo = new THREE.CylinderGeometry(t.r, t.r, t.hgt, 24);
  else if (t.shape === 'cone') geo = new THREE.CylinderGeometry(0, t.r, t.hgt, 24);
  else if (t.shape === 'wedge') geo = makeWedgeGeometry(t.sx, t.h, t.sz);
  else geo = new THREE.BoxGeometry(t.sx, t.h, t.sz);
  const mat = new THREE.MeshStandardMaterial({ color: t.color, roughness: 0.55, metalness: 0.08 });
  return new THREE.Mesh(geo, mat);
}

// root — контейнер с .type-chip (по умолчанию #ap-addpop). Возвращает true,
// если хотя бы один чип обновлён. Рендерер создаётся один раз на все чипы и
// гарантированно dispose-ится в finally.
export function makePropThumbnails(root) {
  const host = root || document.getElementById('ap-addpop');
  if (!host) return false;
  const chips = Array.from(host.querySelectorAll('.type-chip'));
  if (!chips.length) return false;
  const pending = [];
  for (const chip of chips) {
    if (chip.dataset.thumbDone === '1') continue;
    const tk = chip.dataset.t;
    const t = tk === LIGHT_STAMP_KEY ? LAMP_THUMB : (PROP_TYPES[tk] || null);
    if (!t) continue;
    pending.push({ chip, tk, t });
  }
  if (!pending.length) return false;

  const canvas = document.createElement('canvas');
  canvas.width = THUMB_SIZE;
  canvas.height = THUMB_SIZE;
  let renderer = null;
  try {
    renderer = new THREE.WebGLRenderer({
      canvas, antialias: true, alpha: true, preserveDrawingBuffer: true,
    });
    renderer.setPixelRatio(1);
    renderer.setSize(THUMB_SIZE, THUMB_SIZE, false);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.05;

    const scene = new THREE.Scene();
    // без scene.background — прозрачный чип, фон даёт карточка
    const camera = new THREE.OrthographicCamera(-1.3, 1.3, 1.3, -1.3, 0.1, 20);
    const dir = new THREE.Vector3(1, 1.15, 1).normalize();
    camera.position.copy(dir).multiplyScalar(6);
    camera.lookAt(0, 0, 0);
    camera.updateProjectionMatrix();

    scene.add(new THREE.HemisphereLight(0xffffff, 0x4a5058, 1.5));
    const key = new THREE.DirectionalLight(0xfff2df, 2.4);
    key.position.set(3, 5, 2);
    scene.add(key);
    const fill = new THREE.DirectionalLight(0xa9c6ff, 1.1);
    fill.position.set(-3, 1, -3);
    scene.add(fill);
    const rim = new THREE.DirectionalLight(0xffffff, 0.6);
    rim.position.set(0, -2, 4);
    scene.add(rim);

    for (const { chip, t } of pending) {
      const obj = buildThumbObject(t);
      obj.updateMatrixWorld(true);
      const box = new THREE.Box3().setFromObject(obj);
      const size = box.getSize(new THREE.Vector3());
      const maxDim = Math.max(size.x, size.y, size.z) || 1;
      obj.scale.setScalar(1.15 / maxDim);
      obj.updateMatrixWorld(true);
      box.setFromObject(obj);
      const c2 = box.getCenter(new THREE.Vector3());
      obj.position.x -= c2.x;
      obj.position.z -= c2.z;
      obj.position.y -= c2.y; // центр габарита в центре чипа
      obj.updateMatrixWorld(true);
      scene.add(obj);
      renderer.render(scene, camera);
      const url = canvas.toDataURL('image/png');
      const holder = chip.querySelector('.chip-thumb');
      if (holder) {
        const img = document.createElement('img');
        img.src = url;
        img.alt = t.label;
        img.className = 'chip-thumb-img';
        holder.replaceChildren(img);
      }
      scene.remove(obj);
      disposeThumbObject(obj);
      chip.dataset.thumbDone = '1';
    }
    return true;
  } catch (err) {
    // WebGL/контекст недоступен — плоские SVG-иконки остаются фолбэком.
    // Чипы, где PNG уже успел сгенерироваться, не трогаем.
    for (const { chip, tk, t } of pending) {
      const holder = chip.querySelector('.chip-thumb');
      if (holder && !holder.querySelector('img')) {
        const html = tk === LIGHT_STAMP_KEY
          ? LAMP_ICON
          : typeIcon(tk, '#' + (t.color >>> 0).toString(16).padStart(6, '0'));
        holder.innerHTML = html;
      }
      chip.dataset.thumbDone = '1';
    }
    return false;
  } finally {
    if (renderer) {
      renderer.dispose();
      if (renderer.forceContextLoss) { try { renderer.forceContextLoss(); } catch { /* ignore */ } }
    }
  }
}

// «Круглые» формы: габарит по полу — радиус, а не sx/sz
const isRound = (s) => s === 'ball' || s === 'cyl' || s === 'cone';

// Старый формат сохранений (2D-редактор): {type:'crate', x, z} → параметры типа
function legacyToProp(p) {
  const t = PROP_TYPES[p.type] || PROP_TYPES.crate;
  return { shape: t.shape, x: p.x, z: p.z, sx: t.sx, sz: t.sz, h: t.h, r: t.r || 0.05, hgt: t.hgt || 0.1, color: t.color, wall: !!t.wall, pinned: true };
}

export function createArenaEditor({ app }) {
  const propsKey = (name) => 'roboarena3d.props.' + name;
  const paintKey = (name) => 'roboarena3d.paint.' + name;
  // Н29-2a: единый контурный значок внутри текстовой кнопки (стиль тулбара)
  const bi = (id) => `<svg class="bi"><use href="#i-${id}"/></svg>`;

  // ── Панель уже создана в HTML (win-arena), используем существующие элементы ──
  const pane = document.getElementById('viewport-pane');
  const panel = document.getElementById('arena-panel');
  const content = document.getElementById('ap-content');
  const tabsBody = document.getElementById('ap-tabs-body');

  // ── Выпадающие меню плашек (поверх панели, к вьюпорту) ──
  const addPop = document.createElement('div');
  addPop.id = 'ap-addpop';
  addPop.className = 'pop';
  addPop.style.display = 'none';
  addPop.innerHTML = `
    <div class="ap-sec">Добавить объект</div>
    <div class="chip-grid" style="grid-template-columns:repeat(3,1fr)">
      ${Object.entries(PROP_TYPES).map(([k, t]) =>
        `<button class="chip type-chip" data-t="${k}" title="${t.label}"><span class="chip-thumb"></span><span>${t.label}</span></button>`).join('')}
    </div>
    <div class="ap-sec" style="margin-top:8px">Источник света</div>
    <div class="chip-grid" style="grid-template-columns:1fr">
      <button class="chip type-chip" data-t="lamp" title="Лампа: клик — штамп (много штук), перетаскивание — поставить одну"><span class="chip-thumb"></span><span>Лампа</span></button>
    </div>
  `;
  tabsBody.appendChild(addPop);
  makePropThumbnails(addPop);

  const paintPop = document.createElement('div');
  paintPop.id = 'ap-paintpop';
  paintPop.className = 'pop';
  paintPop.style.display = 'none';
  paintPop.innerHTML = `
    <div class="ap-sec">Рисование</div>
    <label class="ap-lbl">Инструмент
      <select id="ap-tool" style="flex:1">
        <option value="brush">Кисть (пол и объекты)</option>
        <option value="rect">Прямоугольник</option>
        <option value="circle">Круг</option>
        <option value="line">Линия</option>
        <option value="fill">Заливка (грань)</option>
        <option value="eraser">Ластик</option>
        <option value="image">Картинка</option>
      </select>
    </label>
    <label class="ap-lbl">Кисть
      <input type="color" id="ap-color" value="#222222">
      <input type="range" id="ap-size" min="5" max="200" value="30" title="Толщина линии / радиус, мм">
      <span class="ap-val" id="ap-size-val">30 мм</span>
    </label>
    <label class="ap-lbl"><input type="checkbox" id="ap-fill" checked> заливка фигур</label>
    <!-- Н15-7: кнопка картинки во всю ширину, как в окне «Поле» (ap-col) -->
    <div class="ap-row ap-col">
      <button id="ap-img">${bi('image')} Картинка…</button>
      <input type="file" id="ap-file" accept="image/*" style="display:none">
    </div>
  `;
  tabsBody.appendChild(paintPop);

  const savePop = document.createElement('div');
  savePop.id = 'ap-savepop';
  savePop.className = 'pop';
  savePop.style.display = 'none';
  savePop.innerHTML = `
    <div class="ap-sec">Сохранение</div>
    <div class="ap-row"><button id="ap-saveall" class="primary">${bi('save')} Сохранить всё</button></div>
    <div class="ap-sec">Файл</div>
    <!-- Н15-7: экспорт/импорт во всю ширину, как в окне «Поле» (ap-col) -->
    <div class="ap-row ap-col">
      <button id="ap-export">${bi('download')} Экспорт</button>
      <button id="ap-import">${bi('upload')} Импорт</button>
    </div>
    <input type="file" id="ap-json" accept=".json,application/json" style="display:none">
  `;
  tabsBody.appendChild(savePop);

  const fieldPop = document.createElement('div');
  fieldPop.id = 'ap-fieldpop';
  fieldPop.className = 'pop';
  fieldPop.style.display = 'none';
  // Н10-1: окно «Поле» есть на КАЖДОЙ арене; Н29-3: размер поля тоже на любой
  // арене; Н29-4: фон пола/бортов/заднего плана; очистка краски/объектов везде
  fieldPop.innerHTML = `
    <div class="ap-sec">Поле</div>
    <!-- Н15-8: два поля в две колонки, каждое под своей подписью — раньше
         inputs стояли в одну flex-строку с общей подписью и переносились
         на разные уровни -->
    <div id="ap-fieldsize">
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:6px;margin:6px 0">
        <label class="ap-lbl" style="display:block;margin:0">Ширина, м
          <input type="number" id="ap-fw" min="2" max="8" step="0.5" style="width:100%;margin-top:3px">
        </label>
        <label class="ap-lbl" style="display:block;margin:0">Глубина, м
          <input type="number" id="ap-fd" min="2" max="8" step="0.5" style="width:100%;margin-top:3px">
        </label>
      </div>
      <div class="ap-row"><button id="ap-fapply" class="primary"><svg><use href="#i-check"/></svg> Применить</button></div>
    </div>
    <div class="ap-sec">Фон и цвета</div>
    <div class="num-row"><span class="lb">Платформа (пол)</span><input type="color" id="ap-cfloor" title="Цвет пола арены"></div>
    <div class="num-row"><span class="lb">Стены (борта)</span><input type="color" id="ap-cwall" title="Цвет бортов по периметру"></div>
    <div class="num-row"><span class="lb">Задний план</span><input type="color" id="ap-cbg" title="Цвет фона сцены и тумана"></div>
    <div class="ap-row"><button id="ap-creset" title="Вернуть цвета по умолчанию">${bi('reset')} Сбросить цвета</button></div>
    <div class="ap-sec">Трение (поверхности)</div>
    <div class="ap-row"><button id="ap-surf-reset" title="Сбросить карту трения на стандарт (0.4) и обновить узоры на полу">${bi('reset')} Сброс трения</button></div>
    <div class="ap-hint">Лёд, песок, ковёр и резина имеют свои процедурные узоры на полу. Сброс убирает все зоны трения.</div>
    <div class="ap-sec">Общее освещение</div>
    <label class="ap-lbl">Яркость
      <input type="range" id="ap-gen-bright" min="0" max="4" step="0.05" value="2.2" title="Общая яркость освещения">
      <span class="ap-val" id="ap-gen-bright-val">2.2</span>
    </label>
    <label class="ap-lbl">Цвет
      <input type="color" id="ap-gen-color" value="#fff2e0" title="Цвет общего освещения">
      <span class="ap-hint" style="margin:0">тёплый / холодный оттенок сцены</span>
    </label>
    <div class="ap-sec">Очистка</div>
    <!-- Н12-5: кнопки очистки закреплены стопкой (ap-col) — раньше две
         подписи не влезали в строку 240px и переносились, а «Точно?» (57px)
         собирала их в одну: кнопки прыгали. Полная ширина у каждой — размер
         не зависит от надписи вовсе. -->
    <div class="ap-row ap-col">
      <button id="ap-clearpaint" title="Стереть краску пола и всех объектов">${bi('reset')} Стереть краску</button>
      <button id="ap-clearprops" title="Удалить все объекты арены">${bi('trash')} Убрать объекты</button>
    </div>
  `;
  tabsBody.appendChild(fieldPop);

  const routePop = document.createElement('div');
  routePop.id = 'ap-routepop';
  routePop.className = 'pop';
  routePop.style.display = 'none';
  routePop.innerHTML = `
    <div class="ap-sec">Маршрут и правила</div>
    <div class="ap-row">
      <button id="ap-rrst">${bi('reset')} Сброс маршрута</button>
    </div>
    <div class="ap-row">
      <button id="ap-rcpadd" title="Включить: клик по полю ставит новый чекпоинт">${bi('plus')} Чекпоинт</button>
      <button id="ap-rcpdel" title="Убрать последний чекпоинт">${bi('minus')} Чекпоинт</button>
    </div>
    <label class="ap-lbl">Лимит времени, с <input type="number" id="ap-rtime" min="0" max="600" style="width:64px"></label>
    <label class="ap-lbl"><span id="ap-rmaxlbl" style="min-width:110px">Макс. сходов</span> <input type="number" id="ap-rmax" min="0" max="50" style="width:64px"></label>
    <label class="ap-lbl" id="ap-rcps-row"><input type="checkbox" id="ap-rcps" checked> требовать все чекпоинты</label>
    <div class="ap-row"><button id="ap-rfin">${bi('flag')} Отдельный финиш: нет</button></div>
    <div class="ap-row"><button id="ap-rsave" class="primary">${bi('save')} Сохранить правила</button></div>
  `;
  tabsBody.appendChild(routePop);

  // ── Н29-2b: источники света ──
  const lightPop = document.createElement('div');
  lightPop.id = 'ap-lightpop';
  lightPop.className = 'pop';
  lightPop.style.display = 'none';
  lightPop.innerHTML = `
    <div class="ap-sec">Источники света</div>
    <div class="ap-row"><button id="ap-ladd" class="primary" title="Добавить лампу. Клик по лампе на поле (или по строке списка) — окно её настроек; лампу можно тащить, Shift — высота">${bi('plus')} Источник</button></div>
    <div class="ap-row"><button id="ap-lplace" title="Включить: клик по полю ставит новый источник света">${bi('bulb')} Установить на поле</button></div>
    <div id="ap-llist"></div>
  `;
  tabsBody.appendChild(lightPop);

  // ── Н32-1: окно редактирования лампы (клик по лампе при открытой вкладке «Свет») ──
  const lightWin = document.createElement('div');
  lightWin.id = 'arena-light-edit';
  lightWin.className = 'eedit';
  lightWin.style.display = 'none';
  lightWin.innerHTML = `
    <h5 id="lw-title">Лампа</h5>
    <div class="num-row"><span class="lb">X, мм</span><input type="number" id="lw-x" step="5" title="X, мм"></div>
    <div class="num-row"><span class="lb">Y, мм</span><input type="number" id="lw-y" step="5" title="Высота лампы, мм"></div>
    <div class="num-row"><span class="lb">Z, мм</span><input type="number" id="lw-z" step="5" title="Z, мм"></div>
    <div class="num-row"><span class="lb">Цвет света</span><input type="color" id="lw-color" title="Цвет света"></div>
    <label class="ap-lbl">Яркость
      <input type="range" id="lw-int" min="${LIGHT_LIMITS.minI}" max="${LIGHT_LIMITS.maxI}" step="0.5" title="Яркость лампы">
      <span class="ap-val" id="lw-intval"></span>
    </label>
    <label class="ap-lbl">Радиус, мм
      <input type="range" id="lw-dist" min="${LIGHT_LIMITS.minDist * 1000}" max="${LIGHT_LIMITS.maxDist * 1000}" step="100" title="Как далеко свет достаёт, мм">
      <span class="ap-val" id="lw-distval"></span>
    </label>
    <div class="ap-row"><button id="lw-del" title="Удалить лампу (Del). Лампу можно тащить прямо по полю, Shift — высота">${bi('trash')} Удалить лампу</button></div>
  `;
  tabsBody.appendChild(lightWin);

  // ── Поверхности: редактор трения ──
  const surfacePop = document.createElement('div');
  surfacePop.id = 'ap-surfacepop';
  surfacePop.className = 'pop';
  surfacePop.style.display = 'none';
  surfacePop.innerHTML = `
    <div class="ap-sec">Поверхности (трение)</div>
    <label class="ap-lbl">Инструмент
      <select id="ap-surf-tool" style="flex:1">
        <option value="brush">Кисть</option>
        <option value="rect">Прямоугольник</option>
        <option value="circle">Круг</option>
        <option value="line">Линия</option>
        <option value="eraser">Ластик (стандарт)</option>
      </select>
    </label>
    <div class="ap-sec">Материал</div>
    <div class="ap-row">
      <button class="surf-tool" data-tool="ice" title="Лёд (трение ~0.05)"><svg><use href="#i-snowflake"/></svg> Лёд</button>
      <button class="surf-tool" data-tool="default" title="Стандарт (трение 0.4)"><svg><use href="#i-minus"/></svg> Стандарт</button>
      <button class="surf-tool" data-tool="sand" title="Песок (трение ~0.6)"><svg><use href="#i-sand"/></svg> Песок</button>
      <button class="surf-tool" data-tool="carpet" title="Ковёр (трение ~0.9)"><svg><use href="#i-carpet"/></svg> Ковёр</button>
      <button class="surf-tool" data-tool="rubber" title="Резина (трение ~1.2)"><svg><use href="#i-rubber"/></svg> Резина</button>
    </div>
    <label class="ap-lbl">Размер кисти
      <input type="range" id="ap-surf-size" min="50" max="1000" step="50" value="200" title="Радиус кисти в мм">
      <span class="ap-val" id="ap-surf-sizeval">200 мм</span>
    </label>
    <div class="ap-row"><button id="ap-surf-clear" title="Сбросить всю карту трения на значение по умолчанию">${bi('trash')} Сбросить</button></div>
    <div class="ap-hint">Те же инструменты, что и в рисовании: кисть, прямоугольник, круг, линия, ластик. Материал выбирается кнопками выше.</div>
  `;
  tabsBody.appendChild(surfacePop);

  // ── Отдельное окно редактирования выбранного объекта ──
  const editWin = document.createElement('div');
  editWin.id = 'arena-edit';
  editWin.className = 'eedit';
  editWin.style.display = 'none';
  editWin.innerHTML = `
    <h5 id="ae-title">Объект</h5>
    <div id="ae-body"></div>
    <div class="ap-row" id="ae-group-row" style="display:none">
      <button id="ae-group" title="Скрепить выделенные (Shift+клик) объекты: дальше выделяются и двигаются как один">${bi('link')} Объединить</button>
      <button id="ae-ungroup" title="Развязать постоянную группу">${bi('unlink')} Разгруппировать</button>
    </div>
    <div class="ap-row">
      <button id="ae-dup" title="Дублировать объект (Ctrl+D)">${bi('copy')} Копия</button>
      <button id="ae-del" title="Удалить выбранный объект (Del)">${bi('trash')} Удалить</button>
    </div>
  `;
  tabsBody.appendChild(editWin);

  // ── Н31-1: окно редактирования маркера маршрута (клик по маркеру в «Правке») ──
  // Координаты живут только здесь: у старта ещё поворот, у чекпоинта — радиус.
  const routeWin = document.createElement('div');
  routeWin.id = 'arena-route-edit';
  routeWin.className = 'eedit';
  routeWin.style.display = 'none';
  routeWin.innerHTML = `
    <h5 id="rw-title">Маркер</h5>
    <div class="num-row"><span class="lb">X, мм</span><input type="number" id="rw-x" step="5" title="X, мм"></div>
    <div class="num-row"><span class="lb">Z, мм</span><input type="number" id="rw-z" step="5" title="Z, мм"></div>
    <div class="num-row rot-row" id="rw-rot-row" style="display:none"><span class="lb">Поворот, °</span>
      <span class="rot-cell">
        <input type="number" id="rw-rot" step="5" min="-180" max="180" title="Куда смотрит робот на старте (0 — вдоль −Z)">
        <input type="range" id="rw-rot-range" min="-180" max="180" step="5" title="Поворот старта, °">
      </span></div>
    <div class="num-row" id="rw-r-row" style="display:none"><span class="lb">Радиус, мм</span><input type="number" id="rw-r" step="20" min="50" max="1000" title="Насколько близко робот должен проехать к чекпоинту, мм"></div>
  `;
  tabsBody.appendChild(routeWin);

  const $ap = (root, id) => root.querySelector('#' + id);
  const el = {
    title: $ap(panel, 'ap-title'), count: $ap(content, 'ap-count'),
    add: $ap(panel, 'ap-add'), paint: $ap(panel, 'ap-paint'), save: $ap(panel, 'ap-save'),
    field: $ap(panel, 'ap-field'), route: $ap(panel, 'ap-route'),
    light: $ap(panel, 'ap-light'), surface: $ap(panel, 'ap-surface'),
    texfile: $ap(content, 'ap-texfile'),
    genBright: $ap(fieldPop, 'ap-gen-bright'), genBrightVal: $ap(fieldPop, 'ap-gen-bright-val'),
    genColor: $ap(fieldPop, 'ap-gen-color'),
    tool: $ap(paintPop, 'ap-tool'), color: $ap(paintPop, 'ap-color'),
    size: $ap(paintPop, 'ap-size'), sizeVal: $ap(paintPop, 'ap-size-val'), fill: $ap(paintPop, 'ap-fill'),
    img: $ap(paintPop, 'ap-img'), file: $ap(paintPop, 'ap-file'),
    saveall: $ap(savePop, 'ap-saveall'),
    export: $ap(savePop, 'ap-export'), import: $ap(savePop, 'ap-import'), json: $ap(savePop, 'ap-json'),
    fw: $ap(fieldPop, 'ap-fw'), fd: $ap(fieldPop, 'ap-fd'), fapply: $ap(fieldPop, 'ap-fapply'),
    fieldSize: $ap(fieldPop, 'ap-fieldsize'),
    cfloor: $ap(fieldPop, 'ap-cfloor'), cwall: $ap(fieldPop, 'ap-cwall'), cbg: $ap(fieldPop, 'ap-cbg'),
    creset: $ap(fieldPop, 'ap-creset'),
    surfReset: $ap(fieldPop, 'ap-surf-reset'),
    clearpaint: $ap(fieldPop, 'ap-clearpaint'), clearprops: $ap(fieldPop, 'ap-clearprops'),
    rrst: $ap(routePop, 'ap-rrst'),
    rcpadd: $ap(routePop, 'ap-rcpadd'), rcpdel: $ap(routePop, 'ap-rcpdel'),
    rtime: $ap(routePop, 'ap-rtime'), rmax: $ap(routePop, 'ap-rmax'),
    rmaxlbl: $ap(routePop, 'ap-rmaxlbl'), rcpsRow: $ap(routePop, 'ap-rcps-row'), rcps: $ap(routePop, 'ap-rcps'),
    rfin: $ap(routePop, 'ap-rfin'), rsave: $ap(routePop, 'ap-rsave'),
    // Н31-1: окно маркера маршрута (открывается кликом по маркеру в «Правке»)
    rwTitle: $ap(routeWin, 'rw-title'), rwX: $ap(routeWin, 'rw-x'), rwZ: $ap(routeWin, 'rw-z'),
    rwRot: $ap(routeWin, 'rw-rot'), rwRotRange: $ap(routeWin, 'rw-rot-range'), rwRotRow: $ap(routeWin, 'rw-rot-row'),
    rwR: $ap(routeWin, 'rw-r'), rwRRow: $ap(routeWin, 'rw-r-row'),
    ladd: $ap(lightPop, 'ap-ladd'), lplace: $ap(lightPop, 'ap-lplace'), llist: $ap(lightPop, 'ap-llist'),
    // Н32-1: окно лампы (открывается кликом по лампе при открытой вкладке «Свет»)
    lwTitle: $ap(lightWin, 'lw-title'), lwX: $ap(lightWin, 'lw-x'), lwY: $ap(lightWin, 'lw-y'), lwZ: $ap(lightWin, 'lw-z'),
    lwColor: $ap(lightWin, 'lw-color'), lwInt: $ap(lightWin, 'lw-int'), lwIntVal: $ap(lightWin, 'lw-intval'),
    lwDist: $ap(lightWin, 'lw-dist'), lwDistVal: $ap(lightWin, 'lw-distval'), lwDel: $ap(lightWin, 'lw-del'),
    // Поверхности
    surfPop: surfacePop, surfClear: $ap(surfacePop, 'ap-surf-clear'),
    surfSize: $ap(surfacePop, 'ap-surf-size'), surfSizeVal: $ap(surfacePop, 'ap-surf-sizeval'),
    surfToolSel: $ap(surfacePop, 'ap-surf-tool'),
    surfTools: surfacePop.querySelectorAll('.surf-tool'),
    // external lighting now lives inside field panel as genBright/genColor
    aeTitle: $ap(editWin, 'ae-title'), aeBody: $ap(editWin, 'ae-body'),
    aeDel: $ap(editWin, 'ae-del'), aeDup: $ap(editWin, 'ae-dup'),
    aeGroupRow: $ap(editWin, 'ae-group-row'), aeGroup: $ap(editWin, 'ae-group'), aeUngroup: $ap(editWin, 'ae-ungroup'),
  };

  let openFlag = false;      // редактор активен
  let paintOn = false;       // режим рисования (плашка 🖌)
  let paintTool = 'brush';   // brush | rect | circle | line | eraser | image
  let shapeDrag = false;     // тянем фигуру (превью на полу или на объекте)
  let shapeStart = null;     // точка начала фигуры {x,z}
  let shapeSnap = null;      // снимок пола перед тягой фигуры
  let shapeObj = null;       // фигура на объекте: { isProp, target, mesh, B }
  let shapeObjSt = null;     // { canvas, snap } — канвас объекта и снимок для превью
  let handles = [];          // handle'и препятствий текущей арены
  let handlesArena = null;
  let selected = -1;
  const selSet = new Set();  // Н9-2: группа выделенных (включая primary=selected) — Shift+клик
  let groupSnap = null;      // снимок позиций группы на время перетаскивания
  let gzGroup = null;        // то же для перетаскивания гизмо
  let gzOverlap0 = false;     // была ли пересечение до гизмо
  let clip = null;           // Н9-3: буфер обмена { props: [desc], origin: {x,z} }
  let stampMode = null;      // Н9-4: тип-ключ штампа («ставить много до ПКМ»)
  let lastMouse = null;      // Н9-3/8: последняя точка курсора на полу
  let rmbDown = null;        // Н9-4: {x,y} нажатия ПКМ — клик без драга выходит из штампа
  let ghostMesh = null;      // Н9-8: призрачный предпросмотр под курсором
  let pasteMode = false;     // Н12-4: призрачная вставка буфера (ставим кликами до ПКМ)
  let pasteGhost = null;     // Н12-4: призрак содержимого буфера под курсором
  let dragging = false;      // тащим объект
  let dragOverlap0 = false;   // была ли пересечение до драга (для предупреждения)
  let dragKind = 'xz';       // плоскость драга под камеру: 'xz' (сверху) | 'vert' (сбоку)
  let lockElev = 0;          // ПН10-4 → Н22-7: высота захвата больше не замораживает драг (поиск опоры живой)
  let lockAxis = null;       // ПН10-4: 'x'|'z' — горизонтальная ось, запертая вертикальной плоскостью
  let lockVal = 0;           // ПН10-4: её зафиксированное значение
  let painting = false;      // красим/стираем кистью
  const hPlane = new THREE.Plane(); // плоскость перетаскивания под камеру
  let stampImg = null;       // загруженная картинка
  let objPaintDirty = false; // красили по объекту — сохранить при отпускании
  let vDrag = false;         // Shift+тащить — подъём/спуск объекта
  const vPlane = new THREE.Plane();
  // ── Н20: undo/redo расстановки (Ctrl+Z / Ctrl+Y / Ctrl+Shift+Z) ──
  // Н20-3: снапшот — { p: расстановка, a: краска }. Расстановка меняется через
  // save(), краска через savePaint()/loadFor — там и ловим диффы. Маршрут
  // (persistRoute) в откат по-прежнему не входит.
  let undoStack = [];
  let redoStack = [];
  let lastSer = null;        // сериализация расстановки на момент последнего save()/загрузки
  let lastPSer = null;       // сериализация краски; null — ещё не измеряли (лениво)
  let undoBatch = false;     // Н20-3: идёт составная операция — pushSnapshot молчит
  const UNDO_MAX = 40;       // глубина истории (~40 шагов — с запасом)
  let routeMode = false;     // правка маршрута: тащим маркеры старта/чекпоинтов
  let routeDrag = null;      // { kind: 'start'|'cp'|'exit', i }
  let routePress = null;     // Н31-1: { x, y, moved } — клик без драга открывает попап маркера
  let routeSel = null;       // Н31-1: маркер, открытый в окне редактирования { kind, i }
  // ── Н32-1/Н32-2: режимы живут, пока открыта их вкладка ИЛИ окно редактирования ──
  let lightMode = false;     // вкладка «Свет» открыта — лампы кликабельны/перетаскиваемы
  let lightSel = -1;         // индекс лампы, открытой в окне редактирования
  let lampDrag = null;       // { i, plane, lockAxis, lockVal } — тащим лампу
  let lampPress = null;      // { x, y, moved } — клик без драга открывает окно лампы
  // ── Н34: поверхности — рисование трения ──
  let surfaceMode = false;   // вкладка «Поверхности» открыта — рисование трения
  let surfaceDrag = false;   // тащим кисть по полю
  let gzDrag = false;        // тащим стрелку/кольцо гизмо
  let lastStroke = null;     // { handle|mesh, B } — конец прошлого мазка по объекту
  let lastFloor = null;      // { x, z } — конец прошлого мазка по полу
  let lastPaintH = null;     // объект, который красили последним (для фиксации tex)
  let openPop = null;        // открытое меню плашки

  const raycaster = new THREE.Raycaster();
  const floorPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  const ndc = new THREE.Vector2();
  const hitPoint = new THREE.Vector3();
  const off3 = new THREE.Vector3();

  function canvasEl() { return app.rig.renderer.domElement; }

  // ── Вкладки редактора арены (всё внутри окна, без плавающих поповеров) ──
  function placeUnderPanel() { /* панели теперь статические, внутри окна */ }
  function hidePane(p) {
    if (!p) return;
    p._hideSeq = (p._hideSeq || 0) + 1;
    p.classList.remove('closing');
    p.style.display = 'none';
  }
  function togglePop(elPop) {
    if (openPop === elPop) {
      closePop();
      if (elPop === addPop && stampMode) setStamp(null);
      return;
    }
    closePop();
    // режимы-вкладки взаимоисключающие
    if (paintOn && elPop !== paintPop) paintOn = false;
    if (stampMode && elPop !== addPop) setStamp(null);
    hidePane(editWin);
    closeRouteWin();
    closeLightWin();
    openPop = elPop;
    showAnimated(elPop);
    if (elPop === routePop) { routeMode = true; syncRulesUI(); }
    if (elPop === lightPop) lightMode = true;
    syncPlateSel();
  }
  function closePop() {
    if (openPop) {
      const wasAdd = openPop === addPop;
      const wasPaint = openPop === paintPop;
      const wasRoute = openPop === routePop;
      const wasLight = openPop === lightPop;
      const wasSurface = openPop === el.surfPop;
      hidePane(openPop); openPop = null;
      if (wasAdd) hidePane(editWin);
      if (wasPaint) paintOn = false;
      if (wasRoute) closeRouteWin();
      if (wasLight) closeLightWin();
      if (wasSurface) { surfaceMode = false; surfaceDrag = false; }
    }
    syncPlateSel();
  }
  // Открыть нужную вкладку (не закрывая её, если она уже активна).
  function ensureTab(pop) {
    if (openPop === pop) {
      if (pop.style.display === 'none') showAnimated(pop);
      return;
    }
    closePop();
    openPop = pop;
    showAnimated(pop);
    if (pop === routePop) { routeMode = true; syncRulesUI(); }
    if (pop === lightPop) lightMode = true;
    syncPlateSel();
  }
  function syncPlateSel() {
    el.add.classList.toggle('sel', openPop === addPop || !!stampMode);
    el.paint.classList.toggle('sel', paintOn || openPop === paintPop);
    el.save.classList.toggle('sel', openPop === savePop);
    el.field.classList.toggle('sel', openPop === fieldPop);
    el.route.classList.toggle('sel', openPop === routePop);
    el.light.classList.toggle('sel', openPop === lightPop);
    el.surface.classList.toggle('sel', openPop === el.surfPop);
  }

  // Кнопка ✕ только у подпанелей свойств (маркер/лампа/объект).
  function addCloseBtn(win, onClose) {
    const x = document.createElement('button');
    x.type = 'button';
    x.className = 'pop-x';
    x.innerHTML = '<svg><use href="#i-close"/></svg>';
    x.title = 'Закрыть';
    x.addEventListener('click', (ev) => { ev.stopPropagation(); onClose(); });
    win.appendChild(x);
  }
  addCloseBtn(editWin, () => setSelect(-1));
  addCloseBtn(routeWin, () => closeRouteWin());
  addCloseBtn(lightWin, () => closeLightWin());

  el.add.addEventListener('click', () => { setSelect(-1); togglePop(addPop); });
  el.paint.addEventListener('click', () => {
    paintOn = !paintOn;
    setSelect(-1);
    if (paintOn) togglePop(paintPop);
    else closePop();
    syncPlateSel();
  });
  el.save.addEventListener('click', () => { setSelect(-1); togglePop(savePop); });
  el.field.addEventListener('click', () => { setSelect(-1); initGenLightEditor(); togglePop(fieldPop); });
  el.route.addEventListener('click', () => { setSelect(-1); togglePop(routePop); });
  el.light.addEventListener('click', () => { setSelect(-1); renderLightList(); togglePop(lightPop); });
  el.surface.addEventListener('click', () => { setSelect(-1); surfaceMode = true; initSurfaceEditor(); togglePop(el.surfPop); });

  // видимость условных плашек. Н10-1: «📏 Поле» теперь на КАЖДОЙ арене —
  // внутри него очистка краски/объектов; Н29-3: размер поля тоже настраивается
  // на ЛЮБОЙ арене (трассы масштабируются под новый размер). 🚩 — арены с
  // судейским маршрутом (Н5: проверяем возможности судьи, а не имя арены).
  function syncPlates() {
    const a = app.arena;
    // Н19-5: судья есть у каждой арены (песочница — судья «Линии» с пустой
    // трассой), поэтому 🚩 Маршрут показываем везде
    const isRoute = !!a && !!a.judge;
    el.field.style.display = '';
    el.route.style.display = isRoute ? '' : 'none';
    el.light.style.display = ''; // Н29-2b: источники света доступны на любой арене
    el.surface.style.display = ''; // Поверхности доступны на любой арене
    el.fieldSize.style.display = a ? '' : 'none'; // Н29-3: размер любой арены
    if (a) {
      el.fw.value = a.sizeW; el.fd.value = a.sizeD;
    }
    syncRulesUI();
    syncColorsUI(); // Н29-4: показать текущие цвета пола/бортов/фона
  }

  // клик по чипу типа — сразу добавить объект; перетаскивание чипа на пол
  // (просьба 7) — объект появится в точке отпускания. Н9-4: повторный клик
  // по чипу включает «штамп» — ЛКМ ставит копии до ПКМ/Esc. Н9-8: при драге
  // за курсором едет 3D-призрак объекта.
  addPop.querySelectorAll('.type-chip').forEach((btn) => {
    const tk = btn.dataset.t;
    btn.addEventListener('click', () => {
      if (ghostAteClick()) return;
      setSelect(-1); // Н23-1: выбор типа — тоже кнопка меню, выделение сбрасывается
      if (stampMode === tk) { setStamp(null); return; }
      setStamp(tk);
      // Н15-3: сам объект НЕ ставим — раньше копия появлялась в центре карты.
      // Клик только включает штамп: следующий ЛКМ по полу поставит объект туда,
      // куда пользователь показывает.
    });
    btn.addEventListener('pointerdown', (e) => {
      // Н32-4: лампа — отдельный подтип (не препятствие): призрак светильника,
      // а объекта, и при отпускании ставится источник света.
      if (tk === LIGHT_STAMP_KEY) {
        startGhostDrag(e, 'Лампа', (ev) => {
          // Н15-4: «вернул карточку обратно в окно» — отпускание над канвасом
          // обязательно, иначе ставился источник там, где пользователь его не хотел
          const at = document.elementFromPoint(ev.clientX, ev.clientY);
          if (at === canvasEl()) {
            const p = floorPoint(ev);
            if (p) addLightAt(p.x, p.z, { quiet: true });
          }
          setGhost(null); // драг закончен — 3D-призрак больше не нужен
        }, (ev) => {
          if (!ghostMesh || ghostMesh.userData.tk !== tk) setGhost(tk);
          moveGhost(ev);
        });
        return;
      }
      startGhostDrag(e, PROP_TYPES[tk].label, (ev) => {
        // Н15-4: «вернул карточку обратно в окно» — отпускание над канвасом
        // обязательно, иначе ставился объект там, где пользователь его не хотел
        const at = document.elementFromPoint(ev.clientX, ev.clientY);
        if (at === canvasEl()) {
          const p = floorPoint(ev);
          if (p) addPropOfType(tk, { x: p.x, z: p.z });
        }
        setGhost(null); // драг закончен — 3D-призрак больше не нужен
      }, (ev) => {
        if (!ghostMesh || ghostMesh.userData.tk !== tk) setGhost(tk);
        moveGhost(ev);
      });
    });
  });

  // ── Н9-4: штамп-режим — «нажал на объект — ставь его много раз до ПКМ» ──
  function setStamp(tk) {
    stampMode = tk || null;
    if (tk === LIGHT_STAMP_KEY) setLightAdd(false); // штамп лампы несовместим с режимом «одна лампа»
    addPop.querySelectorAll('.type-chip').forEach((b) => b.classList.toggle('sel', b.dataset.t === stampMode));
    syncPlateSel(); // Н9-4: плашка ➕ гаснет/горит вместе с режимом сразу
    if (stampMode) {
      setPaste(false); // Н12-4: штамп и вставка-буфер не работают одновременно
      status2(stampMode === LIGHT_STAMP_KEY
        ? 'клик по полю — поставить лампу, ПКМ или Esc — закончить'
        : 'клик по полю — поставить, ПКМ или Esc — закончить');
    } else {
      // Н12-2: призрак обязан исчезнуть вместе со штампом — раньше после
      // ПКМ-выхода полупрозрачный объект оставался стоять на полу
      setGhost(null);
      status2('');
    }
  }

  // ── Н9-8: призрачный предпросмотр объекта под курсором ──
  // Призрак лампы (штамп/перетаскивание из палитры) — светильник, а не объект.
  let lampGhostTexture = null;
  function getLampGhostTexture() {
    if (lampGhostTexture) return lampGhostTexture;
    const c = document.createElement('canvas');
    c.width = c.height = 64;
    const ctx = c.getContext('2d');
    const g = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
    g.addColorStop(0, 'rgba(255,242,208,1)');
    g.addColorStop(0.28, 'rgba(255,242,208,.55)');
    g.addColorStop(1, 'rgba(255,242,208,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 64, 64);
    lampGhostTexture = new THREE.CanvasTexture(c);
    return lampGhostTexture;
  }
  function setLightGhost() {
    const g = new THREE.Group();
    const pole = new THREE.Mesh(
      new THREE.CylinderGeometry(0.012, 0.012, 0.5, 8),
      new THREE.MeshStandardMaterial({ color: 0x3a3a3a, roughness: 0.7, metalness: 0.2 })
    );
    pole.position.y = -0.25;
    g.add(pole);
    const shade = new THREE.Mesh(
      new THREE.SphereGeometry(0.09, 16, 12, 0, Math.PI * 2, 0, Math.PI / 2),
      new THREE.MeshBasicMaterial({ color: 0xfff2d0, transparent: true, opacity: 0.95, side: THREE.DoubleSide })
    );
    shade.rotation.x = Math.PI;
    shade.position.y = -0.5;
    g.add(shade);
    const bulb = new THREE.Mesh(
      new THREE.SphereGeometry(0.045, 12, 10),
      new THREE.MeshBasicMaterial({ color: 0xfff2d0 })
    );
    bulb.position.y = -0.52;
    g.add(bulb);
    const glow = new THREE.Sprite(new THREE.SpriteMaterial({
      map: getLampGhostTexture(), color: 0xfff2d0, transparent: true, opacity: 0.75, depthWrite: false,
    }));
    glow.position.y = -0.52;
    glow.scale.set(0.7, 0.7, 0.7);
    g.add(glow);
    g.userData.tk = LIGHT_STAMP_KEY;
    g.userData.lightGhost = true;
    g.visible = false;
    app.rig.scene.add(g);
    ghostMesh = g;
  }
  function setGhost(tk) {
    if (ghostMesh) {
      app.rig.scene.remove(ghostMesh);
      ghostMesh.traverse((o) => {
        if (o.geometry) o.geometry.dispose();
        if (o.material) o.material.dispose();
      });
      ghostMesh = null;
    }
    if (!tk) return;
    if (tk === LIGHT_STAMP_KEY) { setLightGhost(); return; }
    const t = PROP_TYPES[tk] || PROP_TYPES.crate;
    let geo;
    if (t.shape === 'ball') geo = new THREE.SphereGeometry(t.r, 16, 10);
    else if (t.shape === 'cyl') geo = new THREE.CylinderGeometry(t.r, t.r, t.hgt, 16);
    else if (t.shape === 'cone') geo = new THREE.CylinderGeometry(0, t.r, t.hgt, 16);
    else if (t.shape === 'wedge') geo = makeWedgeGeometry(t.sx, t.h, t.sz);
    else geo = new THREE.BoxGeometry(t.sx, t.h, t.sz);
    const half = t.shape === 'ball' ? t.r : (t.shape === 'cyl' || t.shape === 'cone') ? t.hgt / 2 : t.h / 2;
    const g = new THREE.Group();
    const gm = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({
      color: t.color, transparent: true, opacity: 0.45, depthWrite: false,
    }));
    gm.position.y = half;
    if (t.rotZ) gm.rotation.z = t.rotZ;
    const edges = new THREE.LineSegments(
      new THREE.EdgesGeometry(geo, 20),
      new THREE.LineBasicMaterial({ color: 0x57a05a, transparent: true, opacity: 0.9 }),
    );
    gm.add(edges);
    g.add(gm);
    g.userData.tk = tk;
    g.visible = false;
    app.rig.scene.add(g);
    ghostMesh = g;
  }

  function moveGhost(e) {
    if (!ghostMesh) return;
    if (ghostMesh.userData.lightGhost) {
      const p = e ? floorPoint(e) : null;
      if (!p) { ghostMesh.visible = false; return; }
      const a = app.arena;
      const limX = a.sizeW / 2 - 0.1;
      const limZ = a.sizeD / 2 - 0.1;
      const inside = Math.abs(p.x) <= limX && Math.abs(p.z) <= limZ;
      ghostMesh.visible = inside;
      if (inside) ghostMesh.position.set(p.x, 1.2, p.z);
      return;
    }
    const p = e ? floorPoint(e) : null;
    ghostMesh.visible = !!p;
    if (p) {
      // Н28-2: призрак показывает будущую посадку — поднимается на опору под
      // курсором ровно там, где встанет сам предмет
      const t = PROP_TYPES[ghostMesh.userData.tk] || PROP_TYPES.crate;
      ghostMesh.position.set(p.x, supportUnder(p.x, p.z, t, null), p.z);
    }
  }

  // ── Н12-4: призрачная вставка из буфера — Ctrl+V показывает призрак
  // скопированного, клик ставит копию (сколько угодно раз), ПКМ/Esc — выход.
  function setPaste(on) {
    if (pasteGhost) {
      app.rig.scene.remove(pasteGhost);
      pasteGhost.traverse((o) => {
        if (o.geometry) o.geometry.dispose();
        if (o.material) o.material.dispose();
      });
      pasteGhost = null;
    }
    pasteMode = !!on && !!clip;
    if (pasteMode) {
      setStamp(null); // вставка и штамп взаимоисключающие
      setSelect(-1); // Н23-1 (откат Н22-5)
      // призрак собираем из описаний буфера: каждый item — полупрозрачный силуэт.
      // Н28-2: предметы силуэта на СВОИХ высотах относительно низа копии —
      // при подъёме призрака на опору (movePasteGhost) он совпадает с тем,
      // что реально поставит pasteAt
      const nonHole = clip.items.filter((it) => !it.desc.hole);
      const minE = nonHole.length ? Math.min(...nonHole.map((it) => it.desc.elev || 0)) : 0;
      const g = new THREE.Group();
      for (const it of clip.items) {
        const d = it.desc;
        let geo;
        if (d.shape === 'ball') geo = new THREE.SphereGeometry(d.r, 16, 10);
        else if (d.shape === 'cyl') geo = new THREE.CylinderGeometry(d.r, d.r, d.hgt, 16);
        else if (d.shape === 'cone') geo = new THREE.CylinderGeometry(0, d.r, d.hgt, 16);
        else if (d.shape === 'wedge') geo = makeWedgeGeometry(d.sx, d.h, d.sz);
        else geo = new THREE.BoxGeometry(d.sx, d.h, d.sz);
        const half = d.shape === 'ball' ? d.r : (d.shape === 'cyl' || d.shape === 'cone') ? d.hgt / 2 : d.h / 2;
        const rel = (!d.hole || d.group) ? (d.elev || 0) - minE : 0; // дырка вне группы — вырез, не предмет
        const gm = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({
          color: d.hole ? 0x1ed760 : (d.color || 0x9aa2b1),
          transparent: true, opacity: d.hole ? 0.2 : 0.42, depthWrite: false,
        }));
        gm.position.set(it.dx, half + rel, it.dz);
        if (d.rotX || d.rotY || d.rotZ) gm.rotation.set(d.rotX || 0, d.rotY || 0, d.rotZ || 0);
        gm.add(new THREE.LineSegments(
          new THREE.EdgesGeometry(geo, 20),
          new THREE.LineBasicMaterial({ color: 0x57a05a, transparent: true, opacity: 0.9 }),
        ));
        g.add(gm);
      }
      g.visible = false;
      g.userData.pasteGhost = true; // маркер: призрак вставки в сцене
      app.rig.scene.add(g);
      pasteGhost = g;
      status2('клик — поставить копию, ПКМ или Esc — закончить');
    } else if (on && !clip) {
      status2('сначала скопируйте объект: Ctrl+C');
    }
  }

  function movePasteGhost(e) {
    if (!pasteGhost) return;
    const p = e ? floorPoint(e) : null;
    pasteGhost.visible = !!p;
    if (p) {
      // Н28-2: призрак вставки предсказывает посадку копии на опору —
      // тот же расчёт, что в pasteAt (максимум по предметам копии).
      // Низ копии (самый нижний предмет силуэта, rel=0) встаёт на sup:
      // дети уже подняты на half + (elev - minE), поэтому группа — на sup,
      // а не sup - minE (иначе призрак копии верхнего блока тонул в полу).
      const nonHole = clip.items.filter((it) => !it.desc.hole);
      let sup = 0;
      for (const it of nonHole) sup = Math.max(sup, supportUnder(p.x + it.dx, p.z + it.dz, it.desc, null));
      pasteGhost.position.set(p.x, sup, p.z);
    }
  }

  // поставить одну копию содержимого буфера в точку (клик в режиме вставки);
  // каждая постановка — новые общие id групп, чтобы копии не скреплялись
  // с оригиналом (Н10-2).
  // Н28-2: копия садится НА ОПОРУ под точкой вставки (пол или верх соседа —
  // те же лучи, что при переносе), а не висит на высоте оригинала: копия
  // верхнего блока стопки встаёт на пол/опору, стопка копируется стопкой
  // (взаимные высоты предметов сохраняются). Вклиниваться в стоящее копия
  // не может — место занято, вставки не будет.
  function pasteAt(x, z) {
    const a = app.arena;
    const nonHole = clip.items.filter((it) => !it.desc.hole);
    const minE = nonHole.length ? Math.min(...nonHole.map((it) => it.desc.elev || 0)) : 0;
    // опора: максимум по всем не-дырочным предметам копии — вся копия
    // ставится ЦЕЛИКОМ на самой высокой опоре под её следом
    let sup = 0;
    for (const it of nonHole) sup = Math.max(sup, supportUnder(x + it.dx, z + it.dz, it.desc, null));
    const delta = sup - minE;
    const gidMap = {};
    const added = [];
    for (const it of clip.items) {
      const desc = { ...it.desc };
      // дырка вне группы — вырез, а не предмет: высоту не трогаем (как в settleAt)
      if (!it.desc.hole || it.desc.group) desc.elev = (it.desc.elev || 0) + delta;
      if (desc.group) desc.group = gidMap[desc.group] || (gidMap[desc.group] = newGid());
      const nh = a.addProp({ ...desc, x: x + it.dx, z: z + it.dz });
      handles.push(nh);
      added.push(nh);
      if (it.tex) { nh.prop.tex = it.tex; a.restoreObjTexture(nh); }
    }
    if (pasteBlocked(added)) {
      for (let i = added.length - 1; i >= 0; i--) {
        a.removeProp(added[i]);
        const idx = handles.indexOf(added[i]);
        if (idx >= 0) handles.splice(idx, 1);
      }
      a.updateHolePhysics();
      status2('мешают существующие объекты — копия не вставлена');
      return;
    }
    a.updateHolePhysics();
    save();
    updCount();
    status2('вставлено: ' + clip.items.length + ' — ещё клик — ещё копия, ПКМ/Esc — выйти');
  }

  // Н28-2: пересекается ли хоть один из новых предметов со «старыми»
  // (дырки-вырезы не считаются помехой; соприкосновение вплотную — объём 0 —
  // разрешено: так копия встаёт на опору). ignoreCollide — и новые, и старые
  // не участвуют в проверке: не блокируют и не блокируются.
  function pasteBlocked(added) {
    const newSet = new Set(added);
    const boxes = [];
    for (const nh of added) {
      if (nh.prop.hole || nh.prop.ignoreCollide) continue;
      nh.mesh.updateMatrixWorld(true);
      boxes.push(new THREE.Box3().setFromObject(nh.mesh));
    }
    for (const bb of boxes) {
      for (const oh of handles) {
        if (newSet.has(oh) || oh.prop.hole || oh.prop.ignoreCollide) continue;
        oh.mesh.updateMatrixWorld(true);
        if (boxOverlapVol(bb, _nbB.setFromObject(oh.mesh)) > 1e-9) return true;
      }
    }
    return false;
  }

  function addPropOfType(typeKey, pos, quiet) {
    if (!app.arena) return null;
    const t = PROP_TYPES[typeKey] || PROP_TYPES.crate;
    const a = app.arena;
    const base = typeof a.baseProps === 'function' ? a.baseProps() : [];
    const sp = a.startPose || { x: 0, z: 0 };
    // Н9-2: isRound для всех круглых форм — у конуса нет sx/sz, и старый
    // Math.max(undefined, undefined)/2 давал NaN: конус «не появлялся»
    const ext = isRound(t.shape) ? t.r : Math.max(t.sx || 0, t.sz || 0) / 2;
    const hit2 = (arr) => (bx, bz) => arr.some((b) =>
      Math.abs(b.x - bx) < (b.sx + (t.sx || t.r * 2)) / 2 + 0.02 &&
      Math.abs(b.z - bz) < (b.sz + (t.sz || t.r * 2)) / 2 + 0.02);
    const hitsCustom = hit2(handles.map((h) => h.prop));
    const hitsBase = hit2(base);
    let x = 0, z = 0;
    if (pos) {
      x = pos.x; z = pos.z; // дропнули на пол — ставим где отпустили
    } else for (let ring = 0; ring < 8; ring++) {
      const cand = [];
      if (ring === 0) cand.push([0, 0]);
      else for (let k = 0; k < ring * 6; k++) {
        const ang = (k / (ring * 6)) * Math.PI * 2;
        cand.push([Math.cos(ang) * ring * 0.35, Math.sin(ang) * ring * 0.35]);
      }
      const free = cand.find(([cx, cz]) =>
        !hitsCustom(cx, cz) && !hitsBase(cx, cz) && Math.hypot(sp.x - cx, sp.z - cz) > 0.3);
      if (free) { x = free[0]; z = free[1]; break; }
    }
    x = Math.max(-a.sizeW / 2 + ext, Math.min(a.sizeW / 2 - ext, x));
    z = Math.max(-a.sizeD / 2 + ext, Math.min(a.sizeD / 2 - ext, z));
    const nh = a.addProp({ shape: t.shape, x, z, sx: t.sx || t.r * 2, sz: t.sz || t.r * 2, h: t.h || t.r * 2, r: t.r || 0.05, hgt: t.hgt || t.h || 0.1, color: t.color, wall: t.wall, pinned: true, rotZ: t.rotZ || 0 });
    handles.push(nh);
    // Н28-2: штамп и бросок из палитры — те же правила, что у переноса:
    // предмет садится НА ОПОРУ под курсором (стопка — на вершину стопки),
    // а вклиниться в стоящее нельзя — место занято, предмета не будет.
    // Автоподбор свободного места (без pos) не трогаем — он сам ищет пустое.
    if (pos) {
      settleAt(nh, x, z);
      if (pasteBlocked([nh])) {
        a.removeProp(nh);
        handles.pop();
        a.updateHolePhysics();
        status2('мешает сосед — место занято');
        return null;
      }
    }
    // Н26-1: объект, брошенный из палитры/штампа ВНУТРЬ дырки, должен сразу
    // получить вырез — для любых фигур, а не только боксов (шар/цилиндр/
    // конус/клин раньше не резались до следующего события)
    a.updateHolePhysics();
    if (quiet) {
      // Н9-4: штамп ставит копии молча — меню не закрываем, чип с подсветкой
      // показывает активный штамп
      save();
      updCount();
      return nh;
    }
    closePop();
    setSelect(handles.length - 1);
    save();
    updCount();
    status2(t.label + ' добавлен');
    return nh;
  }

  // ── Н34-6: штамп-режим забирает ЛКМ в ЛЮБОМ месте сцены ──
  // Клик по существующему объекту не выделяет и не тащит его, а ставит копию.
  // Если точка под курсором занята боксом, пробуем ближайшие свободные точки —
  // штамп «всегда» ставит объект (арена заполнена — только сообщение).
  function stampPropAt(x, z) {
    if (!app.arena || !stampMode) return null;
    const t = PROP_TYPES[stampMode];
    if (!t) return null;
    const ext = isRound(t.shape) ? t.r : Math.max(t.sx || 0, t.sz || 0) / 2;
    const pts = [[x, z]];
    for (const r of [0.3, 0.6, 0.9, 1.2]) {
      for (const [dx, dz] of [[r, 0], [-r, 0], [0, r], [0, -r], [r, r], [-r, r], [r, -r], [-r, -r]]) {
        pts.push([x + dx, z + dz]);
      }
    }
    for (const [px, pz] of pts) {
      const cx = Math.max(-app.arena.sizeW / 2 + ext, Math.min(app.arena.sizeW / 2 - ext, px));
      const cz = Math.max(-app.arena.sizeD / 2 + ext, Math.min(app.arena.sizeD / 2 - ext, pz));
      const nh = addPropOfType(stampMode, { x: cx, z: cz }, true);
      if (nh) return nh;
    }
    status2('некуда поставить копию — арена заполнена');
    return null;
  }

  // ── Н32-4: источник света — тот же принцип, что у объектов: перетаскивание
  // карточки ставит одну лампу, клик по чипу включает штамп (много ламп до
  // ПКМ/Esc). Точка — на полу, высота 1.2 м, параметры по умолчанию. ──
  function addLightAt(x, z, opts) {
    const a = app.arena;
    if (!a) return null;
    opts = opts || {};
    // не ставим лампу за бортами (как при установке по кнопке)
    x = Math.max(-a.sizeW / 2 + 0.1, Math.min(a.sizeW / 2 - 0.1, x));
    z = Math.max(-a.sizeD / 2 + 0.1, Math.min(a.sizeD / 2 - 0.1, z));
    if (a.lights.length >= LIGHT_LIMITS.max) {
      status2(`максимум ${LIGHT_LIMITS.max} ламп`);
      return null;
    }
    const h = a.addLight({
      x, y: 1.2, z,
      color: 0xfff2d0,
      intensity: LIGHT_LIMITS.defI,
      distance: LIGHT_LIMITS.defDist,
    });
    if (!h) return null;
    renderLightList();
    if (opts.openSettings) openLightWin(a.lights.length - 1);
    else if (!opts.quiet) status2('источник света добавлен');
    else status2(`лампа поставлена (всего ${a.lights.length})`);
    return h;
  }

  // ── Гизмо трансформации выбранного объекта ──
  const gizmo = new TransformGizmo(app.rig.camera, canvasEl());
  app.rig.scene.add(gizmo.root);

  function applyBodyFromMesh(h) {
    h.body.quaternion.setFromEuler(h.mesh.rotation.x, h.mesh.rotation.y, h.mesh.rotation.z);
    h.body.position.copy(h.mesh.position);
    // поворот дублируем в prop: resizeProp() пересоздаёт объект из prop-описания,
    // и без этого смена размера сбрасывала бы поворот в ноль
    h.prop.rotX = h.mesh.rotation.x;
    h.prop.rotY = h.mesh.rotation.y;
    h.prop.rotZ = h.mesh.rotation.z;
    if (h.body.wakeUp) h.body.wakeUp();
  }

  gizmo.cb = {
    onStart() {
      // Н9-2: при групповом переносе гизмо тащит всех выделенных.
      // Н19-1: снимок с высотами — члены едут жёстко, без «посадки на опору».
      const h = handles[selected];
      gzOverlap0 = penetratingNeighbor(h);
      gzGroup = (h && selSet.size > 1)
        ? {
          base: { x: h.prop.x, z: h.prop.z, elev: h.prop.elev || 0 },
          members: [...selSet].filter((j) => j !== selected && handles[j])
            .map((j) => ({ h: handles[j], x: handles[j].prop.x, z: handles[j].prop.z, elev: handles[j].prop.elev || 0 })),
        }
        : null;
    },
    onChange(g) {
      const h = handles[selected];
      if (!h || !app.arena) return;
      const m = h.mesh;
      // тело — та же ориентация, что у меша (порядок XYZ совпадает с cannon);
      // поворот пишем и в prop, чтобы save()/resizeProp() не теряли его
      h.body.quaternion.setFromEuler(m.rotation.x, m.rotation.y, m.rotation.z);
      h.prop.rotX = m.rotation.x;
      h.prop.rotY = m.rotation.y;
      h.prop.rotZ = m.rotation.z;
      if (g.type === 'move' && (g.center || g.axis === 'x' || g.axis === 'z')) {
        settleAt(h, m.position.x, m.position.z); // лечь на опору под собой
        if (gzGroup) {
          const dx = h.prop.x - gzGroup.base.x, dz = h.prop.z - gzGroup.base.z;
          // Н19-1: члены группы — жёстко (forceElev, без поиска опоры): луч
          // вниз ловил пересекающегося соседа и «сгонял» объект с его точки
          const dE = (h.prop.elev || 0) - (gzGroup.base.elev || 0);
          for (const gm of gzGroup.members) settleAt(gm.h, gm.x + dx, gm.z + dz, gm.elev + dE);
        }
      } else {
        h.body.position.copy(m.position);
        // высота меняется и по Y тоже — помечаем prop, иначе save() запишет старую
        h.prop.elev = Math.max(0, m.position.y - app.arena._halfOf(h.prop));
        if (g.type === 'move' && g.axis === 'y') {
          h.prop.manualElev = true; // Н23-3: стрелка Y — ручная высота
        }
        if (h.body.wakeUp) h.body.wakeUp();
      }
      syncEditFields();
    },
    onEnd() {
      gzGroup = null;
      if (app.arena) app.arena.updateHolePhysics();
      save();
      // гизмо не откатывает — если появилось новое пересечение, предупредим
      if (!gzOverlap0 && penetratingNeighbor(handles[selected])) {
        status2('пересекает соседа — откат не выполнен');
      }
    }, // Н9-2: дырка переехала — пересчитать вырезы
  };

  // ── Н9-2: маркеры размера — третий режим по 2-му клику (D/G): перемещение →
  // поворот → размер. На гранях выбранного объекта появляются шарики-маркеры;
  // тянешь маркер — размер меняется с шагом 10 мм (превью масштабом меша,
  // после отпускания объект пересобирается с точными размерами).
  const SIZE_STEP = 0.01; // 10 мм
  const SIZE_MIN = 0.01, SIZE_MAX = 1.0; // те же границы, что в окне редактирования
  let editTool = 'move';     // move | rotate | size
  let sizeDrag = null;       // активный драг маркера
  const snap10 = (v) => Math.max(SIZE_MIN, Math.min(SIZE_MAX, Math.round(v / SIZE_STEP) * SIZE_STEP));
  // Н24-2: временные составляющие decompose() меша (позиция/поворот/масштаб)
  const _szP = new THREE.Vector3();
  const _szQ = new THREE.Quaternion();
  const _szS = new THREE.Vector3();

  const sizeRoot = new THREE.Group();
  sizeRoot.visible = false;
  app.rig.scene.add(sizeRoot);
  const sizeHandles = [];
  {
    const geo = new THREE.SphereGeometry(0.018, 10, 8);
    const mk = (axis, hex, sign) => {
      const m = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({
        color: hex, transparent: true, opacity: 0.85, depthTest: false, depthWrite: false,
      }));
      m.renderOrder = 998;
      m.userData.axis = axis;
      m.userData.sign = sign; // Н19-3: сторона маркера (+1 — «+ось», −1 — «−ось»)
      sizeRoot.add(m);
      sizeHandles.push(m);
    };
    mk('x', 0xe5484d, 1); mk('x', 0xe5484d, -1); // ±X
    mk('z', 0x4dabf7, 1); mk('z', 0x4dabf7, -1); // ±Z
    mk('y', 0x51cf66, 1);                        // +Y (верхняя грань)
    mk('y', 0xb197f2, -1);                       // Н19-3: −Y (ПОД объектом)
  }

  // половины габаритов объекта по осям (в метрах)
  function sizeHalfDims(p) {
    if (p.shape === 'ball') return { x: p.r, y: p.r, z: p.r };
    if (p.shape === 'cyl' || p.shape === 'cone') return { x: p.r, y: p.hgt / 2, z: p.r };
    return { x: (p.sx || 0.1) / 2, y: (p.h || 0.1) / 2, z: (p.sz || 0.1) / 2 };
  }

  function syncSizeHandles() {
    const h = handles[selected];
    if (!h || editTool !== 'size') { sizeRoot.visible = false; return; }
    const m = h.mesh;
    m.updateWorldMatrix(true, false);
    // Н24-2: прежний setFromRotationMatrix(m.matrixWorld) брал кватернион из
    // матрицы R·S — при scale ≠ 1 (во время драга размера) он искажался, и
    // маркеры кренились и слетали с граней. decompose() выделяет чистый
    // поворот корректно при любом масштабе.
    m.matrixWorld.decompose(_szP, _szQ, _szS);
    sizeRoot.position.copy(_szP);
    sizeRoot.quaternion.copy(_szQ);
    const hd = sizeHalfDims(h.prop);
    const ex = hd.x * m.scale.x, ey = hd.y * m.scale.y, ez = hd.z * m.scale.z;
    sizeHandles[0].position.set(ex, 0, 0);
    sizeHandles[1].position.set(-ex, 0, 0);
    sizeHandles[2].position.set(0, 0, ez);
    sizeHandles[3].position.set(0, 0, -ez);
    sizeHandles[4].position.set(0, ey, 0);
    sizeHandles[5].position.set(0, -ey, 0); // Н19-3: маркер под объектом
    // Н24-1: маркеры ВСЕГДА видимы — исчезновение оси вдоль взгляда
    // пользователь называл багом (Н19-3 прятал, Н22-2 ослаблял порог,
    // Н24-1 убрал прятание вовсе). Тянуть ось «на камеру» можно: драг
    // уходит на запасную плоскость ⊥ взгляда (в startSizeDrag).
    for (const sm of sizeHandles) sm.visible = true;
    sizeRoot.visible = true;
  }

  function sizeHit(e) {
    if (editTool !== 'size' || selected < 0 || !sizeRoot.visible) return null;
    sizeRoot.updateMatrixWorld(true);
    screenToNdc(e);
    raycaster.setFromCamera(ndc, app.rig.camera);
    // Raycaster в three не учитывает visible — скрытые оси фильтруем вручную
    const hits = raycaster.intersectObjects(sizeHandles.filter((m) => m.visible), false);
    return hits.length ? hits[0].object : null;
  }

  function startSizeDrag(e, hm) {
    const h = handles[selected];
    if (!h || !app.arena) return;
    const axis = hm.userData.axis;
    const sign = hm.userData.sign || 1;
    screenToNdc(e);
    raycaster.setFromCamera(ndc, app.rig.camera);
    const rd = raycaster.ray.direction;
    const axW = new THREE.Vector3(axis === 'x' ? 1 : 0, axis === 'y' ? 1 : 0, axis === 'z' ? 1 : 0)
      .applyQuaternion(h.mesh.quaternion).normalize();
    const n = rd.clone().addScaledVector(axW, -rd.dot(axW));
    if (n.lengthSq() < 1e-8) {
      // Н24-1: ось почти вдоль взгляда — прежний отказ делал жест мёртвым.
      // Плоскость ⊥ взгляда через маркер: драг предсказуемо работает
      // с любого ракурса.
      n.copy(rd);
    }
    n.normalize();
    const hmW = hm.getWorldPosition(new THREE.Vector3());
    // Н19-3: якорь — ПРОТИВОПОЛОЖНАЯ грань: она остаётся на месте, объект
    // растягивается только в сторону маркера, центр уезжает вслед за ним
    const st = sizeHalfDims(h.prop);
    const halfW = (axis === 'x' ? st.x : axis === 'y' ? st.y : st.z) * h.mesh.scale[axis];
    const anchor = h.mesh.position.clone().addScaledVector(axW, -sign * halfW);
    // Н24-2: соседи на момент старта драга — с их «просветом» сравнивается
    // каждый кандидат размера. OBB (SAT), а не AABB: повёрнутый объект имеет
    // раздутый габаритный ящик, и запрет по нему блокировал бы рост в пустоте.
    h.mesh.updateMatrixWorld(true);
    const A0 = obbOf(h);
    const nbs = [];
    for (const oh of handles) {
      if (oh === h || oh.prop.hole || oh.prop.ignore || oh.prop.ignoreCollide) continue;
      if (selSet.has(handles.indexOf(oh))) continue;
      const gp = oh.prop.group, hp = h.prop.group;
      if (gp && hp && gp === hp) continue;
      const bothBall = oh.prop.shape === 'ball' && h.prop.shape === 'ball';
      const nb = {
        obb: bothBall ? null : obbOf(oh),
        c: bothBall ? oh.mesh.position.clone() : null,
        r: bothBall ? oh.prop.r * oh.mesh.scale.x : 0,
        g0: 0,
      };
      nb.g0 = bothBall
        ? A0.c.distanceTo(nb.c) - (A0.he[0] + nb.r) // A0.he[0] = радиус шара на старте
        : obbGap(A0, nb.obb);
      nbs.push(nb);
    }
    sizeDrag = {
      axis, sign, axW,
      plane: new THREE.Plane().setFromNormalAndCoplanarPoint(n, hmW),
      start: st,
      anchor,
      nbs,
      overlap0: penetratingNeighbor(h),
      goodHalf: Math.max(SIZE_MIN / 2, halfW),
    };
  }

  function moveSizeDrag(e) {
    if (!sizeDrag || selected < 0 || !app.arena) return;
    const h = handles[selected];
    screenToNdc(e);
    raycaster.setFromCamera(ndc, app.rig.camera);
    if (!raycaster.ray.intersectPlane(sizeDrag.plane, hitPoint)) return;
    // Н19-3: одностороннее растяжение от якоря (противоположная грань);
    // sign>0 — маркер на «+»-стороне, sign<0 — на «−»-стороне.
    // t — расстояние от якоря до курсора, т.е. ПОЛНЫЙ новый размер:
    // половина = t/2, тогда грань следует за курсором. Прежнее |t|*2/2
    // удваивало размер: грань улетала вдвое дальше курсора, а первый же
    // кадр драга удваивал объект (маркер стоит на текущей грани).
    const t = hitPoint.clone().sub(sizeDrag.anchor).dot(sizeDrag.axW) * sizeDrag.sign;
    let half = Math.max(SIZE_MIN / 2, snap10(Math.abs(t)) / 2);
    // Н24-2: кандидат применяется, затем сверяется с соседями — рост размера
    // останавливается у чужого тела (пересечение не растёт), уменьшение
    // всегда разрешено. Объект залипает на последнем «законном» размере.
    applySizeHalf(h, half);
    sizeDrag.goodHalf = half;
    syncSizeHandles();
    status2(Math.round(half * 2 * 1000) + ' мм');
  }

  // Н24-2: применить кандидата-половину размера к мешу (превью до пересборки
  // в endSizeDrag). Тело бывших веток moveSizeDrag.
  function applySizeHalf(h, half) {
    const st = sizeDrag.start;
    const m = h.mesh;
    if (sizeDrag.axis === 'x') {
      m.scale.x = half / st.x;
      if (h.prop.shape === 'ball') m.scale.y = m.scale.z = m.scale.x; // шар — один размер
      else if (isRound(h.prop.shape)) m.scale.z = m.scale.x; // Ø меняет обе горизонтальные оси
      m.position.x = sizeDrag.anchor.x + sizeDrag.axW.x * half * sizeDrag.sign;
      m.position.z = sizeDrag.anchor.z + sizeDrag.axW.z * half * sizeDrag.sign;
    } else if (sizeDrag.axis === 'z') {
      m.scale.z = half / st.z;
      if (h.prop.shape === 'ball') m.scale.y = m.scale.x = m.scale.z;
      else if (isRound(h.prop.shape)) m.scale.x = m.scale.z;
      m.position.x = sizeDrag.anchor.x + sizeDrag.axW.x * half * sizeDrag.sign;
      m.position.z = sizeDrag.anchor.z + sizeDrag.axW.z * half * sizeDrag.sign;
    } else if (h.prop.shape === 'ball') {
      m.scale.y = half / st.y;
      m.scale.x = m.scale.z = m.scale.y; // шар — один размер
    } else {
      m.scale.y = half / st.y;
    }
    // центр по Y: маркер +Y держит НИЗ на месте (как раньше), маркер −Y
    // держит ВЕРХ (растяжение/сжатие от нижней грани); прочие оси — низ на опоре
    const hd = sizeHalfDims(h.prop);
    if (sizeDrag.axis === 'y') {
      m.position.y = sizeDrag.sign > 0
        ? sizeDrag.anchor.y + hd.y * m.scale.y
        : sizeDrag.anchor.y - hd.y * m.scale.y;
    } else {
      m.position.y = (h.prop.elev || 0) + hd.y * m.scale.y;
    }
  }

  // Н24-2: ориентированный бокс меша (центр, орты, половины габаритов с
  // масштабом) — точная геометрия повёрнутого объекта, без раздутого AABB.
  function obbOf(h) {
    const m = h.mesh;
    m.updateWorldMatrix(true, false);
    const g = m.geometry;
    if (!g.boundingBox) g.computeBoundingBox();
    const bb = g.boundingBox;
    const c = new THREE.Vector3(
      (bb.min.x + bb.max.x) / 2, (bb.min.y + bb.max.y) / 2, (bb.min.z + bb.max.z) / 2,
    ).applyMatrix4(m.matrixWorld);
    const ax = [], he = [];
    for (let i = 0; i < 3; i++) {
      const col = new THREE.Vector3().setFromMatrixColumn(m.matrixWorld, i);
      const len = col.length();
      ax.push(col.normalize());
      he.push(((i === 0 ? bb.max.x - bb.min.x : i === 1 ? bb.max.y - bb.min.y : bb.max.z - bb.min.z) / 2) * len);
    }
    return { c, ax, he };
  }

  // Н24-2: минимальный «просвет» двух ориентированных боксов по осям SAT.
  // > 0 — тела пересекаются (это глубина взаимопроникновения), < 0 —
  // разделены (модуль — нижняя оценка зазора). Монотонен по сближению:
  // рост значения = тела сблизились/влезли глубже.
  function obbGap(a, b) {
    const axes = [a.ax[0], a.ax[1], a.ax[2], b.ax[0], b.ax[1], b.ax[2]];
    for (let i = 0; i < 3; i++) {
      for (let j = 0; j < 3; j++) {
        const cr = new THREE.Vector3().crossVectors(a.ax[i], b.ax[j]);
        if (cr.lengthSq() > 1e-10) axes.push(cr.normalize());
      }
    }
    const d = new THREE.Vector3().subVectors(b.c, a.c);
    let min = Infinity;
    for (const L of axes) {
      let ra = 0, rb = 0;
      for (let i = 0; i < 3; i++) {
        ra += Math.abs(a.ax[i].dot(L)) * a.he[i];
        rb += Math.abs(b.ax[i].dot(L)) * b.he[i];
      }
      const gp = ra + rb - Math.abs(d.dot(L));
      if (gp < min) min = gp;
    }
    return min;
  }

  // ── Проверка пересечений (OBB/SAT, учитывает поворот объекта) ──
  // Пара «объект — сосед» и её исходный просвет: блокируем только НОВОЕ
  // пересечение (или углубление уже существующего из старых сохранений).
  function collidePairsFor(selectedSet) {
    // Принимает Set/массив индексов ИЛИ самих handle-объектов.
    const raw = selectedSet instanceof Set ? [...selectedSet]
      : (Array.isArray(selectedSet) ? selectedSet : [selectedSet]);
    const sel = new Set(raw.map((x) => (typeof x === 'number' ? handles[x] : x)).filter(Boolean));
    const entries = [];
    for (const h of sel) {
      if (!h || h.prop.hole || h.prop.ignore || h.prop.ignoreCollide) continue;
      const a = obbOf(h);
      for (const oh of handles) {
        if (sel.has(oh) || oh.prop.hole || oh.prop.ignore || oh.prop.ignoreCollide) continue;
        const gp = oh.prop.group, hp = h.prop.group;
        if (gp && hp && gp === hp) continue;
        entries.push({ h, oh, g0: obbGap(a, obbOf(oh)) });
      }
    }
    return entries;
  }
  function collisionNow(entries) {
    for (const e of entries) {
      if (!e.h.mesh || !e.oh.mesh) continue;
      const g = obbGap(obbOf(e.h), obbOf(e.oh));
      if (g > Math.max(e.g0, 0) + 0.002) return true;
    }
    return false;
  }
  function collidesAlone(h) {
    return collisionNow(collidePairsFor([h]));
  }
  function rotateWithCollisionGuard(h, mutate) {
    if (!h || !app.arena) return false;
    const a = app.arena;
    const p = h.prop;
    const old = { x: p.x, z: p.z, elev: p.elev || 0, rx: h.mesh.rotation.x, ry: h.mesh.rotation.y, rz: h.mesh.rotation.z };
    const entries = collidePairsFor([h]);
    mutate();
    applyBodyFromMesh(h);
    settleAt(h, p.x, p.z);
    if (collisionNow(entries)) {
      h.mesh.rotation.set(old.rx, old.ry, old.rz);
      p.rotX = old.rx; p.rotY = old.ry; p.rotZ = old.rz;
      applyBodyFromMesh(h);
      a.moveProp(h, old.x, old.z, old.elev);
      status2('мешает сосед — поворот невозможен');
      syncEditFields();
      return true;
    }
    return false;
  }

  function endSizeDrag() {
    if (!sizeDrag) return;
    const drag = sizeDrag;
    const overlap0 = drag.overlap0;
    sizeDrag = null;
    if (selected < 0 || !app.arena) return;
    const h = handles[selected];
    const st = drag.start;
    const m = h.mesh;
    let dims;
    if (h.prop.shape === 'ball') {
      dims = { r: snap10(st.x * m.scale.x * 2) / 2 };
    } else if (isRound(h.prop.shape)) {
      dims = { r: snap10(st.x * m.scale.x * 2) / 2, hgt: snap10(st.y * m.scale.y * 2) };
    } else {
      dims = { sx: snap10(st.x * m.scale.x * 2), sz: snap10(st.z * m.scale.z * 2), h: snap10(st.y * m.scale.y * 2) };
    }
    const p = h.prop;
    // Н19-3: превью сдвинуло центр — переносим сдвиг в prop до пересборки
    if (drag.axis === 'x' || drag.axis === 'z') {
      p.x = m.position.x;
      p.z = m.position.z;
    } else if (drag.sign < 0) {
      // маркер под объектом: верхняя грань была якорем, низ уехал
      const hgt = h.prop.shape === 'ball' ? dims.r * 2
        : isRound(h.prop.shape) ? dims.hgt : dims.h;
      p.elev = Math.max(0, drag.anchor.y - hgt);
    }
    handles[selected] = app.arena.resizeProp(h, dims); // точная пересборка
    settleAt(handles[selected], handles[selected].prop.x, handles[selected].prop.z);
    app.arena.updateHolePhysics();
    reattachGizmo(); // Н16-1: меш пересоздан — гизмо на новый
    syncSizeHandles();
    renderEdit();
    save();
    updCount();
    if (!overlap0 && penetratingNeighbor(handles[selected])) {
      status2('пересекает соседа — откат не выполнен');
    }
  }

  // Н14-3: двойной клик циклит режимы: перенос → кольца поворота → маркеры
  // размера → снова перенос.
  const TOOL_CYCLE = ['move', 'rotate', 'size'];
  // Н16-1/Н16-3: resizeProp() и переключение «дырки» пересоздают меш —
  // перевешиваем гизмо на новый. Н18-1: гизмо нужен и НЕсгруппированной
  // дырке (её снова можно двигать); сгруппированная — только с группой.
  function reattachGizmo() {
    const h = selected >= 0 ? handles[selected] : null;
    if (h && !(h.prop.hole && h.prop.group) && (editTool === 'move' || editTool === 'rotate')) {
      gizmo.attach(h.mesh);
      gizmo.setMode(editTool);
    } else {
      gizmo.detach();
    }
  }
  function cycleEditTool() {
    editTool = TOOL_CYCLE[(TOOL_CYCLE.indexOf(editTool) + 1) % TOOL_CYCLE.length];
    sizeRoot.visible = editTool === 'size';
    const ch = selected >= 0 ? handles[selected] : null;
    if (ch && !(ch.prop.hole && ch.prop.group)) { // Н18-1: см. reattachGizmo
      if (editTool === 'rotate') {
        gizmo.attach(ch.mesh);
        gizmo.setMode('rotate'); // только кольца, стрелок нет
      } else if (editTool === 'move') {
        // Н16-1: в режиме переноса снова видны стрелки (Н12-1 их убирал):
        // объект можно тащить мышкой за тело ИЛИ тянуть стрелками по осям
        gizmo.attach(ch.mesh);
        gizmo.setMode('move');
      } else {
        gizmo.detach(); // размер: маркеры на гранях, гизмо не нужно
      }
    } else {
      gizmo.detach();
    }
    syncSizeHandles();
    status2(editTool === 'size' ? 'маркеры размера: тяните, шаг 10 мм'
      : editTool === 'rotate' ? 'кольца поворота: тяните кольцо или Q/E' : '');
    return true;
  }

  // Н28-2: высота опоры под точкой (wx, wz) для предмета с габаритами p —
  // те же лучи по контуру, что в settleAt (пол + все предметы, кроме
  // skipHandle и дырок). Нужна вставке копий, штампу и призракам-превью.
  function supportUnder(wx, wz, p, skipHandle) {
    const a = app.arena;
    const ext = isRound(p.shape) ? p.r : Math.max(p.sx || 0, p.sz || 0) / 2;
    wx = Math.max(-a.sizeW / 2 + ext, Math.min(a.sizeW / 2 - ext, wx));
    wz = Math.max(-a.sizeD / 2 + ext, Math.min(a.sizeD / 2 - ext, wz));
    let topY = 0.8;
    for (const oh of handles) {
      if (oh === skipHandle || oh.prop.hole) continue;
      topY = Math.max(topY, oh.mesh.position.y + a._halfOf(oh.prop) + 0.5);
    }
    const targets = a._floorMesh ? [a._floorMesh] : [];
    for (const oh of handles) if (oh !== skipHandle && !oh.prop.hole) targets.push(oh.mesh);
    const kx = isRound(p.shape) ? 0 : (p.sx || 0) / 2 * 0.92;
    const kz = isRound(p.shape) ? 0 : (p.sz || 0) / 2 * 0.92;
    const kr = isRound(p.shape) ? ext * 0.92 : 0;
    const probes = [[0, 0]];
    if (isRound(p.shape)) {
      for (let i = 0; i < 8; i++) {
        const an = (Math.PI / 4) * i;
        probes.push([Math.cos(an) * kr, Math.sin(an) * kr]);
      }
    } else {
      probes.push([kx, kz], [-kx, kz], [kx, -kz], [-kx, -kz],
        [kx, 0], [-kx, 0], [0, kz], [0, -kz]);
    }
    let elev = 0;
    for (const [ox, oz] of probes) {
      raycaster.set(new THREE.Vector3(wx + ox, topY, wz + oz), new THREE.Vector3(0, -1, 0));
      const hits = raycaster.intersectObjects(targets, false);
      if (hits.length) elev = Math.max(elev, Math.max(0, hits[0].point.y));
    }
    return elev;
  }

  // Поставить объект на опору: пучок лучей вниз по КОНТУРУ опоры (центр +
  // углы/стороны или точки окружности) — по полу и другим объектам (кроме
  // самого объекта). Берём максимум: объект поднимается, как только ЛЮБАЯ
  // точка опоры коснулась соседа — раньше один центр-луч давал наезд углом
  // на стопку до подъёма (Н23-3). forceElev (вертикальный драг при боковой
  // камере) — высота от курсора, без поиска опоры.
  function settleAt(h, wx, wz, forceElev) {
    const a = app.arena;
    const p = h.prop;
    const ext = isRound(p.shape) ? p.r : Math.max(p.sx || 0, p.sz || 0) / 2;
    wx = Math.max(-a.sizeW / 2 + ext, Math.min(a.sizeW / 2 - ext, wx));
    wz = Math.max(-a.sizeD / 2 + ext, Math.min(a.sizeD / 2 - ext, wz));
    if (forceElev !== undefined) {
      p.manualElev = true; // Н23-3: высота задана вручную (вертикальный драг)
      a.moveProp(h, wx, wz, Math.max(0, forceElev));
      return;
    }
    // Н18-2: дырка — объём-вырез, а не предмет: пересадка «на опору» (луч
    // вниз ловит пол или пересекаемый объект) роняла вырез на пол или
    // взгромождала его НА стену — проём уезжал при переносе группы.
    // Держим текущую высоту низа, двигаем только по X/Z.
    if (p.hole) {
      a.moveProp(h, wx, wz, Math.max(0, h.mesh.position.y - a._halfOf(p)));
      return;
    }
    const m = h.mesh;
    // Н28-2: поиск опоры вынесен в supportUnder (общий со вставкой копий,
    // штампом и призраками). Луч стартует над всеми объектами, лучи — по
    // КОНТУРУ опоры: угол, заехавший на стопку, поднимает объект сразу (Н22-7,
    // Н23-3), без наезда и перекрытия.
    const elev = supportUnder(wx, wz, p, h);
    // Пользователь поднял объект по Y — перенос по X/Z (стрелками или мышью)
    // сохраняет высоту, а не роняет её на опору. «Висим в воздухе» = зазор
    // между текущим низом и опорой больше 3 см (шум физики/джиттер меньше).
    // Н23-3: объект, ехавший ПО ОПОРЕ (manualElev не выставлен), СПУСКАЕТСЯ
    // на новую опору, когда прежняя ушла из-под него («поднялся и не
    // спускается» — больше не повторяется). Флаг снимается, как только
    // объект стоит на опоре — дальше он снова едет по ней вверх И вниз.
    const bottom = m.position.y - a._halfOf(p);
    if (bottom > elev + 0.03) {
      if (p.manualElev) elev = bottom; // ручная высота — висим в воздухе
      // иначе: elev уже = новой опоре под новым местом — спуск
    } else {
      p.manualElev = false; // стоит на опоре — едет по ней
    }
    a.moveProp(h, wx, wz, elev);
  }

  function screenToNdc(e) {
    const r = canvasEl().getBoundingClientRect();
    ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
  }
  // точка на полу под курсором (или null)
  function floorPoint(e) {
    screenToNdc(e);
    raycaster.setFromCamera(ndc, app.rig.camera);
    return raycaster.ray.intersectPlane(floorPlane, hitPoint) ? hitPoint : null;
  }
  // индекс пользовательского объекта под курсором
  function pickProp(e) {
    if (!handles.length) return -1;
    screenToNdc(e);
    raycaster.setFromCamera(ndc, app.rig.camera);
    const meshes = handles.map((h) => h.mesh);
    const hits = raycaster.intersectObjects(meshes, false);
    // Н16-3/Н18-1: сгруппированная дырка — невидимый резак, клики проходят
    // сквозь неё к объектам за ней; НЕсгруппированная видима и кликабельна.
    const hit = hits.find((ht) => {
      const i = meshes.indexOf(ht.object);
      return i >= 0 && handles[i] && !(handles[i].prop.hole && handles[i].prop.group);
    });
    if (!hit) return -1;
    return meshes.indexOf(hit.object);
  }

  // ── Окно редактирования выбранного объекта ──
  // Обычная строка: подпись + поле ввода без кнопок ± (масса, цвет).
  // Поля геометрии, которые могут сдвинуть/повернуть/изменить размер.
  const GEO_EDIT_FIELDS = new Set(['x', 'z', 'elev', 'rotX', 'rotY', 'rotZ', 'sx', 'sz', 'h', 'dia', 'hgt']);
  const plainRow = (label, f, v, { step = 1, min = -Infinity, max = Infinity, w = 96 } = {}) => {
    const minA = Number.isFinite(min) ? ` min="${min}"` : '';
    const maxA = Number.isFinite(max) ? ` max="${max}"` : '';
    return `<div class="num-row plain-row"><span class="lb">${label}</span>`
      + `<input type="number" data-f="${f}" value="${v}" step="${step}"${minA}${maxA} style="width:${w}px"></div>`;
  };

  // Простое поле выбора цвета.
  const colorRow = (label, f, value) =>
    `<div class="num-row plain-row color-row"><span class="lb">${label}</span>`
    + `<input type="color" data-f="${f}" value="${value}" style="width:56px;height:38px;padding:0"></div>`;

  // Поворот: крупные ±, числовое поле и большой слайдер под ним.
  const rotRow = (label, f, v, { step = 5, min = -180, max = 180 } = {}) => {
    const val = Math.round(v);
    return `<div class="rot-field">`
      + `<div class="num-row step-row rot-line"><span class="lb">${label}</span>`
      + `<button type="button" class="step-btn" data-f="${f}" data-act="minus" data-step="${step}" title="−${step}">−</button>`
      + `<input type="number" data-f="${f}" value="${val}" min="${min}" max="${max}" step="${step}">`
      + `<button type="button" class="step-btn" data-f="${f}" data-act="plus" data-step="${step}" title="+${step}">+</button></div>`
      + `<input type="range" class="rot-slider" data-f="${f}" min="${min}" max="${max}" step="${step}" value="${val}">`
      + `</div>`;
  };

  // Строка с крупными ±. Кнопки ± проверяют пересечения (arrows/buttons
  // блокируются), ручной ввод в поле — нет (правка «руками» позволяет править
  // пересекающиеся объекты, как драг мышью/гизмо).
  const stepRow = (label, f, v, { step = 1, min = -Infinity, max = Infinity, dec = 0, title = '' } = {}) => {
    const minA = Number.isFinite(min) ? ` min="${min}"` : '';
    const maxA = Number.isFinite(max) ? ` max="${max}"` : '';
    const t = title ? ` title="${title}"` : '';
    const val = dec ? v.toFixed(dec) : Math.round(v);
    return `<div class="num-row step-row"><span class="lb">${label}</span>`
      + `<button type="button" class="step-btn" data-f="${f}" data-act="minus" data-step="${step}"${t}>−</button>`
      + `<input type="number" data-f="${f}" value="${val}" step="${step}"${minA}${maxA}${t}>`
      + `<button type="button" class="step-btn" data-f="${f}" data-act="plus" data-step="${step}"${t}>+</button></div>`;
  };

  // текущий габарит в мм для поля размера
  function curSizeMm(h, f) {
    const p = h.prop;
    if (f === 'sx') return p.sx * 1000;
    if (f === 'sz') return p.sz * 1000;
    if (f === 'h') return p.h * 1000;
    if (f === 'dia') return p.r * 2 * 1000;
    return p.hgt * 1000; // hgt
  }

  // dims (в метрах) для нового значения одного размера
  function sizeDimsFromValue(h, f, m) {
    const p = h.prop;
    if (p.shape === 'box' || p.shape === 'wedge') {
      return { sx: f === 'sx' ? m : p.sx, sz: f === 'sz' ? m : p.sz, h: f === 'h' ? m : p.h };
    }
    if (p.shape === 'ball') return { dia: m * 2 };
    return { dia: f === 'dia' ? m * 2 : p.r * 2, hgt: f === 'hgt' ? m : p.hgt };
  }

  // OBB по текущему мешу и заданным размерам (для предпросмотра размера)
  const _obbAxis = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  function obbDims(h, dims) {
    const p = h.prop, m = h.mesh;
    m.updateMatrixWorld(true);
    let hx, hy, hz;
    if (p.shape === 'box' || p.shape === 'wedge') {
      hx = (dims?.sx ?? p.sx) / 2; hy = (dims?.h ?? p.h) / 2; hz = (dims?.sz ?? p.sz) / 2;
    } else if (p.shape === 'ball') {
      const r = dims?.dia != null ? dims.dia / 2 : (dims?.r ?? p.r);
      hx = hy = hz = r;
    } else {
      const r = dims?.dia != null ? dims.dia / 2 : (dims?.r ?? p.r);
      const hgt = dims?.hgt ?? p.hgt;
      hx = hz = r; hy = hgt / 2;
    }
    const q = m.quaternion;
    return {
      c: m.position.clone(),
      ax: [
        _obbAxis[0].set(1, 0, 0).applyQuaternion(q).normalize(),
        _obbAxis[1].set(0, 1, 0).applyQuaternion(q).normalize(),
        _obbAxis[2].set(0, 0, 1).applyQuaternion(q).normalize(),
      ],
      he: [hx, hy, hz],
    };
  }

  // Нужен ли рост размера в (dims) создать/углубить пересечение с соседями?
  function sizeBlockedBy(h, dims) {
    if (h.prop.ignore || h.prop.ignoreCollide) return false;
    const A = obbDims(h, dims), B = obbDims(h, null);
    const eps = 0.002;
    for (const oh of handles) {
      if (oh === h || oh.prop.hole || oh.prop.ignore || oh.prop.ignoreCollide) continue;
      if (selSet.has(handles.indexOf(oh))) continue;
      const gp = oh.prop.group, hp = h.prop.group;
      if (gp && hp && gp === hp) continue;
      const oldG = obbGap(B, obbOf(oh));
      const newG = obbGap(A, obbOf(oh));
      if (newG < (oldG > eps ? oldG + 1e-7 : eps)) return true;
    }
    return false;
  }

  // Кнопка ± в окне редактирования: движение/поворот/размер с проверкой
  // пересечений; масса — без неё (геометрию не меняет). Возврат — применено.
  function nudgePanelFieldMulti(f, delta) {
    const members = [...selSet].filter((j) => handles[j]);
    if (f === 'mass') {
      const m = Math.max(0.01, Math.min(1000, handles[selected].prop.mass + delta));
      for (const j of members) app.arena.setPropMass(handles[j], m);
      app.arena.updateHolePhysics();
      renderEdit(); save(); updCount(); return;
    }
    if (f === 'sx' || f === 'sz' || f === 'h' || f === 'dia' || f === 'hgt') {
      const newMm = Math.max(10, Math.min(1000, curSizeMm(handles[selected], f) + delta));
      for (const j of members) {
        const hj = handles[j];
        if (sizeBlockedBy(hj, sizeDimsFromValue(hj, f, newMm / 1000))) {
          status2('мешает сосед — размер нельзя увеличить'); return;
        }
      }
      for (const j of members) {
        const hj = handles[j];
        handles[j] = app.arena.resizeProp(hj, sizeDimsFromValue(hj, f, newMm / 1000));
        settleAt(handles[j], handles[j].prop.x, handles[j].prop.z);
      }
      app.arena.updateHolePhysics();
      reattachGizmo(); syncSizeHandles(); renderEdit(); save(); updCount();
      return;
    }
  }

  function nudgePanelField(f, delta) {
    if (selSet.size > 1) {
      if (!handles[selected] || !app.arena) return;
      nudgePanelFieldMulti(f, delta); return;
    }
    if (selected < 0 || !handles[selected] || !app.arena) return;
    const h = handles[selected], p = h.prop;
    const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
    if (f === 'x' || f === 'z') {
      const cur = (f === 'x' ? p.x : p.z) * 1000;
      const v = clamp(cur + delta, -app.arena.sizeW * 500, app.arena.sizeW * 500);
      const nx = f === 'x' ? v / 1000 : p.x;
      const nz = f === 'z' ? v / 1000 : p.z;
      if (nudgeBlocked(h, nx, nz)) { status2('мешает сосед — объект упёрся'); return; }
      settleAt(h, nx, nz);
      app.arena.updateHolePhysics();
    } else if (f === 'elev') {
      const cur = p.elev || 0;
      const ne = Math.max(0, cur + delta / 1000);
      if (moveElevBy(h, ne - cur)) { status2('мешает сосед — объект упёрся'); return; }
      app.arena.updateHolePhysics();
    } else if (f === 'rotX' || f === 'rotY' || f === 'rotZ') {
      const ax = f.slice(3).toLowerCase();
      const deg = clamp(h.mesh.rotation[ax] * R2D + delta, -180, 180);
      if (rotateWithCollisionGuard(h, () => { h.mesh.rotation[ax] = deg * D2R; })) return;
      app.arena.updateHolePhysics();
    } else if (f === 'sx' || f === 'sz' || f === 'h' || f === 'dia' || f === 'hgt') {
      const dims = sizeDimsFromValue(h, f, clamp(curSizeMm(h, f) + delta, 10, 1000) / 1000);
      if (sizeBlockedBy(h, dims)) { status2('мешает сосед — размер нельзя увеличить'); return; }
      handles[selected] = app.arena.resizeProp(h, dims);
      settleAt(handles[selected], handles[selected].prop.x, handles[selected].prop.z);
      app.arena.updateHolePhysics();
      reattachGizmo();
      syncSizeHandles();
      updCount();
    } else if (f === 'mass') {
      app.arena.setPropMass(h, clamp(p.mass + delta, 0.01, 1000));
      app.arena.updateHolePhysics(); // пересобрать вырезы с новой массой
    } else return;
    save();
    syncEditFields();
    syncSizeHandles();
  }

  // Н33-5: ползунок поворота — живое вращение при тяге, но ОДИН шаг undo
  // на весь драг: снапшот «до» берём на старте, пока тянем — undoBatch
  // глушит pushSnapshot внутри save(), на 'change' батч закрывается.
  function wireRotRange(range) {
    let batching = false;
    let overlap0 = false; // было ли пересечение до движения слайдера
    const apply = () => editField(range.dataset.f, range.value);
    const start = () => { if (!batching) { pushSnapshot(); batching = true; undoBatch = true; } };
    range.addEventListener('pointerdown', () => { overlap0 = penetratingNeighbor(handles[selected]); start(); });
    range.addEventListener('keydown', () => { overlap0 = penetratingNeighbor(handles[selected]); });
    range.addEventListener('input', () => { start(); apply(); });
    range.addEventListener('change', () => {
      batching = false; undoBatch = false; apply();
      // слайдер не откатывает — только предупреждаем о новом пересечении
      if (!overlap0 && penetratingNeighbor(handles[selected])) {
        status2('пересекает соседа — откат не выполнен');
      }
    });
  }

  // Обвязка окна редактирования: ввод полей, слайдеры поворотов, крупные ±
  // и флаги Закрепить/Дырка/Игнорировать другие объекты
  function bindPanelControls() {
    el.aeBody.querySelectorAll('input, select').forEach((inp) => {
      if (inp.type === 'range') { wireRotRange(inp); return; }
      inp.addEventListener('change', () => {
        const f = inp.dataset.f;
        const wasOverlap = penetratingNeighbor(handles[selected]);
        editField(f, inp.type === 'checkbox' ? inp.checked : inp.value);
        // ручной ввод — без отката; только новое пересечение сообщаем в статусе
        if (selSet.size === 1 && GEO_EDIT_FIELDS.has(f) && !wasOverlap
          && penetratingNeighbor(handles[selected])) {
          status2('пересекает соседа — откат не выполнен');
        }
      });
    });
    el.aeBody.querySelectorAll('.step-btn').forEach((btn) => {
      btn.addEventListener('click', () => nudgePanelField(btn.dataset.f, parseFloat(btn.dataset.step) * (btn.dataset.act === 'plus' ? 1 : -1)));
    });
    el.aeBody.querySelectorAll('.flag-btn[data-f]').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (selected < 0 || !handles[selected]) return;
        const f = btn.dataset.f;
        const h = handles[selected];
        const cur = f === 'pinned' ? h.prop.pinned : f === 'hole' ? h.prop.hole : h.prop.ignoreCollide;
        editField(f, !cur);
        renderEdit();
      });
    });
    // Кнопки режима закрепления (Свободно / Намертво / Ось X/Y/Z)
    el.aeBody.querySelectorAll('[data-axis]').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (selected < 0 || !handles[selected]) return;
        editField('axis', btn.dataset.axis);
      });
    });
    const texBtn = el.aeBody.querySelector('#ae-tex');
    if (texBtn) texBtn.addEventListener('click', () => el.texfile.click());
  }

  // ── Н10-2: постоянные группы (объединение объектов) ──
  // prop.group — общий id у членов группы. Отличается от временного Shift-
  // выделения (selSet): группа переживает снятие выделения и перезагрузку.
  let groupSeq = 0;
  const newGid = () => 'g' + Date.now().toString(36) + '_' + (++groupSeq);
  function groupMembersOf(gid) {
    const out = [];
    for (let j = 0; j < handles.length; j++) if (handles[j] && handles[j].prop.group === gid) out.push(j);
    return out;
  }
  // Показать «Объединить» (выбрано ≥2 и это ещё не одна целая группа) или
  // «Разгруппировать» (выбран член постоянной группы из ≥2 объектов)
  function groupBtnsSync() {
    const selIdx = [...selSet].filter((j) => handles[j]);
    const gid = selected >= 0 && handles[selected] ? handles[selected].prop.group : null;
    const members = gid ? groupMembersOf(gid) : [];
    const allOneGroup = !!gid && selIdx.length === members.length && members.every((j) => selSet.has(j));
    const canGroup = selIdx.length >= 2 && !allOneGroup;
    const canUngroup = !!(gid && members.length >= 2);
    el.aeGroup.style.display = canGroup ? '' : 'none';
    el.aeUngroup.style.display = canUngroup ? '' : 'none';
    el.aeGroupRow.style.display = (canGroup || canUngroup) ? '' : 'none';
  }
  el.aeGroup.addEventListener('click', () => {
    const idxs = [...selSet].filter((j) => handles[j]);
    if (idxs.length < 2) return;
    const gid = newGid();
    for (const j of idxs) handles[j].prop.group = gid; // Н13-2: призрак дырки больше не прячем
    if (app.arena) app.arena.updateHolePhysics(); // Н18-1: дырка группы — невидимый резак + пересборка вырезов
    save();
    renderEdit();
    status2('объединено: ' + idxs.length + ' — клик по любому выделяет всю группу');
  });
  el.aeUngroup.addEventListener('click', () => {
    if (selected < 0 || !handles[selected]) return;
    const gid = handles[selected].prop.group;
    if (!gid) return;
    const members = groupMembersOf(gid);
    for (const j of members) delete handles[j].prop.group;
    if (app.arena) app.arena.updateHolePhysics(); // Н18-1: разгруппированная дырка снова видима и режет всё
    save();
    renderEdit();
    status2('группа разобрана');
  });

  // ── Н11-1: рамка-выделение области ──
  // ЛКМ-драг по пустому месту рисует прямоугольник; при отпускании выбираются
  // все объекты, чья проекция на экран попала в рамку (члены групп подтягивают
  // всю группу; Shift — добавить к уже выделенному).
  const mqDiv = document.createElement('div');
  mqDiv.id = 'ae-marquee';
  mqDiv.style.cssText = 'position:absolute;display:none;z-index:55;border:1px dashed #9fd48a;'
    + 'background:rgba(120,200,120,.12);pointer-events:none;border-radius:2px;';
  pane.appendChild(mqDiv);
  let mqStart = null; // client-координаты угла рамки
  let mqAdd = false;  // Shift: не заменять, а дополнять выделение
  let mqOn = false;   // рамка активна (кнопка зажата)

  function mqShow(x0, y0, x1, y1) {
    const r = pane.getBoundingClientRect();
    mqDiv.style.display = 'block';
    mqDiv.style.left = (Math.min(x0, x1) - r.left) + 'px';
    mqDiv.style.top = (Math.min(y0, y1) - r.top) + 'px';
    mqDiv.style.width = Math.abs(x1 - x0) + 'px';
    mqDiv.style.height = Math.abs(y1 - y0) + 'px';
  }

  // индексы объектов, чей экранного вида бокс пересекает рамку (client-коорд.)
  function marqueePick(x0, y0, x1, y1) {
    const cam = app.rig.camera;
    const cv = canvasEl();
    const cr = cv.getBoundingClientRect();
    const w = cv.clientWidth, h = cv.clientHeight;
    const V3 = app.rig.scene.position.constructor;
    const v = new V3();
    const bx = new THREE.Box3();
    const rx0 = Math.min(x0, x1), rx1 = Math.max(x0, x1);
    const ry0 = Math.min(y0, y1), ry1 = Math.max(y0, y1);
    const hit = [];
    for (let j = 0; j < handles.length; j++) {
      if (handles[j].prop.hole && handles[j].prop.group) continue; // Н18-1: невидимую дырку группы рамка не ловит; несгруппированная видима
      bx.setFromObject(handles[j].mesh);
      if (bx.isEmpty()) continue;
      let mnx = 1e9, mny = 1e9, mxx = -1e9, mxy = -1e9;
      for (let ci = 0; ci < 8; ci++) {
        v.set((ci & 1) ? bx.max.x : bx.min.x, (ci & 2) ? bx.max.y : bx.min.y, (ci & 4) ? bx.max.z : bx.min.z).project(cam);
        const sx = cr.left + (v.x * 0.5 + 0.5) * w;
        const sy = cr.top + (-v.y * 0.5 + 0.5) * h;
        if (sx < mnx) mnx = sx;
        if (sx > mxx) mxx = sx;
        if (sy < mny) mny = sy;
        if (sy > mxy) mxy = sy;
      }
      if (mxx >= rx0 && mnx <= rx1 && mxy >= ry0 && mny <= ry1) hit.push(j);
    }
    return hit;
  }

  function marqueeApply(idxs, additive) {
    const next = additive ? new Set([...selSet].filter((j) => handles[j])) : new Set();
    for (const j of idxs) {
      next.add(j);
      const gid = handles[j].prop.group;
      if (gid) for (const gm of groupMembersOf(gid)) next.add(gm);
    }
    for (const j of selSet) if (handles[j]) handles[j].mesh.material.emissive.setHex(0x000000);
    selSet.clear();
    for (const j of next) {
      selSet.add(j);
      if (handles[j]) handles[j].mesh.material.emissive.setHex(0x2a3a2a);
    }
    selected = next.size ? [...next].pop() : -1;
    if (selected >= 0) {
      editTool = 'move';
      sizeRoot.visible = false;
      // Н16-1: у нового выделения сразу стрелки перемещения
      const mh = handles[selected];
      if (mh && !(mh.prop.hole && mh.prop.group)) { gizmo.attach(mh.mesh); gizmo.setMode('move'); } // Н18-1
      else gizmo.detach();
    } else {
      gizmo.detach();
    }
    renderEdit();
    if (next.size > 1) status2('выбрано: ' + next.size + ' — «Объединить» скрепит их в группу');
  }

  function setSelect(i, additive) {
    const prev = selected;
    // снять подсветку со всех, кто уйдёт из выделения
    for (const j of selSet) if (handles[j] && j !== i) handles[j].mesh.material.emissive.setHex(0x000000);
    if (selected >= 0 && handles[selected] && !selSet.has(selected)) handles[selected].mesh.material.emissive.setHex(0x000000);
    if (additive && i >= 0) {
      // Н9-2: Shift+клик — добавить/убрать из группы; клик по уже выбранному
      // (primary) ничего не снимает, клик по члену группы убирает его
      if (selSet.has(i) && i !== selected) selSet.delete(i);
      else { selSet.add(i); selected = i; }
    } else {
      selSet.clear();
      if (i >= 0) {
        selSet.add(i);
        // Н10-2: клик по члену постоянной группы выделяет всю группу
        const gid = handles[i].prop.group;
        if (gid) for (const j of groupMembersOf(gid)) selSet.add(j);
      }
      selected = i;
    }
    for (const j of selSet) if (handles[j]) handles[j].mesh.material.emissive.setHex(0x2a3a2a);
    if (selected >= 0) {
      // Н14-3: сброс режима заодно убирает кольца поворота, включённые
      // двойным кликом. Н15-1: сброс — только при СМЕНЕ выбора: реальный
      // двойной клик шлёт down-up-down-up и dblclick, и без этого условия
      // второй pointerdown сбрасывал режим на «перенос», после чего dblclick
      // всегда включал только кольца поворота — до размера дойти было нельзя.
      // Н16-1: в «переносе» у объекта сразу видны стрелки гизмо.
      if (i !== prev) {
        editTool = 'move';
        sizeRoot.visible = false;
        const mh = handles[selected];
        if (mh && !(mh.prop.hole && mh.prop.group)) { gizmo.attach(mh.mesh); gizmo.setMode('move'); } // Н18-1
        else gizmo.detach();
      }
    } else {
      gizmo.detach();
    }
    renderEdit();
  }

  function revealPanel(p) {
    if (p && p.style.display !== 'none' && p.scrollIntoView) p.scrollIntoView({ block: 'nearest' });
  }

  // Кнопки режима закрепления: свободно / намертво / ось X/Y/Z.
  // Ось и «намертво» взаимоисключающие — активна одна кнопка.
  function axisRow(p) { return `<div class="flag-row">
    <button type="button" class="flag-btn axis-btn${p.axis === null && !p.pinned ? ' active' : ''}" data-axis="free" title="Свободно: объект падает и движется физикой">Свободно</button>
    <button type="button" class="flag-btn axis-btn${p.pinned && !p.axis ? ' active' : ''}" data-axis="nailed" title="Намертво: объект закреплён и его не двигает физика">Намертво</button>
    <button type="button" class="flag-btn axis-btn${p.axis === 'x' ? ' active' : ''}" data-axis="x" title="Закрепить по оси X: объект не смещается, но крутится вокруг X">Ось X</button>
    <button type="button" class="flag-btn axis-btn${p.axis === 'y' ? ' active' : ''}" data-axis="y" title="Закрепить по оси Y: объект не смещается, но крутится вокруг Y">Ось Y</button>
    <button type="button" class="flag-btn axis-btn${p.axis === 'z' ? ' active' : ''}" data-axis="z" title="Закрепить по оси Z: объект не смещается, но крутится вокруг Z">Ось Z</button>
  </div>`; }

  function renderEdit() {
    if (selected < 0 || !handles[selected]) {
      el.aeDel.disabled = true;
      hidePane(editWin);
      return;
    }
    const h = handles[selected];
    const p = h.prop;
    const gid = p.group ? groupMembersOf(p.group) : [];
    // Н12-3: выбрано несколько объектов — редактируем только ОБЩИЕ черты
    // (размеры и цвет у одинаковых), позицию не трогаем: у каждого своя
    if (selSet.size > 1) {
      const members = [...selSet].filter((j) => handles[j]);
      const sameShape = members.every((j) => handles[j].prop.shape === p.shape);
      el.aeTitle.textContent = sameShape
        ? (SHAPE_NAME[p.shape] || 'Объект') + ' · ' + members.length + ' шт'
        : 'Разные объекты · ' + members.length + ' шт';
      let mhtml = '';
      if (sameShape) {
        const mm = (v) => Math.round(v * 1000);
        if (p.shape === 'box' || p.shape === 'wedge') {
          mhtml += stepRow('Ширина, мм', 'sx', mm(p.sx), { step: 5, min: 10, max: 1000 });
          mhtml += stepRow('Глубина, мм', 'sz', mm(p.sz), { step: 5, min: 10, max: 1000 });
          mhtml += stepRow('Высота, мм', 'h', mm(p.h), { step: 5, min: 10, max: 1000 });
        } else if (p.shape === 'ball') {
          mhtml += stepRow('⌀, мм', 'dia', mm(p.r * 2), { step: 5, min: 10, max: 1000 });
        } else { // cyl / cone
          mhtml += stepRow('⌀, мм', 'dia', mm(p.r * 2), { step: 5, min: 10, max: 1000 });
          mhtml += stepRow('Высота, мм', 'hgt', mm(p.hgt), { step: 5, min: 10, max: 1000 });
        }
        mhtml += stepRow('Масса, кг', 'mass', p.mass, { step: 0.05, min: 0.01, max: 1000, dec: 2 });
        mhtml += `<div class="num-row"><span class="lb">Цвет</span><input type="color" data-f="color" value="#${(p.color || 0x888888).toString(16).padStart(6, '0')}" style="width:40px;height:26px;padding:0"></div>`;
        mhtml += `<div class="flag-row">
          <button type="button" class="flag-btn${p.pinned ? ' active' : ''}" data-f="pinned" aria-pressed="${!!p.pinned}" title="Закрепить все выбранные">Закрепить</button>
          <button type="button" class="flag-btn${p.hole ? ' active' : ''}" data-f="hole" aria-pressed="${!!p.hole}" title="Дырка: сделать все выбранные вырезанием">Дырка</button>
          <button type="button" class="flag-btn${p.ignoreCollide ? ' active' : ''}" data-f="ignoreCollide" aria-pressed="${!!p.ignoreCollide}" title="Игнорировать другие объекты: все выбранные не сталкиваются с роботом и пропами, но остаются на полу">Игнорировать другие объекты</button>
        </div>`;
        mhtml += axisRow(p);
        el.aeTitle.title = 'Правки применятся ко всем выбранным; позиция у каждого своя';
      } else {
        el.aeTitle.title = 'Типы различаются — общих размеров нет';
      }
      el.aeBody.innerHTML = mhtml;
      el.aeDel.disabled = false;
      ensureTab(addPop);
      showAnimated(editWin);
      revealPanel(editWin);
      groupBtnsSync();
      bindPanelControls();
      return;
    }
    el.aeTitle.textContent = (SHAPE_NAME[p.shape] || 'Объект')
      + (gid.length >= 2 ? ' · группа ' + gid.length : '');
    el.aeTitle.title = 'Объект можно тащить по полю; двойной клик — гизмо (перенос / поворот / размер)';
    let html = '';
    // Координаты X/Y/Z и размеры — крупные ± по бокам поля (ручной ввод
    // не блокируется). Y — высота низа объекта (то, что раньше было «Низ (Y)»).
    html += stepRow('X, мм', 'x', Math.round(p.x * 1000), { step: 5, min: -app.arena.sizeW * 500, max: app.arena.sizeW * 500 });
    html += stepRow('Y, мм', 'elev', Math.round((p.elev || 0) * 1000), { step: 5, min: 0, max: 1500, title: 'Высота низа объекта, мм' });
    html += stepRow('Z, мм', 'z', Math.round(p.z * 1000), { step: 5, min: -app.arena.sizeD * 500, max: app.arena.sizeD * 500 });
    html += rotRow('Поворот X, °', 'rotX', +(h.mesh.rotation.x * R2D).toFixed(0));
    html += rotRow('Поворот Y, °', 'rotY', +(h.mesh.rotation.y * R2D).toFixed(0));
    html += rotRow('Поворот Z, °', 'rotZ', +(h.mesh.rotation.z * R2D).toFixed(0));
    // размеры
    const mm = (v) => Math.round(v * 1000);
    if (p.shape === 'box') {
      html += stepRow('Ширина, мм', 'sx', mm(p.sx), { step: 5, min: 10, max: 1000 });
      html += stepRow('Глубина, мм', 'sz', mm(p.sz), { step: 5, min: 10, max: 1000 });
      html += stepRow('Высота, мм', 'h', mm(p.h), { step: 5, min: 10, max: 1000 });
    } else if (p.shape === 'ball') {
      html += stepRow('⌀, мм', 'dia', mm(p.r * 2), { step: 5, min: 10, max: 1000 });
    } else { // cyl / cone
      html += stepRow('⌀, мм', 'dia', mm(p.r * 2), { step: 5, min: 10, max: 1000 });
      html += stepRow('Высота, мм', 'hgt', mm(p.hgt), { step: 5, min: 10, max: 1000 });
    }
    html += plainRow('Масса, кг', 'mass', p.mass, { step: 0.05, min: 0.01, max: 1000, w: 96 });
    html += colorRow('Цвет', 'color', '#' + (p.color || 0x888888).toString(16).padStart(6, '0'));
    // Три крупные переключателя флагов; .active — включено.
    html += `<div class="flag-row">
      <button type="button" class="flag-btn${p.pinned ? ' active' : ''}" data-f="pinned" aria-pressed="${!!p.pinned}" title="Закрепить объект: он не падает и его не двигает физика">Закрепить</button>
      <button type="button" class="flag-btn${p.hole ? ' active' : ''}" data-f="hole" aria-pressed="${!!p.hole}" title="Дырка: в пересекаемых объектах появляется сквозной проём">Дырка</button>
      <button type="button" class="flag-btn${p.ignoreCollide ? ' active' : ''}" data-f="ignoreCollide" aria-pressed="${!!p.ignoreCollide}" title="Игнорировать другие объекты: не сталкивается с роботом и пропами, но остаётся на полу">Игнорировать другие объекты</button>
    </div>`;
    html += axisRow(p);
    html += `<div class="ap-row">
      <button id="ae-tex">${bi('image')} Текстура…</button>
    </div>`;
    el.aeBody.innerHTML = html;
    // Н18-1 (частичный откат Н17-1): у НЕсгруппированной дырки поля позиции
    // и поворота активны — её можно двигать. Сгруппированная — блокированы
    // (двигается только с группой); размер/цвет/масса/флаги доступны обеим.
    if (p.hole && p.group) {
      el.aeBody.querySelectorAll(
        'input[data-f="x"],input[data-f="z"],input[data-f="elev"],input[data-f="rotX"],input[data-f="rotY"],input[data-f="rotZ"],'
        + '.step-btn[data-f="x"],.step-btn[data-f="z"],.step-btn[data-f="elev"],.step-btn[data-f="rotX"],.step-btn[data-f="rotY"],.step-btn[data-f="rotZ"]',
      ).forEach((inp) => { inp.disabled = true; });
    }
    el.aeDel.disabled = false;
    ensureTab(addPop);
    showAnimated(editWin);
    revealPanel(editWin);
    groupBtnsSync(); // Н10-2: показываем «Объединить»/«Разгруппировать» по ситуации
    bindPanelControls();
  }

  // обновить числа в открытом окне (после стрелок/гизмо) — без пересоздания
  function syncEditFields() {
    if (selected < 0 || editWin.style.display === 'none') return;
    const h = handles[selected];
    if (!h) return;
    const p = h.prop;
    const setV = (f, v) => {
      // Н33-5: у поворота два поля (число + ползунок) — обновляем оба,
      // но не то, которое сейчас в фокусе (его тянет пользователь)
      el.aeBody.querySelectorAll(`input[data-f="${f}"]`).forEach((inp) => {
        if (document.activeElement !== inp) inp.value = v;
      });
    };
    setV('x', Math.round(p.x * 1000));
    setV('z', Math.round(p.z * 1000));
    setV('elev', Math.round((p.elev || 0) * 1000));
    setV('rotX', +(h.mesh.rotation.x * R2D).toFixed(0));
    setV('rotY', +(h.mesh.rotation.y * R2D).toFixed(0));
    setV('rotZ', +(h.mesh.rotation.z * R2D).toFixed(0));
    setV('mass', p.mass);
    // габариты (в мм) — чтобы ± кнопки и ввод показывали актуальные значения
    setV('sx', Math.round((p.sx || 0) * 1000));
    setV('sz', Math.round((p.sz || 0) * 1000));
    setV('h', Math.round((p.h || 0) * 1000));
    setV('dia', Math.round((p.r || 0) * 2000));
    setV('hgt', Math.round((p.hgt || 0) * 1000));
    // флаги Закрепить/Дырка/Игнорировать другие объекты — актуальные состояния
    el.aeBody.querySelectorAll('.flag-btn[data-f]').forEach((b) => {
      const f = b.dataset.f;
      const on = f === 'pinned' ? p.pinned : f === 'hole' ? p.hole : p.ignoreCollide;
      const label = f === 'pinned' ? 'Закрепить' : f === 'hole' ? 'Дырка' : 'Игнорировать другие объекты';
      b.classList.toggle('active', !!on);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
      b.textContent = label;
    });
    // кнопки режима закрепления (Свободно / Намертво / Ось X/Y/Z)
    el.aeBody.querySelectorAll('[data-axis]').forEach((b) => {
      const v = b.dataset.axis;
      const on = v === 'free' ? (p.axis === null && !p.pinned)
        : v === 'nailed' ? (p.pinned && !p.axis)
        : p.axis === v;
      b.classList.toggle('active', on);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
  }

  // запись поля из окна редактирования
  function editField(f, v) {
    if (selected < 0 || !app.arena) return;
    const num = (def, a, b) => {
      const n = parseFloat(v);
      return Number.isFinite(n) ? Math.max(a, Math.min(b, n)) : def;
    };
    // Н12-3: мульти-правка — размер/цвет/закрепление применяются ко ВСЕМ
    // выбранным; позицию и поворот в мульти-режиме не меняем
    if (selSet.size > 1) {
      const members = [...selSet].filter((j) => handles[j]);
      if (f === 'color') {
        for (const j of members) app.arena.setObjColor(handles[j], parseInt(v.slice(1), 16));
      } else if (f === 'pinned') {
        for (const j of members) app.arena.setPinned(handles[j], !!v);
      } else if (f === 'mass') {
        const m = num(0.01, 0.01, 1000);
        for (const j of members) app.arena.setPropMass(handles[j], m);
        app.arena.updateHolePhysics();
        renderEdit(); save(); updCount(); return;
      } else if (f === 'ignoreCollide') {
        for (const j of members) app.arena.setIgnoreCollide(handles[j], !!v);
        app.arena.updateHolePhysics();
        renderEdit(); save(); updCount(); return;
      } else if (f === 'ignore') {
        for (const j of members) app.arena.setIgnore(handles[j], !!v);
        app.arena.updateHolePhysics();
        renderEdit(); save(); updCount(); return;
      } else if (f === 'hole') {
        for (const j of members) {
          handles[j].prop.hole = !!v;
          handles[j] = app.arena.resizeProp(handles[j], {});
        }
        app.arena.updateHolePhysics();
        reattachGizmo(); syncSizeHandles(); renderEdit(); save(); updCount(); return;
      } else if (f === 'axis') {
        for (const j of members) {
          const hj = handles[j];
          if (v === 'nailed') app.arena.setPinned(hj, true);
          else app.arena.setAxis(hj, v === 'free' ? null : v);
        }
        app.arena.updateHolePhysics();
        renderEdit(); save(); updCount(); return;
      } else if (f === 'sx' || f === 'sz' || f === 'h' || f === 'dia' || f === 'hgt') {
        const m = num(10, 10, 1000) / 1000; // ПН9-4: объекты до 1000 мм
        const p0 = handles[selected].prop;
        const dims = (p0.shape === 'box' || p0.shape === 'wedge')
          ? (f === 'sx' ? { sx: m } : f === 'sz' ? { sz: m } : { h: m })
          : (f === 'dia' ? { r: m / 2 } : { hgt: m });
        for (const j of members) {
          handles[j] = app.arena.resizeProp(handles[j], dims);
          settleAt(handles[j], handles[j].prop.x, handles[j].prop.z); // посадка после роста
        }
        reattachGizmo(); // Н16-1: выбранному объекту пересоздали меш — гизмо на новый
        app.arena.updateHolePhysics(); // у дырок мог измениться вырез
        renderEdit(); // обновить поля под новые значения
        save();
        updCount();
      }
      return;
    }
    const h = handles[selected];
    const p = h.prop;
    // Н18-1 (частичный откат Н17-1): позицию/поворот запрещаем только
    // СГРУППИРОВАННОЙ дырке (двигается лишь с группой). Размер, цвет,
    // «закреплено» и сама галочка «дырка» доступны всегда.
    if (p.hole && p.group && (f === 'x' || f === 'z' || f === 'elev' || f.slice(0, 3) === 'rot')) return;
    if (f === 'x') {
      const nx = num(p.x * 1000, -app.arena.sizeW * 500, app.arena.sizeW * 500) / 1000;
      settleAt(h, nx, p.z);
    } else if (f === 'z') {
      const nz = num(p.z * 1000, -app.arena.sizeD * 500, app.arena.sizeD * 500) / 1000;
      settleAt(h, p.x, nz);
    } else if (f === 'elev') {
      app.arena.moveProp(h, p.x, p.z, Math.max(0, num(0, 0, 1500)) / 1000);
      p.manualElev = true; // Н23-3: высота задана вручную — X/Z её сохраняют
    } else if (f === 'rotX' || f === 'rotY' || f === 'rotZ') {
      const ax = f.slice(3).toLowerCase(); // rotX → x
      h.mesh.rotation[ax] = num(0, -180, 180) * D2R;
      applyBodyFromMesh(h);
      settleAt(h, p.x, p.z); // пересесть на опору после поворота
    } else if (f === 'sx' || f === 'sz' || f === 'h' || f === 'dia' || f === 'hgt') {
      const m = num(10, 10, 1000) / 1000; // ПН9-4: объекты до 1000×1000×1000 мм
      let dims;
      if (p.shape === 'box' || p.shape === 'wedge') dims = f === 'sx' ? { sx: m } : f === 'sz' ? { sz: m } : { h: m };
      else dims = f === 'dia' ? { r: m / 2 } : { hgt: m };
      handles[selected] = app.arena.resizeProp(h, dims);
      settleAt(handles[selected], handles[selected].prop.x, handles[selected].prop.z);
      app.arena.updateHolePhysics(); // дырка с новым размером → пересчитать вырезы
      reattachGizmo(); // Н16-1: меш пересоздан — гизмо на новый
      syncSizeHandles(); // Н19-3: маркеры размера — на новые габариты/позицию
      renderEdit();
      save();
      updCount();
      return;
    } else if (f === 'color') {
      app.arena.setObjColor(h, parseInt(v.slice(1), 16));
    } else if (f === 'pinned') {
      app.arena.setPinned(h, !!v);
    } else if (f === 'mass') {
      app.arena.setPropMass(h, num(0.01, 0.01, 1000));
      app.arena.updateHolePhysics(); // пересобрать вырезы с новой массой
    } else if (f === 'ignoreCollide') {
      app.arena.setIgnoreCollide(h, !!v);
      app.arena.updateHolePhysics();
    } else if (f === 'ignore') {
      app.arena.setIgnore(h, !!v);
      app.arena.updateHolePhysics();
    } else if (f === 'hole') {
      // Н9-2: переключение «дырка ↔ сплошной» — пересоздаём объект (меш и тело
      // строятся по-разному), затем пересчитываем вырезы в соседних боксах
      p.hole = !!v;
      handles[selected] = app.arena.resizeProp(h, {});
      app.arena.updateHolePhysics();
      reattachGizmo(); // Н16-3: объект стал дыркой — гизмо снимается (reattachGizmo видит hole)
      syncSizeHandles(); // Н19-3: меш пересоздан — маркеры на новое место
      renderEdit();
      save();
      updCount();
      return;
    } else if (f === 'axis') {
      // Свободно/Намертво/Ось X/Y/Z — взаимоисключающие, пересоздаём тело+
      // якорь+хендж. renderEdit обновит активную кнопку режима.
      if (v === 'nailed') app.arena.setPinned(h, true);
      else app.arena.setAxis(h, v === 'free' ? null : v);
      app.arena.updateHolePhysics();
      renderEdit();
      save();
      updCount();
      return;
    } else {
      return;
    }
    if (app.arena) app.arena.updateHolePhysics(); // Н9-2: позиция/поворот могли задеть вырезы
    save();
    syncEditFields();
    syncSizeHandles(); // Н19-3: объект сдвинулся/вырос полем — маркеры следом (иначе тянешь маркер со старой точки)
  }

  // текстура выбранного объекта (кнопка в окне редактирования)
  el.texfile.addEventListener('change', (e) => {
    const f = e.target.files[0];
    e.target.value = '';
    if (!f || selected < 0 || !app.arena) return;
    const img = new Image();
    img.onload = () => {
      if (selected < 0) return;
      app.arena.setObjImage(handles[selected], img);
      renderEdit();
      save();
    };
    img.src = URL.createObjectURL(f);
  });

  el.aeDel.addEventListener('click', deleteSelected);

  // ── Копия объекта (Н8-3): дубликат рядом с оригиналом, со всеми размерами,
  // цветом, поворотами и рисунком. Alt+тащить — та же копия «на лету».
  // Н9-2/Н9-3: работает и для группы (Shift-выделение) — раскладка копий
  // повторяет оригинал (общий сдвиг).
  function duplicateOne(i, forcedD) {
    const a = app.arena;
    const p = handles[i].prop;
    const ext = isRound(p.shape) ? p.r : Math.max(p.sx || 0, p.sz || 0) / 2;
    const rad = (q) => (isRound(q.shape) ? q.r : Math.max(q.sx || 0, q.sz || 0) / 2);
    let x = p.x, z = p.z;
    if (forcedD) {
      x += forcedD.dx; z += forcedD.dz;
    } else {
      // свободный сдвиг: перебираем направления, куда не налезаем на соседей
      const step = ext * 2 + 0.04;
      const busy = (bx, bz) => handles.some((h) =>
        Math.hypot(h.prop.x - bx, h.prop.z - bz) < rad(h.prop) + ext + 0.005);
      for (const [dx, dz] of [[step, 0], [-step, 0], [0, step], [0, -step], [step, step], [-step, -step]]) {
        if (!busy(p.x + dx, p.z + dz)) { x = p.x + dx; z = p.z + dz; break; }
      }
    }
    x = Math.max(-a.sizeW / 2 + ext, Math.min(a.sizeW / 2 - ext, x));
    z = Math.max(-a.sizeD / 2 + ext, Math.min(a.sizeD / 2 - ext, z));
    const nh = a.addProp({
      shape: p.shape, x, z, sx: p.sx, sz: p.sz, h: p.h, r: p.r, hgt: p.hgt,
      color: p.color, wall: p.wall, pinned: p.pinned, hole: !!p.hole,
      rotX: p.rotX || 0, rotY: p.rotY || 0, rotZ: p.rotZ || 0, elev: p.elev || 0,
      mass: p.mass, ignore: !!p.ignore, ignoreCollide: !!p.ignoreCollide,
      axis: p.axis || null,
    });
    handles.push(nh);
    // рисунок с оригинала: живой канвас клонируем, иначе — dataURL + штатное восстановление
    if (p._texCanvas) {
      const sc = p._texCanvas;
      const c = document.createElement('canvas');
      c.width = sc.width; c.height = sc.height;
      c.getContext('2d').drawImage(sc, 0, 0);
      remapBoxAtlasUV(nh.mesh.geometry);
      nh.prop._texCanvas = c;
      const tex = new THREE.CanvasTexture(c);
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.anisotropy = 8;
      nh.prop._tex = tex;
      nh.mesh.material.color.setHex(0xffffff);
      nh.mesh.material.map = tex;
      nh.mesh.material.needsUpdate = true;
      a.syncObjTexData(nh); // dataURL в prop — рисунок переживёт перезагрузку
    } else if (p.tex) {
      nh.prop.tex = p.tex;
      a.restoreObjTexture(nh);
    }
    return nh;
  }

  function duplicateSelected() {
    if (!app.arena) return false;
    const targets = selSet.size > 1 ? [...selSet].filter((j) => handles[j]) : (selected >= 0 ? [selected] : []);
    if (!targets.length) return false;
    const first = duplicateOne(targets[0], null);
    const created = [first];
    if (targets.length > 1) {
      const d = { dx: first.prop.x - handles[targets[0]].prop.x, dz: first.prop.z - handles[targets[0]].prop.z };
      for (let k = 1; k < targets.length; k++) created.push(duplicateOne(targets[k], d));
    }
    // Н10-2: копии членов группы получают НОВЫЕ общие id — копия группы
    // движется как своя группа и не скреплена с оригиналом
    const gidMap = {};
    created.forEach((nh, k) => {
      const g = handles[targets[k]] && handles[targets[k]].prop.group;
      if (g) nh.prop.group = gidMap[g] || (gidMap[g] = newGid());
    });
    app.arena.updateHolePhysics(); // копия-дырка могла появиться внутри боксов
    for (const j of selSet) if (handles[j]) handles[j].mesh.material.emissive.setHex(0x000000);
    selSet.clear();
    for (const nh of created) {
      const idx = handles.indexOf(nh);
      selSet.add(idx);
      nh.mesh.material.emissive.setHex(0x2a3a2a);
    }
    selected = handles.length - 1;
    selSet.add(selected);
    closePop();
    renderEdit(); // Н12-1: гизмо не прикрепляем — только окно редактирования
    save();
    updCount();
    status2(created.length > 1 ? 'копии группы созданы' : 'копия создана — тащите на место');
    return true;
  }
  el.aeDup.addEventListener('click', duplicateSelected);

  // ── Загрузка/сохранение препятствий арены ──
  function clearHandles() {
    if (handlesArena) for (const h of handles) handlesArena.removeProp(h);
    handles = [];
    handlesArena = null;
    selSet.clear(); // Н9-2: индексы умерли — группа тоже
    selected = -1;
  }

  function loadFor(arena) {
    clearHandles();
    closeRouteWin(); // Н31-1: маркеры другой арены — окно редактирования закрыть
    closeLightWin(); // Н32-1: лампы другой арены — окно тоже закрыть
    // Н20: смена арены / перезагрузка — история не переносится
    undoStack = [];
    redoStack = [];
    lastSer = null;
    if (!arena || !arena._scene) return;
    handlesArena = arena;
    let arr = [];
    try { arr = JSON.parse(localStorage.getItem(propsKey(arena.name)) || '[]'); } catch { /* пусто */ }
    if (!Array.isArray(arr)) arr = [];
    for (const p of arr.slice(0, 64)) {
      if (!Number.isFinite(p.x) || !Number.isFinite(p.z)) continue;
      const desc = p.shape ? p : legacyToProp(p);
      const h = arena.addProp({
        ...desc,
        rotX: p.rotX || 0, rotY: p.rotY || 0, rotZ: p.rotZ || 0,
      });
      if (desc.tex) arena.restoreObjTexture(h);
      handles.push(h);
    }
    // Н9-2: в сохранении есть дырки — пересчитать вырезы в пересечённых боксах
    if (arr.some((p) => p && p.hole)) arena.updateHolePhysics();
    // краска: восстанавливаем поверх базовой разметки. Формат — старый
    // (голый dataURL пола) или новый ({ paint, layers: {key: dataURL} }).
    let paintRaw = null;
    try { paintRaw = localStorage.getItem(paintKey(arena.name)); } catch { /* пусто */ }
    if (paintRaw) {
      if (paintRaw.startsWith('{')) {
        try {
          const obj = JSON.parse(paintRaw);
          if (obj.paint) arena.restorePaint(obj.paint);
          arena.restoreMeshLayers(obj.layers);
        } catch { /* битая запись — пропускаем */ }
      } else {
        arena.restorePaint(paintRaw);
      }
    }
    syncPlates();
    lastSer = JSON.stringify(serializeProps()); // Н20: базовая точка undo
    lastPSer = null; // Н20-3: базу краски измеряем лениво (LS держит сохранённое состояние)
  }

  // ── Н20-3: краска в undo. Базу краски берём лениво из LS (paintKey): там
  // последнее СОХРАНЁННОЕ состояние. Жадный paintDataURL() в loadFor не годится —
  // restorePaint рисует асинхронно (Image.onload), и в момент загрузки канвас
  // содержит только базовую разметку. Старый формат записи — голый dataURL пола.
  function lsRawPaint() {
    try {
      const raw = localStorage.getItem(paintKey(app.arena.name));
      if (!raw) return JSON.stringify({ paint: null, layers: {} });
      return raw.startsWith('{') ? raw : JSON.stringify({ paint: raw, layers: {} });
    } catch { return JSON.stringify({ paint: null, layers: {} }); }
  }
  function paintSer() {
    const a = app.arena;
    if (!a) return JSON.stringify({ paint: null, layers: {} });
    const url = a.paintDataURL();
    const layers = a.meshLayerDataURLs ? a.meshLayerDataURLs() : {};
    return JSON.stringify({ paint: url || null, layers });
  }
  function pushSnapshot() {
    if (lastPSer === null) lastPSer = lsRawPaint(); // база краски — что было сохранено
    // Н20-3: внутри составной операции (кнопка «стереть краску») стек пишет
    // сам обработчик одним снапшотом — здесь только сбрасываем redo
    if (undoBatch) { redoStack.length = 0; return; }
    undoStack.push({ p: lastSer, a: lastPSer });
    if (undoStack.length > UNDO_MAX) undoStack.shift();
    redoStack.length = 0;
  }

  // Н20: единая сериализация расстановки — и в LS, и для undo-снапшотов
  function serializeProps() {
    return handles.map((h) => {
      const p = h.prop;
      // поворот берём из меша — гизмо крутит именно его (эuler XYZ)
      const rx = +h.mesh.rotation.x.toFixed(4), ry = +h.mesh.rotation.y.toFixed(4), rz = +h.mesh.rotation.z.toFixed(4);
      return {
        shape: p.shape, x: +p.x.toFixed(4), z: +p.z.toFixed(4), sx: p.sx, sz: p.sz, h: p.h, r: p.r, hgt: p.hgt,
        color: p.color, wall: p.wall, pinned: p.pinned, hole: p.hole || undefined,
        rotX: rx, rotY: ry, rotZ: rz,
        elev: +(p.elev || 0).toFixed(3), tex: p.tex || undefined,
        manualElev: p.manualElev || undefined, // Н23-3: ручная высота переживает сохранение
        mass: Number.isFinite(p.mass) ? p.mass : undefined, // этап 4: масса в сохранении
        ignore: p.ignore || undefined, // этап 4: «игнор коллизий»
        ignoreCollide: !!p.ignoreCollide, // «только пол»
        axis: p.axis || undefined, // осевое закрепление (null — свободно/намертво)
        group: p.group || undefined, // Н10-2: группа переживает перезагрузку
      };
    });
  }

  function save() {
    try {
      const data = serializeProps();
      if (!app.arena) return;
      // Н20: undo — расстановка изменилась с прошлого save(): прежнее
      // состояние в стек, redo сбрасывается (история ветвится заново)
      const ser = JSON.stringify(data);
      if (lastSer !== null && ser !== lastSer) {
        pushSnapshot();
        lastSer = ser;
      }
      try {
        localStorage.setItem(propsKey(app.arena.name), JSON.stringify(data));
      } catch (e) {
        // Н4: квота localStorage переполнена (обычно — большие tex-картинки).
        // Жертвуем картинками, но сохраняем расстановку/цвета/размеры — иначе
        // при переполнении молча терялось ВСЁ, включая последние рисунки.
        const light = data.map(({ tex, ...rest }) => rest);
        try { localStorage.setItem(propsKey(app.arena.name), JSON.stringify(light)); } catch { /* совсем нет места */ }
        void e;
      }
    } catch { /* пусто */ }
  }

  function savePaint() {
    try {
      if (!app.arena) return;
      const url = app.arena.paintDataURL();
      const layers = app.arena.meshLayerDataURLs ? app.arena.meshLayerDataURLs() : {};
      const hasLayers = Object.keys(layers).length > 0;
      // Н20-3: undo — краска изменилась с прошлого savePaint()/загрузки
      const pser = JSON.stringify({ paint: url || null, layers });
      if (lastPSer === null) lastPSer = lsRawPaint();
      if (pser !== lastPSer) {
        pushSnapshot();
        lastPSer = pser;
      }
      if (!url && !hasLayers) {
        localStorage.removeItem(paintKey(app.arena.name));
        return;
      }
      localStorage.setItem(paintKey(app.arena.name), JSON.stringify({ paint: url, layers }));
    } catch { /* переполнение квоты — краска просто не сохранится */ }
  }

  function saveAll() {
    save();
    savePaint();
    persistRoute();
    status2('сохранено');
  }

  // ── Н20: откат/повтор расстановки. applyState НЕ через save()/savePaint():
  // пишем LS и пересобираем handle'ы напрямую — иначе сам откат попал бы в
  // историю. Н20-3: снапшот { p: расстановка, a: краска } — восстанавливаем
  // обе части; краска объектов (tex) едет внутри расстановки сама.
  function applyState(snap) {
    const a = app.arena;
    if (!a || !a._scene) return;
    let ser = snap, pl = null;
    try {
      if (snap && typeof snap === 'object' && !Array.isArray(snap)) {
        ser = snap.p;           // новый формат { p, a }
        if (typeof snap.a === 'string') pl = JSON.parse(snap.a);
      }
    } catch { /* битая краска — восстанавливаем только расстановку */ }
    let arr = [];
    try { arr = JSON.parse(ser); } catch { return; }
    if (!Array.isArray(arr)) return;
    try { localStorage.setItem(propsKey(a.name), ser); } catch { /* нет места — в памяти всё равно откатим */ }
    // краска: LS и канвасы приводим к снапшоту (Н20-3)
    if (typeof snap.a === 'string') {
      try {
        if (pl && pl.paint) localStorage.setItem(paintKey(a.name), snap.a);
        else localStorage.removeItem(paintKey(a.name));
      } catch { /* нет места */ }
      a.clearPaint();
      a.clearMeshLayers();
      if (pl && pl.paint) a.restorePaint(pl.paint);
      if (pl && pl.layers) a.restoreMeshLayers(pl.layers);
    }
    clearHandles();
    handlesArena = a;
    for (const p of arr.slice(0, 64)) {
      if (!Number.isFinite(p.x) || !Number.isFinite(p.z)) continue;
      const desc = p.shape ? p : legacyToProp(p);
      const h = a.addProp({ ...desc, rotX: p.rotX || 0, rotY: p.rotY || 0, rotZ: p.rotZ || 0 });
      if (desc.tex) a.restoreObjTexture(h);
      handles.push(h);
    }
    // дырки в откатываемой расстановке — пересчитать вырезы
    if (arr.some((p) => p && p.hole)) a.updateHolePhysics();
    setSelect(-1); // выделение умерло вместе со старыми handle'ами
    syncPlates();
    updCount();
    lastSer = ser;
    // Н20-3: база краски теперь равна снапшоту (legacy-снапшот без краски —
    // измеряем фактическое состояние канвасов)
    lastPSer = (snap && typeof snap.a === 'string') ? snap.a : paintSer();
  }

  function undo() {
    if (!handlesArena || !undoStack.length) { status2('нечего отменять'); return false; }
    // текущее — на повтор
    redoStack.push({ p: JSON.stringify(serializeProps()), a: paintSer() });
    applyState(undoStack.pop());
    status2('отменено');
    return true;
  }

  function redo() {
    if (!handlesArena || !redoStack.length) { status2('нечего повторять'); return false; }
    // откатенное — снова в историю
    undoStack.push({ p: JSON.stringify(serializeProps()), a: paintSer() });
    applyState(redoStack.pop());
    status2('повторено');
    return true;
  }

  // ── Маршрут и правила (трассы: старт/финиш + чекпоинты; зоны: выход/финиш) ──
  // Н5: различаем арены по возможностям судьи (track/exit), а не по имени.
  // Н19-5: у трасс появляется отдельный финиш, у арен с выходом — свой старт.
  // Н40: единый доступ к чекпоинтам — у трасс (track.checkpoints) и у
  // арен с выходом (judge.checkpoints; лабиринт/кегли). Возвращает массив или null.
  function routeCheckpoints(a) {
    if (!a || !a.judge) return null;
    if (a.judge.track) return a.judge.track.checkpoints;
    if (Array.isArray(a.judge.checkpoints)) return a.judge.checkpoints;
    return null;
  }
  function cpDefaultR(a) { return a.judge.track ? 0.12 : 0.3; }

  function pickRouteMarker(p) {
    const a = app.arena;
    if (!a || !a.judge) return null;
    if (a.judge.track) {
      const t = a.judge.track;
      const cand = [{ kind: 'start', x: t.start.x, z: t.start.z, r: 0.18 }];
      if (t.finish) cand.push({ kind: 'finish', x: t.finish.x, z: t.finish.z, r: 0.18 });
      t.checkpoints.forEach((c, i) => cand.push({ kind: 'cp', i, x: c.x, z: c.z, r: 0.15 }));
      let best = null, bd = Infinity;
      for (const c of cand) {
        const d = Math.hypot(p.x - c.x, p.z - c.z);
        if (d < c.r && d < bd) { bd = d; best = c; }
      }
      return best;
    }
    if (a.judge.exit) {
      const e = a.judge.exit;
      const sp = a.startPose;
      const cps = routeCheckpoints(a);
      // выход (крупная зона), старт и чекпоинты — кто ближе к курсору, тот и тащим
      const cand = [
        { kind: 'exit', x: e.x, z: e.z, r: 0.45 },
        { kind: 'start', x: sp.x, z: sp.z, r: 0.18 },
      ];
      if (cps) cps.forEach((c, i) => cand.push({ kind: 'cp', i, x: c.x, z: c.z, r: 0.25 }));
      let best = null, bd = Infinity;
      for (const c of cand) {
        const d = Math.hypot(p.x - c.x, p.z - c.z);
        if (d < c.r && d < bd) { bd = d; best = c; }
      }
      return best;
    }
    return null;
  }

  function routeMarkerMove(p) {
    const a = app.arena;
    const x = Math.max(-a.sizeW / 2 + 0.1, Math.min(a.sizeW / 2 - 0.1, p.x));
    const z = Math.max(-a.sizeD / 2 + 0.1, Math.min(a.sizeD / 2 - 0.1, p.z));
    if (routeDrag.kind === 'start') {
      a.startPose.x = x; a.startPose.z = z;
      if (a.judge.track) { a.judge.track.start.x = x; a.judge.track.start.z = z; }
    } else if (routeDrag.kind === 'finish') {
      // Н19-5: отдельный финиш трассы
      const f = a.judge.track && a.judge.track.finish;
      if (f) { f.x = x; f.z = z; }
    } else if (routeDrag.kind === 'cp') {
      const cps = routeCheckpoints(a);
      if (cps && cps[routeDrag.i]) { cps[routeDrag.i].x = x; cps[routeDrag.i].z = z; }
    } else if (routeDrag.kind === 'exit') {
      a.judge.exit.x = x; a.judge.exit.z = z;
    }
    a._composite(); // перерисовать базу (маркеры) поверх слоя краски
    syncRouteFields(); // Н31-1: окно маркера показывает живые координаты
  }

  function persistRoute() {
    const a = app.arena;
    if (!a || !a.judge) return;
    // маршрут хранится по имени арены — «Восьмёрка» не перетирает «Линию»
    if (a.judge.track) {
      const t = a.judge.track;
      saveRoute(a.name, {
        start: { x: +t.start.x.toFixed(3), z: +t.start.z.toFixed(3), yaw: a.startPose.yawDeg || 0 },
        finish: t.finish // Н19-5: null — финиш совмещён со стартом
          ? { x: +t.finish.x.toFixed(3), z: +t.finish.z.toFixed(3) }
          : null,
        cps: t.checkpoints.map((c) => ({ x: +c.x.toFixed(3), z: +c.z.toFixed(3), r: +(c.r ?? 0.12).toFixed(3) })),
        rules: { ...a.judge.rules },
      });
    } else if (a.judge.exit) {
      const cps = routeCheckpoints(a);
      saveRoute(a.name, {
        exit: { x: +a.judge.exit.x.toFixed(3), z: +a.judge.exit.z.toFixed(3) },
        start: { x: +a.startPose.x.toFixed(3), z: +a.startPose.z.toFixed(3), yaw: a.startPose.yawDeg || 0 }, // Н19-5/Н31-1
        cps: cps ? cps.map((c) => ({ x: +c.x.toFixed(3), z: +c.z.toFixed(3), r: +(c.r ?? 0.3).toFixed(3) })) : [],
        rules: { ...a.judge.rules },
      });
    }
    // Н40: 3D-стрелки маршрута обновляются после любого сохранения маршрута
    if (typeof app.updateRouteArrows === 'function') app.updateRouteArrows();
  }

  function syncRulesUI() {
    const a = app.arena;
    const isLine = !!a && a.judge && !!a.judge.track;
    const isMaze = !!a && a.judge && !!a.judge.exit;
    const cps = routeCheckpoints(a);
    if (!isLine && !isMaze) return;
    const R = a.judge.rules || {};
    el.rtime.value = R.timeLimit || 0;
    el.rmax.value = isLine ? (R.maxOffs || 0) : (R.maxHits || 0);
    el.rmaxlbl.textContent = isLine ? 'Макс. сходов' : 'Макс. столкновений';
    // Н40: чекпоинты есть у всех арен (у трасс — track.checkpoints, у зон —
    // judge.checkpoints), поэтому пункты управления показываем везде
    const hasCps = !!cps;
    el.rcpsRow.style.display = hasCps ? '' : 'none';
    if (hasCps) el.rcps.checked = R.requireCheckpoints !== false;
    // Н19-5: отдельный финиш — только у трасс; у арен с выходом старт
    // двигается прямо на поле (маркер-ручка)
    el.rcpadd.style.display = hasCps ? '' : 'none';
    el.rcpdel.style.display = hasCps ? '' : 'none';
    el.rfin.style.display = isLine ? '' : 'none';
    setCpAdd(false);
    updFinBtn();
    syncRouteFields(); // Н22-6: числа старта/финиша/чекпоинтов по текущей арене
  }

  // Н19-5: режим «клик по полю ставит чекпоинт»
  let cpAddMode = false;
  function setCpAdd(on) {
    cpAddMode = !!on && !!(app.arena && app.arena.judge && routeCheckpoints(app.arena));
    el.rcpadd.classList.toggle('active', cpAddMode);
    el.rcpadd.innerHTML = bi('plus') + (cpAddMode ? ' Чекпоинт: клик по полю' : ' Чекпоинт');
  }

  // Н32-3: режим «клик по полю ставит источник света» (как чекпоинты)
  let lightAddMode = false;
  function setLightAdd(on) {
    lightAddMode = !!on && !!app.arena;
    if (lightAddMode) setStamp(null); // не совмещаем с штампом лампы
    el.lplace.classList.toggle('active', lightAddMode);
    el.lplace.innerHTML = bi('bulb') + (lightAddMode ? ' Установить: клик по полю' : ' Установить на поле');
  }

  function updFinBtn() {
    const a = app.arena;
    const has = !!a && !!a.judge && !!a.judge.track && !!a.judge.track.finish;
    el.rfin.innerHTML = bi('flag') + (has ? ' Отдельный финиш: есть' : ' Отдельный финиш: нет');
  }

  // Н31-1: точные координаты маршрута редактируются в окне маркера (routeWin),
  // которое открывается кликом по маркеру в режиме «Правка». syncRouteFields
  // обновляет поля открытого окна (после драга, смены арены, удаления и т.п.).
  function routeMarkerData(sel) {
    const a = app.arena;
    if (!a || !a.judge || !sel) return null;
    if (sel.kind === 'start') return a.startPose;
    if (sel.kind === 'finish') return a.judge.track && a.judge.track.finish;
    if (sel.kind === 'cp') {
      const cps = routeCheckpoints(a);
      return cps && cps[sel.i] ? cps[sel.i] : null;
    }
    if (sel.kind === 'exit') return a.judge.exit;
    return null;
  }

  function syncRouteFields() {
    if (!routeSel || routeWin.style.display === 'none') return;
    const d = routeMarkerData(routeSel);
    if (!d) { closeRouteWin(); return; } // маркер удалён (чекпоинт убрали и т.п.)
    // Н33-4: координаты и радиус — в миллиметрах, как в окне объекта
    el.rwX.value = Math.round(d.x * 1000);
    el.rwZ.value = Math.round(d.z * 1000);
    if (routeSel.kind === 'start') {
      const yaw = app.arena.startPose.yawDeg || 0;
      el.rwRot.value = yaw; el.rwRotRange.value = yaw;
    }
    if (routeSel.kind === 'cp') el.rwR.value = Math.round((d.r ?? 0.12) * 1000);
  }

  function openRouteWin(sel) {
    routeSel = { kind: sel.kind, i: sel.i };
    setSelect(-1);
    ensureTab(routePop);
    routeMode = true; syncRulesUI();
    const a = app.arena;
    const titles = {
      start: 'Старт', finish: 'Финиш', exit: 'Выход',
      cp: `Чекпоинт ${sel.i + 1}${a && a.judge ? ' из ' + (routeCheckpoints(a) || []).length : ''}`,
    };
    el.rwTitle.textContent = titles[sel.kind] || 'Маркер';
    el.rwRotRow.style.display = sel.kind === 'start' ? '' : 'none';
    el.rwRRow.style.display = sel.kind === 'cp' ? '' : 'none';
    showAnimated(routeWin);
    revealPanel(routeWin);
    // Н31-1: syncRouteFields содержит guard «display==='none' → return», поэтому
    // заполняем поля ПОСЛЕ showAnimated (иначе первое открытие — пустые X/Z/поворот).
    syncRouteFields();
  }

  function closeRouteWin() {
    routeSel = null;
    hidePane(routeWin);
    // Н32-2: правка маршрута живёт, пока открыта вкладка «Маршрут» или окно
    // маркера. Закрыли окно, а вкладка уже закрыта — режим выключается сам.
    if (openPop !== routePop) { routeMode = false; setCpAdd(false); }
  }

  // применить числа из окна маркера: мутация judge/startPose → сохранение → перерисовка
  function applyRouteWin() {
    const a = app.arena;
    if (!a || !routeSel) return;
    const d = routeMarkerData(routeSel);
    if (!d) return;
    const num = (inp, def) => { const n = parseFloat(inp.value); return Number.isFinite(n) ? n : def; };
    // Н33-4: поля в мм → переводим в метры; отступ от края 100 мм
    const x = Math.max(-a.sizeW * 500 + 100, Math.min(a.sizeW * 500 - 100, num(el.rwX, d.x * 1000))) / 1000;
    const z = Math.max(-a.sizeD * 500 + 100, Math.min(a.sizeD * 500 - 100, num(el.rwZ, d.z * 1000))) / 1000;
    if (routeSel.kind === 'start') {
      a.startPose.x = x; a.startPose.z = z;
      // у трасс старт судейства и поза робота — одна точка (как в routeMarkerMove)
      if (a.judge.track) { a.judge.track.start.x = x; a.judge.track.start.z = z; }
      a.startPose.yawDeg = Math.max(-180, Math.min(180, num(el.rwRot, a.startPose.yawDeg || 0)));
    } else {
      d.x = x; d.z = z;
    }
    if (routeSel.kind === 'cp') d.r = Math.max(50, Math.min(1000, num(el.rwR, (d.r ?? 0.12) * 1000))) / 1000;
    persistRoute();
    a._composite();
    syncRouteFields();
  }

  el.rwX.addEventListener('change', applyRouteWin);
  el.rwZ.addEventListener('change', applyRouteWin);
  el.rwRot.addEventListener('change', applyRouteWin);
  el.rwR.addEventListener('change', applyRouteWin);
  // Н33-5: ползунок поворота старта — живой поворот при тяге
  el.rwRotRange.addEventListener('input', () => { el.rwRot.value = el.rwRotRange.value; applyRouteWin(); });

  // Н32-2: кнопки «Правка» больше нет — режим включается открытием вкладки
  // «Маршрут» (togglePop) и выключается её закрытием (closePop/closeRouteWin).
  function setRouteMode(on) {
    routeMode = !!on;
    if (!routeMode) { setCpAdd(false); closeRouteWin(); }
  }

  el.rcpadd.addEventListener('click', () => { setSelect(-1); setCpAdd(!cpAddMode); });
  el.lplace.addEventListener('click', () => { setSelect(-1); setLightAdd(!lightAddMode); });

  el.rcpdel.addEventListener('click', () => {
    const a = app.arena;
    setSelect(-1);
    const cps = routeCheckpoints(a);
    if (!cps || !cps.length) { status2('чекпоинтов нет — нечего убирать'); return; }
    cps.pop();
    persistRoute();
    a._composite();
    syncRouteFields();
    status2('чекпоинт убран');
  });

  el.rfin.addEventListener('click', () => {
    const a = app.arena;
    setSelect(-1); // Н23-1
    if (!a || !a.judge || !a.judge.track) return;
    const t = a.judge.track;
    if (t.finish) {
      t.finish = null;
      status2('финиш совмещён со стартом (планка старт-финиш)');
    } else {
      t.finish = { x: t.start.x, z: t.start.z, r: 0.14 };
      status2('финиш создан у старта — тащите его по полю');
    }
    updFinBtn();
    syncRouteFields();
    persistRoute();
    a._composite();
  });

  el.rrst.addEventListener('click', () => {
    const a = app.arena;
    setSelect(-1); // Н23-1
    if (!a || !a.resetRoute) return;
    a.resetRoute();
    clearRoute(a.name);
    if (typeof app.updateRouteArrows === 'function') app.updateRouteArrows();
    syncRulesUI();
    status2('маршрут сброшен к стандартному');
  });

  el.rsave.addEventListener('click', () => {
    const a = app.arena;
    if (!a || !a.judge) return;
    const t = Math.max(0, parseFloat(el.rtime.value) || 0);
    const mx = Math.max(0, parseInt(el.rmax.value, 10) || 0);
    if (a.judge.track) {
      a.judge.rules.timeLimit = t;
      a.judge.rules.maxOffs = mx;
      a.judge.rules.requireCheckpoints = el.rcps.checked;
    } else if (a.judge.exit) {
      a.judge.rules.timeLimit = t;
      a.judge.rules.maxHits = mx;
      // Н40: на лабиринте/кеглях чекпоинты обязательны, если галка стоит
      a.judge.rules.requireCheckpoints = el.rcps.checked;
    }
    persistRoute();
    status2('правила сохранены');
  });

  // ── Размер поля (Н29-3: любая арена) ──
  el.fapply.addEventListener('click', () => {
    const a = app.arena;
    if (!a) return;
    const cl = (v, def) => {
      const n = parseFloat(v);
      return Number.isFinite(n) ? Math.max(ARENA_SIZE_LIMITS.min, Math.min(ARENA_SIZE_LIMITS.max, n)) : def;
    };
    const w = cl(el.fw.value, a.sizeW);
    const d = cl(el.fd.value, a.sizeD);
    el.fw.value = w; el.fd.value = d;
    if (Math.abs(a.sizeW - w) < 0.01 && Math.abs(a.sizeD - d) < 0.01) {
      status2('размер не изменился');
      return;
    }
    saveArenaSize(a.name, w, d);
    app.rebuildArena(); // пересоберёт арену, робота и перезагрузит панель
    status2(`поле: ${w} × ${d} м`);
  });

  // ── Н29-4: фон платформы/стен/заднего плана (живая перекраска) ──
  function syncColorsUI() {
    const a = app.arena;
    if (!a) return;
    el.cfloor.value = hexCss(a.floorColor);
    el.cwall.value = hexCss(a.wallColor);
    el.cbg.value = hexCss(a.bgColor);
  }
  const parseHex = (s) => parseInt(String(s).replace('#', ''), 16) >>> 0;
  el.cfloor.addEventListener('input', () => { if (app.arena) app.arena.setFloorColor(parseHex(el.cfloor.value)); });
  el.cwall.addEventListener('input', () => { if (app.arena) app.arena.setWallColor(parseHex(el.cwall.value)); });
  el.cbg.addEventListener('input', () => { if (app.arena) app.arena.setBackdropColor(parseHex(el.cbg.value)); });
  el.creset.addEventListener('click', () => {
    const a = app.arena;
    if (!a) return;
    clearArenaColors(a.name);
    a.setFloorColor(ARENA_COLOR_DEFAULTS.floor);
    a.setWallColor(ARENA_COLOR_DEFAULTS.wall);
    a.setBackdropColor(ARENA_COLOR_DEFAULTS.bg);
    syncColorsUI();
    status2('цвета сброшены');
  });

  // ── Н29-2b: список источников света (цвет/яркость/радиус/XYZ/удаление) ──
  // ── Н32-1: лампы — клик/драг в 3D и отдельное окно настроек ──
  // Активно, пока открыта вкладка «Свет» (lightMode) или окно лампы (lightSel).
  const lampV = new THREE.Vector3();
  function pickLamp(e) {
    const a = app.arena;
    const hs = a && a._lightHandles;
    if (!hs || !hs.length) return -1;
    screenToNdc(e);
    raycaster.setFromCamera(ndc, app.rig.camera);
    const bulbs = hs.map((h) => h.bulb);
    const hits = raycaster.intersectObjects(bulbs, false);
    if (hits.length) return bulbs.indexOf(hits[0].object);
    // шарик лампы крошечный (4.5 см) — промах лучом добираем экранным допуском
    const r = canvasEl().getBoundingClientRect();
    let best = -1, bd = 14;
    hs.forEach((h, i) => {
      h.bulb.getWorldPosition(lampV);
      lampV.project(app.rig.camera);
      if (lampV.z > 1) return; // за камерой
      const sx = r.left + (lampV.x * 0.5 + 0.5) * r.width;
      const sy = r.top + (-lampV.y * 0.5 + 0.5) * r.height;
      const d = Math.hypot(e.clientX - sx, e.clientY - sy);
      if (d < bd) { bd = d; best = i; }
    });
    return best;
  }

  function syncLightFields() {
    if (lightSel < 0 || lightWin.style.display === 'none') return;
    const a = app.arena;
    const d = a && a.lights[lightSel];
    if (!d) { closeLightWin(); return; } // лампу удалили из списка
    el.lwTitle.textContent = `Лампа ${lightSel + 1}`;
    // Н33-4: координаты и радиус — в миллиметрах, как в окне объекта
    el.lwX.value = Math.round(d.x * 1000);
    el.lwY.value = Math.round(d.y * 1000);
    el.lwZ.value = Math.round(d.z * 1000);
    el.lwColor.value = '#' + (d.color >>> 0).toString(16).padStart(6, '0');
    el.lwInt.value = d.intensity; el.lwIntVal.textContent = d.intensity;
    el.lwDist.value = Math.round(d.distance * 1000); el.lwDistVal.textContent = Math.round(d.distance * 1000);
  }

  function openLightWin(i) {
    const a = app.arena;
    if (!a || !a.lights[i]) return;
    if (lightSel >= 0 && a._lightHandles[lightSel]) a._lightHandles[lightSel].bulb.scale.setScalar(1);
    lightSel = i;
    setSelect(-1);
    ensureTab(lightPop);
    lightMode = true; renderLightList();
    if (a._lightHandles[i]) a._lightHandles[i].bulb.scale.setScalar(1.45); // подсветка выбранной
    showAnimated(lightWin);
    revealPanel(lightWin);
    syncLightFields(); // после showAnimated: guard по display==='none' (как у routeWin)
  }

  function closeLightWin() {
    if (lightSel >= 0 && app.arena && app.arena._lightHandles[lightSel]) {
      app.arena._lightHandles[lightSel].bulb.scale.setScalar(1);
    }
    lightSel = -1;
    hidePane(lightWin);
    if (openPop !== lightPop) lightMode = false;
  }

  function updateSelLight(patch) {
    const a = app.arena;
    if (!a || lightSel < 0 || !a.lights[lightSel]) return;
    a.updateLight(lightSel, patch);
    syncLightFields();
  }

  // Н33-4: поля XYZ в мм → метры для арены
  const lwNum = (inp, key) => inp.addEventListener('change', () => {
    const v = parseFloat(inp.value);
    if (Number.isFinite(v)) updateSelLight({ [key]: v / 1000 });
    else syncLightFields();
  });
  lwNum(el.lwX, 'x'); lwNum(el.lwY, 'y'); lwNum(el.lwZ, 'z');
  el.lwColor.addEventListener('input', () => updateSelLight({ color: parseInt(el.lwColor.value.slice(1), 16) }));
  el.lwInt.addEventListener('input', () => {
    el.lwIntVal.textContent = el.lwInt.value;
    updateSelLight({ intensity: +el.lwInt.value });
  });
  el.lwDist.addEventListener('input', () => {
    el.lwDistVal.textContent = el.lwDist.value;
    updateSelLight({ distance: +el.lwDist.value / 1000 });
  });
  el.lwDel.addEventListener('click', () => {
    const a = app.arena;
    if (!a || lightSel < 0) return;
    const i = lightSel;
    closeLightWin();
    a.removeLight(i);
    renderLightList();
    status2('лампа удалена');
  });

  // Н33-1: список ламп — компактные строки «открыть / удалить». Никаких
  // параметров без клика: всё редактирование — в окне лампы (openLightWin).
  function renderLightList() {
    const a = app.arena;
    const list = el.llist;
    list.innerHTML = '';
    if (!a || !Array.isArray(a.lights)) return;
    if (!a.lights.length) {
      const empty = document.createElement('div');
      empty.className = 'ap-hint';
      empty.textContent = 'Ламп нет';
      list.appendChild(empty);
      return;
    }
    a.lights.forEach((d, i) => {
      const row = document.createElement('div');
      row.className = 'light-row';
      const hex = '#' + (d.color >>> 0).toString(16).padStart(6, '0');
      row.innerHTML = `
        <button class="lr-open" title="Открыть настройки лампы ${i + 1}: позиция, цвет, яркость, радиус"><i style="background:${hex}"></i>Лампа ${i + 1}</button>
        <button class="lc-del" title="Удалить лампу ${i + 1}"><svg class="bi"><use href="#i-trash"/></svg></button>
      `;
      list.appendChild(row);
      row.querySelector('.lr-open').addEventListener('click', () => openLightWin(i));
      row.querySelector('.lc-del').addEventListener('click', () => {
        if (lightSel === i) closeLightWin();
        a.removeLight(i);
        renderLightList();
        status2('лампа удалена');
      });
    });
  }

  el.ladd.addEventListener('click', () => {
    const a = app.arena;
    if (!a) return;
    if (a.lights.length >= LIGHT_LIMITS.max) { status2(`максимум ${LIGHT_LIMITS.max} ламп`); return; }
    const n = a.lights.length; // лёгкое смещение, чтобы лампы не накладывались
    a.addLight({
      x: (n % 3 - 1) * 0.6, y: 1.2, z: (Math.floor(n / 3) % 3 - 1) * 0.6,
      color: 0xfff2d0, intensity: LIGHT_LIMITS.defI, distance: LIGHT_LIMITS.defDist,
    });
    renderLightList();
    status2('лампа добавена');
  });

  // ── Поверхности: инициализация редактора ──
  let surfaceTool = 'default'; // ice | default | sand | carpet | rubber
  let surfaceBrushSize = 200; // мм
  let surfacePaintTool = 'brush'; // brush | rect | circle | line | eraser
  let surfaceShapeStart = null;   // пиксельная точка начала фигуры на канвасе поверхности
  let surfaceSnap = null;         // снимок карты трения + узоров для предпросмотра фигуры

  function initSurfaceEditor() {
    const a = app.arena;
    if (!a) return;

    // Убедиться что есть канвас поверхностей
    a._getSurfaceCanvas();

    // Синхронизировать UI
    el.surfSize.value = surfaceBrushSize;
    el.surfSizeVal.textContent = surfaceBrushSize + ' мм';

    // Подсветить текущий материал
    el.surfTools.forEach(btn => {
      btn.classList.toggle('active', btn.dataset.tool === surfaceTool);
    });
    if (el.surfToolSel) el.surfToolSel.value = surfacePaintTool;
  }

  if (el.surfToolSel) el.surfToolSel.addEventListener('change', () => {
    surfacePaintTool = el.surfToolSel.value;
  });

  // Обработчики инструментов поверхности
  el.surfTools.forEach(btn => {
    btn.addEventListener('click', () => {
      surfaceTool = btn.dataset.tool;
      el.surfTools.forEach(b => b.classList.toggle('active', b.dataset.tool === surfaceTool));
    });
  });

  el.surfSize.addEventListener('input', () => {
    surfaceBrushSize = +el.surfSize.value;
    el.surfSizeVal.textContent = surfaceBrushSize + ' мм';
  });

  el.surfClear.addEventListener('click', () => {
    const a = app.arena;
    if (!a) return;
    a.clearSurfaceMap();
    status2('карта трения сброшена');
  });
  el.surfReset.addEventListener('click', () => {
    if (!app.arena) return;
    app.arena.clearSurfaceMap();
    status2('трение сброшено на стандарт');
  });

  // ── Общее освещение поля: только яркость и цвет ──
  function hemiLight() {
    return app.rig && app.rig.scene ? app.rig.scene.children.find((c) => c instanceof THREE.HemisphereLight) : null;
  }
  function applyGenBright(v) {
    const sun = app.rig && app.rig.sun;
    if (sun) sun.intensity = v;
    const hemi = hemiLight();
    if (hemi) hemi.intensity = Math.max(0.1, v * 0.4);
  }
  function applyGenColor(hex) {
    const sun = app.rig && app.rig.sun;
    if (sun) sun.color.set(hex);
    const hemi = hemiLight();
    if (hemi) hemi.color.set(hex);
  }
  function initGenLightEditor() {
    const sun = app.rig && app.rig.sun;
    if (!sun) return;
    el.genBright.value = String(sun.intensity);
    el.genBrightVal.textContent = (+sun.intensity).toFixed(2);
    el.genColor.value = '#' + sun.color.getHexString();
  }
  el.genBright.addEventListener('input', () => {
    const v = +el.genBright.value;
    el.genBrightVal.textContent = v.toFixed(2);
    applyGenBright(v);
  });
  el.genColor.addEventListener('input', () => applyGenColor(el.genColor.value));

  // ── Сохранение/очистка из меню 💾 ──
  // ── Н9-5: полная очистка краски и объектов с двухступенчатым подтверждением ──
  // Первый клик «взводит» кнопку (текст «Точно?», 3 с), второй — выполняет.
  function withConfirm(btn, act) {
    const idle = btn.dataset.idle || (btn.dataset.idle = btn.textContent);
    if (btn.dataset.armed === '1') {
      btn.dataset.armed = '';
      btn.textContent = idle;
      btn.classList.remove('warn');
      clearTimeout(+btn.dataset.timer || 0);
      act();
      return;
    }
    btn.dataset.armed = '1';
    btn.classList.add('warn');
    btn.textContent = 'Точно?';
    btn.dataset.timer = String(setTimeout(() => {
      btn.dataset.armed = '';
      btn.classList.remove('warn');
      btn.textContent = idle;
    }, 3000));
  }

  el.saveall.addEventListener('click', () => { setSelect(-1); saveAll(); closePop(); });
  el.clearpaint.addEventListener('click', () => withConfirm(el.clearpaint, () => {
    if (!app.arena) return;
    setSelect(-1); // Н23-1
    // краска всюду: пол, слои на геометрии арены и канвасы объектов (Н9-5)
    // Н20-3: стирание краски+объектов — один шаг undo. Снапшот «до» берём
    // вручную (краску — из LS, пока она не затёрта), внутренние pushSnapshot
    // в savePaint/save глушим флагом undoBatch.
    const pre = { p: lastSer, a: lastPSer === null ? lsRawPaint() : lastPSer };
    undoBatch = true;
    app.arena.clearPaint();
    app.arena.clearMeshLayers();
    for (const h of handles) app.arena.clearObjTexture(h);
    stampImg = null;
    savePaint();
    save();
    undoBatch = false;
    if (lastSer !== pre.p || lastPSer !== pre.a) { // что-то реально изменилось
      undoStack.push(pre);
      if (undoStack.length > UNDO_MAX) undoStack.shift();
      redoStack.length = 0;
    }
    status2('вся краска стёрта');
  }));
  el.clearprops.addEventListener('click', () => withConfirm(el.clearprops, () => {
    if (!app.arena) return;
    setSelect(-1);
    for (const h of handles) app.arena.removeProp(h);
    handles = [];
    app.arena.updateHolePhysics();
    save();
    updCount(); // Н14-1: покажет «объектов: 0» вместо отдельного текста
  }));

  // ── Экспорт/импорт арены файлом (поделиться трассой) ──
  // Файл — JSON: { app, kind:'arena', ver, arena, title, size?, props, paint?, route? }.
  // Экспорт собирает то же, что пишется в localStorage; импорт валидирует,
  // перезаписывает LS-ключи ТЕКУЩЕЙ арены и пересобирает её штатным путём.
  function lsJSON(key, fallback) {
    try { return JSON.parse(localStorage.getItem(key) || fallback); }
    catch { return fallback; }
  }
  el.export.addEventListener('click', () => {
    const a = app.arena;
    if (!a) return;
    saveAll(); // сначала зафиксировать текущее состояние в LS
    const data = {
      app: 'roboarena3d',
      kind: 'arena',
      ver: 1,
      arena: a.name,
      title: a.title,
      size: { w: a.sizeW, d: a.sizeD }, // Н29-3: размер любой арены
      props: lsJSON(propsKey(a.name), '[]'),
      paint: lsJSON(paintKey(a.name), 'null'),
      route: loadRoute(a.name),
      lights: loadLights(a.name),
      colors: loadArenaColors(a.name), // Н29-4: фон пола/бортов/заднего плана
    };
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = 'arena-' + a.name + '.json';
    link.click();
    URL.revokeObjectURL(link.href);
    status2('экспортировано: ' + link.download);
  });

  // Санитизация объекта из файла: только известные формы и разумные числа —
  // битый/злонамеренный JSON не должен ломать арену.
  function sanitizeProp(p) {
    if (!p || typeof p !== 'object') return null;
    const SHAPES = ['box', 'cyl', 'cone', 'ball', 'wedge'];
    if (!SHAPES.includes(p.shape)) return null;
    if (!Number.isFinite(+p.x) || !Number.isFinite(+p.z)) return null; // как в loadFor
    const num = (v, lo, hi, dflt) => {
      v = +v;
      return Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : dflt;
    };
    const q = {
      shape: p.shape,
      x: num(p.x, -9, 9, 0), z: num(p.z, -9, 9, 0),
      elev: num(p.elev, 0, 1.5, 0),
      rotX: num(p.rotX, -10, 10, 0), rotY: num(p.rotY, -10, 10, 0), rotZ: num(p.rotZ, -10, 10, 0),
      color: Number.isFinite(+p.color) ? (+p.color & 0xffffff) : 0x888888,
      wall: !!p.wall,
      pinned: p.pinned !== false,
      hole: !!p.hole, // Н9-2
      mass: Number.isFinite(+p.mass) ? Math.max(0.01, Math.min(1000, +p.mass)) : undefined,
      ignore: !!p.ignore,
      ignoreCollide: !!p.ignoreCollide,
      tex: (typeof p.tex === 'string' && p.tex.startsWith('data:image')) ? p.tex : undefined,
      group: (typeof p.group === 'string' && p.group.length < 24) ? p.group : undefined, // Н10-2
    };
    if (q.shape === 'box' || q.shape === 'wedge') {
      q.sx = num(p.sx, 0.02, 2, 0.1); q.sz = num(p.sz, 0.02, 2, 0.1); q.h = num(p.h, 0.01, 1, 0.1);
    } else if (q.shape === 'ball') {
      q.r = num(p.r, 0.02, 0.5, 0.06);
    } else { // cyl / cone
      q.r = num(p.r, 0.02, 0.5, 0.05); q.hgt = num(p.hgt, 0.02, 1, 0.12);
    }
    return q;
  }

  el.import.addEventListener('click', () => el.json.click());
  el.json.addEventListener('change', (e) => {
    const f = e.target.files[0];
    e.target.value = '';
    if (!f || !app.arena) return;
    const rd = new FileReader();
    rd.onload = () => {
      let d;
      try { d = JSON.parse(String(rd.result)); }
      catch { status2('импорт: файл не читается (это не JSON)'); return; }
      if (!d || d.app !== 'roboarena3d' || d.kind !== 'arena') {
        status2('импорт: это не файл арены РобоАрены');
        return;
      }
      const a = app.arena;
      // объекты: санитизация + лимит 64 (как при загрузке из LS)
      const props = (Array.isArray(d.props) ? d.props : []).map(sanitizeProp).filter(Boolean).slice(0, 64);
      try { localStorage.setItem(propsKey(a.name), JSON.stringify(props)); } catch { /* пусто */ }
      // Н29-2b: источники света (санитизация внутри saveLights)
      try {
        if (Array.isArray(d.lights)) saveLights(a.name, d.lights.filter((x) => x && typeof x === 'object').slice(0, LIGHT_LIMITS.max));
        else clearLights(a.name);
      } catch { /* пусто */ }
      // Н29-4: фон пола/бортов/заднего плана (санитизация внутри saveArenaColors)
      try {
        if (d.colors && typeof d.colors === 'object') saveArenaColors(a.name, d.colors);
        else clearArenaColors(a.name);
      } catch { /* пусто */ }
      // краска пола/объектов — тот же формат, что пишет savePaint()
      try {
        if (d.paint && typeof d.paint === 'object' && (d.paint.paint || d.paint.layers)) {
          localStorage.setItem(paintKey(a.name), JSON.stringify(d.paint));
        } else if (typeof d.paint === 'string' && d.paint.startsWith('data:image')) {
          localStorage.setItem(paintKey(a.name), JSON.stringify({ paint: d.paint, layers: {} }));
        } else {
          localStorage.removeItem(paintKey(a.name));
        }
      } catch { /* переполнение квоты */ }
      // маршрут/правила — только если файл экспортирован с той же арены.
      // Формат проверяем по содержимому: трасса (в т.ч. песочница, Н19-5)
      // хранит start, зона финиша — exit (Н5).
      if (a.judge && d.arena === a.name && d.route && typeof d.route === 'object'
        && ((a.judge.track && d.route.start !== undefined) || (a.judge.exit && d.route.exit !== undefined))) {
        saveRoute(a.name, d.route);
      }
      // размер поля — только если файл экспортирован с той же арены
      // (Н29-3: любая арена; кламп 2..8 внутри saveArenaSize/loadArenaSize)
      if (d.arena === a.name && d.size
        && Number.isFinite(+d.size.w) && Number.isFinite(+d.size.d)) {
        saveArenaSize(a.name, +d.size.w, +d.size.d);
      }
      app.rebuildArena(); // перечитать LS: объекты/краска/маршрут/размер
      status2('импортировано: ' + f.name);
    };
    rd.readAsText(f);
  });

  el.tool.addEventListener('change', () => {
    paintTool = el.tool.value;
    setSelect(-1);
    if (paintTool === 'image' && !stampImg) el.file.click();
  });
  el.size.addEventListener('input', () => { el.sizeVal.textContent = el.size.value + ' мм'; });
  el.img.addEventListener('click', () => el.file.click());
  el.file.addEventListener('change', (e) => {
    const f = e.target.files[0];
    e.target.value = '';
    if (!f) return;
    const img = new Image();
    img.onload = () => {
      stampImg = img;
      paintTool = 'image';
      el.tool.value = 'image';
      status2('кликните по полу, чтобы поставить картинку');
    };
    img.src = URL.createObjectURL(f);
  });

  function status2(t) { el.count.textContent = t; }
  function updCount() {
    if (el.count.textContent.startsWith('кликните')) return;
    if (el.count.textContent === 'сохранено' || el.count.textContent.endsWith('добавлен')) return;
    // Н14-1: пустое поле сбивает с толку — «объектов: 0» видно всегда
    el.count.textContent = `объектов: ${handles.length}`;
  }

  // ── Жесты на 3D-канвасе ──
  function onDown(e) {
    if (!openFlag || !app.arena) return;
    // Н9-4: ПКМ в штампе — завершить (клик без драга; сам драг ПКМ крутит камеру)
    if (e.button === 2) { rmbDown = { x: e.clientX, y: e.clientY }; return; }
    if (e.button !== 0) return;
    // Н13-1: копия {x,z} — hitPoint общий и перезаписывается каждым raycast'ом
    const fp = floorPoint(e);
    lastMouse = fp ? { x: fp.x, z: fp.z } : null; // Н9-3: точка курсора — для Ctrl+V и призрака
    // Н34-6: при активном штампе ЛКМ в любом месте сцены ставит копию и НЕ
    // выделяет/не тащит существующие объекты. Даже если курсор над боксом,
    // штамп ставит копию (возможно, на опору/рядом), а обычный выбор и драг
    // не запускаются. Выход — повторный клик по чипу или Esc (см. setStamp).
    if (stampMode) {
      if (stampMode === LIGHT_STAMP_KEY) {
        if (lastMouse) addLightAt(lastMouse.x, lastMouse.z, { quiet: true });
        return;
      }
      if (lastMouse) stampPropAt(lastMouse.x, lastMouse.z);
      return;
    }
    if (routeMode) {
      const p = floorPoint(e);
      if (!p) return;
      routeDrag = pickRouteMarker(p);
      // Н31-1: запоминаем точку нажатия — клик без драга откроет окно маркера
      routePress = routeDrag ? { x: e.clientX, y: e.clientY, moved: false } : null;
      if (routeDrag) {
        try { canvasEl().setPointerCapture(e.pointerId); } catch { /* синтетика */ }
      } else if (cpAddMode && app.arena.judge) {
        // Н19-5: клик по свободному месту ставит новый чекпоинт
        const cps = routeCheckpoints(app.arena);
        if (!cps) return;
        const x = Math.max(-app.arena.sizeW / 2 + 0.1, Math.min(app.arena.sizeW / 2 - 0.1, p.x));
        const z = Math.max(-app.arena.sizeD / 2 + 0.1, Math.min(app.arena.sizeD / 2 - 0.1, p.z));
        cps.push({ x: +x.toFixed(3), z: +z.toFixed(3), r: cpDefaultR(app.arena) });
        setCpAdd(false);
        persistRoute();
        app.arena._composite();
        syncRouteFields();
        status2(`чекпоинт ${cps.length} поставлен`);
        openRouteWin({ kind: 'cp', i: cps.length - 1 }); // Н31-1: сразу настроить радиус/позицию
      } else if (routeSel) {
        closeRouteWin(); // Н32-2: клик мимо маркера убирает окно настроек (как у объектов)
      }
      return;
    }
    // Н32-3: режим установки света — клик по полю добавляет новую лампу
    if (lightAddMode && app.arena) {
      const p = floorPoint(e);
      if (p) {
        const h = addLightAt(p.x, p.z); // кламп по бортам и лимит ламп — внутри
        if (h) {
          setLightAdd(false);
          openLightWin(app.arena.lights.length - 1); // сразу открыть окно настройки
        }
      }
      return;
    }
    // Н32-1: лампы — клик открывает окно настроек, драг двигает лампу.
    // Активно при открытой вкладке «Свет» или окне лампы; клик мимо лампы
    // без открытого окна проваливается в обычные жесты (объекты/камера).
    if (lightMode || lightSel >= 0) {
      const li = pickLamp(e);
      if (li >= 0) {
        const mp = app.arena._lightHandles[li].group.position;
        const plane = e.shiftKey ? vPlane : hPlane;
        let kind;
        if (e.shiftKey) {
          // Shift — вертикальная плоскость через лампу (подъём/спуск)
          const dir = new THREE.Vector3();
          app.rig.camera.getWorldDirection(dir);
          dir.y = 0;
          if (dir.lengthSq() < 1e-6) dir.set(0, 0, 1);
          dir.set(Math.abs(dir.x) > Math.abs(dir.z) ? 1 : 0, 0, Math.abs(dir.x) > Math.abs(dir.z) ? 0 : 1);
          plane.setFromNormalAndCoplanarPoint(dir, mp);
          kind = 'vert';
        } else {
          kind = app.rig.dragPlaneAt(mp, plane);
        }
        const lockAxis = kind === 'vert' ? (Math.abs(plane.normal.x) > Math.abs(plane.normal.z) ? 'x' : 'z') : null;
        lampDrag = { i: li, plane, lockAxis, lockVal: lockAxis ? mp[lockAxis] : 0 };
        lampPress = { x: e.clientX, y: e.clientY, moved: false };
        screenToNdc(e);
        raycaster.setFromCamera(ndc, app.rig.camera);
        off3.set(0, 0, 0);
        if (raycaster.ray.intersectPlane(plane, hitPoint)) off3.copy(mp).sub(hitPoint);
        try { canvasEl().setPointerCapture(e.pointerId); } catch { /* синтетика */ }
        return;
      }
      if (lightSel >= 0) { closeLightWin(); return; } // клик мимо лампы — окно убирается
    }
    if (paintOn) {
      try { canvasEl().setPointerCapture(e.pointerId); } catch { /* синтетика */ }
      // картинка: сначала пробуем объект (просьба 8), затем пол
      if (paintTool === 'image') {
        const oh = objBrushHit(e);
        if (oh) {
          if (!stampImg) { status2('сначала выберите картинку'); return; }
          app.arena[oh.isProp ? 'stampOnObject' : 'stampOnMesh'](oh.target, oh.B, stampImg, (+el.size.value * 8) / 1000);
          if (oh.isProp) app.arena.syncObjTexData(oh.target);
          savePaint();
          return;
        }
        const p = floorPoint(e);
        if (!p) return;
        if (!stampImg) { status2('сначала выберите картинку'); return; }
        app.arena.stampImage(p.x, p.z, (+el.size.value * 8) / 1000, stampImg);
        savePaint();
        return;
      }
      // Н9-7: заливка — грань объекта/геометрии целиком, промах — весь пол
      if (paintTool === 'fill') {
        const oh = objBrushHit(e);
        if (oh) {
          app.arena[oh.isProp ? 'fillObjectFace' : 'fillMeshFace'](oh.target, oh.B, el.color.value);
          if (oh.isProp) { app.arena.syncObjTexData(oh.target); save(); }
          savePaint();
          return;
        }
        const p = floorPoint(e);
        if (!p) return;
        app.arena.fillFloor(el.color.value);
        savePaint();
        return;
      }
      // фигура: тоже сначала объект, затем пол
      if (paintTool === 'rect' || paintTool === 'circle' || paintTool === 'line') {
        const oh = objBrushHit(e);
        if (oh) {
          shapeObj = oh;
          shapeObj.B0 = oh.B; // старт фигуры на объекте
          shapeObjSt = objCanvasSnap(oh);
          shapeDrag = true;
          return;
        }
        const p = floorPoint(e);
        if (!p) return;
        shapeStart = { x: p.x, z: p.z };
        shapeSnap = app.arena.floorSnapshot();
        shapeDrag = true;
        return;
      }
      // кисть / ластик — единый мазок: луч сначала в объекты, затем пол
      painting = true;
      lastStroke = null;
      lastFloor = null;
      strokeAt(e, paintTool === 'eraser', paintTargets(app.arena), propHandleMap());
      return;
    }
    // Н34: поверхности — рисование трения (как кисть, но в surfaceCanvas)
    if (surfaceMode) {
      try { canvasEl().setPointerCapture(e.pointerId); } catch { /* синтетика */ }
      if (surfacePaintTool === 'brush' || surfacePaintTool === 'eraser') {
        surfaceDrag = true;
        surfaceShapeStart = null;
        surfaceStroke(e);
      } else {
        const q = surfaceShapePoint(e);
        if (!q) return;
        try { canvasEl().setPointerCapture(e.pointerId); } catch { /* синтетика */ }
        surfaceDrag = true;
        surfaceShapeStart = q;
        surfaceSnap = surfaceSnapCanvas();
      }
      return;
    }
    // (штамп-логика теперь в начале onDown — см. блок «Н34-6»: клик в любом
    // месте сцены ставит копию и не проваливается в выбор/драг)
    // Н12-4 + Н14-2: призрачная вставка — ЛКМ в любом месте ставит копию.
    // Раньше клик, задевший любой объект, «проваливался» в выбор: казалось,
    // что копирование срабатывает через раз. ПКМ/Esc завершают режим.
    if (pasteMode) {
      if (lastMouse) pasteAt(lastMouse.x, lastMouse.z);
      return;
    }
    // гизмо выбранного объекта — приоритет над выбором (стрелки/кольца/центр)
    if (selected >= 0 && gizmo.down(e)) {
      gzDrag = true;
      try { canvasEl().setPointerCapture(e.pointerId); } catch { /* синтетика */ }
      return;
    }
    // Н9-2: в режиме размера сначала пробуем маркеры на гранях
    if (editTool === 'size') {
      const hm = sizeHit(e);
      if (hm) {
        startSizeDrag(e, hm);
        try { canvasEl().setPointerCapture(e.pointerId); } catch { /* синтетика */ }
        return;
      }
    }
    const i = pickProp(e);
    if (i < 0) {
      // Н11-1: ЛКМ по пустому месту — рамка выделения области (Shift — добавить)
      mqOn = true;
      mqStart = { x: e.clientX, y: e.clientY };
      mqAdd = !!e.shiftKey;
      if (!mqAdd) setSelect(-1);
      mqShow(mqStart.x, mqStart.y, mqStart.x, mqStart.y);
      return;
    }
    if (e.shiftKey && selected >= 0) { setSelect(i, true); return; } // Н9-2: группа
    // Н15-1: в режимах поворота/размера клик по телу уже выбранного объекта —
    // пустой жест (не перевыбор, не драг): иначе он сбрасывал режим, и цикл
    // двойного клика всегда сходился к «кольцам поворота». Переключает dblclick.
    if (i === selected && editTool !== 'move') return;
    if (e.altKey) {
      // Н8-3: Alt+тащить — тащим КОПИЮ, оригинал остаётся на месте
      if (!duplicateSelected()) return;
    } else {
      setSelect(i);
    }
    // после Alt-дублирования selected указывает на КОПИЮ — тянем её
    const h = handles[selected];
    if (e.shiftKey) {
      // вертикальный перенос: плоскость через объект, нормаль — ближайшая
      // горизонтальная ось взгляда (ПН9-6: движение строго по видимым осям)
      const dir = new THREE.Vector3();
      app.rig.camera.getWorldDirection(dir);
      dir.y = 0;
      if (dir.lengthSq() < 1e-6) dir.set(0, 0, 1);
      dir.set(Math.abs(dir.x) > Math.abs(dir.z) ? 1 : 0, 0, Math.abs(dir.x) > Math.abs(dir.z) ? 0 : 1);
      vPlane.setFromNormalAndCoplanarPoint(dir, h.mesh.position);
      vDrag = true;
    } else {
      // зацеп: плоскость под камеру (просьба «двигать в плоскостях, к которым
      // ближе камера») — смотрим сверху: пол X-Z, смотрим сбоку: вертикальная
      // плоскость через объект (мышь ведёт объект 1:1, без «торможения» пола)
      const mp = h.mesh.position;
      dragKind = app.rig.dragPlaneAt(mp, hPlane);
      // ПН10-4: третья ось заперта на всё перетаскивание. Вид сверху ('xz') —
      // это высота: она меняется только осознанно (посадка на опору, Н22-7).
      // Сбоку ('vert') — горизонтальная координата вдоль нормали плоскости:
      // фиксируем её явно, а не надеемся на точность пересечения с плоскостью.
      if (dragKind === 'xz') {
        lockAxis = null;
      } else {
        lockAxis = Math.abs(hPlane.normal.x) > Math.abs(hPlane.normal.z) ? 'x' : 'z';
        lockVal = lockAxis === 'x' ? mp.x : mp.z;
      }
      screenToNdc(e);
      raycaster.setFromCamera(ndc, app.rig.camera);
      off3.set(0, 0, 0);
      if (raycaster.ray.intersectPlane(hPlane, hitPoint)) off3.copy(mp).sub(hitPoint);
      // Н9-2: снимок группы — на время драга все члены едут за primary.
      // Н19-1: снимаем и высоты — члены едут ЖЁСТКО (forceElev), иначе луч
      // «на опору» ловил пересекающегося соседа и взгромождал объект на него.
      groupSnap = selSet.size > 1
        ? {
          base: { x: h.prop.x, z: h.prop.z, elev: h.prop.elev || 0 },
          members: [...selSet].filter((j) => j !== selected && handles[j])
            .map((j) => ({ h: handles[j], x: handles[j].prop.x, z: handles[j].prop.z, elev: handles[j].prop.elev || 0 })),
        }
        : null;
      // базовый фон для предупреждения: если пересекали уже до драга — не шумим
      dragOverlap0 = penetratingNeighbor(handles[selected]);
      dragging = true;
    }
    try { canvasEl().setPointerCapture(e.pointerId); } catch { /* синтетика */ }
  }

  function paintAt(x, z) {
    const mm = +el.size.value;
    app.arena.paintCircle(x, z, mm / 1000 / 2, el.color.value);
  }

  function eraseAt(x, z) {
    const mm = +el.size.value;
    app.arena.eraseCircle(x, z, mm / 1000 / 2);
  }

  // Цели луча кисти и карта «меш → handle»: пересобираются ОДИН раз на пачку
  // pointermove-событий, а не на каждый coalesced-штрих (просьба 8).
  // Ремап UV коробок — ДО луча: hit.uv должен быть уже атласным, иначе
  // brushFromHit посчитает ячейку по неправильным координатам.
  function paintTargets(a) {
    const arr = [];
    for (const h of handles) {
      if (h.prop.hole) {
        // Н27: у дырки красим видимые стенки тоннеля (inner-меш); объём-призрак
        // — не поверхность, в луч кисти не берём
        if (h.prop._inner) { remapBoxAtlasUV(h.prop._inner.geometry); arr.push(h.prop._inner); }
        continue;
      }
      remapBoxAtlasUV(h.mesh.geometry); arr.push(h.mesh);
    }
    for (const m of a._meshes) if (m !== a._floorMesh && !m.userData.holeVolume) { remapBoxAtlasUV(m.geometry); arr.push(m); }
    return arr;
  }
  function propHandleMap() {
    const map = new Map();
    for (const h of handles) {
      map.set(h.mesh, h);
      // Н27: стенки тоннеля — «меш» дырки для луча кисти
      if (h.prop.hole && h.prop._inner) map.set(h.prop._inner, h);
    }
    return map;
  }

  // Н27: луч в проём дырки сначала попадает в «фантом» сплошной поверхности —
  // геометрия под stencil-вырезом цела, но эти пиксели спрятаны (рисуются
  // стенки тоннеля — inner-меш дырки). Если точка сплошного попадания лежит
  // внутри объёма дырки, мазок должен лечь на стенку тоннеля, а не в фантом.
  // Возврат { hit, h }: h задан для своего prop (в т.ч. дырки), null — промах.
  function paintPick(hits, pmap) {
    let solid = null;
    const holes = [];
    for (const hit of hits) {
      if (!hit.uv) continue;
      const h = pmap ? pmap.get(hit.object) : undefined;
      if (h && h.prop.hole) {
        // стенки тоннеля видимы только при stencil-вырезе; невидимый inner
        // (настоящий вырез бокса) красить нельзя — там красят настоящие грани
        if (h.prop._inner && h.prop._inner.material.visible) holes.push({ hit, h });
      } else if (!solid) solid = hit;
    }
    if (solid) {
      for (const c of holes) {
        if (app.arena.holeContainsPoint(c.h.prop, solid.point)) return c;
      }
      return { hit: solid, h: pmap ? pmap.get(solid.object) : undefined };
    }
    return holes.length ? holes[0] : null;
  }

  // Единый мазок кисти/ластика: луч из курсора — сначала объекты (свои props,
  // затем прочая геометрия арены: борт, стены трассы), и только если ничего
  // не задето — красим пол. Попадание в объект → brushFromHit даёт ячейку
  // грани и радиус кисти в пикселях (размер постоянный в мм на любой грани).
  // targets/propMap — общие для всей пачки событий, см. paintTargets().
  // Н15-5: непрерывный мазок имеет смысл только внутри ОДНОЙ грани/ячейки
  // текстуры. Если курсор перескочил на другую грань (или на другой кусок
  // атласа), интерполяция «от прошлой точки» протянет линию через всю
  // развёртку — на объекте вылезают случайные мазки. Такая пара точек
  // рисуется как два отдельных касания.
  function strokeChainOk(B0, B1) {
    if (!B0 || !B1) return false;
    if (B0.cell || B1.cell) {
      return !!B0.cell && !!B1.cell
        && B0.cell.col === B1.cell.col && B0.cell.row === B1.cell.row;
    }
    // Н18-3: у не-атласных форм (цилиндр/конус) регион граней (бок/торец)
    // обязан совпадать: UV бока и торца могут совпасть почти точно, и без
    // этой проверки мазок протягивался с боковой поверхности на торец.
    if (B0.fg >= 0 && B1.fg >= 0 && B0.fg !== B1.fg) return false;
    // без атласа (борт/стены) — просто защита от телепорта по UV
    return Math.abs(B0.u - B1.u) < 0.4 && Math.abs(B0.v - B1.v) < 0.4;
  }

  function strokeAt(e, erase, targets, propMap) {
    const a = app.arena;
    if (!a) return;
    screenToNdc(e);
    raycaster.setFromCamera(ndc, app.rig.camera);
    const hits = raycaster.intersectObjects(targets, false);
    const mm = (+el.size.value / 1000) / 2; // радиус кисти в метрах
    const color = el.color.value;
    const picked = paintPick(hits, propMap);
    if (picked) {
      const hit = picked.hit;
      const mesh = hit.object;
      const h = picked.h;
      if (h) {
        // свой prop (в т.ч. стенки тоннеля дырки) — канвас-текстура объекта
        const B = brushFromHit(mesh, hit, mm);
        if (erase) {
          // Н27: ластик у дырки возвращает исходные тёмные стенки (0x242c24)
          a.paintOnObject(h, B, h.prop.hole ? '#242c24'
            : '#' + (h.prop.color || 0x888888).toString(16).padStart(6, '0'));
          lastStroke = null;
        } else if (lastStroke && lastStroke.handle === h && strokeChainOk(lastStroke.B, B)) { // Н15-5
          a.paintStrokeOnObject(h, lastStroke.B, B, color);
          lastStroke = { handle: h, B };
        } else {
          a.paintOnObject(h, B, color);
          lastStroke = { handle: h, B };
        }
        lastPaintH = h;
        objPaintDirty = true;
      } else {
        // геометрия арены — прозрачный слой-канвас поверх меша
        const B = brushFromHit(mesh, hit, mm);
        if (erase) {
          a.eraseOnMesh(mesh, B);
          lastStroke = null;
        } else if (lastStroke && lastStroke.mesh === mesh && strokeChainOk(lastStroke.B, B)) { // Н15-5
          a.paintStrokeOnMesh(mesh, lastStroke.B, B, color);
          lastStroke = { mesh, B };
        } else {
          a.paintOnMesh(mesh, B, color);
          lastStroke = { mesh, B };
        }
        objPaintDirty = true; // слои сохраняются в savePaint()
      }
      // Н16-2: мазок перешёл с пола на объект — цепочку ПОЛА рвём. Иначе
      // следующий касание пола тянуло прямую от старой точки через весь проём.
      lastFloor = null;
      return;
    }
    const p = floorPoint(e);
    if (!p) return;
    // Н13-1: floorPoint возвращает ОБЩИЙ временный hitPoint — сохранять его
    // нельзя: следующий move (lastMouse = floorPoint(e) в начале onMove)
    // перезаписывает «прошлую» точку, мазок вырождается «из точки в неё же»
    // и быстрая кисть рисует отдельные кружки-точки. Храним копию {x,z}.
    const snap = { x: p.x, z: p.z };
    // Н16-2: пока красим пол — объектная цепочка рвётся, иначе возврат кисти
    // на ту же грань тянул линию от старого касания через всю развёртку
    lastStroke = null;
    lastPaintH = null;
    if (erase) {
      // цепочка кружков от прошлого касания — быстрый мазок без «точек»
      if (lastFloor) app.arena.eraseStrokeFloor(lastFloor.x, lastFloor.z, p.x, p.z, mm);
      else app.arena.eraseCircle(p.x, p.z, mm);
      lastFloor = snap;
    } else {
      if (lastFloor) app.arena.paintStrokeFloor(lastFloor.x, lastFloor.z, p.x, p.z, mm, el.color.value);
      else app.arena.paintCircle(p.x, p.z, mm, el.color.value);
      lastFloor = snap;
    }
  }

  // Н34: поверхности — те же инструменты, что и рисование (кисть, фигуры, ластик).
  function surfaceXY(p) {
    const a = app.arena;
    const canvas = a._getSurfaceCanvas();
    const k = a._k();
    return {
      canvas,
      x: Math.max(0, Math.min(canvas.width - 1, Math.round((p.x + a.sizeW / 2) * k))),
      y: Math.max(0, Math.min(canvas.height - 1, Math.round((p.z + a.sizeD / 2) * k))),
      r: Math.max(1, Math.round((surfaceBrushSize / 1000) * k)),
    };
  }
  function surfaceVal() {
    if (surfacePaintTool === 'eraser') return 0;
    switch (surfaceTool) {
      case 'ice': return 32;
      case 'default': return 0;
      case 'sand': return 128;
      case 'carpet': return 192;
      case 'rubber': return 255;
      default: return 0;
    }
  }
  function surfaceSnapCanvas() {
    const a = app.arena;
    const c = a._getSurfaceCanvas();
    const value = document.createElement('canvas');
    value.width = c.width; value.height = c.height;
    value.getContext('2d').drawImage(c, 0, 0);
    // снимок и визуальных узоров — иначе откат превью стерел бы паттерны
    const pattern = a._ensureSurfacePatternCanvas();
    const pat = document.createElement('canvas');
    pat.width = pattern.width; pat.height = pattern.height;
    pat.getContext('2d').drawImage(pattern, 0, 0);
    return { value, pattern: pat };
  }
  function surfaceRestoreSnap() {
    if (!surfaceSnap) return;
    const a = app.arena;
    const c = a._getSurfaceCanvas();
    const ctx = c.getContext('2d');
    ctx.clearRect(0, 0, c.width, c.height);
    ctx.drawImage(surfaceSnap.value, 0, 0);
    const p = a._ensureSurfacePatternCanvas();
    const pctx = p.getContext('2d');
    pctx.clearRect(0, 0, p.width, p.height);
    pctx.drawImage(surfaceSnap.pattern, 0, 0);
  }
  function surfaceDrawShape(x0, y0, x1, y1, r) {
    const a = app.arena;
    if (!a) return;
    // трение + её процедурный узор одной операцией
    a.paintSurfaceShape(surfacePaintTool, x0, y0, x1, y1, r, surfaceVal());
  }
  function surfaceShapePoint(e) {
    const p = floorPoint(e);
    if (!p) return null;
    return surfaceXY(p);
  }
  function surfaceShapeMove(e) {
    if (!surfaceShapeStart) return;
    const q = surfaceShapePoint(e);
    if (!q) return;
    surfaceRestoreSnap();
    surfaceDrawShape(surfaceShapeStart.x, surfaceShapeStart.y, q.x, q.y, surfaceShapeStart.r);
  }
  function surfaceStroke(e) {
    const a = app.arena;
    if (!a) return;
    const p = floorPoint(e);
    if (!p) return;
    const q = surfaceXY(p);
    a.paintSurfaceBrush(q.x, q.y, q.r, surfaceVal());
  }

  function drawShapePreview(x, z) {
    app.arena.floorRestore(shapeSnap);
    app.arena.drawFloorShape(paintTool, shapeStart.x, shapeStart.z, x, z,
      +el.size.value / 1000, el.color.value, el.fill.checked);
  }

  // Луч в объекты (свои props + геометрия арены) — для фигур и картинок
  // на объектах (просьба 8). Возвращает { isProp, target, mesh, B } или null.
  function objBrushHit(e) {
    const a = app.arena;
    if (!a) return null;
    screenToNdc(e);
    raycaster.setFromCamera(ndc, app.rig.camera);
    const hits = raycaster.intersectObjects(paintTargets(a), false);
    // Н27: попадание в проём дырки → стенки тоннеля (paintPick)
    const picked = paintPick(hits, propHandleMap());
    if (!picked) return null;
    const hit = picked.hit;
    const B = brushFromHit(hit.object, hit, (+el.size.value / 1000) / 2);
    if (picked.h) return { isProp: true, target: picked.h, mesh: hit.object, B };
    return { isProp: false, target: hit.object, mesh: hit.object, B };
  }

  // Канвас объекта + снимок для отката превью фигуры
  function objCanvasSnap(hit) {
    const c = hit.isProp
      ? app.arena.ensureObjTexture(hit.target, '#' + (hit.target.prop.color || 0x888888).toString(16).padStart(6, '0'))
      : app.arena.ensureMeshLayer(hit.mesh).canvas;
    const s = document.createElement('canvas');
    s.width = c.width; s.height = c.height;
    s.getContext('2d').drawImage(c, 0, 0);
    return { canvas: c, snap: s };
  }

  function objCanvasRestore() {
    const ctx = shapeObjSt.canvas.getContext('2d');
    ctx.clearRect(0, 0, shapeObjSt.canvas.width, shapeObjSt.canvas.height);
    ctx.drawImage(shapeObjSt.snap, 0, 0);
    if (shapeObj.isProp && shapeObj.target.prop._tex) shapeObj.target.prop._tex.needsUpdate = true;
  }

  function onMove(e) {
    // Н13-1: копия {x,z} — общий hitPoint нельзя сохранять (см. onDown)
    const fp = floorPoint(e);
    lastMouse = fp ? { x: fp.x, z: fp.z } : null; // Н9-3/8: точка под курсором — для Ctrl+V и призрака
    if (mqOn && mqStart) { mqShow(mqStart.x, mqStart.y, e.clientX, e.clientY); return; } // Н11-1
    if (gzDrag) { gizmo.move(e); return; } // onChange сам синхронизирует тело и опору
    if (sizeDrag) { moveSizeDrag(e); return; } // Н9-2: тянем маркер размера
    if (lampDrag) {
      // Н32-1: лампа едет только после порога 5px — иначе это клик (окно настроек)
      if (lampPress && !lampPress.moved) {
        if (Math.hypot(e.clientX - lampPress.x, e.clientY - lampPress.y) < 5) return;
        lampPress.moved = true;
      }
      screenToNdc(e);
      raycaster.setFromCamera(ndc, app.rig.camera);
      if (!raycaster.ray.intersectPlane(lampDrag.plane, hitPoint)) return;
      hitPoint.add(off3);
      if (lampDrag.lockAxis === 'x') hitPoint.x = lampDrag.lockVal;
      else if (lampDrag.lockAxis === 'z') hitPoint.z = lampDrag.lockVal;
      // updateLight сам клампит координаты (sanitizeLight) и сохраняет в LS
      app.arena.updateLight(lampDrag.i, { x: hitPoint.x, y: hitPoint.y, z: hitPoint.z });
      syncLightFields();
      return;
    }
    if (routeDrag && routeMode) {
      // Н31-1: маркер едет только после порога 5px — иначе это клик и откроется попап
      if (routePress && !routePress.moved) {
        if (Math.hypot(e.clientX - routePress.x, e.clientY - routePress.y) < 5) return;
        routePress.moved = true;
      }
      const p = floorPoint(e);
      if (p) routeMarkerMove(p);
      return;
    }
    if (vDrag && selected >= 0 && app.arena) {
      screenToNdc(e);
      raycaster.setFromCamera(ndc, app.rig.camera);
      if (!raycaster.ray.intersectPlane(vPlane, hitPoint)) return;
      const p = handles[selected].prop;
      const elev = Math.max(0, Math.min(1.5, hitPoint.y - app.arena._halfOf(p)));
      app.arena.moveProp(handles[selected], p.x, p.z, elev);
      syncEditFields();
      return;
    }
    if (shapeDrag && shapeObj && shapeObjSt) {
      // превью фигуры на объекте: откат к снимку и перерисовка до курсора
      const oh = objBrushHit(e);
      if (oh && oh.mesh === shapeObj.mesh) {
        objCanvasRestore();
        app.arena[shapeObj.isProp ? 'drawObjectShape' : 'drawOnMeshShape'](
          shapeObj.target, shapeObj.B0, oh.B, paintTool,
          +el.size.value / 1000, el.color.value, el.fill.checked);
      }
      return;
    }
    if (shapeDrag && shapeStart) {
      const p = floorPoint(e);
      if (p) drawShapePreview(p.x, p.z);
      return;
    }
    if (painting) {
      // coalesced-события — промежуточные точки между кадрами, мазок сплошной;
      // списки целей — один раз на пачку, а не на каждый штрих (просьба 8)
      const evs = (typeof e.getCoalescedEvents === 'function' && e.getCoalescedEvents().length)
        ? e.getCoalescedEvents() : [e];
      const a = app.arena;
      const targets = paintTargets(a);
      const propMap = propHandleMap();
      for (const ev of evs) strokeAt(ev, paintTool === 'eraser', targets, propMap);
      return;
    }
    if (surfaceDrag) {
      if (surfaceShapeStart) {
        surfaceShapeMove(e);
        return;
      }
      const evs = (typeof e.getCoalescedEvents === 'function' && e.getCoalescedEvents().length)
        ? e.getCoalescedEvents() : [e];
      for (const ev of evs) surfaceStroke(ev);
      return;
    }
    // Н9-8 + Н12-2: в штампе призрак объекта ездит под курсором (создаём,
    // если ещё нет — раньше он появлялся только после драга чипа); выходит
    // из режима он через setStamp(null) → setGhost(null), а не «зависает».
    // Н12-4: там же ездит призрак вставки из буфера.
    if (!dragging) {
      if (stampMode) {
        if (!ghostMesh || ghostMesh.userData.tk !== stampMode) setGhost(stampMode);
        moveGhost(e);
      }
      if (pasteMode && pasteGhost) movePasteGhost(e);
    }
    // Н9-2: маркеры размера следуют за объектом (после драга/гизмо)
    if (editTool === 'size') syncSizeHandles();
    if (!dragging || selected < 0 || !app.arena) return;
    const h = handles[selected];
    screenToNdc(e);
    raycaster.setFromCamera(ndc, app.rig.camera);
    if (!raycaster.ray.intersectPlane(hPlane, hitPoint)) return;
    hitPoint.add(off3);
    if (dragKind === 'vert') {
      // боковая камера: мышь вверх/вниз — подъём/спуск, вбок — перенос по X/Z;
      // координата вдоль нормали плоскости заперта намертво (ПН10-4)
      if (lockAxis === 'x') hitPoint.x = lockVal;
      else if (lockAxis === 'z') hitPoint.z = lockVal;
      settleAt(h, hitPoint.x, hitPoint.z, hitPoint.y - app.arena._halfOf(h.prop));
    } else {
      // Н22-7: обычный драг мышкой теперь тоже «реагирует» на объекты —
      // полный поиск опоры (луч сверху, см. settleAt): объект ставится НА
      // соседа при проносе над ним, а «висящий в воздухе» не роняется
      // (зазор > 3 см сохраняется). Раньше высота была заморожена на
      // момент захвата (lockElev) — стекинг работал только у гизмо-стрелок.
      settleAt(h, hitPoint.x, hitPoint.z);
    }
    // Н9-2: группа едет за primary тем же сдвигом; Н19-1 — вертикаль тоже
    // жёсткая (перепад высоты primary передаётся членам без поиска опоры)
    if (groupSnap) {
      const dx = h.prop.x - groupSnap.base.x, dz = h.prop.z - groupSnap.base.z;
      const dE = (h.prop.elev || 0) - (groupSnap.base.elev || 0);
      for (const gm of groupSnap.members) settleAt(gm.h, gm.x + dx, gm.z + dz, gm.elev + dE);
    }
    syncEditFields();
  }

  function onUp(e) {
    // Н11-1: отпустили рамку — выбрать всё, что попало
    if (mqOn) {
      mqOn = false;
      mqDiv.style.display = 'none';
      if (mqStart && app.arena && e) {
        const moved = Math.hypot(e.clientX - mqStart.x, e.clientY - mqStart.y);
        if (moved >= 5) marqueeApply(marqueePick(mqStart.x, mqStart.y, e.clientX, e.clientY), mqAdd);
      }
      mqStart = null;
      return;
    }
    // Н9-4: ПКМ-клик без драга — выйти из штампа/вставки (драг ПКМ остаётся орбитой)
    if (e && e.button === 2 && rmbDown) {
      const moved = Math.hypot(e.clientX - rmbDown.x, e.clientY - rmbDown.y);
      rmbDown = null;
      if (moved < 5 && (stampMode || pasteMode)) { setStamp(null); setPaste(false); return; }
    }
    if (gzDrag) { gzDrag = false; gizmo.up(); return; } // save() в onEnd гизмо
    if (sizeDrag) { endSizeDrag(); return; } // Н9-2: применить новый размер
    if (routeDrag) {
      // Н31-1: клик без драга — окно настроек маркера; драг — просто сохранение
      const sel = routeDrag;
      const wasClick = routePress && !routePress.moved;
      routeDrag = null; routePress = null;
      persistRoute(); syncRouteFields();
      if (wasClick) openRouteWin(sel);
    }
    if (lampDrag) {
      // Н32-1: клик без драга — окно настроек лампы; драг уже сохранён updateLight
      const i = lampDrag.i;
      const wasClick = lampPress && !lampPress.moved;
      lampDrag = null; lampPress = null;
      if (wasClick) openLightWin(i);
    }
    if (vDrag) { vDrag = false; if (app.arena) app.arena.updateHolePhysics(); save(); }
    if (painting) {
      painting = false;
      lastStroke = null;
      lastFloor = null;
      if (objPaintDirty) {
        objPaintDirty = false;
        // зафиксировать канвас объекта в p.tex — иначе рисунок пропадёт
        // при перезагрузке (текстура канвасная, в сохранении только dataURL)
        if (lastPaintH) app.arena.syncObjTexData(lastPaintH);
        lastPaintH = null;
        save();
      }
      savePaint(); // пол и/или слои на геометрии арены
    }
    if (surfaceDrag) {
      surfaceDrag = false;
      if (surfaceShapeStart) {
        // финальный штрих фигуры поверх снимка (предпросмотр мог не дойти до курсора)
        if (e) surfaceShapeMove(e); else surfaceRestoreSnap();
        surfaceShapeStart = null;
        surfaceSnap = null;
      }
      if (app.arena) app.arena.saveSurfaceMap(); // сохранить карту поверхностей
    }
    if (shapeDrag) {
      shapeDrag = false;
      shapeStart = null;
      shapeSnap = null;
      if (shapeObj) { // фигура была на объекте — зафиксировать dataURL
        if (shapeObj.isProp) app.arena.syncObjTexData(shapeObj.target);
        shapeObj = null;
        shapeObjSt = null;
      }
      savePaint();
    }
    if (dragging) {
      dragging = false;
      lockAxis = null;
      groupSnap = null;
      if (app.arena) app.arena.updateHolePhysics();
      save();
      // драг мышкой не откатывает — если пересечение появилось, предупредим
      if (!dragOverlap0 && penetratingNeighbor(handles[selected])) {
        status2('пересекает соседа — откат не выполнен');
      }
    }
  }

  // Двойной клик по выбранному объекту (Н14-3): цикл режимов
  // перенос → кольца поворота → маркеры размера → снова перенос.
  // Удаление — кнопкой в окне редактирования или Del.
  function onDblClick(e) {
    if (!openFlag || routeMode || paintOn || !app.arena) return;
    const i = pickProp(e);
    if (i < 0 || i !== selected) return;
    cycleEditTool();
  }

  function bindCanvas() {
    const elc = canvasEl();
    elc.addEventListener('pointerdown', onDown);
    elc.addEventListener('pointermove', onMove);
    elc.addEventListener('pointerup', onUp);
    elc.addEventListener('pointercancel', onUp);
    elc.addEventListener('dblclick', onDblClick);
  }
  bindCanvas();

  // Пока редактор открыт: ЛКМ при активном режиме, по гизмо, маркерам размера
  // или по объекту — жест наш (main.js выстраивает цепочку guard'ов редакторов).
  // Alt+клик по объекту — тоже наш: это жест «тащить копию» (Н8-3).
  function guard(e) {
    if (!openFlag) return false;
    // Н34-6: штамп/вставка забирают ЛКМ в любом месте сцены (в т.ч. пустой
    // пол), иначе орбита/другой редактор перехватил бы жест (пути touch/RMB).
    if (e.button === 0 && (stampMode || pasteMode)) return true;
    return e.button === 0
      && (routeMode || lampGesture(e) || paintOn || (selected >= 0 && gizmo.hitTest(e))
        || sizeHit(e) || pickProp(e) >= 0);
  }
  // Н32-1: жест лампы — клик/драг по лампе при открытой вкладке «Свет» либо
  // любой клик, пока открыто окно лампы (клик мимо закрывает окно)
  function lampGesture(e) {
    if (!lightMode && lightSel < 0) return false;
    return lightSel >= 0 || pickLamp(e) >= 0;
  }

  // ── Горячие клавиши (просьба 13); вызывается из main.js ──
  // Н9-3: Ctrl+C / Ctrl+V — буфер обмена; Н9-4: ПКМ/Esc выходит из штампа.
  function handleKey(e) {
    // Н20-2: буквы хоткеев — по ФИЗИЧЕСКОЙ клавише (e.code), иначе на русской
    // раскладке Ctrl+Z даёт key='я', Ctrl+S — 'ы', и все хоткеи молча умирают.
    // code отсутствует (старые браузеры/синтетика) — откат на e.key.
    const k = e.code && e.code.startsWith('Key')
      ? e.code.slice(3).toLowerCase()
      : (e.key || '').toLowerCase();
    if (e.key === 'Escape') {
      if (stampMode || pasteMode) { setStamp(null); setPaste(false); return true; } // сначала выходим из штампа/вставки
      if (routeSel) { closeRouteWin(); return true; } // Н31-1: окно маркера, потом вкладка
      if (lightSel >= 0) { closeLightWin(); return true; } // Н32-1: окно лампы
      if (openPop) { closePop(); return true; }
      if (routeMode) { setRouteMode(false); return true; }
      if (lightMode) { lightMode = false; return true; } // Н32-1
      if (surfaceMode) { surfaceMode = false; surfaceDrag = false; return true; } // Н34
      if (paintOn) { el.paint.click(); return true; }
      if (selected >= 0) { setSelect(-1); return true; }
      return false;
    }
    if ((e.ctrlKey || e.metaKey) && k === 's') {
      saveAll();
      return true;
    }
    // Н20: Ctrl+Z — откат, Ctrl+Shift+Z / Ctrl+Y — повтор расстановки.
    // Фокус в поле ввода — там свой штатный undo, не отбираем (return false
    // = main.js не делает preventDefault, нативная отмена срабатывает).
    if ((e.ctrlKey || e.metaKey) && (k === 'z' || k === 'y')) {
      const ae = document.activeElement;
      if (ae && (ae.tagName === 'INPUT' || ae.tagName === 'TEXTAREA' || ae.tagName === 'SELECT' || ae.isContentEditable)) return false;
      if (k === 'y' || e.shiftKey) return redo();
      return undo();
    }
    if ((e.ctrlKey || e.metaKey) && k === 'c') {
      return copySelected();
    }
    if ((e.ctrlKey || e.metaKey) && k === 'v') {
      return pasteClipboard();
    }    if (k === 'delete' || k === 'backspace') {
      if (lightSel >= 0) { el.lwDel.click(); return true; } // Н32-1: Del удаляет лампу в окне
      if (selected >= 0 || selSet.size) { deleteSelected(); return true; }
      return false;
    }
    if ((e.ctrlKey || e.metaKey) && k === 'd') {
      // Н8-3: дублировать выбранный объект
      return selected >= 0 ? duplicateSelected() : false;
    }
    // Н11-2: Ctrl+G — объединить выбранное, Ctrl+Shift+G — разгруппировать
    // (раньше простого G — режима гизмо, иначе Ctrl+G до нас не доходит)
    if ((e.ctrlKey || e.metaKey) && k === 'g') {
      if (e.shiftKey) {
        if (selected >= 0 && handles[selected] && handles[selected].prop.group) {
          el.aeUngroup.click();
          return true;
        }
        return false;
      }
      if (el.aeGroup.style.display !== 'none' && el.aeGroupRow.style.display !== 'none') {
        el.aeGroup.click();
        return true;
      }
      return false;
    }
    // Н15-2: стрелки — двигать/вертеть/менять размер выделенного объекта
    // (направления — относительно камеры). Фокус в поле ввода — не наш жест.
    if (e.key && e.key.startsWith('Arrow') && selected >= 0 && !stampMode && !pasteMode) {
      const ae = document.activeElement;
      if (ae && (ae.tagName === 'INPUT' || ae.tagName === 'TEXTAREA' || ae.tagName === 'SELECT' || ae.isContentEditable)) return false;
      return arrowNudge(e);
    }
    if (k === 'g') {
      if (selected >= 0) return cycleEditTool();
      return true;
    }
    if (k === 'q' || k === 'e') {
      if (selected >= 0) { rotateSelY(k === 'q' ? -15 : 15); return true; }
      return false;
    }
    return false;
  }

  // поворот выбранного объекта вокруг Y с пересадкой на опору
  function rotateSelY(dDeg) {
    const h = handles[selected];
    if (!h || !app.arena) return;
    if (rotateWithCollisionGuard(h, () => { h.mesh.rotation.y += dDeg * D2R; })) return;
    app.arena.updateHolePhysics();
    save();
    syncEditFields();
  }

  // ── Н15-2/Н23-4: стрелки дублируют перенос/поворот ──
  // Направления — ОТНОСИТЕЛЬНО КАМЕРЫ, но приводятся к ОДНОЙ мировой оси
  // (±X или ±Z): клавиша выбирает ось, чьё направление ближе всего к
  // экранному. Н22-3 двигал по камерному вектору — он диагонален миру
  // («не по 1 оси», Н23-4).
  function groundAxes() {
    const c = app.rig.camera;
    const fwd = new THREE.Vector3();
    c.getWorldDirection(fwd);
    fwd.y = 0;
    if (fwd.lengthSq() < 1e-6) {
      // камера смотрит почти вертикально вниз — «экранная вверх»-ось и есть вперёд
      fwd.setFromMatrixColumn(c.matrixWorld, 1);
      fwd.y = 0;
    }
    if (fwd.lengthSq() < 1e-6) fwd.set(0, 0, -1);
    fwd.normalize();
    const right = new THREE.Vector3(-fwd.z, 0, fwd.x); // fwd × up(0,1,0)
    return { fwd, right };
  }

  // Н23-4: экранное направление → ближайшая мировая ось (±X/±Y/±Z).
  // Н28-1: добавлена ось Y — наклонная камера двигает объекты по высоте.
  function axOf(dir) {
    const ax = Math.abs(dir.x), ay = Math.abs(dir.y), az = Math.abs(dir.z);
    if (ay >= ax && ay >= az) return new THREE.Vector3(0, dir.y >= 0 ? 1 : -1, 0);
    return ax >= az
      ? new THREE.Vector3(dir.x >= 0 ? 1 : -1, 0, 0)
      : new THREE.Vector3(0, 0, dir.z >= 0 ? 1 : -1);
  }

  // Н28-1: экранные оси камеры в мире («право» — колонка 0, «верх» — колонка 1
  // матрицы камеры). В отличие от groundAxes() НЕ прижаты к полу: наклон
  // камеры превращает «верх экрана» в мировую высоту — это и есть «2 оси
  // по наклону камеры». Кольца поворота/стрелки гизмо работают так же.
  function screenAxes() {
    const c = app.rig.camera;
    const right = new THREE.Vector3().setFromMatrixColumn(c.matrixWorld, 0);
    const up = new THREE.Vector3().setFromMatrixColumn(c.matrixWorld, 1);
    if (!right.lengthSq()) right.set(1, 0, 0);
    if (!up.lengthSq()) up.set(0, 1, 0);
    return { right: right.normalize(), up: up.normalize() };
  }

  // Н28-1: направление → буква мировой оси ('x' | 'y' | 'z') по доминанте
  function axisLetter(v) {
    const ax = Math.abs(v.x), ay = Math.abs(v.y), az = Math.abs(v.z);
    return (ay >= ax && ay >= az) ? 'y' : (ax >= az ? 'x' : 'z');
  }

  const _nbA = new THREE.Box3(), _nbA0 = new THREE.Box3(), _nbB = new THREE.Box3(), _nbI = new THREE.Box3();
  function boxOverlapVol(u, v) {
    _nbI.copy(u).intersect(v);
    return Math.max(0, _nbI.max.x - _nbI.min.x)
      * Math.max(0, _nbI.max.y - _nbI.min.y)
      * Math.max(0, _nbI.max.z - _nbI.min.z);
  }
  // Н23-3: создаёт ли сдвиг объекта в (nx, nz) НОВОЕ/БОЛЬШЕЕ пересечение с
  // соседями — стрелки больше не проходят сквозь объекты. Пересечение
  // сравнивается по объёму: выползание из чужого тела разрешено, врезание —
  // нет. Дырки, выделенные (едут вместе), своя группа и «игнор. коллизии»
  // не мешают.
  function nudgeBlocked(h, nx, nz, ny) {
    if (h.prop.ignore || h.prop.ignoreCollide) return false; // «игнор» не сталкивается — проходит куда угодно
    const m = h.mesh;
    const ox = m.position.x, oy = m.position.y, oz = m.position.z;
    m.updateMatrixWorld(true);
    _nbA0.setFromObject(m);
    m.position.x = nx; m.position.z = nz;
    if (ny !== undefined) m.position.y = ny; // Н28-1: вертикальные стрелки
    m.updateMatrixWorld(true);
    _nbA.setFromObject(m);
    m.position.x = ox; m.position.y = oy; m.position.z = oz;
    m.updateMatrixWorld(true);
    for (const oh of handles) {
      if (oh === h || oh.prop.hole || oh.prop.ignore || oh.prop.ignoreCollide) continue;
      if (selSet.has(handles.indexOf(oh))) continue;
      const gp = oh.prop.group, hp = h.prop.group;
      if (gp && hp && gp === hp) continue;
      _nbB.setFromObject(oh.mesh);
      if (boxOverlapVol(_nbA, _nbB) > boxOverlapVol(_nbA0, _nbB) + 1e-7) return true;
    }
    return false;
  }

  // Предупреждение (НЕ откат): мышь/гизмо/слайдеры/ручной ввод пересечения
  // не блокируют, но полезно показать в статусе, что объект глубоко задел
  // соседа. Контакт «встык» (gap ~0) не считается, ignoreCollide — пропуск.
  const _penD = new THREE.Vector3(), _penC = new THREE.Vector3(), _penL = [0, 0, 0];
  // Проникание сферы в OBB (для шаров OBB-куб дал бы ложные срабатывания у стен)
  function spherePenetration(s, o, r) {
    _penD.subVectors(s.c, o.c);
    for (let i = 0; i < 3; i++) _penL[i] = THREE.MathUtils.clamp(_penD.dot(o.ax[i]), -o.he[i], o.he[i]);
    _penC.copy(o.c);
    for (let i = 0; i < 3; i++) _penC.addScaledVector(o.ax[i], _penL[i]);
    return s.c.distanceTo(_penC) - r;
  }
  function penetratingNeighbor(h) {
    if (!h || !app.arena || h.prop.ignoreCollide) return false;
    const A = obbOf(h);
    const hBall = h.prop.shape === 'ball';
    for (const oh of handles) {
      if (oh === h || oh.prop.hole || oh.prop.ignore || oh.prop.ignoreCollide) continue;
      if (selSet.has(handles.indexOf(oh))) continue;
      const gp = oh.prop.group, hp = h.prop.group;
      if (gp && hp && gp === hp) continue;
      const B = obbOf(oh);
      let pen;
      if (hBall && oh.prop.shape === 'ball') pen = A.c.distanceTo(B.c) - (h.prop.r + oh.prop.r);
      else if (hBall) pen = spherePenetration(A, B, h.prop.r);
      else if (oh.prop.shape === 'ball') pen = spherePenetration(B, A, oh.prop.r);
      else pen = obbGap(A, B);
      if (pen < -0.001) return true;
    }
    return false;
  }
  // Н28-1: вертикальный сдвиг стрелками — elev вручную (как драг по Y-стрелке
  // гизмо), в пол не утопить, сквозь соседей не пройти. Возвращает true,
  // если ход заблокирован соседями.
  function moveElevBy(h, dy) {
    const a = app.arena;
    const p = h.prop;
    const ne = Math.max(0, (p.elev || 0) + dy);
    const half = a._halfOf(p);
    if (nudgeBlocked(h, p.x, p.z, ne + half)) return true;
    p.manualElev = true; // Н23-3: высота задана вручную — перенос по X/Z её сохранит
    a.moveProp(h, p.x, p.z, ne);
    return false;
  }

  // Н28-1: «приземлить» — опустить на опору под текущим местом и снять ручную
  // высоту (дальше объект снова едет по опоре вверх И вниз, как в Н23-3)
  function landOnSupport(h) {
    if (h.prop.hole) return; // вырез не «сажается» (Н18-2)
    const elev = supportUnder(h.prop.x, h.prop.z, h.prop, h);
    h.prop.manualElev = false;
    app.arena.moveProp(h, h.prop.x, h.prop.z, elev);
  }

  function arrowNudge(e) {
    const key = e.key, sh = e.shiftKey;
    const h = handles[selected];
    if (!h || !app.arena) return true;
    if (h.prop.hole && h.prop.group) return true; // Н18-1: сгруппированную дырку нельзя двигать и с клавиатуры; несгруппированная — можно
    if (editTool === 'rotate') {
      const step = sh ? 1 : 5;
      if (key === 'ArrowLeft' || key === 'ArrowRight') {
        rotateSelY(key === 'ArrowLeft' ? -step : step);
        return true;
      }
      if (key !== 'ArrowUp' && key !== 'ArrowDown') return true;
      // Н23-4: ↑/↓ — наклон вокруг ОДНОЙ мировой оси (±X/±Z), ближайшей к
      // экранной горизонтали (была диагональная ось «право-по-экрану»)
      const { right } = groundAxes();
      const axis = axOf(right);
      const q = new THREE.Quaternion().setFromAxisAngle(axis, (key === 'ArrowUp' ? step : -step) * D2R);
      if (rotateWithCollisionGuard(h, () => {
        h.mesh.quaternion.premultiply(q); // Euler в mesh.rotation синхронизируется сам
      })) return true;
      app.arena.updateHolePhysics();
      save();
      syncEditFields();
      return true;
    }
    if (editTool === 'size') { nudgeSize(key, sh); return true; }
    // Н28-1: перенос по ОСЯМ ЭКРАНА (2 оси по наклону камеры, как просили).
    // Клавиша → экранный вектор камеры («право»/«верх»), ось — ближайшая
    // мировая. Камера сверху или у горизонта → ↑/↓ ездят по полу, как раньше;
    // камера наклонена к плоскости XY → ↑/↓ поднимают/опускают по высоте.
    const step = sh ? 0.01 : 0.05;
    const { right, up } = screenAxes();
    let dir;
    if (key === 'ArrowUp') dir = up;
    else if (key === 'ArrowDown') dir = up.clone().negate();
    else if (key === 'ArrowRight') dir = right;
    else if (key === 'ArrowLeft') dir = right.clone().negate();
    else return true;
    const ax = axOf(dir);
    if (ax.y !== 0) {
      // вертикаль: elev ± step, вручную; ↓, упёршись в соседа, — приземлить
      const dy = ax.y * step;
      if (moveElevBy(h, dy)) {
        if (ax.y < 0) {
          landOnSupport(h);
          // Н9-2: группа — приземляем снизу вверх, чтобы верхние встали на нижних
          const members = [...selSet].filter((j) => j !== selected && handles[j])
            .map((j) => handles[j])
            .sort((a, b) => (a.prop.elev || 0) - (b.prop.elev || 0));
          for (const mj of members) landOnSupport(mj);
        } else {
          status2('мешает сосед — объект упёрся');
        }
      } else {
        for (const j of selSet) { // Н9-2: группа едет вместе
          if (j === selected || !handles[j]) continue;
          moveElevBy(handles[j], dy);
        }
      }
      app.arena.updateHolePhysics();
      save();
      syncEditFields();
      return true;
    }
    const dx = ax.x * step, dz = ax.z * step;
    const nx = h.prop.x + dx, nz = h.prop.z + dz;
    // Н23-3: стрелки не проходят сквозь объекты
    if (nudgeBlocked(h, nx, nz)) {
      status2('мешает сосед — объект упёрся');
      return true;
    }
    settleAt(h, nx, nz);
    for (const j of selSet) { // Н9-2: группа едет вместе
      if (j === selected || !handles[j]) continue;
      settleAt(handles[j], handles[j].prop.x + dx, handles[j].prop.z + dz);
    }
    app.arena.updateHolePhysics();
    save();
    syncEditFields();
    return true;
  }

  // размер стрелками (в режиме «размер»). Н28-1: направления — по ЭКРАННЫМ
  // осям камеры, как в переносе: ←/→ меняют габарит вдоль экранного «право»,
  // ↑/↓ — вдоль экранного «верх» (наклонная камера → высота, вид сверху →
  // глубина — старое поведение сверху не изменилось). Shift+↑/↓ — высота
  // принудительно; Shift+←/→ — третья ось, когда экранное «верх» уже высота.
  // Шаг 1 см габарита. У шара/цилиндра «глубины» нет — у них как раньше.
  function nudgeSize(key, sh) {
    const h = handles[selected];
    if (!h || !app.arena) return;
    const st = sizeHalfDims(h.prop); // половины габаритов, м
    const s = 0.01;
    let dims;
    if (h.prop.shape === 'ball') {
      const d = (key === 'ArrowUp' || key === 'ArrowRight') ? s : (key === 'ArrowDown' || key === 'ArrowLeft') ? -s : 0;
      if (!d) return;
      dims = { r: snap10(st.x * 2 + d) / 2 };
    } else if (isRound(h.prop.shape)) {
      const dr = key === 'ArrowRight' ? s : key === 'ArrowLeft' ? -s : 0;
      const dh = key === 'ArrowUp' ? s : key === 'ArrowDown' ? -s : 0;
      if (!dr && !dh) return;
      dims = { r: snap10(st.x * 2 + dr) / 2, hgt: snap10(st.y * 2 + dh) };
    } else {
      const { right, up } = screenAxes();
      const lr = axisLetter(right); // у орбит-камеры «право» всегда горизонтально
      const ud = axisLetter(up);    // «верх» — высота (Y) при наклоне или глубина сверху
      const third = lr === 'x' ? 'z' : 'x';
      const dLR = key === 'ArrowRight' ? s : key === 'ArrowLeft' ? -s : 0;
      const dUD = key === 'ArrowUp' ? s : key === 'ArrowDown' ? -s : 0;
      if (!dLR && !dUD) return;
      let dsx = 0, dsz = 0, dh = 0;
      const add = (t, d) => { if (t === 'x') dsx += d; else if (t === 'y') dh += d; else dsz += d; };
      if (sh) {
        // Shift — вторая пара: высота и недостающая горизонтальная ось
        if (ud === 'y') {
          if (dUD) add(third, dUD);
          if (dLR) add('y', dLR);
        } else {
          if (dUD) add('y', dUD);
          if (dLR) add(third, dLR);
        }
      } else {
        if (dLR) add(lr, dLR);
        if (dUD) add(ud, dUD);
      }
      if (!dsx && !dsz && !dh) return;
      dims = { sx: snap10(st.x * 2 + dsx), sz: snap10(st.z * 2 + dsz), h: snap10(st.y * 2 + dh) };
    }
    if (sizeBlockedBy(h, dims)) { status2('мешает сосед — размер нельзя увеличить'); return; }
    handles[selected] = app.arena.resizeProp(h, dims); // точная пересборка — как в endSizeDrag
    settleAt(handles[selected], handles[selected].prop.x, handles[selected].prop.z);
    app.arena.updateHolePhysics();
    reattachGizmo(); // Н16-1: меш пересоздан — гизмо на новый
    syncSizeHandles();
    renderEdit();
    save();
    updCount();
  }

  function deleteSelected() {
    if ((selected < 0 && !selSet.size) || !app.arena) return;
    // Н9-2: удалить всю группу; с конца, чтобы индексы не съезжали
    const victims = new Set(selSet);
    if (selected >= 0) victims.add(selected);
    const sorted = [...victims].filter((j) => handles[j]).sort((a, b) => b - a);
    for (const idx of sorted) app.arena.removeProp(handles[idx]);
    for (const idx of sorted) handles.splice(idx, 1);
    selSet.clear();
    setSelect(-1);
    app.arena.updateHolePhysics(); // вырезы исчезнувшей дырки заживают
    save();
    updCount();
  }

  // ── Н9-3: Ctrl+C копирует выделенное (или группу), Ctrl+V вставляет туда,
  // куда показывает мышка (последняя точка курсора на полу) ──
  function copySelected() {
    const idxs = selSet.size > 1 ? [...selSet].filter((j) => handles[j]) : (selected >= 0 ? [selected] : []);
    if (!idxs.length || !app.arena) return false;
    const anchor = handles[selected >= 0 ? selected : idxs[0]].prop;
    clip = {
      ox: anchor.x, oz: anchor.z,
      items: idxs.map((j) => {
        const p = handles[j].prop;
        return {
          desc: {
            shape: p.shape, sx: p.sx, sz: p.sz, h: p.h, r: p.r, hgt: p.hgt,
            color: p.color, wall: p.wall, pinned: p.pinned, hole: !!p.hole,
            rotX: p.rotX || 0, rotY: p.rotY || 0, rotZ: p.rotZ || 0, elev: p.elev || 0,
            mass: p.mass, ignore: !!p.ignore, ignoreCollide: !!p.ignoreCollide,
            axis: p.axis || null,
            group: p.group || null, // Н10-2: группа копируется вместе с объектами
          },
          dx: p.x - anchor.x, dz: p.z - anchor.z,
          tex: p.tex || null,
        };
      }),
    };
    status2('скопировано: ' + idxs.length);
    return true;
  }

  // Н12-4: Ctrl+V больше не вставляет мгновенно — включает призрачный режим:
  // силуэт буфера ездит за курсором, клик ставит копию (сколько угодно),
  // ПКМ или Esc завершают. Так вставка видна ДО постановки, как у штампа.
  function pasteClipboard() {
    if (!clip || !app.arena) { status2('сначала скопируйте объект: Ctrl+C'); return true; }
    setPaste(true);
    return true;
  }

  // ── Открытие/закрытие ──
  function open() {
    openFlag = true;
    el.title.textContent = app.arena ? app.arena.title : '—';
    loadFor(app.arena);
    updCount();
    syncPlates();
    if (!openPop) ensureTab(addPop);
    // камеру НЕ перемещаем (просьба 6): конвертируем текущий взгляд в орбиту,
    // кадр на входе/выходе не прыгает
    app.rig.enterOrbitPreserving();
  }
  function close() {
    openFlag = false;
    paintOn = false;
    el.paint.classList.remove('sel');
    paintTool = 'brush';
    el.tool.value = 'brush';
    routeMode = false;
    if (el.rcpadd) setCpAdd(false); // Н19-5: режим «клик ставит чекпоинт» тоже погасить
    setLightAdd(false); // Н32-4: режим установки света не переживает закрытие
    closeRouteWin(); // Н31-1: окно маркера не переживает закрытие редактора
    routeDrag = null; routePress = null;
    lightMode = false; // Н32-1: лампы тоже
    closeLightWin();
    lampDrag = null; lampPress = null;
    setStamp(null); // Н9-4: выйти из штампа и убрать призрак
    setPaste(false); // Н12-4: убрать призрак вставки
    rmbDown = null;
    mqOn = false; // Н11-1: рамка не должна «зависнуть» после закрытия
    mqStart = null;
    mqDiv.style.display = 'none';
    closePop();
    setSelect(-1); // + gizmo.detach()
    hidePane(editWin);
    shapeObj = null;
    shapeObjSt = null;
  }
  // Н22-2: покадровый хук из main loop — маркеры размера пересчитывают
  // камерную видимость при каждом повороте камеры, а не только по pointermove
  function onFrame() {
    if (openFlag && editTool === 'size') syncSizeHandles();
  }

  // кнопка-переключатель вешается в main.js (open/close)

  return { open, close, reload: loadFor, guard, handleKey, undo, redo, onFrame, get isOpen() { return openFlag; } };
}
