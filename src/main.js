// Точка сборки: сцена + физика + робот + сенсоры + арены + главный цикл
// + интерпретатор скетчей (виртуальная плата arduinoApi.js).
import * as CANNON from 'cannon-es';
import * as THREE from 'three';
import { SceneRig } from './world/scene.js';
import { SandboxArena, LineArena, MazeArena, EightArena, KegelArena } from './world/arenas.js';
import { Robot, DEFAULT_MOUNTS, normalizeMounts } from './robot/robot.js';
import { SensorSuite } from './robot/sensors.js';
import { tokenize } from './arduino/lexer.js';
import { parse } from './arduino/parser.js';
import { SketchRuntime } from './arduino/interpreter.js';
import { Board } from './arduino/arduinoApi.js';
import { EXAMPLES } from './sketches/examples.js';
import { createEditor } from './ui/editor.js';
import { installLibManager } from './ui/libs.js';
import { createBuilder } from './ui/builder.js';
import { createArenaEditor } from './ui/arenaEditor.js';
import { syncGizmos } from './ui/gizmo.js';
import { createTelemetry } from './ui/telemetry.js';
import { installHelp } from './ui/help.js';
import { installSettings } from './ui/settings.js';
import { installAccount } from './ui/account.js';
import { makeDropdown } from './ui/dropdown.js';
import { createWindowLayout } from './ui/windowLayout.js';
import { t } from './ui/i18n.js';

const PHYS_H = 1 / 120;      // фиксированный шаг физики
const MAX_SUBSTEPS = 12;

const LS = {
  arena: 'roboarena3d.arena',
  speed: 'roboarena3d.speed',
  sketch: 'roboarena3d.sketch',
  robots: 'roboarena3d.robots',
  activeRobot: 'roboarena3d.activeRobot',
  editorWidth: 'roboarena3d.editor.width',
  editorHidden: 'roboarena3d.editor.hidden',
};

// Скетч «из коробки» — тот же, что в меню «Примеры» для песочницы.
const DEFAULT_SKETCH = EXAMPLES.sandbox.code;

// Н31-4: состояние библиотек — общее для менеджера (libs.js), автодополнения
// (getLibs) и интерпретатора (opts.libs при старте скетча). Заполняется в boot().
const libState = { Servo: true, EEPROM: false };

function $(id) { return document.getElementById(id); }

// ── Глобальное состояние приложения ──
const app = {
  rig: null,
  world: null,
  robot: null,
  sensors: null,
  arena: null,
  board: null,    // виртуальная плата
  runtime: null,  // активный SketchRuntime
  robots: [],
  robotConfigs: new Map(),
  activeRobotId: null,
  robotSketches: new Map(),
  paused: false,  // пауза (заморозка шага физики и часов платы)
  simSpeed: 1,
  running: false, // скетч запущен
  _acc: 0,
  _lastT: 0,
};

// ── Загрузка/сохранение настроек ──
function loadSettings() {
  try { app.simSpeed = parseFloat(localStorage.getItem(LS.speed)) || 1; } catch { /* пусто */ }
}
function saveSettings() {
  try {
    localStorage.setItem(LS.speed, String(app.simSpeed));
    localStorage.setItem(LS.arena, $('arena-select').value);
  } catch { /* пусто */ }
}

function status(msg, isError = false) {
  const el = $('compile-status');
  el.textContent = msg;
  el.classList.toggle('error', isError);
}

// ── Сборка мира ──
function buildWorld() {
  const world = new CANNON.World({ gravity: new CANNON.Vec3(0, -9.81, 0) });
  // NaiveBroadphase: тел мало, а SAP в этой сборке даёт фантомные пары (робот «взлетает»)
  world.broadphase = new CANNON.NaiveBroadphase();
  world.allowSleep = false;
  world.solver.iterations = 20;
  world.defaultContactMaterial.friction = 0.4;
  world.defaultContactMaterial.restitution = 0.05;
  app.world = world;
}

function buildArena(name) {
  if (app.arena) app.arena.dispose();
  let arena;
  if (name === 'sandbox') arena = new SandboxArena();
  else if (name === 'line') arena = new LineArena();
  else if (name === 'maze') arena = new MazeArena();
  else if (name === 'eight') arena = new EightArena();
  else if (name === 'kegely') arena = new KegelArena();
  else return false; // неизвестная арена
  arena.build(app.rig.scene, app.world);
  app.arena = arena;
  app.sensors.groundSampler = (x, z) => arena.sample(x, z);
  // датчик цвета: RGB пола + меши для луча вниз (просьба 14)
  app.sensors.groundColor = (x, z) => arena.colorAt(x, z);
  app.sensors.colorMeshes = () => (arena._meshes || []).filter((m) => !m.userData.holeVolume); // Н9-2: дырки не поверхности
  app.sensors.isFloorMesh = (m) => m === arena._floorMesh;
  applyContactMaterials(arena);
  if (arenaEd) arenaEd.reload(arena); // пользовательские препятствия этой арены
  return true;
}

// Пересобрать песочницу с новым размером поля (размер меняется в редакторе арены)
app.rebuildSandbox = () => {
  if (!app.arena || app.arena.name !== 'sandbox') return;
  stopSketch();
  buildArena('sandbox');
  _judgeRowEls = null; // новая арена — пересобрать строки судейства
  resetRobot();
  status('песочница пересобрана');
};

// Пересобрать ТЕКУЩУЮ арену (импорт файла арены в редакторе: LS-ключи уже
// перезаписаны, нужно заново прочитать объекты/краску/маршрут и сбросить робота)
app.rebuildArena = () => {
  if (!app.arena) return;
  stopSketch();
  buildArena(app.arena.name);
  _judgeRowEls = null;
  resetRobot();
};

// Контактные материалы — после каждой сборки арены (материалы создаются заново).
// Пол/рампа/ящики: корпус и колёса — трение 0, привод кинематический (скорость
// задаётся напрямую каждый шаг), а трение солвера против навязанной скорости даёт
// фантомный отрыв корпуса (воспроизводится минимальным тестом). Стены — трение
// 0.5: без него корпус при ударе скользит вверх по стене и встаёт «на нос».
function applyContactMaterials(arena) {
  const gm = arena.groundMat;
  const cm = (a, b, opts) => app.world.addContactMaterial(new CANNON.ContactMaterial(a, b, opts));
  cm(app.robot.matSlick, gm, { friction: 0, restitution: 0 });
  cm(app.robot.matChassis, gm, { friction: 0, restitution: 0 });
  cm(gm, gm, { friction: 0.4, restitution: 0.05 });
  if (arena.wallPhysMat) {
    cm(app.robot.matSlick, arena.wallPhysMat, { friction: 0.5, restitution: 0 });
    cm(app.robot.matChassis, arena.wallPhysMat, { friction: 0.5, restitution: 0 });
  }
}

// ── Безопасная стартовая позиция ──
// Если старт оказывается внутри препятствия (особенно статичного: робот
// начинает «в стене» и проваливается сквозь поле — видно на релоде после
// сохранения такой расстановки), сдвигаем робота к ближайшему свободному
// месту рядом со стартом. Саму расстановку/маршрут не меняем.
function safeSpawnPose(arena, robot, preferred) {
  if (!arena || !robot || !preferred) return preferred;
  const shape = robot.body && robot.body.shapes && robot.body.shapes[0];
  if (!shape) return preferred;
  const hx = shape.halfExtents.x + 0.02;
  const hy = shape.halfExtents.y + 0.015; // кастеры ниже корпуса
  const hz = shape.halfExtents.z + 0.02;
  const y = robot.chassisY();
  const bottom = y - hy, top = y + hy;
  const W = arena.sizeW, D = arena.sizeD;
  const inside = (px, pz) =>
    px > -W / 2 + hx + 0.05 && px < W / 2 - hx - 0.05 &&
    pz > -D / 2 + hz + 0.05 && pz < D / 2 - hz - 0.05;
  const blocked = (px, pz) => {
    if (!inside(px, pz)) return true;
    for (const p of arena._props || []) {
      const m = p._handle && p._handle.mesh;
      if (!m) continue;
      m.updateWorldMatrix(true, false);
      const geo = m.geometry;
      if (!geo.boundingBox) geo.computeBoundingBox();
      const bb = geo.boundingBox.clone().applyMatrix4(m.matrixWorld);
      // нет вертикального пересечения — объект не мешает (пол/тонкая платформа)
      if (bb.max.y <= bottom + 0.002 || bb.min.y >= top - 0.002) continue;
      if (bb.max.x >= px - hx && bb.min.x <= px + hx &&
          bb.max.z >= pz - hz && bb.min.z <= pz + hz) return true;
    }
    return false;
  };
  if (!blocked(preferred.x, preferred.z)) return preferred;

  const maxR = Math.max(0.5, Math.min(W, D) / 2 - 0.3);
  const distances = [0.35, 0.55, 0.8, 1.1, 1.5, 2.0, 2.5, 3.0];
  const angles = 16;
  for (const dist of distances) {
    if (dist > maxR) break;
    for (let i = 0; i < angles; i++) {
      const a = (i / angles) * Math.PI * 2;
      const px = preferred.x + Math.cos(a) * dist;
      const pz = preferred.z + Math.sin(a) * dist;
      if (!blocked(px, pz)) return { x: px, z: pz, yawDeg: preferred.yawDeg };
    }
  }
  return null; // поле переполнено — оставляем старт как есть
}

