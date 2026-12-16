// Н31-4: автодополнение редактора кода (CodeMirror 5 vendored без show-hint,
// поэтому свой лёгкий движок). Словарь — РЕАЛЬНЫЙ API интерпретатора
// (interpreter.js: evalCall / CONSTS / evalMethod) + функции, переменные и
// #define текущего скетча. После «.» — методы Serial / Servo / String / EEPROM
// (EEPROM — только с включённой библиотекой, getLibs).
// Управление: ввод буквы/«.» открывает список, ↑/↓ — выбор, Enter/Tab —
// вставка, Esc — закрыть, Ctrl+Space — принудительно (editor.js extraKeys).

import { hideAnimated, showAnimated } from './anim.js';

// kind: fn — функция, method — метод объекта, const — константа/#define,
// var — переменная скетча, type — тип/объект, kw — ключевое слово.
const KIND_CHAR = { fn: 'ƒ', method: 'ƒ', const: '#', var: 'v', type: 'T', kw: 'k' };

const BASE = [
  // ── Функции «железа» (interpreter.js evalCall) ──
  { label: 'pinMode', kind: 'fn', desc: 'pin, mode — INPUT / OUTPUT / INPUT_PULLUP' },
  { label: 'digitalWrite', kind: 'fn', desc: 'pin, val — HIGH / LOW' },
  { label: 'digitalRead', kind: 'fn', desc: 'pin → 0 / 1' },
  { label: 'analogRead', kind: 'fn', desc: 'pin → 0..1023' },
  { label: 'analogWrite', kind: 'fn', desc: 'pin, val — ШИМ 0..255' },
  { label: 'delay', kind: 'fn', desc: 'мс — пауза' },
  { label: 'delayMicroseconds', kind: 'fn', desc: 'мкс — пауза' },
  { label: 'millis', kind: 'fn', desc: '→ мс с начала запуска' },
  { label: 'micros', kind: 'fn', desc: '→ мкс с начала запуска' },
  { label: 'pulseIn', kind: 'fn', desc: 'pin, val → длительность импульса, мкс' },
  { label: 'colorReadR', kind: 'fn', desc: '→ красный канал датчика цвета 0..1023' },
  { label: 'colorReadG', kind: 'fn', desc: '→ зелёный канал датчика цвета 0..1023' },
  { label: 'colorReadB', kind: 'fn', desc: '→ синий канал датчика цвета 0..1023' },
  { label: 'lightRead', kind: 'fn', desc: '→ освещённость 0..1023' },
  { label: 'attachInterrupt', kind: 'fn', desc: 'pin, функция, CHANGE / FALLING / RISING' },
  { label: 'detachInterrupt', kind: 'fn', desc: 'pin' },
  { label: 'noInterrupts', kind: 'fn', desc: 'запретить прерывания' },
  { label: 'interrupts', kind: 'fn', desc: 'разрешить прерывания' },
  { label: 'randomSeed', kind: 'fn', desc: 'n — зерно ГСЧ' },
  { label: 'random', kind: 'fn', desc: 'max или min, max → целое' },
  // ── Математика ──
  { label: 'abs', kind: 'fn', desc: 'x — модуль' },
  { label: 'min', kind: 'fn', desc: 'a, b' },
  { label: 'max', kind: 'fn', desc: 'a, b' },
  { label: 'constrain', kind: 'fn', desc: 'x, a, b — ограничить диапазоном' },
  { label: 'map', kind: 'fn', desc: 'x, a, b, c, d — пересчёт диапазона' },
  { label: 'sqrt', kind: 'fn', desc: 'x — корень' },
  { label: 'sin', kind: 'fn', desc: 'рад' },
  { label: 'cos', kind: 'fn', desc: 'рад' },
  { label: 'tan', kind: 'fn', desc: 'рад' },
  { label: 'atan2', kind: 'fn', desc: 'y, x → рад' },
  { label: 'pow', kind: 'fn', desc: 'x, y — степень' },
  { label: 'floor', kind: 'fn', desc: 'x — вниз' },
  { label: 'ceil', kind: 'fn', desc: 'x — вверх' },
  { label: 'round', kind: 'fn', desc: 'x — округление' },
  // ── Константы (interpreter.js CONSTS) ──
  { label: 'HIGH', kind: 'const', desc: '1' },
  { label: 'LOW', kind: 'const', desc: '0' },
  { label: 'INPUT', kind: 'const', desc: 'режим пина' },
  { label: 'OUTPUT', kind: 'const', desc: 'режим пина' },
  { label: 'INPUT_PULLUP', kind: 'const', desc: 'режим пина с подтяжкой' },
  { label: 'LED_BUILTIN', kind: 'const', desc: 'пин 13' },
  { label: 'A0', kind: 'const', desc: 'аналоговый пин 14' },
  { label: 'A1', kind: 'const', desc: 'аналоговый пин 15' },
  { label: 'A2', kind: 'const', desc: 'аналоговый пин 16' },
  { label: 'A3', kind: 'const', desc: 'аналоговый пин 17' },
  { label: 'A4', kind: 'const', desc: 'аналоговый пин 18' },
  { label: 'A5', kind: 'const', desc: 'аналоговый пин 19' },
  { label: 'CHANGE', kind: 'const', desc: 'прерывание: любое изменение' },
  { label: 'FALLING', kind: 'const', desc: 'прерывание: спад' },
  { label: 'RISING', kind: 'const', desc: 'прерывание: фронт' },
  { label: 'PI', kind: 'const', desc: '3.14159…' },
  { label: 'HALF_PI', kind: 'const', desc: 'π/2' },
  { label: 'TWO_PI', kind: 'const', desc: '2π' },
  { label: 'DEG_TO_RAD', kind: 'const', desc: 'градусы → радианы' },
  { label: 'RAD_TO_DEG', kind: 'const', desc: 'радианы → градусы' },
  { label: 'true', kind: 'const', desc: 'истина' },
  { label: 'false', kind: 'const', desc: 'ложь' },
  // ── Типы и объекты ──
  { label: 'Serial', kind: 'type', desc: 'объект: печать в Serial-монитор' },
  { label: 'Servo', kind: 'type', desc: 'сервопривод: Servo s; s.attach(pin)' },
  { label: 'String', kind: 'type', desc: 'строка: String s = "…";' },
  { label: 'int', kind: 'type', desc: 'целое −32768..32767' },
  { label: 'long', kind: 'type', desc: 'целое 32 бита' },
  { label: 'unsigned long', kind: 'type', desc: 'целое без знака 32 бита' },
  { label: 'byte', kind: 'type', desc: '0..255' },
  { label: 'char', kind: 'type', desc: 'символ' },
  { label: 'float', kind: 'type', desc: 'дробное' },
  { label: 'bool', kind: 'type', desc: 'true / false' },
  { label: 'void', kind: 'type', desc: 'без возвращаемого значения' },
  { label: 'const', kind: 'kw', desc: 'неизменяемая переменная' },
  // ── Ключевые слова ──
  { label: 'if', kind: 'kw', desc: 'условие' },
  { label: 'else', kind: 'kw', desc: 'иначе' },
  { label: 'for', kind: 'kw', desc: 'цикл со счётчиком' },
  { label: 'while', kind: 'kw', desc: 'цикл с условием' },
  { label: 'do', kind: 'kw', desc: 'цикл do…while' },
  { label: 'switch', kind: 'kw', desc: 'выбор по значению' },
  { label: 'case', kind: 'kw', desc: 'ветка switch' },
  { label: 'break', kind: 'kw', desc: 'выход из цикла/switch' },
  { label: 'continue', kind: 'kw', desc: 'следующая итерация' },
  { label: 'return', kind: 'kw', desc: 'вернуть значение' },
];

