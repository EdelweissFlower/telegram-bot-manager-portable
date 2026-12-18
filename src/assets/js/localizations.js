// Portable edition: discover configured localizations through read-only Bot API calls.
import { LANGUAGE_CODES } from './data.js';
import { $, el, describeError } from './ui.js';
import * as storage from './storage.js';

const cacheKey = (key) => `localizations.v1.${key}`;
function cachedCodes(key) {
  try {
    const cached = JSON.parse(storage.get(cacheKey(key)));
    if (cached?.version !== 1 || !Array.isArray(cached.codes)
      || cached.codes.some((code) => !LANGUAGE_CODES.some(([known]) => known === code))) return null;
    return cached.codes;
  } catch { return null; }
}

function persist(context) {
  // Only complete discoveries establish a cache. Later saves/deletes update it.
  if (context.hasCache) storage.set(cacheKey(context.key), JSON.stringify({ version: 1, codes: [...context.codes].sort() }));
}

const label = (code) => `${code} — ${LANGUAGE_CODES.find(([c]) => c === code)?.[1] ?? code}`;
export function hasLocalization(kind, results) {
  return kind === 'commands' ? results[0].length > 0
    : results.some((value) => Object.values(value).some((text) => typeof text === 'string' && text.length > 0));
}

export function initLocalizations(app) {
  const widgets = new Map();
  const contexts = new Map();
  let session = '';
  const identity = () => `${app.api?.baseUrl}|${app.me?.id}`;
  const targetKey = (kind, params) => JSON.stringify([identity(), kind, params.scope ?? { type: 'default' }]);

  for (const [kind, id] of [['profile', 'profile-lang'], ['commands', 'cmd-lang']]) {
    const select = $(`#${id}`);
    const add = el('button', { type: 'button', class: 'btn btn-ghost btn-sm', id: `${id}-add`, 'aria-expanded': 'false', 'aria-controls': `${id}-picker` }, 'Добавить');
    const choices = el('select', { id: `${id}-available`, 'aria-label': 'Язык новой локализации' });
    const accept = el('button', { type: 'button', class: 'btn btn-secondary btn-sm' }, 'Выбрать');
    const cancel = el('button', { type: 'button', class: 'btn btn-ghost btn-sm' }, 'Отмена');
    const picker = el('div', { id: `${id}-picker`, class: 'localization-picker', hidden: true }, choices, accept, cancel);
    const status = el('span', { class: 'hint localization-status', role: 'status', 'aria-live': 'polite' });
    const refresh = el('button', { type: 'button', class: 'btn btn-ghost btn-sm', id: `${id}-refresh` }, 'Обновить языки');
    const parent = select.parentElement;
    const container = el('div', { class: 'localization-control' }, select, add, picker, status, refresh);
    parent.append(container);
    const widget = { kind, select, choices, add, picker, status, refresh, context: null, draft: '' };
    widgets.set(kind, widget);
    render(widget);
    const close = () => { picker.hidden = true; add.setAttribute('aria-expanded', 'false'); };
    add.addEventListener('click', () => {
      choices.replaceChildren(...LANGUAGE_CODES.filter(([code]) => !widget.context?.codes.has(code)).map(([code]) => el('option', { value: code }, label(code))));
      if (!choices.options.length) return;
      picker.hidden = false;
      add.setAttribute('aria-expanded', 'true');
      choices.focus();
    });
    cancel.addEventListener('click', () => { close(); add.focus(); });
    picker.addEventListener('keydown', (event) => { if (event.key === 'Escape') { close(); add.focus(); } });
    accept.addEventListener('click', () => {
      widget.draft = choices.value;
      render(widget, choices.value);
      close();
      select.dispatchEvent(new Event('change', { bubbles: true }));
      select.focus();
    });
    select.addEventListener('change', () => {
      if (widget.draft && select.value !== widget.draft) { widget.draft = ''; render(widget); }
    });
    refresh.addEventListener('click', () => {
      const context = widget.context;
      if (context) { context.edited.clear(); void scan(widget, context); }
    });
  }

  function render(widget, selected = widget.select.value) {
    const codes = [...(widget.context?.codes ?? [])].sort();
    if (widget.draft && !codes.includes(widget.draft)) codes.push(widget.draft);
    widget.select.replaceChildren(el('option', { value: '' }, 'Все языки (по умолчанию)'), ...codes.map((code) => el('option', { value: code }, label(code) + (code === widget.draft && !widget.context?.codes.has(code) ? ' (новая)' : ''))));
    widget.select.value = codes.includes(selected) ? selected : '';
    if (selected && widget.select.value !== selected) queueMicrotask(() => {
      if (widget.select.value === '') widget.select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    widget.add.disabled = LANGUAGE_CODES.every(([code]) => widget.context?.codes.has(code));
  }

  async function scan(widget, context) {
    if (context.running) return;
    context.running = true;
    context.complete = false;
    widget.refresh.disabled = true;
    const api = app.api;
    let checked = 0;
    try {
      // Sequential requests limit pressure on the API. Never interpret errors as missing languages.
      for (const [code] of LANGUAGE_CODES) {
        if (widget.context !== context || identity() !== context.identity) return;
        widget.status.textContent = `Проверка языков: ${checked}/${LANGUAGE_CODES.length}`;
        const params = { ...context.params, language_code: code };
        const results = [];
        for (const method of context.kind === 'commands' ? ['getMyCommands'] : ['getMyName', 'getMyShortDescription', 'getMyDescription']) {
          results.push(await api.call(method, params));
        }
        if (widget.context !== context || identity() !== context.identity) return;
        // A save/delete made while scanning wins over an older read.
        if (!context.edited.has(code)) {
          if (hasLocalization(context.kind, results)) context.codes.add(code);
          else context.codes.delete(code);
        }
        checked++;
        render(widget);
      }
      context.complete = true;
      context.hasCache = true;
      persist(context);
      widget.status.textContent = `Найдено локализаций: ${context.codes.size}`;
    } catch (error) {
      // An unsuccessful manual refresh does not discard a previous successful scan.
      context.complete = context.hasCache;
      if (widget.context === context) widget.status.textContent = `Проверка языков не завершена. ${describeError(error)}`;
    } finally {
      context.running = false;
      if (widget.context === context) widget.refresh.disabled = false;
    }
  }

  app.localizations = {
    refresh(kind, params) {
      if (session !== identity()) { session = identity(); contexts.clear(); }
      const widget = widgets.get(kind);
      const key = targetKey(kind, params);
      let context = contexts.get(key);
      if (!context) {
        const saved = cachedCodes(key);
        context = { key, kind, params: { scope: params.scope }, identity: identity(), codes: new Set(saved ?? []), edited: new Set(), revisions: new Map(), complete: saved !== null, hasCache: saved !== null, running: false };
        contexts.set(key, context);
      }
      if (widget.context !== context) {
        widget.context = context;
        widget.refresh.disabled = context.running;
        widget.draft = '';
        render(widget);
        widget.picker.hidden = true;
        widget.add.setAttribute('aria-expanded', 'false');
      }
      if (!context.complete) void scan(widget, context);
      else widget.status.textContent = `Найдено локализаций: ${context.codes.size}`;
    },
  };
  app.on('log', () => {
    const entry = app.log[0];
    if (!entry?.ok) return;
    const command = ['setMyCommands', 'deleteMyCommands'].includes(entry.method);
    const profile = ['setMyName', 'setMyShortDescription', 'setMyDescription'].includes(entry.method);
    const code = entry.params.language_code;
    if ((!command && !profile) || !code) return;
    const kind = command ? 'commands' : 'profile';
    const widget = widgets.get(kind);
    const context = contexts.get(targetKey(kind, entry.params));
    if (!context) return;
    context.edited.add(code);
    if (command) {
      if (entry.method === 'setMyCommands' && entry.params.commands.length) context.codes.add(code);
      else context.codes.delete(code);
      persist(context);
    } else {
      // Read all three fields again: clearing one doesn't necessarily remove the localization.
      const revision = (context.revisions.get(code) ?? 0) + 1;
      context.revisions.set(code, revision);
      const api = app.api;
      void (async () => {
        try {
          const results = [];
          for (const method of ['getMyName', 'getMyShortDescription', 'getMyDescription']) results.push(await api.call(method, { language_code: code }));
          if (context.revisions.get(code) !== revision || identity() !== context.identity) return;
          if (hasLocalization('profile', results)) context.codes.add(code);
          else context.codes.delete(code);
          persist(context);
          if (widget.context === context) {
            widget.draft = '';
            render(widget);
            if (context.complete) widget.status.textContent = `Найдено локализаций: ${context.codes.size}`;
          }
        } catch (error) {
          if (widget.context === context) widget.status.textContent = `Не удалось проверить сохранённый язык. ${describeError(error)}`;
        }
      })();
    }
    if (widget.context === context) {
      if (command) widget.draft = '';
      render(widget);
      if (context.complete) widget.status.textContent = `Найдено локализаций: ${context.codes.size}`;
    }
  });
}
