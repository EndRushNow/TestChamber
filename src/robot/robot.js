// Виртуальный робот: физическое тело (cannon-es) + меши (three.js).
// Дифференциальный привод кинематический: моторам соответствует скорость
// корпуса вперёд и скорость рыскания; корпус опирается на две сферы-кастора
// и честно сталкивается со стенами, ящиками и рампой.
// Локальная ось «вперёд» = +z, «влево» = +x.

import * as CANNON from 'cannon-es';
import * as THREE from 'three';
import { remapBoxAtlasUV, makeWedgeGeometry } from '../world/arenas.js';

export const WHEEL_R = 0.033;
export const MAX_WHEEL_OMEGA = 30; // рад/с ≈ 1 м/с
export const MOTOR_TAU = 0.08;     // постоянная времени разгона, с (fallback для старого режима)
export const TICKS_PER_REV = 360;  // тики энкодера на оборот колеса

// ── Н35: масса деталей модели и свойства инерции ──
export const DEFAULT_PART_MASS = 0.05; // кг — масса 3D-детали по умолчанию
const defaultPartMass = DEFAULT_PART_MASS;
export { defaultPartMass };
export const D2R = Math.PI / 180;

function _numOr(value, fallback) {
  if (typeof value === 'number') return isFinite(value) ? value : fallback;
  if (typeof value === 'string' && value.trim() !== '') {
    const n = Number(value);
    return isFinite(n) ? n : fallback;
  }
  return fallback;
}

// ── Н34: Физика робота — масса, инерция, крутящий момент ──
export const ROBOT_MASS_DEFAULT = 0.9;      // кг
export const ROBOT_INERTIA_SCALE = 1.0;     // множитель инерции (для настройки)
export const MOTOR_STALL_TORQUE = 0.15;     // Н·м — статический момент у упора
export const MOTOR_FREE_SPEED = 30;         // рад/с — свободная скорость (без нагрузки)
export const MOTOR_TORQUE_CONSTANT = 0.005; // Н·м/А — константа момента мотора
export const MOTOR_RESISTANCE = 2.0;        // Ом — активное сопротивление якоря
export const MOTOR_INDUCTANCE = 0.001;      // Гн — индуктивность (для будущего расширения)

export const DEFAULT_MOUNTS = {
  // Н6: у каждого датчика полная 6-степенная постановка —
  // x/height/z (позиция, height = Y) и pitchDeg/yawDeg/rollDeg (повороты).
  // Старые сохранённые крепления без новых полей работают: потребители
  // подставляют значения по умолчанию через ?? / ||.
  // A0 — левый (+x), A1 — центр, A2 — правый (−x); z — вынос вперёд
  line: [
    { x: 0.025, z: 0.095, height: 0.004, pitchDeg: 0, yawDeg: 0, rollDeg: 0 },
    { x: 0.0, z: 0.095, height: 0.004, pitchDeg: 0, yawDeg: 0, rollDeg: 0 },
    { x: -0.025, z: 0.095, height: 0.004, pitchDeg: 0, yawDeg: 0, rollDeg: 0 },
  ],
  sonar: { x: 0, z: 0.105, height: 0.045, pitchDeg: 0, yawDeg: 0, rollDeg: 0 },
  bumper: { x: 0, z: 0.125, width: 0.14, height: 0.012, pitchDeg: 0, yawDeg: 0, rollDeg: 0 },
  servo: { x: 0.05, z: -0.05, height: 0, pitchDeg: 0, yawDeg: 0, rollDeg: 0 },
  // ── Корпус и колёса (редактируются в редакторе робота) ──
  // mass — масса корпуса (кг); колёса входят в неё как единый агрегат.
  chassis: { enabled: true, w: 0.18, h: 0.075, l: 0.24, mass: 0.9, color: '#2a332a' },
  wheels: { r: 0.033, width: 0.026, track: 0.206, z: 0, speed: 1 },
  // Карта устройств: пины + доп. датчики. Первые записи связаны со штатной
  // механикой (line → mounts.line, sonar → mounts.sonar, bumper → mounts.bumper,
  // первый servo → mounts.servo/качалка); остальные несут собственное крепление.
  // Пины D2/D3 (энкодеры) и D4–D8, D12 (моторы) — железо, не переназначаются.
  devices: [
    { type: 'line', pin: 14 },   // A0
    { type: 'line', pin: 15 },   // A1
    { type: 'line', pin: 16 },   // A2
    { type: 'sonar', trig: 11, echo: 17 }, // D11 + A3
    { type: 'bumper', pin: 13 }, // D13
    { type: 'servo', pin: 9 },   // сервопривод №1
    { type: 'servo', pin: 10, x: -0.05, z: -0.05, height: 0, pitchDeg: 0, yawDeg: 0, rollDeg: 0 }, // сервопривод №2
    { type: 'color', pin: 18, x: 0.035, z: 0.098, height: 0.004, pitchDeg: 0, yawDeg: 0, rollDeg: 0 }, // датчик цвета (A4): RGB вниз
  ],
  // Детали 3D-модели (редактор робота): визуальные боксы/цилиндры/конусы/
  // шары/клины без физики. Первый элемент — корпус (isChassis), он же
  // источник габаритов/массы/цвета основного блока. servo >= 0 — деталь
  // крепится к качалке сервопривода и вращается с ней.
  // У каждой детали есть mass (кг); если поля нет — берётся defaultPartMass.
  parts: [
    {
      isChassis: true, shape: 'box',
      x: 0, y: 0.055, z: 0,
      sx: 0.18, sz: 0.24, h: 0.075,
      rotX: 0, rotY: 0, rotZ: 0,
      color: '#2a332a', mass: 0.9, servo: -1,
    },
  ],
};

const CHASSIS = { w: 0.18, h: 0.075, l: 0.24 };
const CHASSIS_Y = 0.055;
const WHEEL_X = 0.103;         // половина колеи (дефолт)
const MAX_YAW_RATE = 10;       // рад/с, предохранитель
const UP_VEC = new CANNON.Vec3(0, 1, 0); // ось выравнивания корпуса
const TIP_MIN_SPEED = 0.3;     // м/с по нормали контакта: ниже — просто упираемся

export { CHASSIS, CHASSIS_Y };

// ── Конфигурация корпуса/колёс с зажимом в разумные пределы ──
// Корпус — первый элемент mounts.parts с флагом isChassis (объект того же
// редактора, что и остальные детали). mounts.chassis остаётся только для
// старых конфигураций: если корпусной детали нет, она создаётся из него.
export function getChassisPart(mounts) {
  if (!mounts || typeof mounts !== 'object') return null;
  if (!Array.isArray(mounts.parts)) mounts.parts = [];
  const existing = mounts.parts.find((p) => p && p.isChassis);
  if (existing) return existing;
  const legacy = mounts.chassis && typeof mounts.chassis === 'object'
    ? mounts.chassis
    : DEFAULT_MOUNTS.chassis;
  const y = legacyY(mounts, legacy);
  const part = {
    isChassis: true, shape: 'box',
    x: 0, y, z: 0,
    sx: (+legacy.w || CHASSIS.w),
    sz: (+legacy.l || CHASSIS.l),
    h: (+legacy.h || CHASSIS.h),
    rotX: 0, rotY: 0, rotZ: 0,
    color: legacy.color || '#2a332a',
    mass: _numOr(legacy.mass, DEFAULT_MOUNTS.chassis.mass),
    servo: -1,
  };
  mounts.parts.unshift(part);
  return part;
}

// Высота центра корпуса над полом для старой схемы (до появления isChassis).
function legacyY(mounts, c) {
  const enabled = c.enabled !== false;
  return 0.015 + (enabled ? (+c.h || CHASSIS.h) : 0.02) / 2 + 0.0025;
}

// Привести mounts к текущей схеме: parts[0] — корпус, схема деталей валидна.
export function normalizeMounts(mounts) {
  if (!mounts || typeof mounts !== 'object') return JSON.parse(JSON.stringify(DEFAULT_MOUNTS));
  if (!Array.isArray(mounts.parts)) mounts.parts = [];
  if (!Array.isArray(mounts.devices)) mounts.devices = JSON.parse(JSON.stringify(DEFAULT_MOUNTS.devices));
  if (!mounts.wheels || typeof mounts.wheels !== 'object') {
    mounts.wheels = JSON.parse(JSON.stringify(DEFAULT_MOUNTS.wheels));
  }
  if (!mounts.chassis || typeof mounts.chassis !== 'object') {
    mounts.chassis = JSON.parse(JSON.stringify(DEFAULT_MOUNTS.chassis));
  }
  // оставляем только известные формы; корпус (box) обязателен
  const seenChassis = mounts.parts.some((p) => p && p.isChassis);
  mounts.parts = mounts.parts
    .filter((p) => p && (p.shape === 'box' || p.shape === 'cyl' || p.shape === 'cone' || p.shape === 'ball' || p.shape === 'wedge'))
    .map((p) => {
      const q = { ...p };
      if (!Number.isFinite(+q.mass)) q.mass = defaultPartMass;
      return q;
    });
  if (!seenChassis) getChassisPart(mounts);
  // Корпус обязан быть первым элементом parts[]
  const cp = mounts.parts.find((p) => p && p.isChassis);
  if (cp && mounts.parts[0] !== cp) {
    mounts.parts = mounts.parts.filter((p) => p !== cp);
    mounts.parts.unshift(cp);
  }
  // синхронизируем legacy-объект, чтобы внешние коды/старые сохранения видели те же габариты
  if (cp) {
    mounts.chassis = {
      enabled: true,
      w: cp.sx, h: cp.h, l: cp.sz,
      mass: cp.mass,
      color: cp.color,
    };
  }
  return mounts;
}