function resetRobot() {
  const sp = app.arena.startPose;
  // сначала возвращаем динамические препятствия на места, затем проверяем
  // старт уже относительно их финальных позиций
  app.arena.reset();
  const free = safeSpawnPose(app.arena, app.robot, sp);
  const pose = free || sp;
  app.robot.resetTo(pose.x, pose.z, pose.yawDeg);
  if (app.arena.judge) app.arena.judge.reset();
  hideBanner();
  if (free && (Math.abs(free.x - sp.x) > 1e-6 || Math.abs(free.z - sp.z) > 1e-6)) {
    console.warn('[spawn] старт пересекает препятствие, робот стартует рядом',
      { from: sp, to: free });
    status('старт занят препятствием — робот стартует рядом');
  }
}

// ── Стартовая камера ──
// Обычный старт 4×4 без препятствий уже смотрит на робота, камеру не трогаем.
// Для больших полей (5×5+) фиксированная дистанция 2.6 м показывала только
// центр, а если робот или поставленные на поле препятствия были за кадром
// (большое поле, перенесённая стартовая точка, объект у края), один раз
// подбираем цель/дистанцию и показываем поле вместе с ними. Иначе после
// перезагрузки игрок видел бы поле/сцену, но не главный объект.
function frameArenaForStartup() {
  const rig = app.rig, arena = app.arena, robot = app.robot;
  if (!rig || !arena || !robot) return;
  const cam = rig.camera;
  rig.update(0);
  cam.updateMatrixWorld();
  const V = THREE.Vector3;
  const inView = (p, margin = 0.95) => {
    const q = p.clone().project(cam);
    return q.z > -1 && q.z < 1 && Math.abs(q.x) <= margin && Math.abs(q.y) <= margin;
  };

  // Объекты, которые должны быть в кадре: сам робот и все препятствия
  // (их мировые bbox; для дырок/групп тоже — они внутри поля).
  const objs = [new V(robot.body.position.x, robot.body.position.y, robot.body.position.z)];
  for (const p of arena._props || []) {
    const m = p._handle && p._handle.mesh;
    if (!m) continue;
    m.updateWorldMatrix(true, false);
    const geo = m.geometry;
    if (!geo.boundingBox) geo.computeBoundingBox();
    if (!geo.boundingBox) continue;
    const bb = geo.boundingBox.clone().applyMatrix4(m.matrixWorld);
    objs.push(
      new V((bb.min.x + bb.max.x) / 2, (bb.min.y + bb.max.y) / 2, (bb.min.z + bb.max.z) / 2),
      new V(bb.min.x, bb.min.y, bb.min.z),
      new V(bb.max.x, bb.max.y, bb.max.z),
    );
  }
  // Большое поле целиком тоже показываем: иначе при 8×8 камера на 2.6 м
  // оставляла арену за кадром, хотя робот был в центре.
  const largeArena = Math.max(arena.sizeW, arena.sizeD) > 4.5;
  if (!largeArena && objs.length && objs.every((p) => inView(p))) return;

  // Что-то ушло за кадр — показываем поле и все объекты: цель в центр
  // габаритов, дистанцию растягиваем, пока точка не попадёт в виртуальную
  // точку с небольшим запасом. При необходимости чуть приподнимаем камеру.
  const all = objs.slice();
  all.push(new V(0, 0, 0));
  all.push(new V(-arena.sizeW / 2, 0, -arena.sizeD / 2));
  all.push(new V(arena.sizeW / 2, 0, arena.sizeD / 2));
  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  for (const p of all) {
    minX = Math.min(minX, p.x); minY = Math.min(minY, p.y); minZ = Math.min(minZ, p.z);
    maxX = Math.max(maxX, p.x); maxY = Math.max(maxY, p.y); maxZ = Math.max(maxZ, p.z);
  }
  rig.orbit.target.set((minX + maxX) / 2, Math.max(0.2, (minY + maxY) / 2), (minZ + maxZ) / 2);
  let d = rig.orbit.distance;
  const pitches = [rig.orbit.pitch, Math.min(rig.orbit.maxPitch, rig.orbit.pitch + 0.25), rig.orbit.maxPitch];
  for (const pitch of pitches) {
    rig.orbit.pitch = pitch;
    for (let i = 0; i < 40; i++) {
      rig.orbit.distance = d;
      rig.update(0);
      cam.updateMatrixWorld();
      if (all.every((p) => inView(p, 0.98))) return;
      d *= 1.18;
      if (d > 300) break;
    }
  }
  // Аварийный вариант: сверху, с большим запасом.
  rig.orbit.pitch = rig.orbit.maxPitch;
  rig.orbit.distance = 300;
  rig.update(0);
}

// ── Панель судейства и баннер ──
let _judgeRowEls = null;
let _judgeEventKey = '';
let arenaEd = null; // редактор арены: после каждой сборки арены подгружает свои препятствия

function renderJudge() {
  const j = app.arena && app.arena.judge;
  if (!j) return;
  $('judge-title').textContent = 'Судейство — ' + j.title;
  if (!_judgeRowEls || _judgeRowEls.arena !== app.arena) {
    const rows = $('judge-rows');
    rows.innerHTML = '';
    const t = document.createElement('div');
    t.className = 'row';
    t.innerHTML = 'Время: <b>0.0 с</b>';
    const p = document.createElement('div');
    p.className = 'hint';
    rows.append(t, p);
    _judgeRowEls = { arena: app.arena, time: t.querySelector('b'), prog: p };
  }
  _judgeRowEls.time.textContent = j.time.toFixed(1) + ' с';
  _judgeRowEls.prog.textContent = j.progressText;

  const key = j.events.length + ':' + (j.events.length ? j.events[j.events.length - 1].text : '');
  if (key !== _judgeEventKey) {
    _judgeEventKey = key;
    const ev = $('judge-events');
    ev.innerHTML = '';
    for (const e of j.events.slice(-6)) {
      const d = document.createElement('div');
      d.textContent = `${e.t.toFixed(1)} с — ${e.text}`;
      if (e.kind === 'bad') d.className = 'bad';
      else if (e.kind === 'good' || e.kind === 'finish') d.className = 'good';
      ev.appendChild(d);
    }
  }

  const banner = $('banner');
  if (j.finished && j.result && !banner.dataset.shown) {
    banner.dataset.shown = '1';
    $('banner-title').textContent = '🏁 ' + j.title;
    $('banner-text').textContent = j.result;
    banner._hideSeq = (banner._hideSeq || 0) + 1; // гасим отложенный уход из hideBanner
    banner.classList.remove('closing');
    banner.classList.add('show'); // вход — анимация bannerIn (CSS)
  }
}

