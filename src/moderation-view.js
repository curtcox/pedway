// Viewer-side moderation (docs/media-and-chat.md, C5): hide media kinds across channels
// and maps, unmute handles, clear hidden posts and map items, and export or import lists
// as a file. Imported lists are always reviewed before merging or replacing.
import { createDialog, element, download } from './kit.js';
import { MEDIA_KINDS } from './doc.js';
import { personLink } from './mentions.js';
import { getMutes, setMutes, getHidden, setHidden, getHiddenItems, setHiddenItems, getHiddenKinds, setHiddenKinds } from './viewer-settings.js';
import { exportModeration, parseModeration, mergeModeration, moderationSummary, MAX_MODERATION_BYTES } from './moderation.js';
import { counted } from './text.js';

const KIND_PLURALS = { photo: 'Photos', audio: 'Sound', video: 'Video', text: 'Notes', link: 'Links' };

/**
 * onChange() refreshes the map, Media panel, channels and unread counts whenever any
 * moderation setting changes. selfContained: true hides channel-only controls (mutes, hidden posts).
 */
export function createModerationView({ onChange = () => {}, selfContained = false } = {}) {
  const ui = createDialog('Moderation', { id: 'moderation-dialog' });
  ui.body.classList.add('moderation-body');
  const status = element('p', '', { id: 'moderation-status', className: 'channel-state', role: 'status' });

  // 1. Hide media kinds (applies to both channel posts and map media, viewer-side only).
  const kindsFieldset = element('fieldset', null, { className: 'media-filter-group', id: 'moderation-kinds' });
  kindsFieldset.append(element('legend', 'Hide media kinds on this device'));
  const kindsHint = element('p', 'Hidden kinds are left out of the map, the Media list and channels. Shared links are not changed.', { className: 'media-hint' });
  const kindsChecks = element('div', null, { className: 'media-filter-checks' });
  const kindBoxes = new Map();
  for (const kind of MEDIA_KINDS) {
    const id = `moderation-hide-${kind}`;
    const input = element('input', null, { type: 'checkbox', id, value: kind });
    const wrap = element('label', null, { className: 'media-filter-option', for: id });
    wrap.append(input, element('span', KIND_PLURALS[kind]));
    input.onchange = () => {
      const next = MEDIA_KINDS.filter(value => kindBoxes.get(value).checked);
      setHiddenKinds(next);
      onChange();
      status.textContent = next.length ? `Hiding ${next.map(value => KIND_PLURALS[value].toLowerCase()).join(', ')} on this device.` : 'Showing all media kinds.';
    };
    kindBoxes.set(kind, input);
    kindsChecks.append(wrap);
  }
  kindsFieldset.append(kindsChecks, kindsHint);

  // 2. Muted people (channels).
  const muteSection = element('section', null, { id: 'moderation-mutes-section', 'aria-labelledby': 'moderation-mutes-heading' });
  const muteHeading = element('h3', 'Muted people', { id: 'moderation-mutes-heading' });
  const muteList = element('ul', null, { className: 'channel-handles', id: 'moderation-mutes' });
  const muteNone = element('p', 'No muted handles.', { className: 'media-hint', id: 'moderation-mutes-none' });
  muteSection.append(muteHeading, muteList, muteNone);
  muteSection.hidden = selfContained;

  // 3. Hidden posts and map items.
  const hiddenSection = element('section', null, { id: 'moderation-hidden-section', 'aria-labelledby': 'moderation-hidden-heading' });
  const hiddenHeading = element('h3', 'Hidden posts and items', { id: 'moderation-hidden-heading' });
  const hiddenPostsRow = element('p', '', { id: 'moderation-hidden-posts' });
  const clearPosts = element('button', 'Show hidden posts again', { type: 'button', id: 'moderation-clear-posts' });
  clearPosts.onclick = () => { setHidden([]); render(); onChange(); status.textContent = 'Hidden channel posts are shown again.'; };
  const hiddenItemsRow = element('p', '', { id: 'moderation-hidden-items' });
  const clearItems = element('button', 'Show hidden map items again', { type: 'button', id: 'moderation-clear-items' });
  clearItems.onclick = () => { setHiddenItems([]); render(); onChange(); status.textContent = 'Hidden map items are shown again.'; };
  hiddenSection.append(hiddenHeading, ...(selfContained ? [] : [hiddenPostsRow, clearPosts]), hiddenItemsRow, clearItems);

  // 4. Export & import moderation lists (manual confirmation, never applied automatically).
  const transferSection = element('section', null, { id: 'moderation-transfer', 'aria-labelledby': 'moderation-transfer-heading' });
  const transferHeading = element('h3', 'Export and import lists', { id: 'moderation-transfer-heading' });
  const transferHint = element('p', 'Save your mutes, hidden posts, hidden items and hidden kinds as a file to share or back up. Importing asks before changing anything.', { className: 'media-hint' });
  const transferActions = element('div', null, { className: 'moderation-actions' });
  const exportBtn = element('button', 'Export lists (.json)', { type: 'button', id: 'moderation-export' });
  const importBtn = element('button', 'Import lists…', { type: 'button', id: 'moderation-import' });
  const fileInput = element('input', null, { type: 'file', id: 'moderation-import-input', accept: '.json,application/json', hidden: '', 'aria-label': 'Import a moderation list file' });
  transferActions.append(exportBtn, importBtn, fileInput);

  // Import confirmation box (shown only after picking a valid file).
  const pendingBox = element('div', null, { className: 'moderation-import-box', id: 'moderation-import-box', hidden: '' });
  const pendingText = element('p', '', { id: 'moderation-import-summary' });
  const mergeBtn = element('button', 'Merge with mine', { type: 'button', id: 'moderation-import-merge' });
  const replaceBtn = element('button', 'Replace mine', { type: 'button', id: 'moderation-import-replace' });
  const cancelImportBtn = element('button', 'Cancel', { type: 'button', id: 'moderation-import-cancel' });
  const pendingActions = element('div', null, { className: 'moderation-actions' });
  pendingActions.append(mergeBtn, replaceBtn, cancelImportBtn);
  pendingBox.append(pendingText, pendingActions);
  transferSection.append(transferHeading, transferHint, transferActions, pendingBox);

  let incoming = null;
  function clearPending() { incoming = null; pendingBox.hidden = true; pendingText.textContent = ''; }
  function currentLists() { return { mutes: getMutes(), hidden: getHidden(), hiddenItems: getHiddenItems(), hiddenKinds: getHiddenKinds() }; }
  function applyLists(lists, label) {
    setMutes(lists.mutes);
    setHidden(lists.hidden);
    setHiddenItems(lists.hiddenItems);
    setHiddenKinds(lists.hiddenKinds);
    clearPending();
    render();
    onChange();
    status.textContent = label;
  }

  exportBtn.onclick = () => {
    const data = exportModeration(currentLists());
    download(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }), 'pedway-moderation.json');
    status.textContent = `Exported ${moderationSummary(data)}.`;
  };
  importBtn.onclick = () => fileInput.click();
  fileInput.onchange = async () => {
    const file = fileInput.files?.[0];
    fileInput.value = '';
    if (!file) return;
    if (file.size > MAX_MODERATION_BYTES) { status.textContent = 'This file is too large to be a moderation list.'; return; }
    try {
      incoming = parseModeration(await file.text());
      pendingText.textContent = `${file.name} holds ${moderationSummary(incoming)}. Merge it with your lists, or replace yours?`;
      pendingBox.hidden = false;
      status.textContent = '';
      mergeBtn.focus();
    } catch (error) {
      clearPending();
      status.textContent = error.message;
    }
  };
  mergeBtn.onclick = () => {
    if (!incoming) return;
    const next = mergeModeration(currentLists(), incoming, { mode: 'merge' });
    applyLists(next, `Merged lists: now ${moderationSummary(next)}.`);
  };
  replaceBtn.onclick = () => {
    if (!incoming) return;
    const next = mergeModeration(currentLists(), incoming, { mode: 'replace' });
    applyLists(next, `Replaced lists: now ${moderationSummary(next)}.`);
  };
  cancelImportBtn.onclick = () => { clearPending(); status.textContent = 'Import cancelled.'; importBtn.focus(); };

  ui.body.append(kindsFieldset, muteSection, hiddenSection, transferSection, status);

  function render() {
    const hiddenKinds = getHiddenKinds();
    for (const [kind, input] of kindBoxes) input.checked = hiddenKinds.includes(kind);

    if (!selfContained) {
      const mutes = getMutes();
      muteNone.hidden = mutes.length > 0;
      muteList.replaceChildren(...mutes.map(handle => {
        const li = element('li', null);
        const unmute = element('button', 'Unmute', { type: 'button', 'aria-label': `Unmute @${handle}` });
        unmute.onclick = () => {
          setMutes(getMutes().filter(value => value !== handle));
          render();
          onChange();
          status.textContent = `@${handle} is no longer muted.`;
        };
        li.append(personLink(handle), unmute);
        return li;
      }));
      const postsCount = getHidden().length;
      hiddenPostsRow.textContent = postsCount ? `${counted(postsCount, 'hidden channel post')}.` : 'No hidden channel posts.';
      clearPosts.hidden = postsCount === 0;
    }

    const itemsCount = getHiddenItems().length;
    hiddenItemsRow.textContent = itemsCount ? `${counted(itemsCount, 'hidden map media item')}.` : 'No hidden map media items.';
    clearItems.hidden = itemsCount === 0;
  }

  return {
    open() { clearPending(); status.textContent = ''; render(); ui.open(); },
    close() { ui.dialog.close(); },
    get isOpen() { return ui.dialog.open; },
    refresh() { if (ui.dialog.open) render(); },
  };
}