const EEPROM_OBJ = { label: 'EEPROM', kind: 'type', desc: 'память 1 КБ (библиотека EEPROM)' };

// Методы объектов — ровно то, что поддерживает interpreter.js evalMethod.
const MEMBERS = {
  Serial: [
    { label: 'begin', kind: 'method', desc: 'baud — напр. 9600' },
    { label: 'print', kind: 'method', desc: 'x — печать без перевода строки' },
    { label: 'println', kind: 'method', desc: 'x — печать с переводом строки' },
    { label: 'write', kind: 'method', desc: 'байт' },
    { label: 'available', kind: 'method', desc: '→ байт в буфере (в симуляторе 0)' },
    { label: 'read', kind: 'method', desc: '→ байт или −1' },
    { label: 'peek', kind: 'method', desc: '→ байт или −1' },
    { label: 'flush', kind: 'method', desc: 'дождаться отправки' },
    { label: 'end', kind: 'method', desc: 'завершить порт' },
  ],
  Servo: [
    { label: 'attach', kind: 'method', desc: 'pin' },
    { label: 'write', kind: 'method', desc: 'угол 0..180' },
    { label: 'writeMicroseconds', kind: 'method', desc: 'импульс 544..2400 мкс' },
    { label: 'read', kind: 'method', desc: '→ текущий угол' },
    { label: 'attached', kind: 'method', desc: '→ 0 / 1' },
    { label: 'detach', kind: 'method', desc: 'отключить' },
  ],
  String: [
    { label: 'length', kind: 'method', desc: '→ длина' },
    { label: 'charAt', kind: 'method', desc: 'i → код символа' },
    { label: 'substring', kind: 'method', desc: 'from, to' },
    { label: 'toInt', kind: 'method', desc: '→ целое' },
    { label: 'toFloat', kind: 'method', desc: '→ дробное' },
    { label: 'equals', kind: 'method', desc: 's → сравнение' },
    { label: 'startsWith', kind: 'method', desc: 's' },
    { label: 'endsWith', kind: 'method', desc: 's' },
    { label: 'indexOf', kind: 'method', desc: 's → позиция или −1' },
    { label: 'trim', kind: 'method', desc: 'убрать пробелы по краям' },
    { label: 'toUpperCase', kind: 'method', desc: 'в верхний регистр' },
    { label: 'toLowerCase', kind: 'method', desc: 'в нижний регистр' },
    { label: 'c_str', kind: 'method', desc: '→ C-строка' },
  ],
  EEPROM: [
    { label: 'read', kind: 'method', desc: 'addr → байт 0..255' },
    { label: 'write', kind: 'method', desc: 'addr, val — записать байт' },
    { label: 'update', kind: 'method', desc: 'addr, val — записать, если отличается' },
    { label: 'length', kind: 'method', desc: '→ 1024' },
  ],
};