function hideBanner() {
  const banner = $('banner');
  banner.dataset.shown = '';
  if (!banner.classList.contains('show') || banner.classList.contains('closing')) return;
  const token = (banner._hideSeq = (banner._hideSeq || 0) + 1);
  banner.classList.add('closing'); // анимация ухода bannerOut (CSS)
  setTimeout(() => {
    if (banner._hideSeq !== token) return; // баннер успели показать заново
    banner.classList.remove('show', 'closing');
  }, 260);
}

// ── Serial-монитор ──
function appendSerial(text, cls) {
  const log = $('serial-log');
  const span = document.createElement('span');
  if (cls) span.className = cls;
  span.textContent = text;
  log.appendChild(span);
  while (log.childNodes.length > 500) log.removeChild(log.firstChild);
  if ($('serial-autoscroll').checked) log.scrollTop = log.scrollHeight;
}

// ── Главный цикл ──
// Обновить трение колес в зависимости от поверхности под роботом
function updateSurfaceFriction() {
  if (!app.arena || !app.arena.frictionAt) return;
  const robot = app.robot;
  if (!robot || !robot.wheelMeshes) return;

  // Сэмплируем поверхность под каждым колесом и усредняем
  let totalFriction = 0;
  let count = 0;
  for (const wheelMesh of robot.wheelMeshes) {
    const pos = wheelMesh.getWorldPosition(new THREE.Vector3());
    const mult = app.arena.frictionAt(pos.x, pos.z);
    totalFriction += mult;
    count++;
  }
  if (count === 0) return;
  const avgMult = totalFriction / count;

  // Обновляем трение в контактных материалах (wheel-ground и chassis-ground)
  const baseFriction = 0.4; // базовое трение ground-ground
  const wheelFriction = Math.max(0, Math.min(2.0, baseFriction * avgMult));
  const chassisFriction = Math.max(0, Math.min(1.5, 0.3 * avgMult));

  // Находим и обновляем ContactMaterial для slick-ground и chassis-ground
  for (const cm of app.world.contactmaterials) {
    const m1 = cm.materials[0];
    const m2 = cm.materials[1];
    const isSlickGround = (m1.name === 'slick' && m2.name === 'ground') || (m2.name === 'slick' && m1.name === 'ground');
    const isChassisGround = (m1.name === 'chassis' && m2.name === 'ground') || (m2.name === 'chassis' && m1.name === 'ground');
    if (isSlickGround) {
      cm.friction = wheelFriction;
    } else if (isChassisGround) {
      cm.friction = chassisFriction;
    }
  }
}

// ── Тени ламп: не больше N одновременно активных ──
// Тени PointLight (6 кубов × 512) дороги: при перемещении ламп и объектов
// пересчёт карт всех ламп просаживает FPS. Включаем тени только у нескольких
// ламп, ближайших к камере (в режиме follow — к роботу), остальные светят
// без карты. Тени сами пересчитываются три.js каждый кадр, поэтому драг
// лампы/объектов обновляется без ручного вызова.
const LAMP_SHADOW_LIMIT = 4;
// 10% запаса на границе «4-я/5-я лампа»: иначе при дрожании камеры
// карты теней пересоздавались бы каждый кадр.
const LAMP_SHADOW_MARGIN = 0.1;
const _lampShadowPos = new THREE.Vector3();
const _lampShadowRef = new THREE.Vector3();
let _lampShadowHandles = null;
let _lampShadowCount = -1;
let _lampShadowEnabled = new Set(); // Set<handle> — индексы «съезжают» при удалении

function updateLampShadows() {
  const arena = app.arena;
  const handles = arena && arena._lightHandles;
  if (!handles || !handles.length || !app.rig) return;
  const rig = app.rig;
  // смена арены, добавление/удаление ламп — полный пересчёт
  if (_lampShadowHandles !== handles || _lampShadowCount !== handles.length) {
    _lampShadowHandles = handles;
    _lampShadowCount = handles.length;
    _lampShadowEnabled = new Set();
  } else {
    // лампа удалена, а на её место сразу добавлена другая (то же число) —
    // старый handle уже не в сцене: сбрасываем набор, чтобы тени не висели
    // на удалённом объекте и не переезжали на чужой индекс
    let stale = false;
    for (const h of _lampShadowEnabled) if (!handles.includes(h)) { stale = true; break; }
    if (stale) _lampShadowEnabled = new Set();
  }
  const src = (rig.mode === 'follow' && app.robot && app.robot.body)
    ? app.robot.body.position
    : rig.camera.position;
  _lampShadowRef.set(src.x, src.y, src.z);
  const ranked = [];
  for (let i = 0; i < handles.length; i++) {
    const h = handles[i];
    if (!h || !h.light) continue;
    const p = h.group ? h.group.getWorldPosition(_lampShadowPos) : _lampShadowPos.set(h.desc.x, h.desc.y, h.desc.z);
    const dx = p.x - _lampShadowRef.x, dy = p.y - _lampShadowRef.y, dz = p.z - _lampShadowRef.z;
    ranked.push({ h, i, d: Math.sqrt(dx * dx + dy * dy + dz * dz) });
  }
  ranked.sort((a, b) => a.d - b.d);
  const desired = new Set(ranked.slice(0, LAMP_SHADOW_LIMIT).map((o) => o.h));
  const sameSet = _lampShadowEnabled.size === desired.size
    && ranked.every((o) => _lampShadowEnabled.has(o.h) === desired.has(o.h));
  let next = desired;
  if (!sameSet) {
    // набор меняется только с явным запасом по расстоянию — иначе карты
    // теней будут пересоздаваться на границе 4/5 каждый кадр
    const enabledRanked = ranked.filter((o) => _lampShadowEnabled.has(o.h));
    const disabledRanked = ranked.filter((o) => !_lampShadowEnabled.has(o.h));
    const farthest = enabledRanked.length ? enabledRanked[enabledRanked.length - 1].d : Infinity;
    const nearest = disabledRanked.length ? disabledRanked[0].d : Infinity;
    if (!(nearest < farthest * (1 - LAMP_SHADOW_MARGIN))) next = _lampShadowEnabled;
  }
  let changed = false;
  for (const o of ranked) {
    const on = next.has(o.h);
    if (o.h.light.castShadow !== on) {
      arena.setLightShadow(o.i, on);
      changed = true;
    }
  }
  _lampShadowEnabled = new Set(next);
  if (changed) rig.renderer.shadowMap.needsUpdate = true;
}

// ── Главный цикл ──
function stepOnce() {
  for (const r of app.robots) r.robot.prePhysics(PHYS_H);
  updateSurfaceFriction();
  app.world.step(PHYS_H);
  for (const r of app.robots) {
    r.robot.postPhysics(PHYS_H);
    r.sensors.postPhysics(PHYS_H);
    r.robot.updateServo(PHYS_H);
    r.board.advance(PHYS_H);
  }
  if (app.arena.judge) app.arena.judge.update(PHYS_H, app.robot, app.sensors);
}

function tick(t) {
  requestAnimationFrame(tick);
  if (!app._lastT) app._lastT = t;
  let dt = (t - app._lastT) / 1000;
  app._lastT = t;
  if (dt > 0.05) dt = 0.05;

  // физика фиксированными шагами (пауза или открытый редактор — не шагаем,
  // в редакторе модель/полигон «замораживаются» вместе со временем)
  if (!app.paused && !app.editing) {
    app._acc += dt * app.simSpeed;
    let n = Math.floor(app._acc / PHYS_H);
    if (n > MAX_SUBSTEPS) { n = MAX_SUBSTEPS; app._acc = PHYS_H; }
    else app._acc -= n * PHYS_H;
    for (let i = 0; i < n; i++) stepOnce();
  }

  app.arena.syncMeshes();
  for (const r of app.robots) r.robot.syncMeshes();
  syncGizmos(); // стрелки гизмо следуют за объектом каждый кадр (физика/перетаскивание)
  arenaEd?.onFrame?.(); // Н22-2: маркеры размера — видимость по камере каждый кадр
  if (app.telemetry) app.telemetry.tick(dt); // графики телеметрии (свой темп сэмплов)
  renderJudge();
  app.rig.update(dt);
  updateLampShadows();
  app.rig.render();
}

