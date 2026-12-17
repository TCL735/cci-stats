import { describe, expect, it } from "vitest";
import { photoTakenAt } from "./exif";

/** A JPEG start with an EXIF block holding the given ASCII tags (Exif IFD) as a phone writes it. */
function jpegWithExif({
  little = false,
  original = "2026:12:08 23:41:05",
  offset = "-08:00" as string | null,
} = {}): ArrayBuffer {
  const tiff: number[] = [];
  const u16 = (v: number) => (little ? [v & 255, v >> 8] : [v >> 8, v & 255]);
  const u32 = (v: number) =>
    little
      ? [v & 255, (v >> 8) & 255, (v >> 16) & 255, v >>> 24]
      : [v >>> 24, (v >> 16) & 255, (v >> 8) & 255, v & 255];
  const ascii = (s: string) => [...s].map((c) => c.charCodeAt(0));

  const exifEntries: [number, string][] = [[0x9003, `${original}\0`]];
  if (offset) exifEntries.push([0x9011, `${offset}\0`]);
  const ifd0At = 8;
  const exifAt = ifd0At + 2 + 12 + 4;
  let dataAt = exifAt + 2 + exifEntries.length * 12 + 4;
  tiff.push(...ascii(little ? "II" : "MM"), ...u16(42), ...u32(ifd0At));
  // IFD0: just the pointer to the Exif IFD (a GPS IFD pointer would sit here too)
  tiff.push(...u16(1), ...u16(0x8769), ...u16(4), ...u32(1), ...u32(exifAt), ...u32(0));
  const data: number[] = [];
  tiff.push(...u16(exifEntries.length));
  for (const [tag, value] of exifEntries) {
    tiff.push(...u16(tag), ...u16(2), ...u32(value.length), ...u32(dataAt));
    data.push(...ascii(value));
    dataAt += value.length;
  }
  tiff.push(...u32(0), ...data);

  const app1 = [...ascii("Exif"), 0, 0, ...tiff];
  const bytes = [0xff, 0xd8, 0xff, 0xe1, (app1.length + 2) >> 8, (app1.length + 2) & 255, ...app1];
  bytes.push(0xff, 0xda, 0, 2); // start of the image data
  return new Uint8Array(bytes).buffer;
}

describe("photoTakenAt", () => {
  it("reads the capture time and its UTC offset, as iPhones save them", () => {
    expect(photoTakenAt(jpegWithExif())).toBe("2026-12-08T23:41:05-08:00");
  });

  it("reads little-endian EXIF too (many Android phones)", () => {
    expect(photoTakenAt(jpegWithExif({ little: true }))).toBe("2026-12-08T23:41:05-08:00");
  });

  it("leaves the offset off when the camera didn't save one", () => {
    expect(photoTakenAt(jpegWithExif({ offset: null }))).toBe("2026-12-08T23:41:05");
  });

  it("gives null for blank dates, non-JPEGs and damaged data", () => {
    expect(photoTakenAt(jpegWithExif({ original: "0000:00:00 00:00:00" }))).toBeNull();
    expect(photoTakenAt(new Uint8Array([0x89, 0x50, 0x4e, 0x47]).buffer)).toBeNull();
    expect(photoTakenAt(jpegWithExif().slice(0, 30))).toBeNull();
    expect(photoTakenAt(new ArrayBuffer(0))).toBeNull();
  });
});
