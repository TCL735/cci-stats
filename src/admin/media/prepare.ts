// Gets a picked photo or video ready to upload, in the browser:
//   - photos are shrunk to at most 2560 px on the long side and re-encoded as JPEG (about
//     1 MB). Re-encoding keeps only the pixels, so the GPS location and everything else the
//     camera stored are gone; the time it was taken is read first and kept.
//   - videos are uploaded as recorded, minus the location the phone stored in them
//     (quicktime.ts). Their length and size are read for display.
import {
  MAX_PHOTO_BYTES,
  MAX_VIDEO_BYTES,
  type MediaContentType,
  type MediaKind,
} from "../../../shared/schema";
import { photoTakenAt } from "./exif";
import { cleanVideo } from "./quicktime";

const MAX_PHOTO_EDGE = 2560;
const JPEG_QUALITY = 0.85;

export interface PreparedFile {
  kind: MediaKind;
  contentType: MediaContentType;
  blob: Blob;
  width: number | null;
  height: number | null;
  durationSeconds: number | null;
  takenAt: string | null;
}

/** A file that can't be uploaded, with a sentence saying why. */
export class PrepareError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PrepareError";
  }
}

const megabytes = (bytes: number) => `${Math.round(bytes / 1024 / 1024)} MB`;

/** Photo, video, or neither, from the file's type or else its name. */
export function kindOf(file: File): { kind: MediaKind; contentType?: MediaContentType } | null {
  const name = file.name.toLowerCase();
  if (file.type.startsWith("image/") || /\.(jpe?g|png|heic|heif|webp|gif)$/.test(name)) {
    return { kind: "photo" };
  }
  if (file.type === "video/quicktime" || name.endsWith(".mov")) {
    return { kind: "video", contentType: "video/quicktime" };
  }
  if (file.type === "video/mp4" || /\.(mp4|m4v)$/.test(name)) {
    return { kind: "video", contentType: "video/mp4" };
  }
  if (file.type.startsWith("video/")) return { kind: "video" };
  return null;
}

export async function prepareFile(file: File): Promise<PreparedFile> {
  const kind = kindOf(file);
  if (!kind) throw new PrepareError("Only photos and videos can be added.");
  if (kind.kind === "photo") return preparePhoto(file);
  if (!kind.contentType) throw new PrepareError("Videos must be MP4 or MOV files.");
  if (file.size > MAX_VIDEO_BYTES) {
    throw new PrepareError(
      `Videos can be up to ${megabytes(MAX_VIDEO_BYTES)}; this one is ${megabytes(file.size)}.`,
    );
  }
  return prepareVideo(file, kind.contentType);
}

async function preparePhoto(file: File): Promise<PreparedFile> {
  const takenAt = photoTakenAt(await file.slice(0, 256 * 1024).arrayBuffer());
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    try {
      await image.decode();
    } catch {
      throw new PrepareError(
        "This photo's format can't be read here. Try a JPEG, or on an iPhone choose " +
          "Settings → Camera → Formats → Most Compatible.",
      );
    }
    // naturalWidth/Height and drawImage both follow the photo's EXIF rotation.
    const scale = Math.min(1, MAX_PHOTO_EDGE / Math.max(image.naturalWidth, image.naturalHeight));
    const width = Math.max(1, Math.round(image.naturalWidth * scale));
    const height = Math.max(1, Math.round(image.naturalHeight * scale));
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d");
    if (!context) throw new PrepareError("This browser can't prepare photos for upload.");
    context.drawImage(image, 0, 0, width, height);
    let blob: Blob | null = null;
    for (const quality of [JPEG_QUALITY, 0.7, 0.5]) {
      blob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob(resolve, "image/jpeg", quality),
      );
      if (blob && blob.size <= MAX_PHOTO_BYTES) break;
    }
    if (!blob || blob.size > MAX_PHOTO_BYTES) {
      throw new PrepareError("This photo couldn't be made small enough to upload.");
    }
    return {
      kind: "photo",
      contentType: "image/jpeg",
      blob,
      width,
      height,
      durationSeconds: null,
      takenAt,
    };
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function prepareVideo(file: File, contentType: MediaContentType): Promise<PreparedFile> {
  let cleaned: Awaited<ReturnType<typeof cleanVideo>>;
  try {
    cleaned = await cleanVideo(file);
  } catch {
    throw new PrepareError("This video couldn't be read. Try recording it again.");
  }
  const info = await videoInfo(file);
  return {
    kind: "video",
    contentType,
    blob: cleaned.blob,
    ...info,
    takenAt: cleaned.takenAt,
  };
}

/** Length and size, if this browser can read them (some can't decode every format). */
function videoInfo(
  file: File,
): Promise<Pick<PreparedFile, "width" | "height" | "durationSeconds">> {
  const none = { width: null, height: null, durationSeconds: null };
  return new Promise((resolve) => {
    const video = document.createElement("video");
    const url = URL.createObjectURL(file);
    const done = (value: Pick<PreparedFile, "width" | "height" | "durationSeconds">) => {
      clearTimeout(timer);
      URL.revokeObjectURL(url);
      video.removeAttribute("src");
      resolve(value);
    };
    const timer = setTimeout(() => done(none), 5000);
    video.preload = "metadata";
    video.muted = true;
    video.onloadedmetadata = () =>
      done({
        width: video.videoWidth || null,
        height: video.videoHeight || null,
        durationSeconds: Number.isFinite(video.duration)
          ? Math.round(video.duration * 10) / 10
          : null,
      });
    video.onerror = () => done(none);
    video.src = url;
  });
}