// ── Скетч: старт/стоп ──
function startSketch() {
  if (app.editing) return; // в редакторе робота/арены запуск запрещён
  if (app.runtime) stopSketch();
  const src = app.editor.getValue();
  let program;
  try {
    const lex = tokenize(src);
    if (lex.errors.length) {
      const e = lex.errors[0];
      const pos = e.line ? ` (строка ${e.line}${e.col ? ':' + e.col : ''})` : '';
      status('ошибка компиляции: ' + e.message + pos, true);
      appendSerial('⚠ Ошибка компиляции: ' + e.message + pos + '\n', 'err');
      return;
    }
    program = parse(lex.tokens);
  } catch (e) {
    const pos = e.line ? ` (строка ${e.line}${e.col ? ':' + e.col : ''})` : '';
    status('ошибка компиляции: ' + e.message + pos, true);
    appendSerial('⚠ Ошибка компиляции: ' + e.message + pos + '\n', 'err');
    return;
  }
  resetRobot();
  app.board.reset();
  const rt = new SketchRuntime(program, app.board.api, {
    libs: { eeprom: libState.EEPROM }, // Н31-4: менеджер библиотек
    onError: (msg) => {
      status(msg, true);
      appendSerial('⚠ ' + msg + '\n', 'err');
      teardownSketch(); // фатальная ошибка — вернуть UI в исходное состояние
    },
  });
  app.board.attachRuntime(rt);
  app.runtime = rt;
  app.running = true;
  app.paused = false;
  applyRunUI();
  hideBanner();
  if (app.arena.judge) app.arena.judge.start();
  $('btn-stop').disabled = false;
  status('скетч выполняется…');
  appendSerial('── ▶ Старт ──\n', 'sys');
  rt.start();
}

// Одна кнопка «Запуск/Пауза»: пока скетч выполняется, она показывает
// #i-pause (следующее действие — пауза); на паузе/останове — #i-play
// (запуск или продолжение). Иконка, подсказка и aria-label меняются вместе.
function applyRunUI() {
  const b = $('btn-run');
  if (!b) return;
  const pause = app.running && !app.paused;
  const use = b.querySelector('use');
  if (use) use.setAttribute('href', pause ? '#i-pause' : '#i-play');
  b.dataset.i18nTt = pause ? 'tt.pause' : 'tt.start';
  const label = t(b.dataset.i18nTt);
  b.title = label;
  b.setAttribute('aria-label', label);
  b.classList.toggle('active', app.running && app.paused);
}

function teardownSketch() {
  if (app.runtime) {
    app.runtime.stop();
    app.runtime = null;
  }
  app.board.detachRuntime();
  app.board.reset();
  app.running = false;
  app.paused = false;
  applyRunUI(); // Стоп/Сброс/ошибка — кнопка снова «Запуск»
  if (app.arena.judge) app.arena.judge.stop();
  $('btn-stop').disabled = true;
}

function stopSketch() {
  if (app.runtime) appendSerial('── ⏹ Стоп ──\n', 'sys');
  teardownSketch();
  status('остановлено');
}

