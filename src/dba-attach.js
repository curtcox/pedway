// Where Fragment Kit's devicebasedauth.org frame goes: an iframe in a dialog of its own, shown
// only when the frame asks (docs/services-plan.md, D2). This is the kit's own attachment with
// two fixes that came after the 0.6.0 Pedway vendors (kit commits 0d4b931 and 96ea67c):
// the iframe sends its origin as referrer, because Firefox 157 masks a no-referrer frame's
// ancestor origin to "null" and the frame refuses that; and a close the frame asked for
// (hide) is not taken for the person declining, which Firefox reported before `connected`.
// Remove it once the vendored kit has both.
import { createDialog, element, ServiceError, FRAME_VERSION } from './kit.js';

export function frameAttachment({ frameUrl, document = globalThis.document, timeout = 15000 }) {
  const origin = new URL(frameUrl).origin;
  return () => new Promise((resolve, reject) => {
    const handlers = {};
    let dialog = createDialog('devicebasedauth.org', { document, id: 'fk-dba-frame',
      onClose: () => { if (handlers.hiding) handlers.hiding = false; else handlers.onClose?.(); } });
    const note = element('p', 'Approvals, keys and credentials stay on devicebasedauth.org. Pedway Tools only receives the services’ answers.', { className: 'fk-connect-note' }, document);
    const iframe = element('iframe', null, { title: 'devicebasedauth.org', src: frameUrl, referrerpolicy: 'origin', className: 'fk-dba-frame' }, document);
    iframe.style.height = '0px';
    dialog.body.append(note, iframe);
    const timer = setTimeout(() => { remove(); reject(new ServiceError('unavailable', 'devicebasedauth.org did not load. Check your connection and try again.', { service: 'dba' })); }, timeout);
    function remove() { clearTimeout(timer); dialog?.destroy(); dialog = null; }
    iframe.addEventListener('load', () => {
      clearTimeout(timer);
      const channel = new MessageChannel();
      iframe.contentWindow.postMessage({ dba: 'frame', v: FRAME_VERSION }, origin, [channel.port2]);
      resolve({ port: channel.port1, handlers,
        show(height) { iframe.style.display = 'block'; iframe.style.width = '100%'; iframe.style.height = `${Math.max(160, Math.min(900, Number(height) || 0))}px`; dialog?.open(); },
        hide() { if (dialog?.dialog.open) { handlers.hiding = true; dialog.dialog.close(); } },
        remove });
    }, { once: true });
  });
}
