// Completing a # or @ word being typed in a text area (docs/media-and-chat.md, C2): nearby
// places, followed channels and people.
import { element } from './kit.js';

/** The # or @ word that ends at the caret: { sigil, query, start }, or null. */
export function typedWord(value, caret = value.length) {
  const before = value.slice(0, caret);
  const match = /(^|[\s(])([#@])([A-Za-z0-9-]*)$/.exec(before);
  return match ? { sigil: match[2], query: match[3], start: before.length - match[3].length - 1 } : null;
}

/** complete('channel' or 'person', query) resolves [{ text, label }], or is null for no completion. */
export function createWordSuggestions(text, { id, complete = null }) {
  const list = element('ul', null, { className: 'channel-suggestions', id, hidden: '', 'aria-label': 'Suggestions' });
  let latest = 0;
  function hide() { list.hidden = true; list.replaceChildren(); }
  function insert(word, value) {
    const end = text.selectionStart ?? text.value.length;
    text.value = `${text.value.slice(0, word.start)}${value} ${text.value.slice(end)}`;
    const caret = word.start + value.length + 1;
    hide(); text.focus(); text.setSelectionRange(caret, caret);
  }
  function suggestion(word, { text: value, label }) {
    const li = element('li', null);
    const button = element('button', label, { type: 'button', className: 'channel-suggestion' });
    button.onclick = () => insert(word, value);
    button.onkeydown = event => {
      const buttons = [...list.querySelectorAll('button')], index = buttons.indexOf(button);
      if (event.key === 'ArrowDown') { event.preventDefault(); buttons[Math.min(index + 1, buttons.length - 1)].focus(); }
      if (event.key === 'ArrowUp') { event.preventDefault(); (index ? buttons[index - 1] : text).focus(); }
      if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); hide(); text.focus(); }
    };
    li.append(button);
    return li;
  }
  async function show() {
    const word = complete ? typedWord(text.value, text.selectionStart ?? text.value.length) : null, token = ++latest;
    if (!word) return hide();
    const found = await complete(word.sigil === '#' ? 'channel' : 'person', word.query).catch(() => []);
    if (token !== latest) return;
    if (!found.length) return hide();
    list.replaceChildren(...found.slice(0, 6).map(value => suggestion(word, value)));
    list.hidden = false;
  }
  text.addEventListener('input', () => void show());
  text.addEventListener('keydown', event => {
    if (list.hidden) return;
    if (event.key === 'ArrowDown') { event.preventDefault(); list.querySelector('button')?.focus(); }
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); hide(); }
  });
  return { element: list, hide };
}