// ── Инициализация ──
function boot() {
  loadSettings();

  app.rig = new SceneRig($('viewport-pane'));
  buildWorld();

  const savedMounts = loadMounts();
  app.robot = new Robot(app.world, app.rig.scene, savedMounts);
  app.sensors = new SensorSuite(app.robot, app.world, app.rig.scene);
  app.telemetry = createTelemetry({ app }); // графики движения/датчиков (правый низ)

  // Н3: робот перевернулся о большую преграду — сообщаем и пишем в судейство
  app.robot.onTumble = () => {
    status('робот перевернулся — «Сброс» вернёт на старт', true);
    const j = app.arena && app.arena.judge;
    if (j) j.events.push({ t: j.time, text: 'робот перевернулся', kind: 'bad' });
  };

  // контактные материалы настраиваются в buildArena → applyContactMaterials()
  buildArena('sandbox');

  resetRobot();
  app.rig.setMode('orbit');

  // ── Виртуальная плата ──
  app.board = new Board({ robot: app.robot, sensors: app.sensors });
  app.board.serialSink = (text) => appendSerial(text);

  const initialRecord = {
    id: 'robot-1',
    name: 'Робот 1',
    robot: app.robot,
    sensors: app.sensors,
    board: app.board,
    pose: { x: app.arena.startPose.x, z: app.arena.startPose.z, yawDeg: app.arena.startPose.yawDeg },
    sketch: DEFAULT_SKETCH,
  };
  app.robots = [initialRecord];
  app.activeRobotId = initialRecord.id;
  refreshRobotSelect();

  // ── Редактор (CodeMirror 5) + автосохранение + импорт/экспорт ──
  let savedSketch = null;
  try { savedSketch = localStorage.getItem(LS.sketch); } catch { /* пусто */ }
  app.editor = createEditor($('editor-host'), {
    value: savedSketch !== null && savedSketch.trim() !== '' ? savedSketch : DEFAULT_SKETCH,
    onchange: (v) => {
      try { localStorage.setItem(LS.sketch, v); } catch { /* пусто */ }
    },
    getLibs: () => ({ eeprom: libState.EEPROM }),
  });
  app.libs = installLibManager({ editor: app.editor, state: libState });
  $('file-input').addEventListener('change', (e) => {
    const f = e.target.files[0];
    e.target.value = '';
    if (!f) return;
    const rd = new FileReader();
    rd.onload = () => {
      app.editor.setValue(String(rd.result));
      try { localStorage.setItem(LS.sketch, String(rd.result)); } catch { /* пусто */ }
      status('открыт: ' + f.name);
    };
    rd.readAsText(f);
  });
  $('btn-import').addEventListener('click', () => $('file-input').click());
  $('btn-export').addEventListener('click', () => {
    const blob = new Blob([app.editor.getValue()], { type: 'text/plain' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'sketch.ino';
    a.click();
    URL.revokeObjectURL(a.href);
  });

  // ═══════════════════════════════════════════════════════════════
  // УНИФИЦИРОВАННАЯ СИСТЕМА ОКОН (Window Manager) — улучшенная
  // ═══════════════════════════════════════════════════════════════

  class Win {
    constructor(id, options = {}) {
      this.el = $(id);
      this.id = id;
      this.header = this.el.querySelector('.win-header');
      this.body = this.el.querySelector('.win-body');
      this.closeBtn = this.el.querySelector('[id$="-close"]');
      this.minimizeBtn = this.el.querySelector('[id$="-minimize"]');
      this.pinBtn = this.el.querySelector('[id$="-pin"]');
      this.storageKey = options.storageKey || `roboarena3d.win.${id}`;
      this.defaultPos = options.defaultPos || { x: 24, y: 100 };
      this.defaultSize = options.defaultSize || { w: 420, h: 400 };
      this.minSize = options.minSize || { w: 320, h: 200 };
      this.maxSize = options.maxSize || { w: 1200, h: 800 };
      this.resizable = options.resizable !== false;
      this.avoidOverlap = !!options.avoidOverlap;
      this.weight = options.weight || (this.defaultSize.w * this.defaultSize.h);
      this.maximizable = !!options.maximizable;
      this.onOpen = options.onOpen || (() => {});
      this.onClose = options.onClose || (() => {});
      this.onResize = options.onResize || (() => {});
      this.pinned = false;
      this.maximized = false;
      this._layout = null;
      this._closeSeq = 0;
      this.state = { open: false, minimized: false };

      this._loadState();
      this._initStyles();
      if (this.maximizable) this._injectMaxBtn();
      this._bindEvents();
    }

    _injectMaxBtn() {
      const controls = this.el.querySelector('.win-controls');
      if (!controls || controls.querySelector('.win-max-btn')) return;
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'ibtn win-max-btn';
      b.title = 'Развернуть';
      b.setAttribute('aria-label', 'Развернуть окно');
      b.innerHTML = '<svg><use href="#i-maximize"/></svg>';
      b.addEventListener('click', (e) => { e.stopPropagation(); this.toggleMaximize(); });
      const pin = controls.querySelector('[id$="-pin"]');
      controls.insertBefore(b, pin || controls.querySelector('[id$="-close"]'));
      this.maxBtn = b;
    }

    _syncMaxBtn() {
      if (!this.maxBtn) return;
      const use = this.maxBtn.querySelector('use');
      if (use) use.setAttribute('href', this.maximized ? '#i-restore' : '#i-maximize');
      const label = this.maximized ? 'Восстановить окно' : 'Развернуть';
      this.maxBtn.title = label;
      this.maxBtn.setAttribute('aria-label', label);
      this.maxBtn.classList.toggle('active', this.maximized);
    }

    _initStyles() {
      this.el.classList.toggle('pinned', this.pinned);
      if (this.pinBtn) this.pinBtn.classList.toggle('pinned', this.pinned);
      this._syncMaxBtn();
    }

    _loadState() {
      // Геометрия больше не хранится: раскладка всегда подбирает окнам
      // непересекающиеся ячейки. Сохраняем только закрепление.
      try {
        const saved = JSON.parse(localStorage.getItem(this.storageKey) || '{}');
        if (saved.pinned !== undefined) this.pinned = !!saved.pinned;
      } catch { /* ignore */ }
    }

    _saveState() {
      try { localStorage.setItem(this.storageKey, JSON.stringify({ pinned: this.pinned })); } catch { /* ignore */ }
    }

    _applyState() {
      this.el.classList.toggle('minimized', this.state.minimized);
      this.el.classList.toggle('pinned', this.pinned);
      this.el.classList.toggle('maximized', this.maximized);
      if (this.pinBtn) this.pinBtn.classList.toggle('pinned', this.pinned);
      this._syncMaxBtn();
    }

    _bindEvents() {
      if (this.closeBtn) this.closeBtn.addEventListener('click', () => this.close());
      if (this.minimizeBtn) this.minimizeBtn.addEventListener('click', () => this.toggleMinimize());
      if (this.pinBtn) this.pinBtn.addEventListener('click', () => this.togglePin());
      this.header.addEventListener('dblclick', (e) => {
        if (!e.target.closest('.win-controls')) this.toggleMinimize();
      });
      this.el.addEventListener('mousedown', () => this.focus());
    }

    _animate(cls, ms = 240) {
      this.el.classList.remove(cls);
      // reflow, чтобы анимация перезапускалась
      void this.el.offsetWidth;
      this.el.classList.add(cls);
      clearTimeout(this['_animTimer_' + cls]);
      this['_animTimer_' + cls] = setTimeout(() => this.el.classList.remove(cls), ms);
    }

    open() {
      if (this.state.open) return;
      this.state.open = true;
      this.state.minimized = false;
      this.maximized = false;
      this._closeSeq++;
      if (this._layout) this._layout.anyMaximizedExcept(this);
      this.el.classList.remove('closing', 'minimized', 'maximized', 'layout-hidden');
      this.el.classList.add('open', 'opening');
      this.el.style.display = '';
      this._applyState();
      if (this._layout) { this._layout.bring(this); this._layout.relayout(); }
      this.focus();
      this.onOpen();
      clearTimeout(this._animTimer_open);
      this._animTimer_open = setTimeout(() => this.el.classList.remove('opening'), 360);
    }

    close() {
      if (!this.state.open) return;
      const wasMax = this.maximized;
      this.state.open = false;
      const token = ++this._closeSeq;
      this.el.classList.remove('opening', 'minimizing', 'maximizing');
      this.el.classList.add('closing');
      clearTimeout(this._animTimer_open);
      let done = false;
      const finish = () => {
        if (done || token !== this._closeSeq) return;
        done = true;
        this.el.removeEventListener('animationend', onEnd);
        this.el.classList.remove('open', 'closing');
        const wasMaxNow = this.maximized;
        this.maximized = false;
        this.el.classList.remove('maximized');
        this._applyState();
        if (wasMax || wasMaxNow) {
          if (this._layout) this._layout.restore(this);
        } else if (this._layout) {
          this._layout.relayout();
        }
        this.onClose();
      };
      const onEnd = (e) => { if (e.target === this.el) finish(); };
      this.el.addEventListener('animationend', onEnd);
      setTimeout(finish, 260);
    }

    toggle() {
      if (this.state.minimized) this.toggleMinimize();
      else if (this.state.open) this.close();
      else this.open();
    }

    toggleMinimize() {
      if (!this.state.open) return;
      if (this.maximized) this.toggleMaximize();
      const rect = this._layoutRect || { x: this.el.offsetLeft, y: this.el.offsetTop, w: this.el.offsetWidth, h: this.el.offsetHeight };
      this.state.minimized = !this.state.minimized;
      this._applyState();
      if (this.state.minimized) this._animate('minimizing', 220);
      else this._animate('maximizing', 220);
      if (this._layout) this._layout.relayout();
      this.onResize(rect.w, rect.h);
    }

    toggleMaximize() {
      if (!this.maximizable || !this.state.open) return;
      if (this.maximized) {
        if (this._layout) this._layout.restore(this);
      } else {
        if (this.state.minimized) { this.state.minimized = false; this._applyState(); }
        if (this._layout) this._layout.maximize(this);
      }
    }

    togglePin() {
      this.pinned = !this.pinned;
      this._applyState();
      this._saveState();
    }

    isOpen() { return this.state.open; }
    isMinimized() { return this.state.minimized; }
    isPinned() { return this.pinned; }
    focus() {
      // Окна могут перекрываться — поднимаем активное поверх остальных,
      // но ниже слоя поповеров (z-index 80).
      let max = 0;
      for (const el of document.querySelectorAll('.win')) {
        if (el === this.el) continue;
        const z = parseInt(el.style.zIndex, 10);
        const v = Number.isFinite(z) ? z : 40;
        if (v > max) max = v;
      }
      this.el.style.zIndex = String(Math.min(max + 1, 79));
    }

    destroy() { /* глобальных обработчиков больше нет */ }
  }
  Win._zIndex = 40;

  // Register all windows globally for hiding logic
  const windows = {};
  let judgeWinEyeSync = null;
  let telemetryWinEyeSync = null;

  // ── Редактор кода ──
  const editorWin = new Win('editor-float', {
    storageKey: 'roboarena3d.win.editor',
    defaultPos: { x: window.innerWidth - 432, y: 100 },
    defaultSize: { w: 480, h: 600 },
    minSize: { w: 360, h: 300 },
    maxSize: { w: 1200, h: 900 },
    maximizable: true,
    weight: 480 * 600,
    onOpen: () => {
      $('btn-code-eye').classList.remove('off');
      if (app.editor && app.editor.refresh) {
        setTimeout(() => app.editor.refresh(), 80);
        setTimeout(() => app.editor.refresh(), 300);
      }
      // Hide other main windows
      hideOtherWindows('editor');
    },
    onClose: () => {
      $('btn-code-eye').classList.add('off');
    },
    onResize: (w, h) => {
      if (app.editor && app.editor.refresh) setTimeout(() => app.editor.refresh(), 50);
    }
  });
  windows.editor = editorWin;

  // Ctrl+E hotkey
  document.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key === 'e') { e.preventDefault(); editorWin.toggle(); }
  });

  // ── Терминал (Serial-монитор) ──
  const serialLog = $('serial-log');
  const serialNote = $('serial-note');
  const serialAutoscroll = $('serial-autoscroll');
  const serialClearBtn = $('serial-clear');
  const serialSendBtn = $('serial-send');
  const serialInput = $('serial-input');

  const terminalWin = new Win('terminal-float', {
    storageKey: 'roboarena3d.win.terminal',
    defaultPos: { x: 24, y: window.innerHeight - 344 },
    defaultSize: { w: 420, h: 320 },
    minSize: { w: 360, h: 220 },
    maxSize: { w: 1000, h: 700 },
    onOpen: () => {
      $('btn-serial-toggle').classList.remove('off');
    },
    onClose: () => {
      $('btn-serial-toggle').classList.add('off');
    }
  });
  windows.terminal = terminalWin;

  // Serial functionality
  serialClearBtn.addEventListener('click', () => { serialLog.textContent = ''; serialNote.textContent = ''; });
  serialSendBtn.addEventListener('click', () => sendSerialInput());
  serialInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') sendSerialInput(); });

  function sendSerialInput() {
    const text = serialInput.value.trim();
    if (!text) return;
    serialInput.value = '';
    if (app.board && app.board.serialWrite) {
      app.board.serialWrite(text + '\n');
    }
    // Echo locally
    appendSerialLog(`> ${text}`, 'out');
  }

  function appendSerialLog(text, type = 'log') {
    const span = document.createElement('span');
    span.textContent = text;
    span.className = type === 'err' ? 'err' : (type === 'sys' ? 'sys' : (type === 'out' ? 'out' : ''));
    serialLog.appendChild(span);
    serialLog.appendChild(document.createElement('br'));
    if (serialAutoscroll.checked) serialLog.scrollTop = serialLog.scrollHeight;
  }

  // Expose for sensors/board
  window.appendSerialLog = appendSerialLog;

  // ── Настройки ──
  const settingsWin = new Win('settings-overlay', {
    storageKey: 'roboarena3d.win.settings',
    defaultPos: { x: (window.innerWidth - 480) / 2, y: (window.innerHeight - 520) / 2 },
    defaultSize: { w: 480, h: 520 },
    minSize: { w: 420, h: 400 },
    maxSize: { w: 800, h: 900 },
    maximizable: true,
    weight: 480 * 520,
  });
  windows.settings = settingsWin;
  // Состояние «глаз» в тулбаре синхронизируется с окнами судейства/телеметрии.
  judgeWinEyeSync = (open) => { const b = $('btn-judge-eye'); if (b) { b.classList.toggle('off', !open); const u = b.querySelector('use'); if (u) u.setAttribute('href', open ? '#i-eye' : '#i-eye-off'); } };
  telemetryWinEyeSync = (open) => { const b = $('btn-telemetry-eye'); if (b) b.classList.toggle('off', !open); };

  // ── Справка ──
  const helpWin = new Win('help-overlay', {
    storageKey: 'roboarena3d.win.help',
    defaultPos: { x: (window.innerWidth - 520) / 2, y: (window.innerHeight - 580) / 2 },
    defaultSize: { w: 520, h: 580 },
    minSize: { w: 440, h: 400 },
    maxSize: { w: 900, h: 900 },
    maximizable: true,
    weight: 520 * 580,
  });
  windows.help = helpWin;

  // ── Судейство ──
  const judgeWin = new Win('judge', {
    storageKey: 'roboarena3d.win.judge',
    defaultPos: { x: window.innerWidth - 256, y: 12 },
    defaultSize: { w: 250, h: 320 },
    minSize: { w: 244, h: 200 },
    maxSize: { w: 400, h: 600 },
    weight: 250 * 320,
    onOpen: () => judgeWinEyeSync && judgeWinEyeSync(true),
    onClose: () => judgeWinEyeSync && judgeWinEyeSync(false),
  });
  windows.judge = judgeWin;

  // ── Телеметрия ──
  const telemetryWin = new Win('telemetry', {
    storageKey: 'roboarena3d.win.telemetry',
    defaultPos: { x: window.innerWidth - 256, y: window.innerHeight - 332 },
    defaultSize: { w: 250, h: 320 },
    minSize: { w: 244, h: 200 },
    maxSize: { w: 400, h: 600 },
    weight: 250 * 320,
    onOpen: () => telemetryWinEyeSync && telemetryWinEyeSync(true),
    onClose: () => telemetryWinEyeSync && telemetryWinEyeSync(false),
  });
  windows.telemetry = telemetryWin;

  // ── Редактор робота (builder) ──
  const builder = createBuilder({
    app,
    robot: app.robot,
    sensors: app.sensors,
    onMountsChange: () => app.board.refreshDevices(),
  });

  const builderWin = new Win('builder-panel', {
    storageKey: 'roboarena3d.win.builder',
    defaultPos: { x: window.innerWidth - 294, y: 100 },
    defaultSize: { w: 440, h: 560 },
    minSize: { w: 320, h: 300 },
    maxSize: { w: 600, h: 900 },
    weight: 440 * 560,
    onOpen: () => {
      $('btn-builder').classList.add('active');
      hideOtherWindows('builder');
      builder.open();
      if (typeof syncEditMode === 'function') syncEditMode();
    },
    onClose: () => {
      builder.close();
      $('btn-builder').classList.remove('active');
      if (typeof syncEditMode === 'function') syncEditMode();
    }
  });
  windows.builder = builderWin;

  // ── Редактор арены ──
  // Важно: присваиваем внешнюю переменную, а не создаём локальную const —
  // buildArena() (модульная функция) должна иметь доступ к редактору и
  // подгружать сохранённые препятствия при смене/пересборке арены.
  arenaEd = createArenaEditor({ app });

  const arenaWin = new Win('arena-panel', {
    storageKey: 'roboarena3d.win.arena',
    defaultPos: { x: 24, y: 100 },
    defaultSize: { w: 680, h: 660 },
    minSize: { w: 360, h: 320 },
    maxSize: { w: 900, h: 900 },
    weight: 680 * 660,
    onOpen: () => {
      $('btn-arena-edit').classList.add('active');
      hideOtherWindows('arena');
      arenaEd.open();
      if (typeof syncEditMode === 'function') syncEditMode();
    },
    onClose: () => {
      $('btn-arena-edit').classList.remove('active');
      arenaEd.close();
      if (typeof syncEditMode === 'function') syncEditMode();
    }
  });
  windows.arena = arenaWin;

  // ── Симуляция: выбор арены, робота и скорости (перенесено с верхней панели) ──
  const simulationWin = new Win('simulation-panel', {
    storageKey: 'roboarena3d.win.simulation',
    defaultSize: { w: 320, h: 360 },
    minSize: { w: 260, h: 240 },
    maxSize: { w: 600, h: 700 },
    weight: 320 * 360,
  });
  windows.simulation = simulationWin;

  // ── Аккаунт: окно входа/профиля фиксированного размера, которое не
  // перекрывает другие окна (при перетаскивании прижимается к свободному месту) ──
  const accountWin = new Win('account-overlay', {
    storageKey: 'roboarena3d.win.account',
    defaultPos: { x: Math.max(24, Math.round((window.innerWidth - 900) / 2)), y: 100 },
    defaultSize: { w: 900, h: 700 },
    minSize: { w: 640, h: 520 },
    maxSize: { w: 900, h: 700 },
    resizable: false,
    avoidOverlap: true,
  });
  windows.account = accountWin;

  // Свободная раскладка: окна перетаскиваются/изменяют размер, окно аккаунта
  // не допускает перекрытий с другими окнами.
  const layout = createWindowLayout({
    gap: 10,
    topIs: () => { const tb = $('topbar'); return tb ? tb.getBoundingClientRect().bottom : 0; },
  });
  for (const w of Object.values(windows)) layout.register(w);
  app.layout = layout;
  app.windows = windows;

  // Hide other main windows when one opens
  function hideOtherWindows(except) {
    const mainWindows = ['editor', 'builder', 'arena'];
    for (const key of mainWindows) {
      if (key !== except && windows[key] && windows[key].isOpen()) {
        windows[key].close();
      }
    }
    // Also close terminal if not pinned
    if (except !== 'terminal' && windows.terminal && windows.terminal.isOpen() && !windows.terminal.isPinned()) {
      windows.terminal.close();
    }
    // Judge and telemetry stay open (they're utility panels)
  }

  // Open judge and telemetry by default
  judgeWin.open();
  telemetryWin.open();

  // Режим редактора (арена/робот): время замирает, запуск скетча заблокирован.
  let wasEditing = null;
  const syncEditMode = () => {
    const editing = builder.active || arenaEd.isOpen;
    if (editing !== wasEditing) {
      wasEditing = editing;
    }
    app.editing = editing;
    $('btn-run').disabled = editing;
    $('btn-reset').disabled = editing;
    $('arena-select').disabled = editing;
  };

  // Editor (code) button
  $('btn-code-eye').addEventListener('click', () => editorWin.toggle());

  // Terminal (serial) button
  $('btn-serial-toggle').addEventListener('click', () => terminalWin.toggle());

  // Builder button
  $('btn-builder').addEventListener('click', () => {
    if (builderWin.isOpen()) {
      builderWin.close();
    } else {
      if (arenaWin.isOpen()) arenaWin.close();
      builderWin.open();
    }
    syncEditMode();
  });

  // Arena button
  $('btn-arena-edit').addEventListener('click', () => {
    if (arenaWin.isOpen()) {
      arenaWin.close();
    } else {
      if (builderWin.isOpen()) builderWin.close();
      arenaWin.open();
    }
    syncEditMode();
  });

  // Simulation window button (арена, робот, скорость)
  $('btn-simulation').addEventListener('click', () => simulationWin.toggle());

  // Settings button
  $('btn-settings').addEventListener('click', () => settingsWin.toggle());

  // Help button
  $('btn-help').addEventListener('click', () => helpWin.toggle());

  // Account button (открытие окна обрабатывает account.js)
  // ── Жесты на вьюпорте: сначала редактор робота, затем редактор арены,
  // иначе — штатная орбита камеры.
  app.rig.inputGuard = (e) => {
    if (builder && builder.active) return builder.guard(e);
    if (arenaEd && arenaEd.isOpen) return arenaEd.guard(e);
    return false;
  };
  arenaEd.reload(app.arena); // препятствия для арены, собранной при инициализации мира
  // Редактор арены создаётся ПОСЛЕ первой сборки/сброса, поэтому препятствия
  // подгружаются позже первого resetRobot(). Сбрасываем робота ещё раз,
  // чтобы старт уже учитывал сохранённые объекты (иначе при препятствии на
  // старте робот успевал провалиться сквозь поле до загрузки пропсов).
  resetRobot();
  installHelp();
  applyRunUI(); // стартовая подсказка/aria-label — с учётом выбранного языка

  // ── Горячие клавиши редакторов (просьба 13): G — режим, Q/E — поворот,
  // Del — удалить, Ctrl+S — сохранить, Esc — снять выбор/закрыть меню ──
  window.addEventListener('keydown', (e) => {
    const t = e.target;
    const tag = t && t.tagName;
    if (t && t.isContentEditable) return;
    if (t && t.closest && t.closest('.CodeMirror')) return;
    // Н14-2: фокус в числе/селекте редактора раньше «съедал» Ctrl+C/V/D/G —
    // копирование срабатывало через раз. Теперь сочетания с Ctrl/Cmd проходят
    // к редакторам и оттуда; текстовый ввод (и выделенный текст) не трогаем.
    const textFocus = tag === 'TEXTAREA' || tag === 'SELECT'
      || (tag === 'INPUT' && !/^(number|range|color|checkbox|radio|button|submit)$/.test(t.type || 'text'));
    const hasTextSel = t && typeof t.selectionStart === 'number' && t.selectionStart !== t.selectionEnd;
    if ((textFocus || hasTextSel) && !(e.ctrlKey || e.metaKey)) return;
    if (builder.active) {
      if (builder.handleKey(e)) e.preventDefault();
    } else if (arenaEd.isOpen) {
      if (arenaEd.handleKey(e)) e.preventDefault();
    }
  });

  // ── Настройки: тема, язык, реализм, судейство ──
  installSettings({ app });

  // ── Аккаунт: вход / регистрация (отдельно или участник класса) / профиль ──
  // Данные — в localStorage этого браузера (см. src/account/accounts.js).
  const accountUi = installAccount({ app });

  // ── Serial ──
  $('serial-clear').addEventListener('click', () => { $('serial-log').textContent = ''; });

  // ── UI ──
  $('speed-select').value = String(app.simSpeed);
  let savedArena = null;
  try { savedArena = localStorage.getItem(LS.arena); } catch { /* пусто */ }
  const arenaName = ['line', 'maze', 'eight', 'kegely', 'sandbox'].includes(savedArena)
    ? savedArena : 'sandbox';
  $('arena-select').value = arenaName;
  if (arenaName !== 'sandbox') {
    buildArena(arenaName);
    _judgeRowEls = null; // новая арена — пересобрать строки судейства
    resetRobot();
  }
  $('arena-select').addEventListener('change', (e) => {
    const name = e.target.value;
    if (buildArena(name)) {
      _judgeRowEls = null;
      stopSketch();
      resetRobot();
      status('арена: ' + app.arena.title);
      saveSettings();
    } else {
      status('арена «' + e.target.selectedOptions[0].text + '» пока не готова', true);
      e.target.value = app.arena.name;
    }
  });
  $('speed-select').addEventListener('change', (e) => {
    app.simSpeed = parseFloat(e.target.value) || 1;
    saveSettings();
  });
  // Н8-4: анимированные списки «полигонов» и «скорости» — поверх тех же
  // <select> (они остаются источником значения и события change)
  makeDropdown($('arena-select'));
  makeDropdown($('speed-select'));
  makeDropdown($('robot-select')); // тот же вид, что у остальных списков тулбара
  $('btn-run').addEventListener('click', () => {
    if (!app.running) { startSketch(); return; } // «Запуск» — запуск скетча
    app.paused = !app.paused;                    // «Пауза» ↔ «Продолжить»
    applyRunUI();
    status(app.paused ? 'пауза' : 'скетч выполняется…');
  });
  $('btn-stop').addEventListener('click', stopSketch);
  $('btn-reset').addEventListener('click', () => {
    stopSketch();
    resetRobot();
    status('сброс');
  });
  $('btn-robot-add').addEventListener('click', addRobot);
  $('robot-select').addEventListener('change', (e) => {
    if (!switchRobot(e.target.value)) e.target.value = app.activeRobotId;
  });

  // Примеры скетчей — подставить в редактор (не перезаписываем до выбора).
  // Н5: у примера может быть своя арена (ex.arena) — переключаемся на неё,
  // чтобы пример сразу ехал по своему полигону.
  $('examples-select').addEventListener('change', (e) => {
    const key = e.target.value;
    if (!key) return;
    const ex = EXAMPLES[key];
    e.target.value = '';
    if (!ex) return;
    if (ex.arena) {
      const sel = $('arena-select');
      const has = sel && Array.from(sel.options).some((o) => o.value === ex.arena);
      if (has && sel.value !== ex.arena) {
        sel.value = ex.arena;
        sel.dispatchEvent(new Event('change'));
      }
    }
    app.editor.setValue(ex.code);
    try { localStorage.setItem(LS.sketch, ex.code); } catch { /* пусто */ }
    status('загружен пример: ' + ex.title);
  });

  // Отладочный мост для проверки физики из консоли
    window.__APP = {
    app,
    account: accountUi,
    debug: {
      drive(l, r) { app.robot.setMotorTargets(l, r); },
      stop() { app.robot.setMotorTargets(0, 0); },
      step(n) {
        for (let i = 0; i < n; i++) stepOnce();
        app.arena.syncMeshes();
        app.robot.syncMeshes();
      },
      reset: resetRobot,
      sampleGround: (x, z) => app.arena.sample(x, z),
      sonarCm: () => app.sensors.readSonarCm(),
      line: (i) => app.sensors.readLine(i),
      bumper: () => app.sensors.bumperPressed(),
      encoders() { return [app.robot.encoderTicks(0), app.robot.encoderTicks(1)]; },
      robot: () => app.robot,
      arena: () => app.arena,
      sensors: () => app.sensors,
      renderJudge, hideBanner,
    },
  };

  // На старте основная сцена обязана рисоваться: студия редактора робота —