// Конфигурация корпуса/колёс с зажимом в разумные пределы.
// Корпус берётся из parts[0].isChassis (sx/sz/h/mass/color); mounts.chassis —
// фолбэк для старых сохранений.
export function chassisCfg(mounts) {
  const parts = mounts && Array.isArray(mounts.parts) ? mounts.parts : [];
  const cp = parts.find((p) => p && p.isChassis) || null;
  const c = cp || (mounts && mounts.chassis) || DEFAULT_MOUNTS.chassis;
  const enabled = cp ? true : c.enabled !== false;
  return {
    enabled,
    w: Math.max(0.08, Math.min(0.30, cp ? (+cp.sx || CHASSIS.w) : (+c.w || CHASSIS.w))),
    h: Math.max(0.03, Math.min(0.14, cp ? (+cp.h || CHASSIS.h) : (+c.h || CHASSIS.h))),
    l: Math.max(0.10, Math.min(0.36, cp ? (+cp.sz || CHASSIS.l) : (+c.l || CHASSIS.l))),
    mass: _numOr(cp ? cp.mass : c.mass, ROBOT_MASS_DEFAULT),
    color: cp ? (cp.color || '#2a332a') : (c.color || '#2a332a'),
  };
}

export function wheelsCfg(mounts) {
  const w = (mounts && mounts.wheels) || DEFAULT_MOUNTS.wheels;
  return {
    r: Math.max(0.015, Math.min(0.06, +w.r || WHEEL_R)),
    width: Math.max(0.010, Math.min(0.05, +w.width || 0.026)),
    track: Math.max(0.12, Math.min(0.30, +w.track || 0.206)),
    z: Math.max(-0.08, Math.min(0.08, +w.z || 0)),
    speed: Math.max(0.2, Math.min(2, +w.speed || 1)),
  };
}

// Высота корпуса над полом: низ корпуса висит на 2.5 мм над касторами
// (r=12 мм) — как у заводской модели. Для корпусной детали (isChassis) её Y
// и есть высота центра, поэтому меняя её в редакторе, двигается весь робот.
export function chassisYOf(mounts) {
  const parts = mounts && Array.isArray(mounts.parts) ? mounts.parts : [];
  const cp = parts.find((p) => p && p.isChassis) || null;
  if (cp) {
    const y = +cp.y;
    return Number.isFinite(y) ? Math.max(0.03, Math.min(0.6, y)) : 0.055;
  }
  const c = chassisCfg(mounts);
  return 0.015 + (c.enabled ? c.h : 0.02) / 2 + 0.0025;
}

// Ключ конфигурации корпуса/колёс: пересобирать меши/физику только при изменении
export function chassisKey(mounts) {
  const c = chassisCfg(mounts), w = wheelsCfg(mounts);
  const cp = mounts && mounts.parts ? mounts.parts.find((p) => p && p.isChassis) : null;
  return [
    c.enabled ? 1 : 0, c.w, c.h, c.l, c.mass, c.color,
    cp ? [+cp.x || 0, +cp.y || 0, +cp.z || 0, +cp.rotX || 0, +cp.rotY || 0, +cp.rotZ || 0].join(',') : '-',
    w.r, w.width, w.track, w.z].join('|');
}

// ── Фабрики 3D-моделей датчиков и моторов (общие для штатной механики
// и доп. устройств: «датчикам и моторам — модели как у сонара») ──

export function makeLineSensorVisual() {
  const g = new THREE.Group();
  const pcb = new THREE.Mesh(
    new THREE.BoxGeometry(0.014, 0.0025, 0.010),
    new THREE.MeshStandardMaterial({ color: 0x1d6e46, roughness: 0.6 }),
  );
  g.add(pcb);
  const chip = new THREE.Mesh(
    new THREE.BoxGeometry(0.006, 0.0015, 0.004),
    new THREE.MeshStandardMaterial({ color: 0x0b0d10, roughness: 0.4 }),
  );
  chip.position.set(0, 0.002, 0.001);
  g.add(chip);
  const ledMat = new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xffffff, emissiveIntensity: 0.5 });
  for (const ex of [-0.004, 0.004]) {
    const led = new THREE.Mesh(new THREE.BoxGeometry(0.002, 0.001, 0.002), ledMat);
    led.position.set(ex, 0.002, -0.002);
    g.add(led);
  }
  return g;
}

export function makeSonarVisual() {
  const g = new THREE.Group();
  const board = new THREE.Mesh(
    new THREE.BoxGeometry(0.045, 0.003, 0.025),
    new THREE.MeshStandardMaterial({ color: 0x1d5e46, roughness: 0.7 }),
  );
  g.add(board);
  const eyeGeo = new THREE.CylinderGeometry(0.008, 0.008, 0.012, 12);
  const eyeMat = new THREE.MeshStandardMaterial({ color: 0x20242c, metalness: 0.6, roughness: 0.3 });
  for (const ex of [-0.013, 0.013]) {
    const eye = new THREE.Mesh(eyeGeo, eyeMat);
    eye.rotation.x = Math.PI / 2;
    eye.position.set(ex, 0.006, 0.01);
    g.add(eye);
  }
  const crystal = new THREE.Mesh(
    new THREE.BoxGeometry(0.006, 0.002, 0.005),
    new THREE.MeshStandardMaterial({ color: 0xb9c2cf, metalness: 0.7, roughness: 0.3 }),
  );
  crystal.position.set(0, 0.0025, -0.007);
  g.add(crystal);
  return g;
}

export function makeBumperVisual(width = 0.14) {
  const g = new THREE.Group();
  const bar = new THREE.Mesh(
    new THREE.BoxGeometry(width, 0.02, 0.012),
    new THREE.MeshStandardMaterial({ color: 0xd9903f, roughness: 0.5 }),
  );
  g.add(bar);
  const screwMat = new THREE.MeshStandardMaterial({ color: 0x9aa2b1, metalness: 0.8, roughness: 0.3 });
  const screws = [];
  for (const ex of [-width / 2 + 0.008, width / 2 - 0.008]) {
    const s = new THREE.Mesh(new THREE.CylinderGeometry(0.003, 0.003, 0.004, 10), screwMat);
    s.position.set(ex, 0.006, 0);
    g.add(s);
    screws.push(s);
  }
  // микропереключатель по центру: корпус + красный рычажок вниз
  const sw = new THREE.Mesh(
    new THREE.BoxGeometry(0.014, 0.010, 0.008),
    new THREE.MeshStandardMaterial({ color: 0x22262e, roughness: 0.5 }),
  );
  sw.position.set(0, 0.002, -0.008);
  g.add(sw);
  const lever = new THREE.Mesh(
    new THREE.BoxGeometry(0.012, 0.002, 0.010),
    new THREE.MeshStandardMaterial({ color: 0xc94040, roughness: 0.5 }),
  );
  lever.position.set(0, -0.004, -0.007);
  g.add(lever);
  // ширина планки меняется из редактора
  g.setWidth = (w) => {
    bar.geometry.dispose();
    bar.geometry = new THREE.BoxGeometry(w, 0.02, 0.012);
    screws[0].position.x = -w / 2 + 0.008;
    screws[1].position.x = w / 2 - 0.008;
  };
  return g;
}

export function makeGyroVisual() {
  const g = new THREE.Group();
  const pcb = new THREE.Mesh(
    new THREE.BoxGeometry(0.022, 0.0025, 0.022),
    new THREE.MeshStandardMaterial({ color: 0x2b5cad, roughness: 0.5 }),
  );
  g.add(pcb);
  const can = new THREE.Mesh(
    new THREE.CylinderGeometry(0.005, 0.005, 0.004, 12),
    new THREE.MeshStandardMaterial({ color: 0xb9c2cf, metalness: 0.8, roughness: 0.25 }),
  );
  can.position.y = 0.003;
  g.add(can);
  const pinMat = new THREE.MeshStandardMaterial({ color: 0xd9b536, metalness: 0.7, roughness: 0.4 });
  for (let i = 0; i < 4; i++) {
    const pin = new THREE.Mesh(new THREE.BoxGeometry(0.002, 0.003, 0.002), pinMat);
    pin.position.set(-0.006 + i * 0.004, 0.0025, -0.012);
    g.add(pin);
  }
  return g;
}

// Датчик цвета (TCS-подобный): плата + линза фотодиодов, смотрит вниз
export function makeColorSensorVisual() {
  const g = new THREE.Group();
  const pcb = new THREE.Mesh(
    new THREE.BoxGeometry(0.018, 0.0025, 0.013),
    new THREE.MeshStandardMaterial({ color: 0x1a2f52, roughness: 0.55 }),
  );
  g.add(pcb);
  const chip = new THREE.Mesh(
    new THREE.BoxGeometry(0.006, 0.0015, 0.006),
    new THREE.MeshStandardMaterial({ color: 0x0b0d10, roughness: 0.4 }),
  );
  chip.position.set(0, 0.002, 0.002);
  g.add(chip);
  // «линза» со светофильтрами RGB — как у реального модуля
  const lensCols = [0xe5484d, 0x51cf66, 0x4dabf7];
  lensCols.forEach((c, i) => {
    const lens = new THREE.Mesh(
      new THREE.BoxGeometry(0.0035, 0.0012, 0.0035),
      new THREE.MeshStandardMaterial({ color: c, emissive: c, emissiveIntensity: 0.35, roughness: 0.3 }),
    );
    lens.position.set(-0.005 + i * 0.005, 0.002, -0.003);
    g.add(lens);
  });
  const pinMat = new THREE.MeshStandardMaterial({ color: 0xd9b536, metalness: 0.7, roughness: 0.4 });
  for (let i = 0; i < 4; i++) {
    const pin = new THREE.Mesh(new THREE.BoxGeometry(0.002, 0.003, 0.002), pinMat);
    pin.position.set(-0.0045 + i * 0.003, 0.0025, -0.0075);
    g.add(pin);
  }
  return g;
}

// Датчик света (фоторезистор): плата + полупрозрачный купол-фотодиод сверху
export function makeLightSensorVisual() {
  const g = new THREE.Group();
  const pcb = new THREE.Mesh(
    new THREE.BoxGeometry(0.016, 0.0025, 0.012),
    new THREE.MeshStandardMaterial({ color: 0x243a2a, roughness: 0.55 }),
  );
  g.add(pcb);
  // купол-фотодиод (полусфера), смотрит вверх — мерит окружающий свет
  const dome = new THREE.Mesh(
    new THREE.SphereGeometry(0.005, 14, 10, 0, Math.PI * 2, 0, Math.PI / 2),
    new THREE.MeshStandardMaterial({ color: 0xffe9a8, emissive: 0xffcf5a, emissiveIntensity: 0.45, roughness: 0.25, transparent: true, opacity: 0.92 }),
  );
  dome.position.set(0, 0.0015, 0.001);
  g.add(dome);
  const pinMat = new THREE.MeshStandardMaterial({ color: 0xd9b536, metalness: 0.7, roughness: 0.4 });
  for (let i = 0; i < 3; i++) {
    const pin = new THREE.Mesh(new THREE.BoxGeometry(0.002, 0.003, 0.002), pinMat);
    pin.position.set(-0.003 + i * 0.003, 0.0025, -0.0065);
    g.add(pin);
  }
  return g;
}

