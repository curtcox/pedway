// @people and #channels in text (docs/media-and-chat.md, C2): rendered as links that open
// the person or the channel in this page, and that work as shared links anywhere else.
// The app sets the handlers; without them (the self-contained build) text stays as it is.
import { element } from '../vendor/fragment-kit-v0.5.0/src/index.js';
import { parseMentions, shareFragment, channelLabel } from './channels.js';
import { renderMarkdown } from './markdown.js';

let handlers = null;
/**
 * person(handle) and channel(channel) open them; name(channel) resolves a place channel's
 * name (a promise of a string or null); base() is the page's address without its fragment.
 */
export function setMentionHandlers(value) { handlers = value; }
export const mentionsOn = () => Boolean(handlers);

const base = () => handlers?.base?.() ?? `${location.origin}${location.pathname}`;
const opensHere = event => event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey;

/** A link to a person: '@alice'. */
export function personLink(handle, text = `@${handle}`) {
  const link = element('a', text, { className: 'mention mention-person', href: `${base()}${shareFragment({ people: [handle] })}`, title: `@${handle} on SubEtha` });
  link.onclick = event => { if (handlers && opensHere(event)) { event.preventDefault(); handlers.person(handle); } };
  return link;
}

/** A link to a channel: '#lost-and-found', or '#Macy’s' once the place's name is known. */
export function channelLink(channel, { text = null, name = null } = {}) {
  const link = element('a', text ?? channelLabel(channel, name), { className: 'mention mention-channel', href: `${base()}${shareFragment({ channels: [{ channel, name }] })}` });
  link.onclick = event => { if (handlers && opensHere(event)) { event.preventDefault(); handlers.channel(channel); } };
  if (!name && !channel.startsWith('t-') && handlers?.name) {
    void handlers.name(channel).then(found => {
      if (!found) return;
      link.textContent = channelLabel(channel, found);
      link.href = `${base()}${shareFragment({ channels: [{ channel, name: found }] })}`;
    }).catch(() => {});
  }
  return link;
}

/** Turns mentions in a rendered fragment's text into links, leaving links and code alone. */
export function linkMentions(fragment) {
  if (!handlers) return fragment;
  const walker = document.createTreeWalker(fragment, NodeFilter.SHOW_TEXT, {
    acceptNode: node => node.parentElement?.closest('a, code, pre') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT });
  const nodes = [];
  while (walker.nextNode()) nodes.push(walker.currentNode);
  for (const node of nodes) {
    const parts = parseMentions(node.data);
    if (!parts.some(part => part.handle || part.channel)) continue;
    node.replaceWith(...parts.map(part => part.handle ? personLink(part.handle, part.text)
      : part.channel ? channelLink(part.channel, { text: part.channel.startsWith('t-') ? part.text : `#${part.word}` }) : part.text));
  }
  return fragment;
}

/** Markdown with its mentions linked. */
export const renderRich = text => linkMentions(renderMarkdown(text));

/**
 * A link to copy: a read-only field (so it can be copied by hand too) and Copy. set(href)
 * fills it. id names the field.
 */
export function linkRow({ id, label }) {
  const row = element('div', null, { className: 'share-row' });
  const field = element('input', null, { id, type: 'text', readonly: '', 'aria-label': label, spellcheck: 'false' });
  const copy = element('button', 'Copy link', { type: 'button', id: `${id}-copy`, 'aria-label': `Copy ${label.toLowerCase()}` });
  copy.onclick = async () => {
    let ok = false;
    try { await navigator.clipboard.writeText(field.value); ok = true; } catch { field.select(); try { ok = document.execCommand('copy'); } catch { ok = false; } }
    copy.textContent = ok ? 'Copied' : 'Select and copy it';
    setTimeout(() => { copy.textContent = 'Copy link'; }, 3000);
  };
  field.onfocus = () => field.select();
  row.append(field, copy);
  return { row, set(href) { field.value = href; copy.textContent = 'Copy link'; }, get value() { return field.value; } };
}
/** The address of a page that shares these people and channels. */
export const shareHref = shared => `${base()}${shareFragment(shared)}`;
