// Removes the location a phone stored in a video, and reads when the video was taken.
//
// MP4 and QuickTime (.mov) files are a tree of "atoms": 4-byte size, 4-character type, then
// the contents. The metadata lives in the `moov` atom (on iPhones, at the end of the file,
// after the video data). Phones store the location in two places:
//   - iPhone: moov/meta, as the key "com.apple.quicktime.location.ISO6709" (plus related
//     keys such as the location's accuracy), with values in moov/meta/ilst;
//   - Android and others: a `©xyz` atom in moov/udta, or an item in moov/udta/meta/ilst.
// Each such value is overwritten with spaces, byte for byte. Nothing changes size, so every
// offset in the file stays valid and the video plays exactly as before. Only `moov` is read
// into memory; the video data itself is never copied.

const MAX_MOOV_BYTES = 64 * 1024 * 1024;
const LOCATION_KEY = /location/i;
const CREATION_DATE_KEY = "com.apple.quicktime.creationdate";
const XYZ = "©xyz"; // ©xyz
/** Seconds from 1904-01-01 (QuickTime's epoch) to 1970-01-01. */
const QUICKTIME_EPOCH_OFFSET = 2_082_844_800;

export interface CleanedVideo {
  /** The video with its location blanked (the original file if there was nothing to do). */
  blob: Blob;
  /** How many location values were blanked. */
  locationsRemoved: number;
  /** When it was taken, from its metadata, like "2026-12-08T23:41:05-08:00"; or null. */
  takenAt: string | null;
}

interface Atom {
  type: string;
  /** Where the atom starts, and where its contents start and end. */
  start: number;
  body: number;
  end: number;
}

/** The atoms directly inside bytes [from, to). */
function atoms(bytes: Uint8Array, from: number, to: number): Atom[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const found: Atom[] = [];
  let at = from;
  while (at + 8 <= to) {
    let size = view.getUint32(at);
    let body = at + 8;
    if (size === 1) {
      if (at + 16 > to) break;
      size = Number(view.getBigUint64(at + 8));
      body = at + 16;
    } else if (size === 0) {
      size = to - at;
    }
    if (size < body - at || at + size > to) break; // damaged: stop rather than guess
    found.push({ type: fourcc(bytes, at + 4), start: at, body, end: at + size });
    at += size;
  }
  return found;
}

function fourcc(bytes: Uint8Array, at: number): string {
  return String.fromCharCode(
    bytes[at] ?? 0,
    bytes[at + 1] ?? 0,
    bytes[at + 2] ?? 0,
    bytes[at + 3] ?? 0,
  );
}

function text(bytes: Uint8Array, from: number, to: number): string {
  return new TextDecoder().decode(bytes.subarray(from, to));
}

/**
 * Blanks every location value inside a `moov` atom's bytes (changed in place) and returns how
 * many it blanked and the creation date it found. Exported for tests.
 */
export function cleanMoov(moov: Uint8Array): { locationsRemoved: number; takenAt: string | null } {
  const view = new DataView(moov.buffer, moov.byteOffset, moov.byteLength);
  let locationsRemoved = 0;
  let creationDate: string | null = null;
  let movieCreated: string | null = null;
  const blank = (from: number, to: number) => {
    if (to > from) {
      moov.fill(0x20, from, to);
      locationsRemoved++;
    }
  };

  function walk(from: number, to: number) {
    for (const atom of atoms(moov, from, to)) {
      switch (atom.type) {
        case "moov":
        case "trak":
        case "udta":
          walk(atom.body, atom.end);
          break;
        case "meta":
          meta(atom);
          break;
        case XYZ: // u16 length, u16 language, then the text
          blank(atom.body + 4, atom.end);
          break;
        case "mvhd": {
          const version = moov[atom.body];
          const seconds =
            version === 1
              ? Number(view.getBigUint64(atom.body + 4))
              : view.getUint32(atom.body + 4);
          if (seconds > QUICKTIME_EPOCH_OFFSET) {
            const date = new Date((seconds - QUICKTIME_EPOCH_OFFSET) * 1000);
            movieCreated = `${date.toISOString().slice(0, 19)}Z`;
          }
          break;
        }
      }
    }
  }

  function meta(atom: Atom) {
    // QuickTime's meta holds its children directly (first, an `hdlr`); MP4's starts with
    // 4 bytes of version and flags.
    const children = fourcc(moov, atom.body + 4) === "hdlr" ? atom.body : atom.body + 4;
    const inside = atoms(moov, children, atom.end);
    const keys: string[] = [];
    const keysAtom = inside.find((a) => a.type === "keys");
    if (keysAtom) {
      // version/flags, entry count, then entries of: size, namespace, name
      for (const entry of atoms(moov, keysAtom.body + 8, keysAtom.end)) {
        keys.push(text(moov, entry.body, entry.end));
      }
    }
    for (const list of inside.filter((a) => a.type === "ilst")) {
      for (const item of atoms(moov, list.body, list.end)) {
        // An item's type is either a key's 1-based index (QuickTime) or a name like ©xyz.
        const index = view.getUint32(item.start + 4);
        const name = keysAtom && index >= 1 && index <= keys.length ? keys[index - 1] : item.type;
        for (const data of atoms(moov, item.body, item.end).filter((a) => a.type === "data")) {
          const value = data.body + 8; // after the value type and locale
          if (name === XYZ || (name && LOCATION_KEY.test(name))) blank(value, data.end);
          else if (name === CREATION_DATE_KEY) creationDate = text(moov, value, data.end);
        }
      }
    }
    for (const child of inside) {
      if (child.type === XYZ) blank(child.body + 4, child.end);
      if (child.type === "udta") walk(child.body, child.end);
    }
  }

  walk(0, moov.byteLength);
  return { locationsRemoved, takenAt: normalizeDate(creationDate) ?? movieCreated };
}

/** "2026-12-08T23:41:05-0800" → "2026-12-08T23:41:05-08:00"; anything unusual → null. */
function normalizeDate(raw: string | null): string | null {
  const match =
    raw &&
    /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.\d+)?(Z|[+-]\d{2}:?\d{2})?$/.exec(raw.trim());
  if (!match) return null;
  const zone = match[2] ?? "";
  return match[1] + (zone.length === 5 ? `${zone.slice(0, 3)}:${zone.slice(3)}` : zone);
}

/** Finds `moov` by reading only atom headers, then cleans it. */
export async function cleanVideo(file: Blob): Promise<CleanedVideo> {
  let at = 0;
  while (at + 8 <= file.size) {
    const head = new Uint8Array(await file.slice(at, at + 16).arrayBuffer());
    const view = new DataView(head.buffer);
    let size = view.getUint32(0);
    if (size === 1 && head.length >= 16) size = Number(view.getBigUint64(8));
    else if (size === 0) size = file.size - at;
    if (size < 8 || at + size > file.size) break;
    if (fourcc(head, 4) === "moov") {
      if (size > MAX_MOOV_BYTES) break;
      const moov = new Uint8Array(await file.slice(at, at + size).arrayBuffer());
      const { locationsRemoved, takenAt } = cleanMoov(moov);
      const blob =
        locationsRemoved > 0
          ? new Blob([file.slice(0, at), moov, file.slice(at + size)], { type: file.type })
          : file;
      return { blob, locationsRemoved, takenAt };
    }
    at += size;
  }
  return { blob: file, locationsRemoved: 0, takenAt: null };
}