// это подмена сцены только пока открыт редактор, после загрузки её быть не
// должно (иначе арена/объекты были бы невидимы).
  app.rig.setOverride(null);
  // Если старт/препятствия вне текущего кадра — вписать поле и объекты.
  frameArenaForStartup();
  requestAnimationFrame(tick);
  status('готов');
}

function loadMounts() {
  try {
    const raw = localStorage.getItem('roboarena3d.mounts');
    if (raw) {
      const m = JSON.parse(raw);
      // лёгкая валидация: битый конфиг не должен ломать робота
      const okNum = (v) => typeof v === 'number' && isFinite(v);
      const valid = Array.isArray(m.line) && m.line.length === 3
        && m.line.every((p) => okNum(p.x) && okNum(p.z))
        && okNum(m.sonar?.x) && okNum(m.sonar?.z) && okNum(m.sonar?.height) && okNum(m.sonar?.pitchDeg)
        && okNum(m.bumper?.z) && okNum(m.bumper?.width)
        && okNum(m.servo?.x) && okNum(m.servo?.z);
      if (!valid) return null;
      // миграция v1 → v2: нет карты устройств — собрать из штатной раскладки
      if (!Array.isArray(m.devices) || !m.devices.length) {
        m.devices = JSON.parse(JSON.stringify(DEFAULT_MOUNTS.devices));
      }
      // миграция v3: 3D-детали редактора модели (оставляем только валидные)
      if (!Array.isArray(m.parts)) m.parts = [];
      // миграция v4: корпус/колёса (появились позже — старые конфиги их не знают)
      if (!m.chassis || typeof m.chassis !== 'object') {
        m.chassis = JSON.parse(JSON.stringify(DEFAULT_MOUNTS.chassis));
      }
      if (!m.wheels || typeof m.wheels !== 'object') {
        m.wheels = JSON.parse(JSON.stringify(DEFAULT_MOUNTS.wheels));
      }
      // v5: корпус — обычная первая деталь parts[0] с флагом isChassis.
      // normalizeMounts дописывает/переставляет её и чистит формы деталей.
      return normalizeMounts(m);
    }
  } catch { /* пусто */ }
  return null; // Robot применит DEFAULT_MOUNTS
}

