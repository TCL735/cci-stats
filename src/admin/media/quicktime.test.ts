import { describe, expect, it } from "vitest";
import { cleanVideo } from "./quicktime";

const latin1 = (s: string) => Uint8Array.from(s, (c) => c.charCodeAt(0));
const u16 = (v: number) => [v >> 8, v & 255];
const u32 = (v: number) => [v >>> 24, (v >> 16) & 255, (v >> 8) & 255, v & 255];

function concat(...parts: (Uint8Array | number[])[]): Uint8Array<ArrayBuffer> {
  const all = parts.flatMap((p) => [...p]);
  return Uint8Array.from(all);
}

/** An atom: 4-byte size, 4-character type, contents. */
function atom(type: string, ...contents: (Uint8Array | number[])[]): Uint8Array<ArrayBuffer> {
  const body = concat(...contents);
  return concat(u32(body.length + 8), latin1(type), body);
}

/** A metadata value as stored in an ilst item. */
const data = (value: string) => atom("data", u32(1), u32(0), latin1(value));
const hdlr = () => atom("hdlr", new Array(25).fill(0));
/** An ilst item for the key with this 1-based index. */
function item(index: number, value: string): Uint8Array<ArrayBuffer> {
  const contents = data(value);
  return concat(u32(contents.length + 8), u32(index), contents);
}

const LOCATION = "+36.1147-115.1728+609.000/";
const ANDROID_LOCATION = "+37.4219-122.0840/";

/** An iPhone-style recording: video data first, then moov with the metadata. */
function iphoneVideo({ withDate = true } = {}): Uint8Array<ArrayBuffer> {
  const keyNames = [
    "com.apple.quicktime.location.accuracy.horizontal",
    "com.apple.quicktime.location.ISO6709",
    "com.apple.quicktime.make",
    ...(withDate ? ["com.apple.quicktime.creationdate"] : []),
  ];
  const values = ["14.8", LOCATION, "Apple", "2026-12-08T23:41:05-0800"];
  const keys = atom(
    "keys",
    u32(0),
    u32(keyNames.length),
    ...keyNames.map((name) => atom("mdta", latin1(name))),
  );
  const ilst = atom("ilst", ...keyNames.map((_, i) => item(i + 1, values[i] ?? "")));
  // 1 Jan 2027 00:00:00 UTC in QuickTime's clock (seconds since 1904)
  const mvhd = atom("mvhd", [0, 0, 0, 0], u32(3_881_606_400), new Array(92).fill(0));
  const moov = atom(
    "moov",
    mvhd,
    atom("meta", hdlr(), keys, ilst),
    atom("trak", atom("tkhd", new Array(20).fill(7))),
  );
  return concat(
    atom("ftyp", latin1("qt  "), u32(0), latin1("qt  ")),
    atom("wide"),
    atom("mdat", new Array(5000).fill(0xab)),
    moov,
  );
}

/** An Android-style MP4: ©xyz in moov/udta, and in an MP4-style meta/ilst. */
function androidVideo(): Uint8Array<ArrayBuffer> {
  const xyz = atom("©xyz", u16(ANDROID_LOCATION.length), u16(0x15c7), latin1(ANDROID_LOCATION));
  const meta = atom("meta", u32(0), hdlr(), atom("ilst", atom("©xyz", data(ANDROID_LOCATION))));
  return concat(
    atom("ftyp", latin1("isom"), u32(0), latin1("isommp42")),
    atom(
      "moov",
      atom("mvhd", [0, 0, 0, 0], u32(0), new Array(92).fill(0)),
      atom("udta", xyz, meta),
    ),
    atom("mdat", new Array(3000).fill(0xcd)),
  );
}

async function bytesOf(blob: Blob) {
  return new Uint8Array(await blob.arrayBuffer());
}
const text = (bytes: Uint8Array) => new TextDecoder("latin1").decode(bytes);

describe("cleanVideo", () => {
  it("blanks an iPhone video's location keys and reads when it was taken", async () => {
    const original = iphoneVideo();
    const result = await cleanVideo(new Blob([original], { type: "video/quicktime" }));
    const cleaned = await bytesOf(result.blob);

    expect(result.locationsRemoved).toBe(2); // the coordinates and their accuracy
    expect(result.takenAt).toBe("2026-12-08T23:41:05-08:00");
    expect(result.blob.type).toBe("video/quicktime");
    expect(cleaned.length).toBe(original.length); // nothing moved
    expect(text(cleaned)).not.toContain(LOCATION);
    expect(text(cleaned)).not.toContain("14.8");
    expect(text(cleaned)).toContain("Apple"); // other metadata untouched
    expect(text(cleaned)).toContain("2026-12-08T23:41:05-0800");
    // Only location bytes changed: the video data and every atom header are identical.
    const changed = [...original].flatMap((byte, i) => (byte === cleaned[i] ? [] : [i]));
    expect(changed.length).toBe(LOCATION.length + "14.8".length);
    for (const i of changed) expect(cleaned[i]).toBe(0x20);
  });

  it("blanks Android's ©xyz location, wherever it is", async () => {
    const original = androidVideo();
    const result = await cleanVideo(new Blob([original], { type: "video/mp4" }));
    const cleaned = await bytesOf(result.blob);
    expect(result.locationsRemoved).toBe(2);
    expect(text(cleaned)).not.toContain(ANDROID_LOCATION);
    expect(cleaned.length).toBe(original.length);
  });

  it("falls back to the movie's creation time (UTC) when there's no creation date key", async () => {
    const result = await cleanVideo(new Blob([iphoneVideo({ withDate: false })]));
    expect(result.takenAt).toBe("2027-01-01T00:00:00Z");
  });

  it("returns the very same file when there's nothing to remove", async () => {
    const plain = concat(
      atom("ftyp", latin1("isom")),
      atom("moov", atom("mvhd", [0, 0, 0, 0], u32(0), new Array(92).fill(0))),
    );
    const file = new Blob([plain]);
    const result = await cleanVideo(file);
    expect(result).toEqual({ blob: file, locationsRemoved: 0, takenAt: null });
  });

  it("copes with 64-bit atom sizes and with files that aren't videos at all", async () => {
    const big = concat(
      atom("ftyp", latin1("qt  ")),
      concat(u32(1), latin1("mdat"), [0, 0, 0, 0], u32(16 + 100), new Array(100).fill(1)),
      atom("moov", atom("udta", atom("©xyz", u16(4), u16(0), latin1("+1+2")))),
    );
    expect((await cleanVideo(new Blob([big]))).locationsRemoved).toBe(1);

    const junk = new Blob([latin1("not a video at all, just some text")]);
    expect((await cleanVideo(junk)).locationsRemoved).toBe(0);
  });
});
