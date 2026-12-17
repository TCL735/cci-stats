// When was this photo taken? Reads the EXIF data at the start of a JPEG: DateTimeOriginal
// (the camera's local time) plus OffsetTimeOriginal (its UTC offset) when the camera saved
// one, as phones do. Only this is read; the photo itself is re-encoded before upload, which
// drops everything else in the EXIF data, the GPS location included.

const SOI = 0xffd8;
const APP1 = 0xffe1;
const SOS = 0xffda;
const EXIF_IFD_POINTER = 0x8769;
const DATE_TIME = 0x0132;
const DATE_TIME_ORIGINAL = 0x9003;
const OFFSET_TIME_ORIGINAL = 0x9011;
const ASCII = 2;

/** "2026-12-08T23:41:05-08:00", "2026-12-08T23:41:05" without an offset, or null. */
export function photoTakenAt(jpeg: ArrayBuffer): string | null {
  try {
    const tiff = findExif(new DataView(jpeg));
    return tiff ? takenAtFromTiff(tiff) : null;
  } catch {
    return null; // damaged or unusual EXIF data: just no capture time
  }
}

/** The TIFF block inside the JPEG's "Exif" APP1 segment. */
function findExif(view: DataView): DataView | null {
  if (view.byteLength < 4 || view.getUint16(0) !== SOI) return null;
  let offset = 2;
  while (offset + 4 <= view.byteLength) {
    const marker = view.getUint16(offset);
    if ((marker & 0xff00) !== 0xff00 || marker === SOS) return null;
    const length = view.getUint16(offset + 2);
    const start = offset + 4;
    if (
      marker === APP1 &&
      start + 6 <= view.byteLength &&
      ascii(view, start, 4) === "Exif" &&
      view.getUint16(start + 4) === 0
    ) {
      const end = Math.min(offset + 2 + length, view.byteLength);
      return new DataView(view.buffer, view.byteOffset + start + 6, end - start - 6);
    }
    offset += 2 + length;
  }
  return null;
}

function takenAtFromTiff(tiff: DataView): string | null {
  const order = ascii(tiff, 0, 2);
  if (order !== "II" && order !== "MM") return null;
  const little = order === "II";
  const u16 = (at: number) => tiff.getUint16(at, little);
  const u32 = (at: number) => tiff.getUint32(at, little);
  if (u16(2) !== 42) return null;

  /** Tag → [type, count, value-or-offset position] for one IFD. */
  function readIfd(at: number) {
    const tags = new Map<number, { type: number; count: number; valueAt: number }>();
    const count = u16(at);
    for (let i = 0; i < count; i++) {
      const entry = at + 2 + i * 12;
      if (entry + 12 > tiff.byteLength) break;
      tags.set(u16(entry), { type: u16(entry + 2), count: u32(entry + 4), valueAt: entry + 8 });
    }
    return tags;
  }
  function text(tag: { type: number; count: number; valueAt: number } | undefined) {
    if (!tag || tag.type !== ASCII) return null;
    const at = tag.count <= 4 ? tag.valueAt : u32(tag.valueAt);
    if (at + tag.count > tiff.byteLength) return null;
    return ascii(tiff, at, tag.count).replace(/\0.*$/s, "").trim();
  }

  const ifd0 = readIfd(u32(4));
  const pointer = ifd0.get(EXIF_IFD_POINTER);
  const exif = pointer ? readIfd(u32(pointer.valueAt)) : new Map();
  const date = text(exif.get(DATE_TIME_ORIGINAL)) ?? text(ifd0.get(DATE_TIME));
  const match = date && /^(\d{4}):(\d{2}):(\d{2}) (\d{2}):(\d{2}):(\d{2})$/.exec(date);
  if (!match || match[1] === "0000") return null;
  const [, y, mo, d, h, mi, s] = match;
  const offset = text(exif.get(OFFSET_TIME_ORIGINAL));
  const zone = offset && /^[+-]\d{2}:\d{2}$/.test(offset) ? offset : "";
  return `${y}-${mo}-${d}T${h}:${mi}:${s}${zone}`;
}

function ascii(view: DataView, at: number, length: number): string {
  let out = "";
  for (let i = 0; i < length && at + i < view.byteLength; i++) {
    out += String.fromCharCode(view.getUint8(at + i));
  }
  return out;
}