// ── Несколько роботов ─────────────────────────────────────────────────────
function configureRobotSensors(robot, sensors) {
  const arena = app.arena;
  if (!arena) return;
  sensors.groundSampler = (x, z) => arena.sample(x, z);
  sensors.groundColor = (x, z) => arena.colorAt(x, z);
  sensors.colorMeshes = () => (arena._meshes || []).filter((m) => !m.userData.holeVolume);
  sensors.isFloorMesh = (m) => m === arena._floorMesh;
}

function saveRobotRegistry() {
  const data = {
    activeId: app.activeRobotId,
    robots: app.robots.map((r) => ({
      id: r.id,
      name: r.name,
      mounts: r.robot.mounts,
      sketch: r.sketch,
      pose: r.pose,
    })),
  };
  try { localStorage.setItem(LS.robots, JSON.stringify(data)); } catch { /* пусто */ }
}

function refreshRobotSelect() {
  const sel = $('robot-select');
  if (!sel) return;
  sel.innerHTML = '';
  for (const r of app.robots) {
    const opt = document.createElement('option');
    opt.value = r.id;
    opt.textContent = r.name;
    sel.appendChild(opt);
  }
  sel.value = app.activeRobotId;
}

function makeRobotRecord(name, mounts, pose) {
  const robot = new Robot(app.world, app.rig.scene, mounts);
  const sensors = new SensorSuite(robot, app.world, app.rig.scene);
  configureRobotSensors(robot, sensors);
  const board = new Board({ robot, sensors });
  board.serialSink = (text) => appendSerial(text);
  robot.slipLevel = 0;
  const record = {
    id: 'r-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 7),
    name,
    robot,
    sensors,
    board,
    pose: pose || { x: app.arena.startPose.x, z: app.arena.startPose.z, yawDeg: app.arena.startPose.yawDeg },
    sketch: DEFAULT_SKETCH,
  };
  app.robots.push(record);
  robot.resetTo(record.pose.x, record.pose.z, record.pose.yawDeg);
  return record;
}

