// The devicebasedauth.org frame (protocol v1): an iframe that holds this app's device
// credential and signs the requests the app asks it to make, so the page never holds a
// token (docs/media-and-chat.md, "How the app reaches the services"). The frame shows
// itself only when the person must act; approving happens in a devicebasedauth.org window.
import { element } from '../vendor/fragment-kit-v0.5.0/src/index.js';

export const FRAME_ORIGIN = 'https://devicebasedauth.org';
export const FRAME_URL = `${FRAME_ORIGIN}/frame/v1/`;
// Fixed text per code, for the person (the frame's own messages are fixed text too).
const MESSAGES = {
  consent_declined: 'You declined at devicebasedauth.org.',
  enrollment_expired: 'devicebasedauth.org waited 15 minutes for an answer. Try again.',
  not_connected: 'Connect first.',
  revoked: 'This browser’s device was removed at devicebasedauth.org. Connect again.',
  gate_denied: 'A rule you set at devicebasedauth.org refused this.',
  gate_timeout: 'A rule you set at devicebasedauth.org did not answer in time.',
  storage_unavailable: 'This browser cannot keep the device key (a private window?).',
  network_error: 'Could not reach the service. Check the connection.',
  aborted: 'Stopped.',
};
export const frameMessage = code => MESSAGES[code] ?? `devicebasedauth.org could not do that (${code}).`;

let sequence = 0;
/**
 * container: where the iframe goes (it is hidden until the frame asks to be seen).
 * Created lazily: nothing contacts devicebasedauth.org until the first call.
 */
export function createDbaFrame({ container = document.body, url = FRAME_URL } = {}) {
  let port = null, iframe = null;
  const waiting = new Map();      // request id → { resolve, reject, head, chunks }
  const pending = new Map();      // message type → resolvers waiting for it (ready, status, connected)

  function settle(type, value, error) {
    const list = pending.get(type) ?? [];
    pending.delete(type);
    for (const { resolve, reject } of list) error ? reject(error) : resolve(value);
  }
  function onMessage({ data: message }) {
    if (!message || typeof message !== 'object') return;
    switch (message.type) {
      case 'show': iframe.hidden = false; iframe.style.height = `${Math.max(120, Number(message.height) || 0)}px`; return;
      case 'hide': iframe.hidden = true; return;
      case 'ready': case 'status': case 'connected': return settle(message.type, message);
      case 'head': { const entry = waiting.get(message.id); if (entry) entry.head = message; return; }
      case 'chunk': { const entry = waiting.get(message.id); if (entry) entry.chunks.push(message.bytes); return; }
      case 'end': {
        const entry = waiting.get(message.id);
        if (!entry) return;
        waiting.delete(message.id);
        const bytes = new Blob(entry.chunks);
        return entry.resolve({ status: entry.head?.status ?? 0, ok: (entry.head?.status ?? 0) >= 200 && (entry.head?.status ?? 0) < 300,
          headers: entry.head?.headers ?? {}, text: () => bytes.text(), json: async () => JSON.parse(await bytes.text()) });
      }
      case 'error': {
        const error = Object.assign(new Error(frameMessage(message.code)), { code: message.code });
        if (message.id && waiting.has(message.id)) { waiting.get(message.id).reject(error); waiting.delete(message.id); return; }
        // An error without an id answers connect (or anything else that was waiting).
        for (const type of [...pending.keys()]) settle(type, null, error);
        return;
      }
    }
  }
  function open() {
    if (port) return port;
    iframe = element('iframe', null, { src: url, title: 'devicebasedauth.org', className: 'dba-frame', hidden: '' });
    container.append(iframe);
    port = new Promise((resolve, reject) => {
      iframe.addEventListener('load', () => {
        const channel = new MessageChannel();
        channel.port1.onmessage = onMessage;
        iframe.contentWindow.postMessage({ dba: 'frame', v: 1 }, FRAME_ORIGIN, [channel.port2]);
        resolve(channel.port1);
      }, { once: true });
      iframe.addEventListener('error', () => reject(new Error('Could not load devicebasedauth.org.')), { once: true });
    });
    return port;
  }
  const expect = type => new Promise((resolve, reject) => pending.set(type, [...(pending.get(type) ?? []), { resolve, reject }]));
  async function ask(message, answer) {
    const result = expect(answer);
    (await open()).postMessage(message);
    return result;
  }

  return {
    get started() { return Boolean(port); },
    /** { state: 'none' | 'pending' | 'active' | 'gate_pending' | 'revoked', audiences, grants, expires_at, shared_origin }. */
    status: () => ask({ type: 'status' }, 'status'),
    /** Must follow a click. Resolves { audiences, grants, expires_at } once approved. */
    connect: (grants, label) => ask({ type: 'connect', label, grants }, 'connected'),
    /** Like fetch, through the frame: { status, ok, headers, text(), json() }. */
    async fetch(target, { method = 'GET', headers = {}, body } = {}) {
      const id = `r${++sequence}`;
      const result = new Promise((resolve, reject) => waiting.set(id, { resolve, reject, head: null, chunks: [] }));
      (await open()).postMessage({ type: 'request', id, method, url: target, headers, ...(body === undefined ? {} : { body }) });
      return result;
    },
    async disconnect() { if (port) (await port).postMessage({ type: 'disconnect' }); },
  };
}