// Мотор-редуктор ведущего колеса: цилиндр двигателя + редуктор + вал
export function makeMotorVisual() {
  const g = new THREE.Group();
  const body = new THREE.Mesh(
    new THREE.CylinderGeometry(0.009, 0.009, 0.030, 12),
    new THREE.MeshStandardMaterial({ color: 0x2a2f38, metalness: 0.6, roughness: 0.4 }),
  );
  body.rotation.z = Math.PI / 2; // ось вдоль X
  g.add(body);
  const gearbox = new THREE.Mesh(
    new THREE.BoxGeometry(0.012, 0.016, 0.016),
    new THREE.MeshStandardMaterial({ color: 0x3a4150, roughness: 0.6 }),
  );
  g.add(gearbox);
  const shaft = new THREE.Mesh(
    new THREE.CylinderGeometry(0.0025, 0.0025, 0.010, 8),
    new THREE.MeshStandardMaterial({ color: 0xd9dde3, metalness: 0.8, roughness: 0.3 }),
  );
  shaft.rotation.z = Math.PI / 2;
  shaft.position.x = 0.010;
  g.add(shaft);
  return g;
}

// ── Визуальная модель робота (общая для сцены и 3D-редактора) ──
// Возвращает набор мешей в локальных координатах: корпус 180×75×240 мм,
// вперёд +z, влево +x. Позиции датчиков расставляет applyMounts(),
// размеры корпуса/колёс — applyChassisWheels().
export function buildRobotVisuals() {
  const group = new THREE.Group();

  const chassisMesh = new THREE.Mesh(
    new THREE.BoxGeometry(CHASSIS.w, CHASSIS.h, CHASSIS.l),
    new THREE.MeshStandardMaterial({ color: 0x2a332a, roughness: 0.6, metalness: 0.2 }),
  );
  chassisMesh.castShadow = true;
  chassisMesh.receiveShadow = true;
  chassisMesh.userData.chassis = true; // редактор: корпус выбирается как обычный блок
  group.add(chassisMesh);

  // Нос-маркер
  const noseMesh = new THREE.Mesh(
    new THREE.BoxGeometry(CHASSIS.w * 0.6, 0.012, 0.02),
    new THREE.MeshStandardMaterial({ color: 0x1ed760, emissive: 0x1e3a16, roughness: 0.4 }),
  );
  noseMesh.position.set(0, 0.01, CHASSIS.l / 2 + 0.005);
  group.add(noseMesh);

  // Колёса (ось цилиндра — вдоль X, ось вращения колеса). Геометрия у каждого
  // колеса своя — размер меняется из редактора (applyChassisWheels).
  const wheelMeshes = [];
  const wheelMat = new THREE.MeshStandardMaterial({ color: 0x15181d, roughness: 0.9 });
  const hubMat = new THREE.MeshStandardMaterial({ color: 0x1ed760, roughness: 0.5, metalness: 0.4 });
  for (const x of [WHEEL_X, -WHEEL_X]) {
    const wm = new THREE.Group();
    const tire = new THREE.Mesh(new THREE.CylinderGeometry(WHEEL_R, WHEEL_R, 0.026, 20), wheelMat);
    tire.rotation.z = Math.PI / 2; // цилиндр из вертикали → на ось X: колесо, а не блин
    tire.castShadow = true;
    wm.add(tire);
    const hub = new THREE.Mesh(new THREE.CylinderGeometry(WHEEL_R * 0.45, WHEEL_R * 0.45, 0.028, 12), hubMat);
    hub.rotation.z = Math.PI / 2;
    wm.add(hub);
    wm.position.set(x, -0.0195, 0);
    wm.userData.tire = tire;
    wm.userData.hub = hub;
    wm.userData.wheel = wheelMeshes.length; // редактор: колесо — выбираемый объект
    group.add(wm);
    wheelMeshes.push(wm);
  }

  // Мотор-редукторы за колёсами (модели, как у сонара)
  const motorMeshes = [];
  for (const x of [WHEEL_X, -WHEEL_X]) {
    const mm = makeMotorVisual();
    mm.position.set(x - Math.sign(x) * 0.026, -0.0195, 0);
    mm.rotation.y = x > 0 ? Math.PI : 0; // редуктор к колесу
    group.add(mm);
    motorMeshes.push(mm);
  }

  // Датчики линии (3 платы TCRT)
  const lineMeshes = [];
  for (let i = 0; i < 3; i++) {
    const m = makeLineSensorVisual();
    group.add(m);
    lineMeshes.push(m);
  }

  // УЗ-дальномер (плата с двумя «глазами»)
  const sonarMesh = makeSonarVisual();
  group.add(sonarMesh);

  // Бампер
  const bumperMesh = makeBumperVisual(0.14);
  group.add(bumperMesh);

  // Сервопривод: корпус с монтажными ушками + качалка (белый диск с рычагом),
  // к которой крепятся детали из редактора модели. Флажков больше нет —
  // это именно сервомотор. Качалка — отдельная группа: её вращает updateServo.
  const servoMesh = new THREE.Group(); // корпус (не вращается)
  const servoBody = new THREE.Mesh(
    new THREE.BoxGeometry(0.032, 0.022, 0.018),
    new THREE.MeshStandardMaterial({ color: 0x1a3a6b, roughness: 0.6 }),
  );
  servoBody.position.y = 0.011;
  servoMesh.add(servoBody);
  const flange = new THREE.Mesh(
    new THREE.BoxGeometry(0.046, 0.002, 0.012),
    new THREE.MeshStandardMaterial({ color: 0x16305a, roughness: 0.6 }),
  );
  flange.position.y = 0.0215;
  servoMesh.add(flange);
  const servoHorn = new THREE.Group(); // качалка: вращается вокруг вертикали
  const hornHub = new THREE.Mesh(
    new THREE.CylinderGeometry(0.008, 0.008, 0.004, 14),
    new THREE.MeshStandardMaterial({ color: 0xf2f4f8, roughness: 0.4 }),
  );
  hornHub.position.y = 0.0245;
  servoHorn.add(hornHub);
  const hornArm = new THREE.Mesh(
    new THREE.BoxGeometry(0.02, 0.0025, 0.005),
    new THREE.MeshStandardMaterial({ color: 0xf2f4f8, roughness: 0.4 }),
  );
  hornArm.position.set(0.006, 0.027, 0);
  servoHorn.add(hornArm);
  servoMesh.add(servoHorn);
  group.add(servoMesh);

  return { group, chassisMesh, noseMesh, wheelMeshes, motorMeshes, lineMeshes, sonarMesh, bumperMesh, servoMesh, servoHorn };
}

// Единая ориентация датчика из крепления (Н6): рыскание → наклон → крен.
// Порядок YXZ — как у штатного сонара; pitchDeg>0 = наклон ВНИЗ.
function mountRot(obj, d) {
  obj.rotation.order = 'YXZ';
  obj.rotation.set(
    -(d.pitchDeg || 0) * Math.PI / 180,
    (d.yawDeg || 0) * Math.PI / 180,
    (d.rollDeg || 0) * Math.PI / 180,
  );
}

// Расставить меши датчиков по креплениям (Robot.syncMounts и 3D-редактор).
// Высоты — относительно ПЕРЕДНЕЙ кромки корпуса: у редактируемого корпуса
// верх = h/2 (V.chassisHEff() учитывает скрытый корпус).
export function applyMounts(mounts, V) {
  const m = mounts;
  const topY = V.chassisHEff ? V.chassisHEff() / 2 : CHASSIS.h / 2;
  V.lineMeshes.forEach((mesh, i) => {
    mesh.position.set(m.line[i].x, topY + (m.line[i].height ?? 0.004), m.line[i].z);
    mountRot(mesh, m.line[i]);
  });
  V.sonarMesh.position.set(m.sonar.x, topY + m.sonar.height, m.sonar.z);
  mountRot(V.sonarMesh, m.sonar);
  if (V.bumperMesh.setWidth) V.bumperMesh.setWidth(m.bumper.width);
  V.bumperMesh.position.set(
    m.bumper.x || 0,
    m.bumper.height ?? 0.012,
    Math.min(m.bumper.z, (V.chassisLEff ? V.chassisLEff() : CHASSIS.l) / 2 + 0.012),
  );
  mountRot(V.bumperMesh, m.bumper);
  V.servoMesh.position.set(m.servo.x, topY + (m.servo.height || 0), m.servo.z);
  mountRot(V.servoMesh, m.servo);
}

