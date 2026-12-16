// Настройки: тема (тёмная/светлая), язык (RU/EN), реализм (шумы датчиков,
// проскальзывание моторов), показ панели судейства. Всё сохраняется в localStorage.
import { applyI18n, setLang, getLang, t } from './i18n.js';
import { hideAnimated, showAnimated } from './anim.js';

const LS = {
  theme: 'roboarena3d.theme',
  noise: 'roboarena3d.noise',
  slip: 'roboarena3d.slip',
  judge: 'roboarena3d.judgeHidden',
  telemetry: 'roboarena3d.telemetry',
};

function lsGet(key, fallback) {
  try { return localStorage.getItem(key) ?? fallback; } catch { return fallback; }
}
function lsSet(key, val) {
  try { localStorage.setItem(key, val); } catch { /* пусто */ }
}

export function installSettings({ app }) {
  const ovl = document.getElementById('settings-overlay');
  const themeSel = document.getElementById('set-theme');
  const langSel = document.getElementById('set-lang');
  const noiseSel = document.getElementById('set-noise');
  const slipSel = document.getElementById('set-slip');
  const massInp = document.getElementById('set-robot-mass');
  const massVal = document.getElementById('set-robot-mass-val');
  const inertiaInp = document.getElementById('set-robot-inertia');
  const inertiaVal = document.getElementById('set-robot-inertia-val');
  const driveModelSel = document.getElementById('set-drive-model');
  const physHzSel = document.getElementById('set-phys-hz');
  const speedSel = document.getElementById('speed-select');

  const LS_ROBOT = {
    mass: 'roboarena3d.robot.mass',
    inertia: 'roboarena3d.robot.inertia',
    driveModel: 'roboarena3d.robot.driveModel',
  };

  // ── Тема ──
  function applyTheme(mode) {
    document.documentElement.dataset.theme = mode;
  }
  themeSel.value = lsGet(LS.theme, 'dark');
  applyTheme(themeSel.value);
  themeSel.addEventListener('change', () => {
    applyTheme(themeSel.value);
    lsSet(LS.theme, themeSel.value);
  });

  // ── Язык ──
  langSel.value = getLang();
  langSel.addEventListener('change', () => setLang(langSel.value));

  // ── Реализм ──
  const noise = parseInt(lsGet(LS.noise, '0'), 10) || 0;
  if (app.sensors) app.sensors.noiseLevel = noise;
  noiseSel.value = String(noise);
  noiseSel.addEventListener('change', () => {
    const v = parseInt(noiseSel.value, 10) || 0;
    if (app.sensors) app.sensors.noiseLevel = v;
    lsSet(LS.noise, String(v));
  });

  const slip = parseInt(lsGet(LS.slip, '0'), 10) || 0;
  if (app.robot) app.robot.slipLevel = slip;
  slipSel.value = String(slip);
  slipSel.addEventListener('change', () => {
    const v = parseInt(slipSel.value, 10) || 0;
    if (app.robot) app.robot.slipLevel = v;
    lsSet(LS.slip, String(v));
  });

  // ── Робот (физика) Н34 ──
  const savedMass = parseFloat(lsGet(LS_ROBOT.mass, '0.9')) || 0.9;
  massInp.value = String(savedMass);
  massVal.textContent = savedMass.toFixed(1);
  if (app.robot) app.robot.mass = savedMass;
  massInp.addEventListener('input', () => {
    const v = parseFloat(massInp.value);
    massVal.textContent = v.toFixed(1);
    if (app.robot) app.robot.mass = v;
    lsSet(LS_ROBOT.mass, String(v));
  });

  const savedInertia = parseFloat(lsGet(LS_ROBOT.inertia, '1.0')) || 1.0;
  inertiaInp.value = String(savedInertia);
  inertiaVal.textContent = savedInertia.toFixed(1);
  if (app.robot) app.robot.inertiaScale = savedInertia;
  inertiaInp.addEventListener('input', () => {
    const v = parseFloat(inertiaInp.value);
    inertiaVal.textContent = v.toFixed(1);
    if (app.robot) app.robot.inertiaScale = v;
    lsSet(LS_ROBOT.inertia, String(v));
  });

  const savedDriveModel = parseInt(lsGet(LS_ROBOT.driveModel, '0'), 10) || 0;
  driveModelSel.value = String(savedDriveModel);
  if (app.robot) app.robot.driveModel = savedDriveModel;
  driveModelSel.addEventListener('change', () => {
    const v = parseInt(driveModelSel.value, 10) || 0;
    if (app.robot) app.robot.driveModel = v;
    lsSet(LS_ROBOT.driveModel, String(v));
  });

  // ── Симуляция ──
  speedSel.addEventListener('change', () => {
    app.simSpeed = parseFloat(speedSel.value);
  });

  physHzSel.addEventListener('change', () => {
    // Would require app restart to take effect - just store
    lsSet('roboarena3d.physHz', physHzSel.value);
  });

  // ── Судейство и телеметрия: кнопки-глаза в тулбаре управляют окнами Win ──
  // (окна живут в тайловой раскладке, поэтому показ/скрытие идёт через Win,
  //  а не через display:none — иначе раскладка не узнает о смене состояния).
  const eyeBtn = document.getElementById('btn-judge-eye');
  const judgeWin = app.windows && app.windows.judge;
  if (judgeWin && eyeBtn) {
    if (lsGet(LS.judge, '0') === '1' && judgeWin.isOpen()) judgeWin.close();
    eyeBtn.addEventListener('click', () => judgeWin.toggle());
  }

  const teleBtn = document.getElementById('btn-telemetry-eye');
  const teleWin = app.windows && app.windows.telemetry;
  if (teleWin && teleBtn) {
    if (lsGet(LS.telemetry, '0') === '1' && teleWin.isOpen()) teleWin.close();
    teleBtn.addEventListener('click', () => teleWin.toggle());
  }

  // ── Оверлей ──
  document.getElementById('btn-settings').addEventListener('click', () => ovl.classList.add('open'));
  for (const btn of ovl.querySelectorAll('[data-close]')) {
    btn.addEventListener('click', () => hideAnimated(ovl));
  }

  // применить словарь к текущей разметке (первичный запуск)
  applyI18n(getLang());
  void t;
}
