// Builds the EXIF block a camera writes into a JPEG (APP1), for tests: the time taken,
// its offset, and a GPS position. Used by the unit tests and, as bytes, by the browser tests.

function writer(little) {
  const bytes = [];
  return {
    bytes,
    u16(value) { const b = [value & 0xff, (value >> 8) & 0xff]; bytes.push(...(little ? b : b.reverse())); },
    u32(value) { const b = [value & 0xff, (value >>> 8) & 0xff, (value >>> 16) & 0xff, (value >>> 24) & 0xff]; bytes.push(...(little ? b : b.reverse())); },
    raw(values) { bytes.push(...values); },
  };
}
const asciiBytes = text => [...text].map(c => c.charCodeAt(0)).concat(0);
const dms = value => { const d = Math.floor(value), m = Math.floor((value - d) * 60), s = Math.round(((value - d) * 60 - m) * 60 * 1000); return [[d, 1], [m, 1], [s, 1000]]; };

/** The APP1 segment (FFE1 …) for { time: 'YYYY:MM:DD HH:MM:SS', offset: '+HH:MM', lat, lon }. */
export function exifSegment({ time, offset, lat, lon, little = true } = {}) {
  // Lay out: header, IFD0 (pointers), Exif IFD, GPS IFD, then the values they point at.
  const ifd0 = [], exif = [], gps = [];
  if (time) exif.push([0x9003, 2, asciiBytes(time)]);
  if (offset) exif.push([0x9011, 2, asciiBytes(offset)]);
  if (Number.isFinite(lat)) {
    gps.push([1, 2, asciiBytes(lat < 0 ? 'S' : 'N')], [2, 5, dms(Math.abs(lat))], [3, 2, asciiBytes(lon < 0 ? 'W' : 'E')], [4, 5, dms(Math.abs(lon))]);
  }
  const size = entries => 2 + entries.length * 12 + 4;
  const ifd0Count = (exif.length ? 1 : 0) + (gps.length ? 1 : 0);
  const ifd0At = 8, exifAt = ifd0At + 2 + ifd0Count * 12 + 4, gpsAt = exifAt + (exif.length ? size(exif) : 0);
  let dataAt = gpsAt + (gps.length ? size(gps) : 0);
  if (exif.length) ifd0.push([0x8769, 4, exifAt]);
  if (gps.length) ifd0.push([0x8825, 4, gpsAt]);
  const w = writer(little), data = [];
  w.raw(little ? [0x49, 0x49] : [0x4d, 0x4d]); w.u16(42); w.u32(ifd0At);
  const table = entries => {
    w.u16(entries.length);
    for (const [tag, type, value] of entries) {
      w.u16(tag); w.u16(type);
      if (type === 4) { w.u32(1); w.u32(value); continue; }
      const count = type === 5 ? value.length : value.length;
      w.u32(count);
      const payload = type === 5 ? value.flatMap(([n, d]) => { const v = writer(little); v.u32(n); v.u32(d); return v.bytes; }) : value;
      if (payload.length <= 4) w.raw([...payload, 0, 0, 0, 0].slice(0, 4));
      else { w.u32(dataAt); data.push(...payload); dataAt += payload.length; }
    }
    w.u32(0);
  };
  table(ifd0);
  if (exif.length) table(exif);
  if (gps.length) table(gps);
  const tiff = [...w.bytes, ...data];
  const body = [...asciiBytes('Exif'), 0, ...tiff];
  const length = body.length + 2;
  return Uint8Array.from([0xff, 0xe1, (length >> 8) & 0xff, length & 0xff, ...body]);
}

/** A JPEG with the segment inserted after its start marker. */
export function withExif(jpeg, segment) {
  const out = new Uint8Array(jpeg.length + segment.length);
  out.set(jpeg.subarray(0, 2)); out.set(segment, 2); out.set(jpeg.subarray(2), 2 + segment.length);
  return out;
}