export function installAutocomplete(cm, { getLibs = null } = {}) {
  const pop = document.createElement('div');
  pop.className = 'cc-pop';
  pop.style.display = 'none';
  document.body.appendChild(pop);

  let items = [];
  let sel = 0;
  let ctx = null;   // { line, from, member, prefix }
  let open = false;

  function close() {
    open = false;
    ctx = null;
    hideAnimated(pop, 180); // уход с анимацией ccOut; display:none ставит anim.js в конце
  }

  // Символы скетча: функции, глобальные/локальные переменные, #define.
  function userSymbols() {
    const src = cm.getValue();
    const out = [];
    const seen = new Set();
    const push = (label, kind, desc) => {
      if (!seen.has(label)) { seen.add(label); out.push({ label, kind, desc }); }
    };
    const TYPES = '(?:void|int|float|bool|long|byte|char|String|double|unsigned\\s+\\w+)';
    let m;
    const fnRe = new RegExp('(?:^|\\n)\\s*' + TYPES + '\\s+([A-Za-z_]\\w*)\\s*\\(([^)]*)\\)\\s*\\{', 'g');
    while ((m = fnRe.exec(src))) push(m[1], 'fn', '(' + m[2].trim() + ') — функция скетча');
    const varRe = new RegExp('(?:^|\\n)\\s*(?:const\\s+)?' + TYPES + '\\s+([A-Za-z_]\\w*)\\s*(?:=[^;\\n]*)?;', 'g');
    while ((m = varRe.exec(src))) push(m[1], 'var', 'переменная скетча');
    const defRe = /(?:^|\n)\s*#define\s+([A-Za-z_]\w*)/g;
    while ((m = defRe.exec(src))) push(m[1], 'const', '#define');
    return out;
  }

  // Какой объект стоит перед «.»: Serial/EEPROM/String — по имени,
  // экземпляры Servo/String — по объявлению в скетче.
  function memberKind(name) {
    if (name === 'Serial' || name === 'EEPROM' || name === 'String') return name;
    const src = cm.getValue();
    if (new RegExp('\\bServo\\s+' + name + '\\b').test(src)) return 'Servo';
    if (new RegExp('\\bString\\s+' + name + '\\b').test(src)) return 'String';
    return null;
  }

  // Контекст перед курсором: слово (обычное дополнение) или объект.слово.
  function context() {
    const cur = cm.getCursor();
    const line = cm.getLine(cur.line).slice(0, cur.ch);
    const mm = line.match(/([A-Za-z_]\w*)\.([A-Za-z_]\w*)?$/);
    if (mm) {
      const kind = memberKind(mm[1]);
      if (!kind) return null;
      if (kind === 'EEPROM' && !(getLibs && getLibs().eeprom)) return null;
      return { line: cur.line, from: cur.ch - (mm[2] || '').length, member: kind, prefix: mm[2] || '' };
    }
    const wm = line.match(/[A-Za-z_]\w*$/);
    if (!wm) return null;
    const tok = cm.getTokenAt(cur);
    if (tok.type && /comment|string/.test(tok.type)) return null;
    return { line: cur.line, from: cur.ch - wm[0].length, member: null, prefix: wm[0] };
  }

  function completeList(prefix, member) {
    let pool;
    if (member) pool = MEMBERS[member] || [];
    else {
      pool = BASE.concat(userSymbols());
      if (getLibs && getLibs().eeprom) pool.push(EEPROM_OBJ);
    }
    const p = prefix.toLowerCase();
    const starts = [];
    const contains = [];
    const seen = new Set();
    for (const it of pool) {
      if (seen.has(it.label)) continue;
      seen.add(it.label);
      const l = it.label.toLowerCase();
      if (!p || l.startsWith(p)) starts.push(it);
      else if (l.includes(p)) contains.push(it);
    }
    return starts.concat(contains).slice(0, 12);
  }

  function paintSel() {
    const nodes = pop.children;
    for (let i = 0; i < nodes.length; i++) nodes[i].classList.toggle('sel', i === sel);
    if (nodes[sel]) nodes[sel].scrollIntoView({ block: 'nearest' });
  }

  function render() {
    pop.innerHTML = '';
    items.forEach((it, i) => {
      const d = document.createElement('div');
      d.className = 'cc-item' + (i === sel ? ' sel' : '');
      const badge = document.createElement('span');
      badge.className = 'cc-kind k-' + it.kind;
      badge.textContent = KIND_CHAR[it.kind] || '•';
      const lbl = document.createElement('span');
      lbl.className = 'cc-label';
      lbl.textContent = it.label;
      const desc = document.createElement('span');
      desc.className = 'cc-desc';
      desc.textContent = it.desc || '';
      d.append(badge, lbl, desc);
      // mousedown, не click: preventDefault сохраняет фокус в CodeMirror
      d.addEventListener('mousedown', (e) => { e.preventDefault(); sel = i; accept(); });
      d.addEventListener('mousemove', () => { if (sel !== i) { sel = i; paintSel(); } });
      pop.appendChild(d);
    });
  }

  function show(c) {
    ctx = c;
    items = completeList(c.prefix, c.member);
    if (!items.length) { close(); return; }
    sel = 0;
    open = true;
    render();
    showAnimated(pop); // вход с анимацией ccIn; заодно гасит отложенное скрытие из close()
    const co = cm.cursorCoords(true, 'window');
    const ph = pop.offsetHeight;
    const pw = pop.offsetWidth;
    let top = co.bottom + 4;
    if (top + ph > window.innerHeight - 8) top = co.top - ph - 4; // вверх, если не влезает
    pop.style.left = Math.max(4, Math.min(co.left, window.innerWidth - pw - 8)) + 'px';
    pop.style.top = Math.max(4, top) + 'px';
  }

  function accept() {
    if (!open || !ctx || !items[sel]) return;
    const it = items[sel];
    const cur = cm.getCursor();
    const isFn = it.kind === 'fn' || it.kind === 'method';
    cm.replaceRange(isFn ? it.label + '()' : it.label, { line: ctx.line, ch: ctx.from }, cur, 'complete');
    if (isFn) cm.setCursor({ line: ctx.line, ch: ctx.from + it.label.length + 1 }); // курсор внутри (…)
    close();
    cm.focus();
  }

  // Принудительный вызов (Ctrl+Space): даже без префикса — весь список.
  function trigger() {
    const c = context();
    if (c) { show(c); return; }
    const cur = cm.getCursor();
    show({ line: cur.line, from: cur.ch, member: null, prefix: '' });
  }

  cm.on('inputRead', (inst, change) => {
    if (change.origin !== '+input' && change.origin !== '+delete') return;
    const c = context();
    if (!c) { close(); return; }
    show(c);
  });

  cm.on('keydown', (inst, e) => {
    if (!open) return;
    if (e.key === 'ArrowDown') { e.preventDefault(); sel = (sel + 1) % items.length; paintSel(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); sel = (sel - 1 + items.length) % items.length; paintSel(); }
    else if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); accept(); }
    else if (e.key === 'Escape') { e.preventDefault(); close(); }
  });

  cm.on('cursorActivity', () => {
    if (!open || !ctx) return;
    const cur = cm.getCursor();
    if (cur.line !== ctx.line || cur.ch < ctx.from) close();
  });
  cm.on('scroll', close);
  cm.on('blur', () => setTimeout(close, 150)); // пауза — чтобы успел mousedown по пункту
  window.addEventListener('resize', close);

  return { trigger, close };
}