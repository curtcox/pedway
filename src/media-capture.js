// Turning a chosen photo, sound or video file, or a new recording, into bytes ready to
// add to a map. Photos are re-saved through a canvas, which leaves their camera data
// (EXIF, including position) behind; videos that record a location are refused.
import { MAX_FILE_BYTES, MAX_PHOTO_SIDE, readExif, videoHasLocation, typeOfFile, extensionFor, extensionOf, kindOfType, baseType } from './media-input.js';
import { formatSize } from './media.js';

const tooLarge = (size, limit = MAX_FILE_BYTES) => new Error(`This file is ${formatSize(size)}. Files added here can be at most ${formatSize(limit)}; share a larger one as a link instead.`);

async function decode(file) {
  // createImageBitmap applies the photo's own rotation; an <img> is the fallback (and reads HEIC in Safari).
  try { return await createImageBitmap(file, { imageOrientation: 'from-image' }); } catch { /* fall through */ }
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    return image;
  } catch {
    throw new Error('This browser cannot read that photo. Try a JPEG or PNG.');
  } finally { URL.revokeObjectURL(url); }
}

/**
 * A photo, re-saved as JPEG at most MAX_PHOTO_SIDE px across and under the size limit.
 * Resolves { bytes, type, ext, w, h, exif } where exif is what the original said (time, position).
 */
export async function preparePhoto(file, { maxBytes = MAX_FILE_BYTES } = {}) {
  const exif = readExif(await file.slice(0, 256 * 1024).arrayBuffer());
  const source = await decode(file);
  const width = source.width || source.naturalWidth, height = source.height || source.naturalHeight;
  const scale = Math.min(1, MAX_PHOTO_SIDE / Math.max(width, height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width * scale)); canvas.height = Math.max(1, Math.round(height * scale));
  canvas.getContext('2d').drawImage(source, 0, 0, canvas.width, canvas.height);
  source.close?.();
  let blob = null;
  for (const quality of [0.85, 0.75, 0.6, 0.45]) {
    blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', quality));
    if (!blob) throw new Error('This browser could not re-save the photo.');
    if (blob.size <= maxBytes) break;
  }
  if (blob.size > maxBytes) throw tooLarge(blob.size, maxBytes);
  return { bytes: new Uint8Array(await blob.arrayBuffer()), type: 'image/jpeg', ext: 'jpg', w: canvas.width, h: canvas.height, exif };
}

// Duration and picture size from the browser's own reading of the file.
function measure(blob, kind) {
  return new Promise(resolve => {
    const element = document.createElement(kind === 'video' ? 'video' : 'audio');
    const url = URL.createObjectURL(blob);
    const done = value => { clearTimeout(timer); URL.revokeObjectURL(url); element.removeAttribute('src'); resolve(value); };
    const timer = setTimeout(() => done({}), 5000);
    element.preload = 'metadata';
    element.onloadedmetadata = () => {
      const result = {};
      if (Number.isFinite(element.duration) && element.duration > 0) result.dur = element.duration;
      if (kind === 'video' && element.videoWidth) { result.w = element.videoWidth; result.h = element.videoHeight; }
      done(result);
    };
    element.onerror = () => done({});
    element.src = url;
  });
}

/** A sound or video file as it is: checked for size, type and recorded location. Resolves { bytes, type, ext, kind, dur, w, h }. */
export async function prepareRecordingFile(file, { maxBytes = MAX_FILE_BYTES } = {}) {
  const type = typeOfFile(file.type, file.name), kind = kindOfType(type);
  if (kind !== 'audio' && kind !== 'video') throw new Error('Choose a sound or video file.');
  if (file.size > maxBytes) throw tooLarge(file.size, maxBytes);
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (videoHasLocation(bytes)) throw new Error('This file records where it was made, and this app does not publish that. Record it again here, or remove the location with another app first.');
  return { bytes, type, ext: extensionFor(type) || extensionOf(file.name), kind, ...await measure(file, kind) };
}

// MediaRecorder formats in order of preference: MP4 plays everywhere; WebM where MP4 cannot be recorded.
const FORMATS = {
  audio: ['audio/mp4;codecs=mp4a.40.2', 'audio/mp4', 'audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus'],
  video: ['video/mp4;codecs=avc1.42E01E,mp4a.40.2', 'video/mp4', 'video/webm;codecs=vp8,opus', 'video/webm'],
};
export const BITRATES = Object.freeze({ audio: 48000, video: 600000 });
/** How many seconds fit under the size limit, keeping 5% back for the file's own framing. */
export const maxSeconds = kind => Math.floor(MAX_FILE_BYTES * 8 * 0.95 / (BITRATES.audio + (kind === 'video' ? BITRATES.video : 0)));

/**
 * Records sound or video from this device. start() asks for the microphone (and camera);
 * stop() resolves { bytes, type, ext, kind, dur, w, h }. onProgress gets { seconds, bytes };
 * recording stops by itself before the size limit.
 */
export function createRecorder(kind, { onProgress = () => {}, mediaDevices = globalThis.navigator?.mediaDevices } = {}) {
  let stream = null, recorder = null, chunks = [], size = 0, started = 0, timer = null, finished = null;
  return {
    get stream() { return stream; },
    async start() {
      if (!mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') throw new Error('This browser cannot record here.');
      stream = await mediaDevices.getUserMedia(kind === 'video'
        ? { audio: true, video: { facingMode: 'environment', width: { ideal: 1280 }, height: { ideal: 720 } } } : { audio: true });
      const mimeType = FORMATS[kind].find(type => MediaRecorder.isTypeSupported(type));
      recorder = new MediaRecorder(stream, { ...(mimeType ? { mimeType } : {}), audioBitsPerSecond: BITRATES.audio,
        ...(kind === 'video' ? { videoBitsPerSecond: BITRATES.video } : {}) });
      chunks = []; size = 0;
      finished = new Promise((resolve, reject) => {
        recorder.ondataavailable = event => {
          if (!event.data.size) return;
          chunks.push(event.data); size += event.data.size;
          if (size > MAX_FILE_BYTES * 0.95 && recorder.state === 'recording') recorder.stop();
        };
        recorder.onstop = () => resolve();
        recorder.onerror = event => reject(event.error ?? new Error('Recording failed.'));
      });
      recorder.start(1000);
      started = performance.now();
      timer = setInterval(() => {
        const seconds = (performance.now() - started) / 1000;
        onProgress({ seconds, bytes: size });
        if (seconds >= maxSeconds(kind) && recorder.state === 'recording') recorder.stop();
      }, 250);
    },
    async stop() {
      if (recorder?.state === 'recording') recorder.stop();
      await finished;
      const dur = (performance.now() - started) / 1000;
      const settings = kind === 'video' ? stream.getVideoTracks()[0]?.getSettings() ?? {} : {};
      this.release();
      const type = baseType(recorder.mimeType || chunks[0]?.type) || (kind === 'video' ? 'video/webm' : 'audio/webm');
      const blob = new Blob(chunks, { type });
      if (blob.size > MAX_FILE_BYTES) throw tooLarge(blob.size);
      return { bytes: new Uint8Array(await blob.arrayBuffer()), type, ext: extensionFor(type) || 'webm', kind, dur,
        ...(settings.width ? { w: settings.width, h: settings.height } : {}) };
    },
    release() {
      clearInterval(timer); timer = null;
      for (const track of stream?.getTracks() ?? []) track.stop();
    },
  };
}
