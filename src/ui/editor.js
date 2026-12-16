// Редактор скетча: CodeMirror 5 (UMD, window.CodeMirror) с подсветкой C++,
// автосохранением (debounce) и статусом ошибок.
//
// vendor/codemirror подключён в index.html обычными <script> — к моменту
// запуска ES-модулей window.CodeMirror уже определён.
//
// Н31-4: автодополнение (src/ui/codecomplete.js) — по вводу и Ctrl+Space;
// getLibs() сообщает, включена ли библиотека EEPROM (менеджер библиотек).
import { installAutocomplete } from './codecomplete.js';

// ── Arduino IDE–подсветка ──────────────────────────────────────────────────
// Базовый C++-режим CodeMirror уже различает type/keyword/def/variable/number/
// string/meta. Оборачиваем его и уточняем роли: типы — бирюзовые, управляющие
// конструкции — отдельный цвет, вызовы функций — оранжевые, КОНСТАНТЫ —
// бирюзовые. Цвета заданы в index.html (Arduino dark / Arduino default).
const TYPE_WORDS = new Set([
  'void', 'boolean', 'bool', 'byte', 'char', 'word', 'int', 'long', 'short',
  'float', 'double', 'unsigned', 'signed', 'const', 'static', 'volatile',
  'extern', 'register', 'inline', 'size_t',
]);

function installArduinoMode(CM) {
  if (CM.modes && CM.modes.arduino) return 'arduino';
  const base = CM.getMode({ indentUnit: 2 }, 'text/x-c++src');
  CM.defineMode('arduino', () => ({
    startState: (n) => base.startState(n),
    copyState: (s) => (base.copyState ? base.copyState(s) : s),
    token(stream, state) {
      const style = base.token(stream, state);
      const word = stream.current();
      if (style === 'type') return 'arduino-type';
      if (style === 'def') return 'arduino-def';
      if (style === 'meta') return 'arduino-meta';
      if (style === 'keyword') {
        if (TYPE_WORDS.has(word)) return 'arduino-type';
        return 'arduino-control';
      }
      if (style === 'variable' && /^[A-Za-z_]\w*$/.test(word)) {
        if (stream.match(/\s*\(/, false)) return 'arduino-fn'; // digitalWrite(
        if (/^[A-Z][A-Z0-9_]+$/.test(word)) return 'arduino-const'; // HIGH, LED_BUILTIN
        if (/^[A-Z]/.test(word)) return 'arduino-type'; // String, Servo, File
      }
      return style;
    },
    indent: (state, textAfter) => (base.indent ? base.indent(state, textAfter) : 0),
    electricChars: base.electricChars,
    blockCommentStart: base.blockCommentStart,
    blockCommentEnd: base.blockCommentEnd,
    lineComment: base.lineComment,
    fold: base.fold,
    innerMode: (state) => ({ state, mode: base }),
  }));
  return 'arduino';
}

export function createEditor(host, { value = '', onchange = null, getLibs = null } = {}) {
  const CM = window.CodeMirror;
  const cm = CM(host, {
    value,
    mode: installArduinoMode(CM),
    lineNumbers: true,
    indentUnit: 2,
    tabSize: 2,
    indentWithTabs: false,
    lineWrapping: false,
    viewportMargin: 12, // прокрутка внутри панели редактора
  });
  const ac = installAutocomplete(cm, { getLibs });
  cm.setOption('extraKeys', {
    Tab: (cm) => cm.somethingSelected() ? cm.indentSelection('add') : cm.replaceSelection('  '),
    'Ctrl-Space': () => ac.trigger(),
  });

  // debounce автосохранения: не пишем localStorage на каждую клавишу
  let saveTimer = 0;
  if (onchange) {
    cm.on('change', () => {
      clearTimeout(saveTimer);
      saveTimer = setTimeout(() => onchange(cm.getValue()), 300);
    });
  }

  // Подсветка активной строки (в core CodeMirror нет styleActiveLine-addon)
  let activeLine = null;
  const markActiveLine = () => {
    const line = cm.getCursor().line;
    if (line === activeLine) return;
    if (activeLine !== null) cm.removeLineClass(activeLine, 'background', 'cm-active-line');
    activeLine = line;
    cm.addLineClass(line, 'background', 'cm-active-line');
  };
  cm.on('cursorActivity', markActiveLine);
  markActiveLine();

  return {
    cm,
    getValue: () => cm.getValue(),
    setValue(v) {
      cm.setValue(v);
      cm.clearHistory();
      cm.refresh();
      markActiveLine();
    },
    refresh: () => cm.refresh(),
  };
}