// ── Дополнительные устройства из mounts.devices ──
// (пере)создаёт группу мешей внутри parentGroup; возвращает массив качалок
// серв (для Robot.updateServo). Штатные меши (line 0..2, сонар, бампер,
// сервопривод №1) здесь не дублируются — только устройства со своим креплением.
export function applyDeviceVisuals(mounts, parentGroup) {
  const counts = { line: 0, sonar: 0, bumper: 0, servo: 0 };
  for (const d of mounts.devices || []) counts[d.type] = (counts[d.type] || 0) + 1;
  const nLine = counts.line, nSonar = counts.sonar, nBumper = counts.bumper, nServo = counts.servo;

  let g = parentGroup.getObjectByName('devices');
  if (g) {
    for (const c of [...g.children]) {
      g.remove(c);
      c.traverse?.((o) => { if (o.geometry) o.geometry.dispose(); if (o.material) o.material.dispose?.(); });
    }
  } else {
    g = new THREE.Group();
    g.name = 'devices';
    parentGroup.add(g);
  }

  const arms = [];
  let iLine = 0, iSonar = 0, iBumper = 0, iServo = 0;
  const mkMat = (color, extra = {}) => new THREE.MeshStandardMaterial({ color, roughness: 0.75, ...extra });

  for (const d of mounts.devices || []) {
    if (d.type === 'line') {
      const k = iLine++;
      if (k < 3) continue; // штатная тройка уже отрисована
      const m = makeLineSensorVisual();
      m.position.set(d.x, CHASSIS.h / 2 + (d.height ?? 0.004), d.z);
      mountRot(m, d);
      g.add(m);
    } else if (d.type === 'sonar') {
      const k = iSonar++;
      if (k < 1) continue; // штатный сонар уже отрисован
      const sg = makeSonarVisual();
      sg.position.set(d.x, CHASSIS.h / 2 + (d.height ?? 0.045), d.z);
      mountRot(sg, d);
      g.add(sg);
    } else if (d.type === 'bumper') {
      const k = iBumper++;
      if (k < 1) continue; // штатный бампер уже отрисован
      const m = makeBumperVisual(0.12);
      m.position.set(d.x || 0, d.height ?? 0.012, d.z);
      mountRot(m, d);
      g.add(m);
    } else if (d.type === 'gyro') {
      // штатного гироскопа нет — каждая запись рисует свою плату-модуль
      const m = makeGyroVisual();
      m.position.set(d.x || 0, CHASSIS.h / 2 + (d.height ?? 0.004), d.z || 0);
      mountRot(m, d);
      g.add(m);
    } else if (d.type === 'color') {
      // датчик цвета: каждая запись — своя плата, линза смотрит вниз
      const m = makeColorSensorVisual();
      m.position.set(d.x || 0, CHASSIS.h / 2 + (d.height ?? 0.004), d.z || 0);
      mountRot(m, d);
      g.add(m);
    } else if (d.type === 'light') {
      // датчик света: своя плата с куполом-фотодиодом, смотрит вверх
      const m = makeLightSensorVisual();
      m.position.set(d.x || 0, CHASSIS.h / 2 + (d.height ?? 0.004), d.z || 0);
      mountRot(m, d);
      g.add(m);
    } else if (d.type === 'servo') {
      const k = iServo++;
      if (k < 1) continue; // штатный сервопривод уже отрисован (robot.servoHorn)
      const sg = new THREE.Group(); // корпус: бокс + монтажные ушки
      const body = new THREE.Mesh(new THREE.BoxGeometry(0.032, 0.022, 0.018), mkMat(0x1a3a6b));
      body.position.y = 0.011;
      sg.add(body);
      const flange = new THREE.Mesh(new THREE.BoxGeometry(0.046, 0.002, 0.012), mkMat(0x16305a));
      flange.position.y = 0.0215;
      sg.add(flange);
      sg.position.set(d.x, CHASSIS.h / 2 + (d.height || 0), d.z);
      mountRot(sg, d);
      g.add(sg);
      const arm = new THREE.Group(); // качалка (вращается updateServo)
      const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.008, 0.004, 14), mkMat(0xf2f4f8, { roughness: 0.4 }));
      hub.position.y = 0.0245;
      arm.add(hub);
      const hornArm = new THREE.Mesh(new THREE.BoxGeometry(0.02, 0.0025, 0.005), mkMat(0xf2f4f8, { roughness: 0.4 }));
      hornArm.position.set(0.006, 0.027, 0);
      arm.add(hornArm);
      arm.position.set(d.x, CHASSIS.h / 2 + (d.height || 0), d.z);
      arm.userData.baseYaw = (d.yawDeg || 0) * Math.PI / 180;
      g.add(arm);
      arms.push(arm);
    }
  }
  void counts;
  return arms;
}

// ── Детали 3D-модели (mounts.parts) ──
// Визуальные детали (боксы/цилиндры) из редактора робота. Физики у них нет —
// как у качалок серв. Деталь с servo >= 0 становится ребёнком качалки
// сервопривода и вращается вместе с ней. Координаты: x/z — система корпуса
// (вперёд +z), y — высота от пола при роботе на земле.
export function applyParts(mounts, robot) {
  const group = robot.group;
  // Старые детали убираем ОБХОДОМ всей группы робота: серво-детали — дети
  // качалки (arm), а не группы parts; раньше чистились только дети parts,
  // и при каждом apply() старый меш оставался на качалке — деталь
  // «клонировалась» при первом же перетаскивании.
  const stale = [];
  group.traverse((o) => { if (o.userData && o.userData.partIdx !== undefined) stale.push(o); });
  for (const o of stale) {
    if (o.parent) o.parent.remove(o);
    o.traverse?.((c) => {
      if (c.geometry) c.geometry.dispose();
      if (c.material && c.material.dispose) c.material.dispose();
    });
  }
  let g = group.getObjectByName('parts');
  if (!g) {
    g = new THREE.Group();
    g.name = 'parts';
    group.add(g);
  }
  const servos = robot.servos || [];
  // опорные точки серв: №0 — штатный (mounts.servo), дальше — доп. из devices
  const sv = (mounts.devices || []).filter((d) => d.type === 'servo');
  const servoBase = [
    { x: mounts.servo.x, z: mounts.servo.z },
    ...sv.slice(1).map((d) => ({ x: d.x, z: d.z })),
  ];
  const S = servoBase.length;
  const baseY = robot.chassisY ? robot.chassisY() : CHASSIS_Y; // высота корпуса над полом
  const hEff = robot.chassisHEff ? robot.chassisHEff() : CHASSIS.h;

  let chassisMesh = null;
  for (let i = 0; i < (mounts.parts || []).length; i++) {
    const p = mounts.parts[i];
    const mesh = partMesh(p);
    if (!mesh) continue;
    mesh.userData.partIdx = i; // редактор находит деталь по индексу
    if (p.isChassis) {
      // Корпус — обычная первая деталь: тот же меш, что и раньше назывался
      // chassisMesh, чтобы гизмо/подсветка/пики видели его как часть №0.
      // Добавляем в группу (continue выше пропускает обычную ветку добавления).
      robot.group.add(mesh);
      chassisMesh = mesh;
      mesh.userData.chassis = true;
      continue;
    }
    const s = p.servo | 0;
    if (s >= 0 && s < S && servos[s] && servos[s].arm) {
      const b = servoBase[s];
      // локальные координаты внутри качалки: она повёрнута на th вокруг Y,
      // поэтому смещение (p − base) переводим в систему качалки (R(−th))
      const th = servos[s].arm.rotation.y || 0;
      const dx = p.x - b.x, dz = p.z - b.z;
      mesh.position.set(
        dx * Math.cos(th) - dz * Math.sin(th),
        p.y - baseY - hEff / 2,
        dx * Math.sin(th) + dz * Math.cos(th),
      );
      servos[s].arm.add(mesh);
    } else {
      mesh.position.set(p.x, p.y - baseY, p.z);
      g.add(mesh);
    }
  }

  // Переключитель chassisMesh на меш корпусной детали (или создать его, если
  // детали нет — нормализовать mounts должны, но на всякий случай).
  const oldChassis = robot.chassisMesh;
  if (chassisMesh) {
    if (oldChassis && oldChassis !== chassisMesh) {
      if (oldChassis.parent) oldChassis.parent.remove(oldChassis);
      oldChassis.traverse?.((o) => {
        if (o.geometry) o.geometry.dispose();
        if (o.material && o.material.dispose) o.material.dispose();
      });
    }
    robot.chassisMesh = chassisMesh;
  } else {
    // Фолбэк: сделана только старая схема mounts.chassis
    const c = chassisCfg(mounts);
    if (!oldChassis) {
      const fm = new THREE.Mesh(new THREE.BoxGeometry(c.w, c.h, c.l),
        new THREE.MeshStandardMaterial({ color: new THREE.Color(c.color), roughness: 0.7 }));
      fm.userData.chassis = true;
      robot.group.add(fm);
      robot.chassisMesh = fm;
    } else {
      oldChassis.geometry.dispose();
      oldChassis.geometry = new THREE.BoxGeometry(c.w, c.h, c.l);
      oldChassis.material.color.set(c.color);
      oldChassis.position.set(0, 0, 0);
      oldChassis.rotation.set(0, 0, 0);
      robot.chassisMesh = oldChassis;
    }
  }
}

// Меш детали: box (sx/sz/h) или cyl (r/hgt); поддерживаются также cone,
// ball и wedge (те же формы, что в палитре редактора арены). Текстура box/клина
// — атлас 3×2 (по ячейке на грань): UV граней BoxGeometry/клина совпадают,
// без атласа мазок кисти «протекал» на все грани сразу.
function partMesh(p) {
  const color = new THREE.Color(p.color || '#9aa2b1');
  const mat = new THREE.MeshStandardMaterial({ color, roughness: 0.7 });
  let geo;
  if (p.shape === 'cyl') geo = new THREE.CylinderGeometry(p.r || 0.02, p.r || 0.02, p.hgt || 0.04, 20);
  else if (p.shape === 'cone') geo = new THREE.ConeGeometry(p.r || 0.02, p.hgt || 0.04, 20);
  else if (p.shape === 'ball') geo = new THREE.SphereGeometry(p.r || 0.02, 20, 14);
  else if (p.shape === 'wedge') geo = makeWedgeGeometry(p.sx || 0.06, p.h || 0.06, p.sz || 0.06);
  else geo = new THREE.BoxGeometry(p.sx || 0.03, p.h || 0.03, p.sz || 0.03);
  const m = new THREE.Mesh(geo, mat);
  m.castShadow = true;
  const d = Math.PI / 180;
  m.rotation.set((p.rotX || 0) * d, (p.rotY || 0) * d, (p.rotZ || 0) * d);
  if (p.tex) {
    const img = new Image();
    img.onload = () => {
      const atlas = !!(geo.userData && geo.userData.atlasUV) || geo.type === 'BoxGeometry';
      // UV в ячейки атласа + белый цвет материала: иначе map умножается на
      // цвет детали и мазок кисти на тёмных деталях становится невидимым
      if (atlas) remapBoxAtlasUV(geo);
      mat.color.setHex(0xffffff);
      const c = document.createElement('canvas');
      c.width = atlas ? 768 : 256; c.height = atlas ? 512 : 256;
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      const t = new THREE.CanvasTexture(c);
      t.colorSpace = THREE.SRGBColorSpace;
      mat.map = t;
      mat.needsUpdate = true;
    };
    img.src = p.tex;
  }
  return m;
}

