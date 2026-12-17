// Мини-«3D-картинки» для выбора деталей и препятствий: изометрические
// SVG-иконки, чтобы выбор читался как в 3D-редакторе, а не списком слов.
// Изометрические миниатюры возвращают <svg> с viewBox 40×34; контурные
// иконки устройств (devIcon) берутся из спрайта index.html (viewBox 24×24).

function shade(hex, f) {
  // '#rrggbb' → затемнение/осветление: f<1 темнее, f>1 светлее
  const n = parseInt(hex.slice(1), 16);
  const ch = (v) => Math.max(0, Math.min(255, Math.round(v)));
  const r = ch(((n >> 16) & 255) * f), g = ch(((n >> 8) & 255) * f), b = ch((n & 255) * f);
  return '#' + ((1 << 24) | (r << 16) | (g << 8) | b).toString(16).slice(1);
}

const svgWrap = (inner) => `<svg viewBox="0 0 40 34" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">${inner}</svg>`;

// Изометрический брусок: верхняя грань светлее, левая темнее
export function isoBox(color = '#9aa2b1') {
  const top = shade(color, 1.25), left = shade(color, 0.72), right = color;
  return svgWrap(`
    <path d="M20 3 L34 10 L20 17 L6 10 Z" fill="${top}"/>
    <path d="M6 10 L20 17 L20 31 L6 24 Z" fill="${left}"/>
    <path d="M34 10 L20 17 L20 31 L34 24 Z" fill="${right}"/>
    <path d="M20 3 L34 10 L20 17 L6 10 Z" fill="none" stroke="rgba(0,0,0,.25)" stroke-width=".8"/>`);
}

// Изометрический цилиндр: тело из двух половин (левая темнее), крышка сверху
export function isoCyl(color = '#9aa2b1') {
  const top = shade(color, 1.25), right = color, left = shade(color, 0.72);
  return svgWrap(`
    <path d="M6 8 L6 24 A14 5 0 0 0 20 29 L20 8 Z" fill="${left}"/>
    <path d="M20 8 L20 29 A14 5 0 0 0 34 24 L34 8 Z" fill="${right}"/>
    <ellipse cx="20" cy="8" rx="14" ry="5" fill="${top}" stroke="rgba(0,0,0,.25)" stroke-width=".8"/>`);
}

// Конус: силуэт + тёмная правая половина + нижняя кромка основания
export function isoCone(color = '#d95f2b') {
  const side = color, dark = shade(color, 0.7);
  return svgWrap(`
    <path d="M20 4 L34 26 A14 5 0 0 1 6 26 Z" fill="${side}"/>
    <path d="M20 4 L34 26 A14 5 0 0 1 20 31 Z" fill="${dark}"/>
    <path d="M20 4 L34 26 A14 5 0 0 1 6 26" fill="none" stroke="rgba(0,0,0,.25)" stroke-width=".8"/>`);
}

// Шар: радиальный градиент (блик слева сверху → тень по краю)
export function isoBall(color = '#c9564c') {
  const uid = 'b' + Math.random().toString(36).slice(2, 8);
  return svgWrap(`
    <defs><radialGradient id="${uid}" cx="0.35" cy="0.3" r="0.95">
      <stop offset="0" stop-color="${shade(color, 1.55)}"/>
      <stop offset="0.55" stop-color="${color}"/>
      <stop offset="1" stop-color="${shade(color, 0.55)}"/>
    </radialGradient></defs>
    <circle cx="20" cy="17" r="14" fill="url(#${uid})"/>`);
}

// Клин (рампа): наклонная грань сверху, тёмные боковые треугольники.
// Высокое ребро сзади, скат к переднему нижнему краю.
export function isoWedge(color = '#7d8494') {
  const slope = shade(color, 1.22), side = color, dark = shade(color, 0.66);
  return svgWrap(`
    <path d="M20 4 L34 11 L20 32 L6 25 Z" fill="${slope}"/>
    <path d="M34 11 L34 25 L20 32 Z" fill="${side}"/>
    <path d="M20 4 L6 11 L6 25 Z" fill="${dark}"/>
    <path d="M20 4 L34 11 L20 32 L6 25 Z" fill="none" stroke="rgba(0,0,0,.22)" stroke-width=".8"/>`);
}

// Контурные иконки устройств в редакторе робота: берём символы из общего
// SVG-спрайта index.html. Толщина штриха/цвет задаются самим символом,
// цвет устройства задаём через currentColor на <svg>. Изометрические
// миниатюры деталей (isoBox/isoCyl/…) остаются объёмными — это 3D-превью.
const DEV_SYMBOL = {
  line: 'i-eye',
  sonar: 'i-sonar',
  bumper: 'i-bumper',
  servo: 'i-servo',
  gyro: 'i-gyro',
  color: 'i-color',
  light: 'i-bulb',
};

export function devIcon(type, color) {
  const id = DEV_SYMBOL[type] || 'i-box';
  return `<svg viewBox="0 0 24 24" style="color:${color}" aria-hidden="true"><use href="#${id}"/></svg>`;
}
