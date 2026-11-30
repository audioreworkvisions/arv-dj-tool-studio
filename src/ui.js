export const el = (tag, text, cls) => {
  const node = document.createElement(tag);
  if (text !== undefined && text !== null) node.textContent = text;
  if (cls) node.className = cls;
  return node;
};
export function status(message) {
  document.querySelector('#status').textContent = message;
}
export function act(fn) {
  return async (...args) => {
    try {
      return await fn(...args);
    } catch (e) {
      if (e.name !== 'AbortError') status(e.message);
    }
  };
}
export function button(text, fn, title, cls) {
  const b = el('button', text, cls);
  b.type = 'button';
  b.title = title || text;
  b.onclick = act(fn);
  return b;
}
export function row(...children) {
  const r = el('div', null, 'row');
  r.append(...children);
  return r;
}
export function section(name, ...children) {
  const s = el('section', null, 'panel');
  s.append(el('h2', name), ...children);
  return s;
}
export function field(label, value, fn, options = {}) {
  const wrap = el('label', null, 'field'),
    { choices, type = 'number', min, max, step = 'any', id } = options;
  const input = el(choices ? 'select' : 'input');
  if (id) input.id = id;
  if (choices) {
    for (const choice of choices) {
      const [key, name] = Array.isArray(choice) ? choice : [choice, choice];
      input.add(new Option(name, key));
    }
  } else {
    input.type = type;
    if (min !== undefined) input.min = min;
    if (max !== undefined) input.max = max;
    input.step = step;
  }
  if (type === 'checkbox') input.checked = !!value;
  else input.value = value ?? '';
  const numeric = !choices && (type === 'number' || type === 'range');
  const update = act(async () => {
    if (!input.checkValidity() || (numeric && !Number.isFinite(input.valueAsNumber)))
      throw Error('Wert für ' + label + ' prüfen');
    const v = type === 'checkbox' ? input.checked : numeric ? input.valueAsNumber : input.value;
    try {
      await fn(v, input);
    } catch (e) {
      if (type === 'checkbox') input.checked = !!value;
      else input.value = value;
      throw e;
    }
    value = v;
  });
  input[type === 'range' ? 'oninput' : 'onchange'] = update;
  wrap.append(el('span', label), input);
  return wrap;
}
export const choice = (label, value, choices, fn) => field(label, value, fn, { choices });
export const check = (label, value, fn) => field(label, value, fn, { type: 'checkbox' });
export const range = (label, value, min, max, step, fn) =>
  field(label, value, fn, { type: 'range', min, max, step });
export function dropOn(node, fn) {
  node.ondragover = (e) => {
    e.preventDefault();
    node.classList.add('drag');
  };
  node.ondragleave = () => node.classList.remove('drag');
  node.ondrop = act(async (e) => {
    e.preventDefault();
    node.classList.remove('drag');
    const f = e.dataTransfer.files[0];
    if (f) await fn(await window.arv.files.fromDrop(f));
  });
}
export function levelText(level) {
  const db = (v) => (v > 1e-6 ? (20 * Math.log10(v)).toFixed(1) : '−∞');
  return db(level?.peak) + ' / ' + db(level?.rms) + ' dBFS';
}