// ── Массовые свойства робота ──
// Масса считается по всем частям: корпус (как единый агрегат с колёсами) +
// детали из mounts.parts. Позиция детали — от пола, поэтому переводим её
// в локальную систему корпуса (начало в центре корпуса).
function _partMass(p) {
  return _numOr(p.mass, defaultPartMass);
}

function _m3Zeros() {
  return [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
}
function _m3Diag(ixx, iyy, izz) {
  return [[ixx, 0, 0], [0, iyy, 0], [0, 0, izz]];
}
function _m3Mul(a, b) {
  const r = _m3Zeros();
  for (let i = 0; i < 3; i++) {
    for (let j = 0; j < 3; j++) {
      r[i][j] = a[i][0] * b[0][j] + a[i][1] * b[1][j] + a[i][2] * b[2][j];
    }
  }
  return r;
}
function _m3T(a) {
  return [
    [a[0][0], a[1][0], a[2][0]],
    [a[0][1], a[1][1], a[2][1]],
    [a[0][2], a[1][2], a[2][2]],
  ];
}
// Поворот тензора инерции: I' = R·I·Rᵀ (R — ориентация части в системе корпуса)
function _m3Rotate(I, q) {
  const R = [
    [1 - 2 * (q.y * q.y + q.z * q.z), 2 * (q.x * q.y - q.z * q.w), 2 * (q.x * q.z + q.y * q.w)],
    [2 * (q.x * q.y + q.z * q.w), 1 - 2 * (q.x * q.x + q.z * q.z), 2 * (q.y * q.z - q.x * q.w)],
    [2 * (q.x * q.z - q.y * q.w), 2 * (q.y * q.z + q.x * q.w), 1 - 2 * (q.x * q.x + q.y * q.y)],
  ];
  return _m3Mul(_m3Mul(R, I), _m3T(R));
}
function _m3Add(I, J) {
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) I[i][j] += J[i][j];
  return I;
}
// Теорема Штейнера: перенос инерции из центра тяжести части в общий COM.
function _m3Parallel(I, m, d) {
  const dd = d.x * d.x + d.y * d.y + d.z * d.z;
  I[0][0] += m * (dd - d.x * d.x);
  I[0][1] -= m * d.x * d.y; I[1][0] = I[0][1];
  I[0][2] -= m * d.x * d.z; I[2][0] = I[0][2];
  I[1][1] += m * (dd - d.y * d.y);
  I[1][2] -= m * d.y * d.z; I[2][1] = I[1][2];
  I[2][2] += m * (dd - d.z * d.z);
  return I;
}

// Инерция части относительно её собственного центра масс (в её локальных осях)
function _partInertia(p) {
  const m = _partMass(p);
  let I;
  if (p.shape === 'cyl') {
    const r = Math.max(0.001, +p.r || 0.02);
    const h = Math.max(0.001, +p.hgt || 0.04);
    // цилиндр с осью Y (как CylinderGeometry)
    I = _m3Diag((m / 12) * (3 * r * r + h * h), (m / 2) * r * r, (m / 12) * (3 * r * r + h * h));
  } else if (p.shape === 'cone') {
    const r = Math.max(0.001, +p.r || 0.02);
    const h = Math.max(0.001, +p.hgt || 0.04);
    // конус: ось Y — симметричный момент, поперечные — приближённо
    I = _m3Diag(
      (3 / 80) * m * (r * r + h * h),
      (3 / 10) * m * r * r,
      (3 / 80) * m * (r * r + h * h),
    );
  } else if (p.shape === 'ball') {
    const r = Math.max(0.001, +p.r || 0.02);
    I = _m3Diag((2 / 5) * m * r * r, (2 / 5) * m * r * r, (2 / 5) * m * r * r);
  } else if (p.shape === 'wedge') {
    // клин приближённо как бокс с габаритом sx/h/sz (физики у деталей нет,
    // важны только COM/инерция для баланса робота)
    const sx = Math.max(0.001, +p.sx || 0.06);
    const h = Math.max(0.001, +p.h || 0.06);
    const sz = Math.max(0.001, +p.sz || 0.06);
    I = _m3Diag(
      (m / 12) * (h * h + sz * sz),
      (m / 12) * (sx * sx + sz * sz),
      (m / 12) * (sx * sx + h * h),
    );
  } else {
    const sx = Math.max(0.001, +p.sx || 0.03);
    const h = Math.max(0.001, +p.h || 0.03);
    const sz = Math.max(0.001, +p.sz || 0.03);
    I = _m3Diag(
      (m / 12) * (h * h + sz * sz),
      (m / 12) * (sx * sx + sz * sz),
      (m / 12) * (sx * sx + h * h),
    );
  }
  const rx = (+p.rotX || 0) * D2R, ry = (+p.rotY || 0) * D2R, rz = (+p.rotZ || 0) * D2R;
  if (rx || ry || rz) {
    const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz, 'XYZ'));
    I = _m3Rotate(I, q);
  }
  return { m, I };
}

// Инерция корпуса (прямоугольного параллелепипеда) относительно его центра.
function _chassisInertia(c) {
  const m = (typeof c.mass === 'number' && isFinite(c.mass)) ? c.mass : ROBOT_MASS_DEFAULT;
  const w = c.enabled ? c.w : 0.14;
  const h = c.enabled ? c.h : 0.02;
  const l = c.enabled ? c.l : 0.02;
  return _m3Diag(
    (m / 12) * (h * h + l * l),
    (m / 12) * (w * w + l * l),
    (m / 12) * (w * w + h * h),
  );
}

export class Robot {
  constructor(world, scene, mounts) {
    this.world = world;
    this.scene = scene;
    this.mounts = normalizeMounts(mounts || JSON.parse(JSON.stringify(DEFAULT_MOUNTS)));

    // ── Материалы ──
    this.matChassis = new CANNON.Material('chassis');
    this.matSlick = new CANNON.Material('slick');

    // ── Физические параметры робота (Н34/Н35) ──
    const c = chassisCfg(this.mounts);
    const w = wheelsCfg(this.mounts);
    // Старые сохранения без mass получают значение по умолчанию; у деталей
    // без mass подставляется defaultPartMass.
    if (!this.mounts.chassis || typeof this.mounts.chassis !== 'object') {
      this.mounts.chassis = JSON.parse(JSON.stringify(DEFAULT_MOUNTS.chassis));
    }
    this.mounts.chassis.mass = _numOr(this.mounts.chassis.mass, DEFAULT_MOUNTS.chassis.mass);
    if (Array.isArray(this.mounts.parts)) {
      this.mounts.parts = this.mounts.parts.map((p) => {
        if (!p || !['box', 'cyl', 'cone', 'ball', 'wedge'].includes(p.shape)) return p;
        const mass = _numOr(p.mass, defaultPartMass);
        return mass === p.mass ? p : { ...p, mass };
      });
    }
    this.mass = c.mass;
    this.inertiaScale = c.inertiaScale !== undefined ? c.inertiaScale : ROBOT_INERTIA_SCALE;
    // Порядковый номер модели привода: 0 = старый кинематический, 1 = моментный (торковый)
    this.driveModel = c.driveModel !== undefined ? c.driveModel : 0;

    // ── Корпус (составное тело: бокс + 2 кастора) ──
    const chassisBody = new CANNON.Body({
      mass: this.mass,
      material: this.matChassis,
      allowSleep: false,
    });
    chassisBody.addShape(new CANNON.Box(new CANNON.Vec3(CHASSIS.w / 2, CHASSIS.h / 2, CHASSIS.l / 2)));
    const casterR = 0.012;
    const casterShape = new CANNON.Sphere(casterR);
    casterShape.material = this.matSlick;
    chassisBody.addShape(casterShape, new CANNON.Vec3(0, -CHASSIS.h / 2 - 0.003, 0.09));
    chassisBody.addShape(casterShape, new CANNON.Vec3(0, -CHASSIS.h / 2 - 0.003, -0.09));
    chassisBody.position.set(0, CHASSIS_Y, 0);
    chassisBody.angularDamping = 0.4;
    chassisBody.linearDamping = 0.02;
    chassisBody.collisionFilterGroup = 2; // лучи сенсоров (mask=1) не ловят робота

    // Н35: масса/центр масс/инерция по всем частям (Штейнер). body.position
    // становится COM, офсеты шейпов — смещены на -COM, визуальная группа —
    // в центре корпуса (COM - R·COM_local), чтобы меши совпадали с физикой.
    this.body = chassisBody;
    this._comLocal = new CANNON.Vec3();
    this._baseShapeOffsets = chassisBody.shapeOffsets.map((o) => o.clone());
    this.updateMassProperties();

    world.addBody(chassisBody);

    // ── Опрокидывание (Н3) ──
    this.tumble = false;
    this._preVel = new CANNON.Vec3();
    chassisBody.addEventListener('collide', (e) => this._onCollide(e));

    // ── Привод (Н34: поддержка моментного режима) ──
    this.motorSpeed = [0, 0];
    this.motorTarget = [0, 0];
    this.wheelAngle = [0, 0];
    // Токовые переменные для моментного режима
    this.motorCurrent = [0, 0];
    this.motorVoltage = [0, 0];

    // ── Меши (общая фабрика визуала) ──
    const V = buildRobotVisuals();
    Object.assign(this, V);
    scene.add(this.group);

    // Редакторные флаги
    this.frozen = false;
    this.studioPose = false;
    this._chassisKey = null;
    this.applyChassisWheels(true);
    this.syncMounts();
  }

