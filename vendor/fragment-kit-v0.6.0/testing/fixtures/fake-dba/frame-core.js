/**
 * Fake devicebasedauth.org frame, protocol v1, release 1.2 (device-based-auth spec/frame.md).
 * Test fixture only. It enforces the spec's request policy and limits, keeps a
 * fake credential to itself, and forwards signed requests to in-process fake
 * services instead of the network. Approval happens in its own panel, not a popup.
 */
const LIMITS = { message: 1024 * 1024, requests: 16, streams: 4, body: 1024 * 1024, response: 4 * 1024 * 1024, chunk: 64 * 1024 };
const REQUEST_HEADERS = ['accept', 'content-type', 'idempotency-key', 'if-none-match', 'last-event-id', 'x-dry-run'];
const RESPONSE_HEADERS = ['content-type', 'content-length', 'etag', 'retry-after'];
const MONEY = ['x-cost-microdollars', 'x-balance-microdollars'];
// Each site's CORS `Access-Control-Expose-Headers` for DBA callers.
const EXPOSED = { 'cronly.org': ['x-next-before', 'x-next-cursor', ...MONEY], 'subetha.us': [...MONEY, 'x-cost-micros', 'x-message-id', 'x-duplicate', 'retry-after'], 'hashbin.org': MONEY };
// Each site's preflight `Access-Control-Allow-Headers` beyond the frame's own. A header outside it fails the preflight: network_error.
const PREFLIGHT = { 'cronly.org': ['accept', 'content-type', 'idempotency-key'], 'subetha.us': ['accept', 'content-type', 'idempotency-key', 'x-dry-run'], 'hashbin.org': ['accept', 'content-type'] };
const MESSAGES = { unknown_type: 'Unknown message type.', limit_exceeded: 'Limit exceeded.', not_connected: 'Not connected.', forbidden_destination: 'Forbidden destination.', forbidden_header: 'Forbidden header.', forbidden_action: 'Forbidden action.', invalid_manifest: 'Invalid manifest.', consent_declined: 'Consent declined.', network_error: 'Network error.', response_too_large: 'Response too large.', aborted: 'Aborted.' };
export const AUDIENCE_ORIGINS = { 'cronly.org': 'https://cronly.org', 'subetha.us': 'https://subetha.us', 'hashbin.org': 'https://hashbin.org' };
const SHARED = ['github.io', 'gitlab.io', 'codeberg.page', 'bitbucket.io', 'srht.site', 'sharepoint.com', 'googleusercontent.com'];
const shared = hostname => SHARED.some(base => hostname === base || hostname.endsWith('.' + base));
const plainText = (value, max) => typeof value === 'string' && value.trim() && value.length <= max && !/[\p{Cc}\p{Cf}]/u.test(value);
const micro = value => Number.isFinite(value) && value >= 0 && Math.abs(value * 1e6 - Math.round(value * 1e6)) <= 1e-6;
/** The frame forwards the credential's grants: no `audience`, which follows from the action prefixes. */
const credentialGrants = grants => grants.map(({ audience: _a, ...rest }) => structuredClone(rest));

export function validEmbedder(origin) {
  if (typeof origin !== 'string' || origin === 'null') return false;
  try { const url = new URL(origin); return url.origin === origin && (url.protocol === 'https:' || (url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))); } catch { return false; }
}