function switchRobot(id, preserveEditor = true) {
  const next = app.robots.find((r) => r.id === id);
  if (!next) return false;
  if (app.runtime) stopSketch();
  if (preserveEditor && app.editor) {
    const old = app.robots.find((r) => r.id === app.activeRobotId);
    if (old) old.sketch = app.editor.getValue();
  }
  app.activeRobotId = next.id;
  app.robot = next.robot;
  app.sensors = next.sensors;
  app.board = next.board;
  app.editor?.setValue(next.sketch || DEFAULT_SKETCH);
  refreshRobotSelect();
  saveRobotRegistry();
  try { app.board.refreshDevices(); } catch { /* пусто */ }
  status('робот: ' + next.name);
  return true;
}

function addRobot() {
  const number = app.robots.length + 1;
  let name = prompt('Название робота', 'Робот ' + number);
  if (name === null) return;
  name = name.trim() || ('Робот ' + number);
  const sp = app.arena.startPose;
  const offset = (app.robots.length % 5) * 0.18 - 0.36;
  const record = makeRobotRecord(name, JSON.parse(JSON.stringify(app.robot?.mounts || DEFAULT_MOUNTS)), {
    x: sp.x + offset,
    z: sp.z - app.robots.length * 0.12,
    yawDeg: sp.yawDeg,
  });
  switchRobot(record.id);
  applyContactMaterials(app.arena);
  refreshRobotSelect();
  status('добавлен: ' + name);
}

function removeActiveRobot() {
  if (app.robots.length <= 1) { status('нельзя удалить единственного робота', true); return; }
  if (!confirm('Удалить активного робота «' + (app.robots.find((r) => r.id === app.activeRobotId)?.name || '') + '»?')) return;
  if (app.runtime) stopSketch();
  const idx = app.robots.findIndex((r) => r.id === app.activeRobotId);
  if (idx < 0) return;
  const removed = app.robots[idx];
  try { removed.board.detachRuntime(); } catch { /* пусто */ }
  try { removed.robot.dispose(); } catch { /* пусто */ }
  try { removed.sensors._rayGroup?.removeFromParent(); } catch { /* пусто */ }
  app.robots.splice(idx, 1);
  switchRobot(app.robots[Math.max(0, idx - 1)].id);
  saveRobotRegistry();
  refreshRobotSelect();
  status('робот удалён');
}

function exportRobots() {
  if (app.editor) {
    const r = app.robots.find((x) => x.id === app.activeRobotId);
    if (r) r.sketch = app.editor.getValue();
  }
  saveRobotRegistry();
  const blob = new Blob([JSON.stringify({ version: 1, activeId: app.activeRobotId, robots: app.robots.map((r) => ({
    id: r.id, name: r.name, mounts: r.robot.mounts, sketch: r.sketch, pose: r.pose,
  })) }, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'roboarena-robots.json';
  a.click();
  URL.revokeObjectURL(a.href);
}

function importRobots(file) {
  const rd = new FileReader();
  rd.onload = () => {
    try {
      if (app.runtime) stopSketch();
      const data = JSON.parse(String(rd.result));
      const list = Array.isArray(data) ? data : data.robots;
      if (!Array.isArray(list) || !list.length) throw new Error('в файле нет роботов');
      for (const r of app.robots) r.robot.dispose();
      app.robots = [];
      const sp = app.arena.startPose;
      for (let i = 0; i < list.length; i++) {
        const item = list[i];
        const rec = makeRobotRecord(String(item.name || ('Робот ' + (i + 1))), item.mounts || DEFAULT_MOUNTS, item.pose || {
          x: sp.x + i * 0.18, z: sp.z - i * 0.12, yawDeg: sp.yawDeg,
        });
        rec.id = item.id || rec.id;
        rec.sketch = typeof item.sketch === 'string' ? item.sketch : DEFAULT_SKETCH;
      }
      const want = data.activeId || list[0].id;
      const target = app.robots.find((r) => r.id === want) || app.robots[0];
      switchRobot(target.id);
      applyContactMaterials(app.arena);
      refreshRobotSelect();
      status('импортировано роботов: ' + app.robots.length);
    } catch (e) {
      status('ошибка импорта роботов: ' + e.message, true);
    }
  };
  rd.readAsText(file);
}

$('btn-robot-more').addEventListener('click', () => {
    const choice = prompt('Команда: save, import или delete', 'save');
    if (!choice) return;
    const command = choice.toLowerCase().trim();
    if (command === 'save') exportRobots();
    else if (command === 'delete') removeActiveRobot();
    else if (command === 'import') {
      const input = document.createElement('input');
      input.type = 'file';
      input.accept = '.json,application/json';
      input.onchange = () => { if (input.files[0]) importRobots(input.files[0]); };
      input.click();
    }
  });

  // Запуск приложения
  boot();