  // Н35: Масса, центр масс и тензор инерции робота по всем частям.
  // Смещает офсеты шейпов на -COM (тело становится COM-телом) и запоминает
  // базовые (несмещённые) офсеты, чтобы повторные вызовы не накапливали сдвиг.
  // Полный тензор считается по формуле Штейнера; в cannon-es body.inertia
  // хранит главные диагональные моменты, поэтому туда попадает диагональ
  // тензора (для неповёрнутых деталей это точный результат).
  _updateMassProperties(body) {
    const m = this.mounts || DEFAULT_MOUNTS;
    const c = chassisCfg(m);
    const chassisMass = (typeof c.mass === 'number' && isFinite(c.mass) && c.mass >= 0)
      ? c.mass
      : ROBOT_MASS_DEFAULT;

    // Компоненты: корпус (колёса входят в массу корпуса) + детали mounts.parts
    const comps = [{
      m: chassisMass,
      r: new CANNON.Vec3(0, 0, 0),
      I: _chassisInertia(c),
    }];
    const chassisY = chassisYOf(m);
    for (const p of m.parts || []) {
      // Корпус учтён отдельным компонентом (chassisCfg) — не считаем дважды
      if (!p || p.isChassis) continue;
      if (!(p.shape === 'box' || p.shape === 'cyl' || p.shape === 'cone' || p.shape === 'ball' || p.shape === 'wedge')) continue;
      const pm = _partMass(p);
      if (!(pm > 0)) continue; // нулевая масса не влияет на COM/инерцию
      const { I } = _partInertia(p);
      comps.push({
        m: pm,
        r: new CANNON.Vec3(+p.x || 0, (+p.y || 0) - chassisY, +p.z || 0),
        I,
      });
    }

    let totalMass = comps.reduce((s, x) => s + x.m, 0);
    if (!(totalMass > 0)) {
      // нулевая масса у всего робота — не даём body.mass = 0 (статокраш)
      comps[0].m = ROBOT_MASS_DEFAULT;
      totalMass = comps[0].m;
    }

    const com = new CANNON.Vec3();
    for (const x of comps) {
      com.x += x.m * x.r.x;
      com.y += x.m * x.r.y;
      com.z += x.m * x.r.z;
    }
    com.scale(1 / totalMass, com);

    // Полный тензор инерции относительно общего COM (Штейнер)
    const I = _m3Zeros();
    for (const x of comps) {
      _m3Add(I, x.I);
      _m3Parallel(I, x.m, x.r.vsub(com));
    }
    const s = this.inertiaScale !== undefined ? this.inertiaScale : ROBOT_INERTIA_SCALE;
    if (s !== 1) {
      for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) I[i][j] *= s;
    }
    const diag = [I[0][0], I[1][1], I[2][2]];

    // Возвращаем шейпы к несмещённым базовым офсетам, затем сдвигаем на -COM.
    const base = this._baseShapeOffsets;
    if (base && base.length === body.shapeOffsets.length) {
      for (let i = 0; i < base.length; i++) body.shapeOffsets[i].copy(base[i]);
    } else {
      this._baseShapeOffsets = body.shapeOffsets.map((o) => o.clone());
    }
    for (let i = 0; i < body.shapeOffsets.length; i++) {
      const shifted = body.shapeOffsets[i].vsub(com);
      body.shapeOffsets[i].copy(shifted);
    }

    body.mass = totalMass;
    body.invMass = totalMass > 0 ? 1 / totalMass : 0;
    body.inertia.set(diag[0], diag[1], diag[2]);
    body.invInertia.set(
      diag[0] > 1e-12 ? 1 / diag[0] : 0,
      diag[1] > 1e-12 ? 1 / diag[1] : 0,
      diag[2] > 1e-12 ? 1 / diag[2] : 0,
    );
    if (body.updateInertiaWorld) body.updateInertiaWorld(true);

