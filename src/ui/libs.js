// Н31-4: менеджер библиотек редактора кода. Кнопка в статус-баре редактора
// открывает поповер со списком библиотек; включение добавляет в скетч строку
// #include <…>, выключение — убирает её. Набор хранится в LS roboarena3d.libs.
//
// Что реально даёт библиотека:
//  • Servo  — сервоприводы УЖЕ встроены в интерпретатор; строка #include
//    нужна только для порядка (как в настоящей Arduino IDE).
//  • EEPROM — включает объект EEPROM (read/write/update/length, 1 КБ,
//    содержимое переживает перезапуск). Без библиотеки скетч с EEPROM
//    получит понятную ошибку с подсказкой.
//
// state — общий объект с main.js/автодополнением: { Servo, EEPROM } (boolean).
import { hideAnimated, showAnimated } from './anim.js';
import { t } from './i18n.js';

// Simple draggable helper for popovers
function makeDraggable(el, handle) {
  if (!el || !handle) return;
  let dragging = false;
  let startX = 0, startY = 0, origX = 0, origY = 0;

  handle.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    if (e.target.closest('.pop-x, button, input, select')) return;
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

  // Close button in header
  const closeBtn = handle.querySelector('.pop-x');
  if (closeBtn) {
    closeBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      hideAnimated(el);
      const btn = document.getElementById('btn-libs');
      if (btn) btn.classList.remove('active');
    });
  }
}

const LS_LIBS = 'roboarena3d.libs';
const LIBS = [
  { id: 'Servo', header: 'Servo.h', desc: 'сервоприводы — уже встроена в симулятор' },
  { id: 'EEPROM', header: 'EEPROM.h', desc: 'память 1 КБ: read / write / update — сохраняется между запусками' },
];

function escRe(s) { return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }

export function installLibManager({ editor, state }) {
  // загрузка сохранённого набора (по умолчанию Servo вкл, EEPROM выкл)
  try {
    const saved = JSON.parse(localStorage.getItem(LS_LIBS) || 'null');
    if (saved && typeof saved === 'object') {
      for (const l of LIBS) if (typeof saved[l.id] === 'boolean') state[l.id] = saved[l.id];
    }
  } catch { /* пусто/битый JSON — значения по умолчанию */ }
  function save() {
    try { localStorage.setItem(LS_LIBS, JSON.stringify(state)); } catch { /* пусто */ }
  }

  const btn = document.getElementById('btn-libs');
  // поповер библиотек — внутри editor-float, позиционируется относительно кнопки
  const editorFloat = document.getElementById('editor-float');
  const pop = document.createElement('div');
  pop.id = 'libs-pop';
  pop.className = 'pop';
  pop.style.display = 'none';
  // Add draggable header
  pop.innerHTML =
    `<div class="pop-header" style="display:flex;align-items:center;justify-content:space-between;padding:4px 8px 8px;margin:-12px -14px 8px;border-bottom:1px solid var(--line2);cursor:move;user-select:none;border-radius:13px 13px 0 0;background:rgba(0,0,0,.12);">
      <h5 style="margin:0;font-size:12px;text-transform:uppercase;letter-spacing:.7px;color:var(--muted);font-weight:700;font-family:var(--mono);"><span data-i18n="libs.title">Библиотеки</span></h5>
      <button class="pop-x" data-i18n-tt="tt.close" style="width:22px;height:22px;padding:0;line-height:1;font-size:12px;color:var(--muted);background:transparent;border:none;cursor:pointer;border-radius:6px;display:flex;align-items:center;justify-content:center;"><svg width="15" height="15"><use href="#i-close"/></svg></button>
    </div>` +
    LIBS.map((l) =>
      `<label class="lib-row"><input type="checkbox" data-lib="${l.id}"${state[l.id] ? ' checked' : ''}>` +
      `<span class="lib-name">${l.id}</span><span class="lib-desc">${l.desc}</span></label>`).join('');
  if (editorFloat) editorFloat.appendChild(pop);
  else document.body.appendChild(pop); // фолбэк

  // Make popover draggable
  makeDraggable(pop, pop.querySelector('.pop-header'));

  // ── #include: хирургические правки через replaceRange (история undo жива) ──
  function addInclude(header) {
    const cm = editor.cm;
    const src = cm.getValue();
    if (new RegExp('#include\\s*[<"]' + escRe(header) + '[>"]').test(src)) return;
    const lines = src.split('\n');
    let at = 0; // после последней существующей строки #include, иначе в начало
    for (let i = 0; i < lines.length; i++) if (/^\s*#include\s*[<"]/.test(lines[i])) at = i + 1;
    cm.replaceRange('#include <' + header + '>\n', { line: at, ch: 0 }, undefined, 'libs');
  }
  function removeInclude(header) {
    const cm = editor.cm;
    const lines = cm.getValue().split('\n');
    const re = new RegExp('^\\s*#include\\s*[<"]' + escRe(header) + '[>"]\\s*$');
    for (let i = 0; i < lines.length; i++) {
      if (re.test(lines[i])) {
        cm.replaceRange('', { line: i, ch: 0 }, { line: i + 1, ch: 0 }, 'libs');
        return;
      }
    }
  }

  function setPop(open) {
    if (open) showAnimated(pop); else hideAnimated(pop);
    btn.classList.toggle('active', open);
  }
  btn.addEventListener('click', (e) => {
    e.stopPropagation();
    setPop(pop.style.display === 'none');
  });
  pop.addEventListener('change', (e) => {
    const id = e.target.dataset.lib;
    if (!id) return;
    state[id] = e.target.checked;
    save();
    const lib = LIBS.find((l) => l.id === id);
    if (state[id]) addInclude(lib.header); else removeInclude(lib.header);
  });
  document.addEventListener('pointerdown', (e) => {
    if (pop.style.display !== 'none' && !pop.contains(e.target) && !btn.contains(e.target)) setPop(false);
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && pop.style.display !== 'none') setPop(false);
  });

  return { enabled: state };
}