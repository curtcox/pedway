// Reading public channel topics from SubEtha (docs/media-and-chat.md, C3). Public topics
// need no account and no credential, so these are plain fetches from the page; posting
// goes through Fragment Kit's services and the devicebasedauth.org frame (src/services.js).
import { SUBETHA_ORIGIN } from './channels.js';

const MESSAGE_ID = /^[0-9A-HJKMNP-TV-Za-hjkmnp-tv-z]{26}$/;
const request = { credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store' };

/** Splits NDJSON text into envelopes, skipping lines that are not JSON objects. */
export function parseLines(text) {
  const envelopes = [];
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    try { const value = JSON.parse(line); if (value && typeof value === 'object' && !Array.isArray(value)) envelopes.push(value); } catch { /* skip */ }
  }
  return envelopes;
}

/** The since= value that resumes after the newest id seen, or replays what SubEtha keeps. */
export const sinceOf = lastId => (lastId && MESSAGE_ID.test(lastId) ? lastId : 'all');

/**
 * What SubEtha keeps of one topic. status: 'ok', 'missing' (nobody has posted there yet),
 * 'private' (its owner has not made it public), or 'error' (with message).
 */
export async function pollTopic(topic, { since = null, fetch = globalThis.fetch, signal } = {}) {
  let response;
  try {
    response = await fetch(`${SUBETHA_ORIGIN}/${topic}/json?poll=1&since=${encodeURIComponent(sinceOf(since))}`, { ...request, signal });
  } catch (error) {
    if (error?.name === 'AbortError') throw error;
    return { topic, status: 'error', message: 'Could not reach SubEtha.', envelopes: [] };
  }
  if (response.status === 404) return { topic, status: 'missing', envelopes: [] };
  if (response.status === 401 || response.status === 403) return { topic, status: 'private', envelopes: [] };
  if (!response.ok) return { topic, status: 'error', message: `SubEtha answered ${response.status}.`, envelopes: [] };
  return { topic, status: 'ok', envelopes: parseLines(await response.text()) };
}

/**
 * Keeps one NDJSON stream open for topics that exist and are public, calling onEnvelope
 * for each message, and reconnects (resuming after the newest id seen) until signal
 * aborts. lastId is the newest id already shown, across these topics.
 */
export async function streamTopics(topics, { lastId = null, onEnvelope, onState = () => {}, fetch = globalThis.fetch, signal, retryMs = [2e3, 5e3, 15e3, 60e3], wait = ms => new Promise(resolve => setTimeout(resolve, ms)) }) {
  let newest = lastId, failures = 0;
  while (!signal?.aborted && topics.length) {
    try {
      // ULIDs sort by time, so resuming after the newest id seen in any topic loses
      // nothing that arrives later; anything repeated is dropped by id where it is shown.
      const since = newest ? `?since=${newest}` : '';
      const response = await fetch(`${SUBETHA_ORIGIN}/${topics.join(',')}/json${since}`, { ...request, signal });
      if (!response.ok || !response.body) throw new Error(`SubEtha answered ${response.status}.`);
      onState('live');
      failures = 0;
      const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
      let buffer = '';
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += value;
        let end;
        while ((end = buffer.indexOf('\n')) >= 0) {
          for (const envelope of parseLines(buffer.slice(0, end))) {
            if (envelope.event && envelope.event !== 'message') continue;
            if (MESSAGE_ID.test(envelope.id ?? '') && (!newest || envelope.id > newest)) newest = envelope.id;
            onEnvelope(envelope);
          }
          buffer = buffer.slice(end + 1);
        }
      }
    } catch (error) {
      if (signal?.aborted || error?.name === 'AbortError') break;
    }
    if (signal?.aborted) break;
    onState('waiting');
    await wait(retryMs[Math.min(failures++, retryMs.length - 1)]);
  }
  onState('closed');
}