    this._comLocal.copy(com);
    this.totalMass = totalMass;
    this.mass = totalMass;
    this.inertiaTensor = I;
    this.massProperties = { totalMass, com: com.clone(), inertia: I, inertiaDiagonal: diag };
    return this.massProperties;
  }

  // Пересчёт свойств + перестановка тела/группы: body.position — это COM,
  // визуальная группа стоит в центре корпуса (COM - R·COM_local).
  updateMassProperties(chassisCenter) {
    // Центр корпуса вычисляется ДО обновления COM: body.position сейчас —
    // старый COM, а центр корпуса = body.position - R·COM_local.
    const center = chassisCenter || this._chassisCenterWorld();
    const props = this._updateMassProperties(this.body);
    this._placeBodyAtChassisCenter(center);
    if (this.body.updateAABB) this.body.updateAABB();
    return props;
  }

  // Мировая позиция центра корпуса (геометрического центра), а не COM.
  _chassisCenterWorld() {
    const cWorld = (this._comLocal || new CANNON.Vec3()).clone();
    this.body.quaternion.vmult(cWorld, cWorld);
    return this.body.position.vsub(cWorld);
  }

  // Поставить COM тела так, чтобы центр корпуса оказался в center.
  _placeBodyAtChassisCenter(center) {
    const cWorld = (this._comLocal || new CANNON.Vec3()).clone();
    this.body.quaternion.vmult(cWorld, cWorld);
    this.body.position.set(center.x + cWorld.x, center.y + cWorld.y, center.z + cWorld.z);
    if (this.group) this.group.position.set(center.x, center.y, center.z);
  }

  // Изменить высоту центра корпуса, сохранив COM-смещение (используется
  // при выходе из студии редактора).
  setChassisCenterY(y) {
    const center = this._chassisCenterWorld();
    center.y = y;
    this._placeBodyAtChassisCenter(center);
  }

  // Эффективная толщина корпуса (0 при disabled → «виртуальная палуба» 2 см,
  // на которую крепятся датчики, когда основной блок убран)
  chassisHEff() { const c = chassisCfg(this.mounts); return c.enabled ? c.h : 0.02; }
  chassisLEff() { const c = chassisCfg(this.mounts); return c.enabled ? c.l : 0.02; }
  chassisY() { return chassisYOf(this.mounts); }

  // Применить размеры корпуса и колёс: физическое тело (полуразмеры бокса,
  // вынос касторов, высота над полом) + меши (корпус, нос, колёса, моторы).
  // Ключ chassisKey меняется — пересобираем; вызывается билдером на лету.
  applyChassisWheels(force = false) {
    const c = chassisCfg(this.mounts);
    const w = wheelsCfg(this.mounts);
    const key = chassisKey(this.mounts);
    if (!force && key === this._chassisKey) {
      // Габариты не изменились, но детали/масса могли — свойства пересчитываем.
      this.updateMassProperties();
      return;
    }
    this._chassisKey = key;

    const hEff = this.chassisHEff();
    const lEff = this.chassisLEff();
    const wEff = c.enabled ? c.w : 0.14;

    // ── Физика ──
    const box = this.body.shapes[0];
    box.halfExtents.set(wEff / 2, hEff / 2, lEff / 2);
    box.updateConvexPolyhedronRepresentation();
    box.updateBoundingSphereRadius();
    // Касторы: вынос от габарита корпуса (не дальше 9 см от центра)
    const cz = Math.max(0.02, Math.min(0.09, lEff / 2 - 0.03));

    // Сносим шейпы к базовым (несмещённым) офсетам и обновляем базу под новый
    // габарит: _updateMassProperties сам сдвинет их на -COM.
    if (this._baseShapeOffsets && this._baseShapeOffsets.length === this.body.shapeOffsets.length) {
      for (let i = 0; i < this._baseShapeOffsets.length; i++) this.body.shapeOffsets[i].copy(this._baseShapeOffsets[i]);
    } else {
      this._baseShapeOffsets = this.body.shapeOffsets.map((o) => o.clone());
    }
    const base = this._baseShapeOffsets;
    base[0].set(0, 0, 0);
    base[1].set(0, -(hEff / 2 + 0.003), cz);
    base[2].set(0, -(hEff / 2 + 0.003), -cz);
    for (let i = 0; i < 3 && i < this.body.shapeOffsets.length; i++) this.body.shapeOffsets[i].copy(base[i]);
    this.body.updateBoundingRadius();

    this.inertiaScale = c.inertiaScale !== undefined ? c.inertiaScale : ROBOT_INERTIA_SCALE;
    this.driveModel = c.driveModel !== undefined ? c.driveModel : 0;
    // COM берётся от текущего положения тела, но меняется только Y корпуса;
    // _updateMassProperties/place ставят body.position = COM, group = центр корпуса.
    const center = this._chassisCenterWorld();
    center.y = chassisYOf(this.mounts);
    this.updateMassProperties(center);

    // ── Меши ──
    this.chassisMesh.visible = c.enabled;
    const cpPart = this.mounts.parts ? this.mounts.parts.find((p) => p && p.isChassis) : null;
    if (c.enabled && (!cpPart || cpPart.shape === 'box')) {
      // корпусная деталь-брусок: геометрию/цвет берём из её габаритов
      this.chassisMesh.geometry.dispose();
      this.chassisMesh.geometry = new THREE.BoxGeometry(c.w, c.h, c.l);
      this.chassisMesh.material.color.set(c.color || '#2a332a');
    }
    this.noseMesh.visible = c.enabled;
    if (c.enabled) {
      this.noseMesh.scale.x = c.w / CHASSIS.w;
      this.noseMesh.position.z = c.l / 2 + 0.005;
    }

    // Колёса: радиус/ширина/колея/вынос. Центр колеса локально
    // y = r − 0.015 − hEff/2 → низ колеса всегда в 2.5 мм над полом.
    const wy = w.r - 0.015 - hEff / 2;
    const wx = w.track / 2;
    this.wheelMeshes.forEach((wm, i) => {
      const x = i === 0 ? wx : -wx;
      wm.position.set(x, wy, w.z);
      const tire = wm.userData.tire, hub = wm.userData.hub;
      tire.geometry.dispose();
      tire.geometry = new THREE.CylinderGeometry(w.r, w.r, w.width, 24);
      hub.geometry.dispose();
      hub.geometry = new THREE.CylinderGeometry(w.r * 0.45, w.r * 0.45, w.width + 0.003, 12);
    });
    // Моторы: чуть внутрь от колеса
    this.motorMeshes.forEach((mm, i) => {
      const x = (i === 0 ? wx : -wx) - Math.sign(i === 0 ? wx : -wx) * (w.width / 2 + 0.013);
      mm.position.set(x, wy, w.z);
      mm.visible = c.enabled;
    });
  }

  // Пересчитать позиции датчиков-мешей из mounts (вызывается билдером на лету)
  syncMounts() {
    applyMounts(this.mounts, this);
    // доп. устройства: пересоздать меши, собрать список качалок серв (№1 — штатный)
    const extraArms = applyDeviceVisuals(this.mounts, this.group);
    this.servos = [
      { arm: this.servoHorn, baseYaw: (this.mounts.servo.yawDeg || 0) * Math.PI / 180 },
      ...extraArms.map((arm) => ({ arm, baseYaw: arm.userData.baseYaw || 0 })),
    ];
    // детали модели — после качалок (детали цепляются к ним)
    applyParts(this.mounts, this);
  }

  // Задать целевые скорости моторов, -255..255 (левое, правое).
  // Скорость колёс из редактора масштабирует максимум (wheels.speed).
  setMotorTargets(left, right) {
    const maxOmega = MAX_WHEEL_OMEGA * (wheelsCfg(this.mounts).speed || 1);
    this.motorTarget[0] = (left / 255) * maxOmega;
    this.motorTarget[1] = (right / 255) * maxOmega;
  }

  // Шаг физики
  prePhysics(dt) {
    // В студии редактора физика спит: тело замирает на месте.
    if (this.frozen) {
      this.body.velocity.set(0, 0, 0);
      this.body.angularVelocity.set(0, 0, 0);
      return;
    }
    // Кинематический дифференциальный привод: моторы задают скорость корпуса
    // вперёд и скорость рыскания. Вертикаль (гравитация, падения с уступов)
    // остаётся физике; тангаж/крен принудительно выравниваются — см. ниже.
    // Столкновения со стенами и ящиками обрабатывает cannon-es.
    if (this.tumble) {
      // Кувырок: привод отключён, корпус живёт честной динамикой, пока не
      // встанет на колёса и не успокоится. Встал на крышу — моторы бесполезны,
      // поможет только «Сброс» (resetTo снимает флаг).
      const q = this.body.quaternion;
      const upY = 1 - 2 * (q.x * q.x + q.z * q.z); // «Y» локальной вертикали в мире
      const w = this.body.angularVelocity;
      // Поддержка темпа (только сильные удары): трение о преграду гасит
      // вращение быстрее, чем корпус успевает перевернуться через кромку.
      // Держим темп, пока робот не перевалит через ~80°, дальше — честная
      // физика: корпус сам докатывается до спины и остаётся лежать.
      this._tumbleT = (this._tumbleT || 0) + dt;
      if (this._tumbleBoost) {
        if (upY < 0.2) this._tumbleBoost = false;
        else if (this._tumbleT < 0.35) {
          // затухающая поддержка: чем сильнее наклон, тем меньше подтягиваем —
          // иначе робот прилетает на спину на полной скорости и перекатывается
          // обратно на колёса, вместо того чтобы остаться лежать
          const target = this._tumbleW * Math.max(0.3, upY);
          const wxz = Math.hypot(w.x, w.z);
          if (wxz > 0.5 && wxz < target) {
            const k = target / wxz;
            w.x *= k; w.z *= k;
          }
        }
      }
      if (upY > 0.96 && Math.abs(w.x) + Math.abs(w.z) < 1.5 && Math.abs(this.body.velocity.y) < 0.3) {
        const fx0 = 2 * (q.x * q.z + q.y * q.w);
        const fz0 = 1 - 2 * (q.x * q.x + q.y * q.y);
        q.setFromAxisAngle(UP_VEC, Math.atan2(fx0, fz0));
        w.x = 0; w.z = 0;
        this.tumble = false;
        this._tumbleW = 0;
      }
      return;
    }
    
    const W = wheelsCfg(this.mounts);
    const r = W.r;
    const half = Math.max(0.02, W.track / 2); // половина колеи
    const maxOmega = MAX_WHEEL_OMEGA * (W.speed || 1);
    const maxTorque = MOTOR_STALL_TORQUE;
    const freeSpeed = MOTOR_FREE_SPEED;
    
    if (this.driveModel === 1) {
      // ── Н34: Моментный режим привода (DC motor model) ──
      // Мотор моделируется как постоянный ток: τ = k_t * I, U = I*R + k_e*ω
      // где k_e ≈ k_t (SI), U = напряжение от PWM (-1..1) * U_max
      const U_MAX = 12.0; // В — номинальное напряжение
      for (let i = 0; i < 2; i++) {
        // Целевое напряжение от PWM (-1..1)
        const targetVoltage = (this.motorTarget[i] / maxOmega) * U_MAX;
        // Простая RL-цепочь: dI/dt = (U - I*R - k_e*ω) / L
        // Для простоты используем стационарное решение с фильтром
        const backEMF = MOTOR_TORQUE_CONSTANT * this.motorSpeed[i];
        const targetCurrent = (targetVoltage - backEMF) / MOTOR_RESISTANCE;
        // Фильтр тока (электрическая постоянная времени)
        const tauElec = MOTOR_INDUCTANCE / MOTOR_RESISTANCE;
        const kElec = Math.min(1, dt / Math.max(tauElec, 0.001));
        this.motorCurrent[i] += (targetCurrent - this.motorCurrent[i]) * kElec;
        // Ограничение тока (защита от заклинивания)
        const maxCurrent = maxTorque / MOTOR_TORQUE_CONSTANT;
        this.motorCurrent[i] = Math.max(-maxCurrent, Math.min(maxCurrent, this.motorCurrent[i]));
        // Момент мотора
        const torque = this.motorCurrent[i] * MOTOR_TORQUE_CONSTANT;
        // Упрощенная динамика колеса: J*dω/dt = τ - τ_load
        // Нагрузка оценивается через сопротивление движению
        const wheelInertia = this.mass * r * r * 0.1; // эффективная инерция колеса
        const loadTorque = -this.motorSpeed[i] * 0.02; // вязкое трение
        const alpha = (torque + loadTorque) / wheelInertia;
        this.motorSpeed[i] += alpha * dt;
        // Ограничение по свободной скорости
        this.motorSpeed[i] = Math.max(-freeSpeed, Math.min(freeSpeed, this.motorSpeed[i]));
      }
    } else {
      // ── Старый кинематический режим (совместимость) ──
      for (let i = 0; i < 2; i++) {
        // плавный разгон мотора
        const k = Math.min(1, dt / MOTOR_TAU);
        this.motorSpeed[i] += (this.motorTarget[i] - this.motorSpeed[i]) * k;
      }
    }
    
    let v = (this.motorSpeed[0] + this.motorSpeed[1]) / 2 * r;                 // м/с вперёд
    let yawRate = (this.motorSpeed[1] - this.motorSpeed[0]) / 2 * r / half; // рад/с
    // Режим реализма: проскальзывание колёс. Сцепление — случайное блуждание,
    // при разворотах машину слегка сносит. Энкодеры считают фактический путь
    // корпуса, так что при пробуксовке тики «отстают» — как на настоящей трассе.
    const L = this.slipLevel | 0;
    if (L > 0) {
      this._grip = (this._grip === undefined ? 1 : this._grip) + (Math.random() - 0.5) * 0.05 * L;
      this._grip = Math.max(1 - 0.1 * L, Math.min(1, this._grip));
      v *= this._grip;
      yawRate *= 1 - 0.06 * L * Math.random();
    }
    // Корпус не кувыркается: привод кинематический, тангаж/крен гасим и
    // выравниваем кватернион до чистого рыскания. Без этого после жёсткого
    // контакта корпус может встать «на нос» (воспроизведено в лабиринте:
    // сонар смотрит в пол, скетч зацикливается). Гравитация по Y осталась —
    // с уступов робот по-прежнему падает, но плашмя, без переворотов.
    const q = this.body.quaternion;
    this.body.angularVelocity.x = 0;
    this.body.angularVelocity.z = 0;
    const fx0 = 2 * (q.x * q.z + q.y * q.w);
    const fz0 = 1 - 2 * (q.x * q.x + q.y * q.y);
    const yaw = Math.atan2(fx0, fz0);
    q.setFromAxisAngle(UP_VEC, yaw);
    this.body.velocity.x = Math.sin(yaw) * v;
    this.body.velocity.z = Math.cos(yaw) * v;
    this.body.angularVelocity.y = Math.max(-MAX_YAW_RATE, Math.min(MAX_YAW_RATE, yawRate));
    this._preVel.copy(this.body.velocity); // для детекта удара в _onCollide
  }

  // ── Опрокидывание: жёсткий удар корпусом о высокую неподвижную преграду
  // (большой блок, стена). Контакт выше центра масс + скорость по нормали
  // контакта выше порога → кувырок на спину от преграды. Медленные тычки и
  // скольжение вдоль стены не опрокидывают; рампы (наклонный контакт) тоже.
  _onCollide(e) {
    if (this.tumble || this.frozen) return;
    const c = e && e.contact;
    if (!c || !e.body || e.body.mass !== 0) return; // опрокидывает только статика
    // точка контакта в мире: должна быть не ниже центра корпуса
    const p = c.bi.position.vadd(c.ri);
    if (p.y - this.body.position.y <= 0) return;    // удар «below the belt» — переживём
    let nx = c.ni.x, ny = c.ni.y, nz = c.ni.z;
    if (c.bi === this.body) { nx = -nx; ny = -ny; nz = -nz; } // нормаль — от преграды к роботу
    if (Math.abs(ny) > 0.5) return;                 // пол/рампа — не в счёт
    const v = this._preVel;
    const impact = Math.abs(v.x * nx + v.y * ny + v.z * nz);
    if (impact < TIP_MIN_SPEED) return;
    this._startTumble(impact);
  }

  _startTumble(impact) {
    this.tumble = true;
    this.motorSpeed = [0, 0];
    this.motorTarget = [0, 0];
    const pv = this._preVel;
    const vh = Math.hypot(pv.x, pv.z);
    if (vh > 0.05) {
      // Ось кувырка = v̂ × up: реакция преграды приложена выше центра масс и
      // толкает корпус ОТ неё, поэтому верх робота уходит против хода движения
      // (на спину), а не в блок — иначе солвер гасит вращение самим блоком.
      const w = Math.min(5 + impact * 18, 24);
      const ax = -pv.z / vh, az = pv.x / vh;
      // «Пинок»: отрываем брюхо от пола и сразу наклоняем корпус — на плоской
      // подошве трение всей опоры съедает вращение за 2-3 шага, кувырок не
      // успевает начаться. Наклон оставляет опору на дальней кромке, дальше
      // корпус честно падает под гравитацией.
      const kick = new CANNON.Quaternion().setFromAxisAngle(new CANNON.Vec3(ax, 0, az), 0.3);
      kick.mult(this.body.quaternion, this.body.quaternion);
      this.body.position.y += 0.02;
      this.body.angularVelocity.set(ax * w, this.body.angularVelocity.y * 0.3, az * w);
      this.body.velocity.y = Math.max(this.body.velocity.y, Math.min(vh * 0.35, 0.5)); // подброс
      this.body.velocity.x *= 0.45;
      this.body.velocity.z *= 0.45;
      this._tumbleW = w;              // темп кувырка для поддержки в prePhysics
      this._tumbleT = 0;
      this._tumbleBoost = impact > 0.5; // сильный удар — гарантированный кувырок,
                                        // мягкий тычок — честное покачивание
    }
    this.body.wakeUp();
    if (this.onTumble) this.onTumble();
  }

  postPhysics(dt) {
    if (this.tumble) return; // колёса не крутятся — кувырок
    // Энкодеры: по фактическому пути корпуса (остановился у стены — тики стоят,
    // буксует — тики честные). path_L/R = dist ∓ yawRate·(колея/2)·dt.
    const half = Math.max(0.02, wheelsCfg(this.mounts).track / 2);
    const r = wheelsCfg(this.mounts).r;
    const q = this.body.quaternion;
    const fx = 2 * (q.x * q.z + q.y * q.w);
    const fz = 1 - 2 * (q.x * q.x + q.y * q.y);
    const fy = 2 * (q.y * q.z - q.x * q.w);
    const vel = this.body.velocity;
    const dist = (vel.x * fx + vel.y * fy + vel.z * fz) * dt; // пройдено вперёд, м
    const dYaw = this.body.angularVelocity.y * dt;            // рад рыскания за шаг
    this.wheelAngle[0] += (dist - dYaw * half) / r;
    this.wheelAngle[1] += (dist + dYaw * half) / r;
  }

  encoderTicks(i) {
    return Math.trunc(this.wheelAngle[i] / (2 * Math.PI) * TICKS_PER_REV);
  }

  // Мировая позиция замера датчика линии i. Наклон датчика (Н6) сдвигает
  // точку на полу вперёд/вбок: луч из высоты датчика проецируется до пола.
  lineSensorWorldPos(i) {
    return this.lineSensorWorldPosLike(this.mounts.line[i]);
  }

  // Поза сонора: позиция и направление луча (с наклоном и панорамированием)
  sonarPose() {
    const m = this.mounts.sonar;
    const pos = this._localToWorld(m.x, this.chassisHEff() / 2 + m.height, m.z);
    return { pos, dir: this._beamDir(m.pitchDeg, m.yawDeg) };
  }

  // Направление луча в мировых координатах: локально Ry(yaw)·Rx(pitch)·(0,0,1),
  // затем поворот корпуса
  _beamDir(pitchDeg, yawDeg) {
    const pitch = (pitchDeg || 0) * Math.PI / 180;
    const yaw = (yawDeg || 0) * Math.PI / 180;
    const q = new THREE.Quaternion(this.body.quaternion.x, this.body.quaternion.y, this.body.quaternion.z, this.body.quaternion.w);
    const dir = new THREE.Vector3(
      Math.cos(pitch) * Math.sin(yaw),
      -Math.sin(pitch),
      Math.cos(pitch) * Math.cos(yaw),
    ).applyQuaternion(q).normalize();
    return dir;
  }

  // Позы доп. устройств из mounts.devices (для SensorSuite)
  deviceLinePos(dev) {
    return this.lineSensorWorldPosLike(dev);
  }

  deviceSonarPose(dev) {
    const pos = this._localToWorld(dev.x, this.chassisHEff() / 2 + (dev.height ?? 0.045), dev.z);
    return { pos, dir: this._beamDir(dev.pitchDeg, dev.yawDeg) };
  }

  deviceBumperPos(dev) {
    const pos = this._localToWorld(dev.x || 0, dev.height ?? 0.012, dev.z);
    return { pos, dir: this._beamDir(dev.pitchDeg || 0, dev.yawDeg || 0) };
  }

  // Поза датчика цвета: позиция + направление луча («вниз» с учётом наклона:
  // pitchDeg=0 — строго вниз, наклон уводит точку замера по полу)
  deviceColorPos(dev) {
    const pos = this._localToWorld(dev.x || 0, this.chassisHEff() / 2 + (dev.height ?? 0.004), dev.z || 0);
    return { pos, down: this._beamDir(90 - (dev.pitchDeg || 0), dev.yawDeg || 0) };
  }

  // Поза датчика света: позиция + нормаль. По умолчанию смотрит ВВЕРХ
  // (мерит окружающий свет), pitchDeg наклоняет к горизонту, yawDeg — азимут.
  deviceLightPos(dev) {
    const pos = this._localToWorld(dev.x || 0, this.chassisHEff() / 2 + (dev.height ?? 0.004), dev.z || 0);
    return { pos, dir: this._beamDir(-90 + (dev.pitchDeg || 0), dev.yawDeg || 0) };
  }

  // Поза бампера: центр планки и направление «вперёд» (для лучей сенсора)
  bumperPos() {
    const m = this.mounts.bumper;
    const pos = this._localToWorld(m.x || 0, m.height ?? 0.012, m.z);
    return { pos, dir: this._beamDir(m.pitchDeg || 0, m.yawDeg || 0) };
  }

  // Общий расчёт для датчиков линии (штатных и доп.): позиция крепления +
  // проекция наклонного луча на пол
  lineSensorWorldPosLike(m) {
    const pos = this._localToWorld(m.x || 0, m.height ?? 0.004, m.z || 0);
    const dir = this._beamDir(90 - (m.pitchDeg || 0), m.yawDeg || 0);
    if (dir.y < -0.05) {
      const t = pos.y / -dir.y;
      if (t > 0 && t < 0.5) { pos.x += dir.x * t; pos.z += dir.z * t; }
    }
    return pos;
  }

  _localToWorld(x, y, z) {
    // Локальные координаты — в системе корпуса; world-начало — центр корпуса,
    // а не COM (sensor mounts привязаны к корпусу).
    const center = this._chassisCenterWorld();
    const q = new THREE.Quaternion(this.body.quaternion.x, this.body.quaternion.y, this.body.quaternion.z, this.body.quaternion.w);
    const v = new THREE.Vector3(x, y, z).applyQuaternion(q);
    return new THREE.Vector3(center.x + v.x, center.y + v.y, center.z + v.z);
  }

  // Целевой угол серво (0..180) — реальный угол догоняет с ограниченной скоростью.
  // setServoTarget(idx, frac) — канал idx; setServoTarget(frac) — канал 0 (совместимость)
  setServoTarget(a, b) {
    const idx = b === undefined ? 0 : a;
    const frac = b === undefined ? a : b;
    this._servoTargets = this._servoTargets || [];
    this._servoTargets[idx] = Math.min(1, Math.max(0, frac));
  }

  updateServo(dt) {
    this._servoTargets = this._servoTargets || [];
    this._servoFracs = this._servoFracs || [];
    const servos = this.servos || [{ arm: this.servoHorn, baseYaw: 0 }];
    servos.forEach((f, i) => {
      if (!f || !f.arm) return;
      const target = this._servoTargets[i] ?? 0;
      const cur = this._servoFracs[i] ?? target;
      const rate = dt / 0.3; // 0..1 за 0.3 с (~600°/с)
      const next = cur + Math.max(-rate, Math.min(rate, target - cur));
      this._servoFracs[i] = next;
      f.arm.rotation.y = next * Math.PI - Math.PI / 2 + (f.baseYaw || 0);
    });
  }

  syncMeshes() {
    // Студия редактора: робот стоит на «полу» студии без физики
    if (this.studioPose) {
      this.group.position.set(0, this.chassisY(), 0);
      this.group.quaternion.identity();
    } else {
      // group — визуальный центр корпуса (COM - R·COM_local), а не COM
      this.group.position.copy(this._chassisCenterWorld());
      this.group.quaternion.set(this.body.quaternion.x, this.body.quaternion.y, this.body.quaternion.z, this.body.quaternion.w);
    }
    // Колёса: вращение вокруг своей оси по накопленному углу
    for (let i = 0; i < 2; i++) {
      this.wheelMeshes[i].rotation.x = this.wheelAngle[i];
    }
    void this.chassisMesh;
  }

  resetTo(x, z, yawDeg) {
    const yaw = yawDeg * Math.PI / 180;
    const q = new CANNON.Quaternion();
    q.setFromEuler(0, yaw, 0);
    this.body.quaternion.copy(q);
    // body.position — COM, поэтому ставим центр корпуса и сдвигаем на COM
    this._placeBodyAtChassisCenter(new CANNON.Vec3(x, this.chassisY(), z));
    this.body.velocity.set(0, 0, 0);
    this.body.angularVelocity.set(0, 0, 0);
    this.body.force.set(0, 0, 0);
    this.body.torque.set(0, 0, 0);
    this.motorSpeed = [0, 0];
    this.motorTarget = [0, 0];
    this.wheelAngle = [0, 0];
    this.tumble = false; // «Сброс» ставит перевернувшегося робота на колёса
    this._tumbleW = 0;
    this._tumbleT = 0;
    this._tumbleBoost = false;
    this._preVel.set(0, 0, 0);
    this.body.wakeUp();
  }

  // Скорость вперёд (м/с) — для судейства/отладки
  forwardSpeed() {
    const q = new THREE.Quaternion(this.body.quaternion.x, this.body.quaternion.y, this.body.quaternion.z, this.body.quaternion.w);
    const fwd = new THREE.Vector3(0, 0, 1).applyQuaternion(q);
    return this.body.velocity.x * fwd.x + this.body.velocity.y * fwd.y + this.body.velocity.z * fwd.z;
  }

  dispose() {
    try { this.world.removeBody(this.body); } catch { /* уже удалено */ }
    try { this.scene.remove(this.group); } catch { /* уже удалено */ }
  }
}