export function createFakeFrameCore({ embedder, services, panel, randomId = () => crypto.randomUUID() }) {
  let port = null, state = 'none', credential = null, grants = [], expires = null, pendingDecision = null, activeManifest = null;
  const open = new Map(), sent = [];
  const send = message => { sent.push(message); port?.postMessage(message); };
  const fail = (code, id) => send({ type: 'error', ...(id !== undefined ? { id } : {}), code, message: MESSAGES[code] ?? 'Error.' });
  const status = () => send({ type: 'status', state, audiences: grants.map(g => g.audience), grants: credentialGrants(grants), expires_at: expires, shared_origin: shared(new URL(embedder).hostname) });
  const connected = () => { send({ type: 'connected', audiences: grants.map(g => g.audience), grants: credentialGrants(grants), expires_at: expires }); status(); };
  const covers = requested => credential && requested.every(r => grants.some(g => g.audience === r.audience && r.actions.every(a => g.actions.includes(a)) && JSON.stringify(g.resources ?? null) === JSON.stringify(r.resources ?? null)));
  function decide(reason) {
    send({ type: 'show', reason, height: 220 });
    return new Promise(resolve => {
      pendingDecision = value => { pendingDecision = null; send({ type: 'hide' }); panel?.hide(); resolve(value); };
      panel?.show(reason, embedder, pendingDecision);
    });
  }
  async function connect(data) {
    const candidate = data.manifest ?? null;
    if (candidate && (data.grants !== undefined || candidate.dba_app !== 1 || !candidate.origins?.includes(embedder) || !Array.isArray(candidate.grants) || !candidate.grants.length || candidate.grants.length > 3
      || !micro(candidate.budget_usd_per_month) || !plainText(candidate.name, 100) || !plainText(candidate.purpose, 1000) || new TextEncoder().encode(JSON.stringify(candidate)).length > 8192
      || Object.keys(candidate).some(k => !['dba_app', 'name', 'origins', 'purpose', 'grants', 'budget_usd_per_month'].includes(k))
      || candidate.grants.some(g => !AUDIENCE_ORIGINS[g?.aud] || !micro(g.budget_usd_per_month) || Object.keys(g).some(k => !['aud', 'actions', 'resources', 'budget_usd_per_month'].includes(k))))) return fail('invalid_manifest');
    const requested = candidate ? candidate.grants.map(g => ({ audience: g.aud, actions: g.actions, ...(g.resources ? { resources: g.resources } : {}), limits: { spend_usd_per_month: g.budget_usd_per_month } })) : data.grants;
    if (!Array.isArray(requested) || !requested.length || requested.length > 16) return fail('limit_exceeded');
    for (const g of requested) {
      if (!AUDIENCE_ORIGINS[g?.audience] || !Array.isArray(g.actions) || !g.actions.length || g.actions.length > 16) return fail('forbidden_action');
      if (g.actions.some(a => /:session$/.test(a) || a === 'cronly:secrets:write' || !a.startsWith(g.audience.split('.')[0] + ':'))) return fail('forbidden_action');
      if (!Number.isFinite(g.limits?.spend_usd_per_month)) return fail('forbidden_action');
      if (['when', 'where', 'net', 'require'].some(k => k in g)) return fail('forbidden_action');
    }
    if (covers(requested) && JSON.stringify(candidate) === JSON.stringify(activeManifest)) { state = 'active'; return connected(); }
    state = 'pending'; status();
    // Declining: the frame hides its panel (in decide), then reports the error, then the status.
    if (!await decide('consent')) { state = credential ? 'active' : 'none'; fail('consent_declined'); return status(); }
    // The owner may approve fewer sites than requested (tests set `approveOnly`).
    const approved = core.approveOnly ? requested.filter(g => core.approveOnly.includes(g.audience)) : requested;
    activeManifest = structuredClone(candidate); credential = `fake-dba-credential-${randomId()}`; grants = structuredClone(approved); expires = Math.floor(Date.now() / 1000) + 30 * 86400; state = 'active';
    connected();
  }
  async function request(data) {
    const { id } = data;
    if (typeof id !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(id) || open.has(id)) return fail('limit_exceeded', typeof id === 'string' ? id : undefined);
    if (open.size >= LIMITS.requests || (data.stream && [...open.values()].filter(r => r.stream).length >= LIMITS.streams)) return fail('limit_exceeded', id);
    if (!['active', 'gate_pending'].includes(state)) return fail('not_connected', id);
    let url; try { url = new URL(data.url); } catch { return fail('forbidden_destination', id); }
    const audience = Object.entries(AUDIENCE_ORIGINS).find(([, origin]) => origin === url.origin)?.[0];
    if (url.protocol !== 'https:' || url.username || url.password || !audience || !grants.some(g => g.audience === audience)) return fail('forbidden_destination', id);
    if (!['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].includes(data.method)) return fail('forbidden_destination', id);
    const headers = new Headers();
    for (const [name, value] of Object.entries(data.headers ?? {})) { if (!REQUEST_HEADERS.includes(name.toLowerCase())) return fail('forbidden_header', id); headers.set(name, value); }
    const body = data.body instanceof ArrayBuffer ? new Uint8Array(data.body) : data.body;
    const length = typeof body === 'string' ? new TextEncoder().encode(body).length : body instanceof Uint8Array ? body.byteLength : body === undefined ? 0 : Infinity;
    if (length > LIMITS.body || (body !== undefined && data.method === 'GET')) return fail('limit_exceeded', id);
    // The browser's CORS preflight to the site refuses headers it does not allow.
    if ([...headers.keys()].some(name => !PREFLIGHT[audience].includes(name))) return fail('network_error', id);
    headers.set('authorization', `DBA ${credential}`); headers.set('dpop', `fake-dpop-proof-${randomId()}`);
    const controller = new AbortController(); open.set(id, { controller, stream: Boolean(data.stream) });
    try {
      if (!services[audience]) throw new Error('no fake service');
      const response = await services[audience].handle(new Request(url, { method: data.method, headers, body, signal: controller.signal }), { credential, grants });
      const passed = {};
      for (const name of [...RESPONSE_HEADERS, ...EXPOSED[audience]]) { const value = response.headers.get(name); if (value !== null) passed[name] = value; }
      if (!open.has(id)) return;
      if (!data.stream) {
        const bytes = new Uint8Array(await response.arrayBuffer());
        if (bytes.length > LIMITS.response) return fail('response_too_large', id);
        // A buffered body is head, one chunk (possibly empty), end.
        send({ type: 'head', id, status: response.status, headers: passed });
        send({ type: 'chunk', id, bytes });
        return send({ type: 'end', id });
      }
      send({ type: 'head', id, status: response.status, headers: passed });
      const reader = response.body.getReader(); open.get(id).reader = reader;
      while (true) {
        const { value, done } = await reader.read();
        if (done || !open.has(id)) break;
        for (let i = 0; i < value.length; i += LIMITS.chunk) send({ type: 'chunk', id, bytes: value.slice(i, i + LIMITS.chunk) });
      }
      if (open.has(id)) send({ type: 'end', id });
    } catch { if (open.has(id)) fail(controller.signal.aborted ? 'aborted' : 'network_error', id); }
    finally { open.delete(id); }
  }
  function abort(id, notify = true) {
    const entry = open.get(id); if (!entry) return;
    open.delete(id); entry.controller.abort(); entry.reader?.cancel().catch(() => {});
    if (notify) fail('aborted', id);
  }
  function receive(event) {
    const data = event.data;
    let size; try { size = JSON.stringify(data, (k, v) => v instanceof Uint8Array ? v.length : v).length; } catch { size = Infinity; }
    if (size > LIMITS.message) return fail('limit_exceeded');
    switch (data?.type) {
      case 'hello': return send({ type: 'ready', v: 1, release: 'fake-1.2', embedder, storage: 'session' });
      case 'status': return status();
      case 'connect': return void connect(data);
      case 'request': return void request(data);
      case 'abort': return abort(data.id);
      case 'disconnect': for (const id of [...open.keys()]) abort(id); state = 'none'; return status();
      case 'forget': return void (async () => {
        if (!await decide('confirm_forget')) return fail('consent_declined');
        for (const id of [...open.keys()]) abort(id, false); credential = null; activeManifest = null; grants = []; expires = null; state = 'revoked'; status();
      })();
      default: return fail('unknown_type');
    }
  }
  const core = {
    approveOnly: null,
    /** Simulates a per-request gate wait on devicebasedauth.org; other requests continue. */
    gate(waiting) { state = waiting ? 'gate_pending' : 'active'; status(); },
    sent, get manifest() { return structuredClone(activeManifest); }, get state() { return state; }, get credential() { return credential; },
    attach(value) { port = value; port.onmessage = receive; },
    /** Node tests decide without a panel. */
    decide(value) { pendingDecision?.(value); },
    close() { for (const id of [...open.keys()]) abort(id, false); port?.close(); },
  };
  return core;
}
