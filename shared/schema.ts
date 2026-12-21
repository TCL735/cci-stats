// The API contract, shared by the Worker (validates requests) and the frontend (validates
// responses). Types are inferred from these schemas so the two sides can't drift apart.
import { z } from "zod";
import { yearOf } from "./dates";

// ---------------------------------------------------------------- building blocks

const MAX_CENTS = 10_000_000_000; // $100M; anything bigger is a typo

/** Persona URLs live at the top level (cci.vegas/ten-ton), so these are taken by site pages. */
const RESERVED_SLUGS = new Set(["about", "admin", "api", "assets"]);

export const slugSchema = z
  .string()
  .max(40)
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "Use lowercase letters, numbers and single dashes")
  .refine((slug) => !RESERVED_SLUGS.has(slug), "That name is reserved for a site page");
export const isoDateSchema = z.iso.date();
export const yearSchema = z.int().min(1900).max(2999);
const id = z.int().positive();
const cents = z.int().min(0).max(MAX_CENTS);
const requiredText = (max: number) => z.string().trim().min(1).max(max);
/** The longest table number ("252", "corner table by the cage"). */
export const TABLE_NUMBER_MAX = 40;
/** Optional free text: surrounding spaces trimmed, blank stored as null. */
const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((v) => (v === "" ? null : v))
    .nullable()
    .optional();
const email = z
  .email()
  .max(254)
  .transform((v) => v.toLowerCase());
/** A chart color like "#00ff00". Stored lowercase. */
export const hexColorSchema = z
  .string()
  .regex(/^#[0-9a-fA-F]{6}$/, "Use a color like #00ff00")
  .transform((v) => v.toLowerCase());

// ---------------------------------------------------------------- public API responses

export const seasonSummarySchema = z.object({
  year: yearSchema,
  sessions: z.int(),
  trips: z.int(),
  netCents: z.int(),
});

/**
 * A tracker's chart colors; null means the site default. Defaults to null when absent, so a
 * response cached by a browser just before a deploy still parses.
 */
const trackerColor = z.string().nullable().default(null);

export const personaSummarySchema = z.object({
  slug: slugSchema,
  displayName: z.string(),
  bio: z.string().nullable(),
  /** Chart color for winning trips. */
  winColor: trackerColor,
  /** Chart color for losing trips. */
  lossColor: trackerColor,
  /** Visible seasons, newest first. */
  seasons: z.array(seasonSummarySchema),
});

export const sessionSchema = z.object({
  id,
  date: isoDateSchema,
  venue: z.string(),
  rewardsProgram: z.string().nullable(),
  game: z.string(),
  /**
   * Which table, as written on it ("252") or described ("corner table"). Defaults to none
   * when absent, so a response cached by a browser just before a deploy still parses.
   */
  tableNumber: z.string().nullable().default(null),
  featureBet: z.string().nullable(),
  buyInCents: z.int(),
  colorUpCents: z.int(),
  durationMinutes: z.int().nullable(),
  crew: z.string().nullable(),
  dealerGrade: z.string().nullable(),
  floorGrade: z.string().nullable(),
  bonus: z.string().nullable(),
  notes: z.string().nullable(),
});

/** A session's photo or video, as the public site sees it (ready ones of public sessions). */
export const publicMediaSchema = z.object({
  kind: z.enum(["photo", "video"]),
  url: z.string(),
  width: z.int().nullable(),
  height: z.int().nullable(),
  durationSeconds: z.number().nullable(),
  /** When it was taken, as the phone recorded it (see takenAtSchema). */
  takenAt: z.string().nullable(),
});

/**
 * A session on a season page, with its photos and videos in order. Defaults to none when
 * absent, so a response cached by a browser just before a deploy still parses.
 */
export const seasonSessionSchema = sessionSchema.extend({
  media: z.array(publicMediaSchema).default([]),
});

export const personasResponseSchema = z.object({ personas: z.array(personaSummarySchema) });
/** The home page: its introduction (admins edit it; see homeTextInputSchema) and trackers. */
export const homeResponseSchema = z.object({
  intro: z.string(),
  personas: z.array(personaSummarySchema),
});
export const personaResponseSchema = z.object({ persona: personaSummarySchema });
export const seasonResponseSchema = z.object({
  persona: personaSummarySchema,
  year: yearSchema,
  /** Oldest first. */
  sessions: z.array(seasonSessionSchema),
});

export type SeasonSummary = z.infer<typeof seasonSummarySchema>;
export type PersonaSummary = z.infer<typeof personaSummarySchema>;
export type Session = z.infer<typeof sessionSchema>;
export type PublicMedia = z.infer<typeof publicMediaSchema>;
export type SeasonSession = z.infer<typeof seasonSessionSchema>;
export type SeasonResponse = z.infer<typeof seasonResponseSchema>;

// ---------------------------------------------------------------- admin API

export const adminSessionSchema = sessionSchema.extend({ personaId: id, isPublic: z.boolean() });

export const adminPersonaSchema = z.object({
  id,
  slug: slugSchema,
  displayName: z.string(),
  bio: z.string().nullable(),
  winColor: z.string().nullable(),
  lossColor: z.string().nullable(),
  isPublic: z.boolean(),
  sortOrder: z.int(),
  /** Every season with sessions, newest first, counting hidden sessions too. */
  seasons: z.array(seasonSummarySchema),
  hiddenSeasons: z.array(yearSchema),
  managers: z.array(z.string()),
});

export const venueSchema = z.object({
  id,
  name: z.string(),
  rewardsProgram: z.string().nullable(),
});

export const meResponseSchema = z.object({
  email: z.string(),
  isAdmin: z.boolean(),
  personas: z.array(adminPersonaSchema),
  /** Whether photo and video uploads are set up (the portal hides them until they are). */
  mediaUploads: z.boolean().default(false),
});

export const adminSessionsResponseSchema = z.array(adminSessionSchema);
export const venuesResponseSchema = z.array(venueSchema);
export const importResponseSchema = z.object({
  created: z.int(),
  deleted: z.int(),
  ids: z.array(id),
});

export type MeResponse = z.infer<typeof meResponseSchema>;
export type ImportResponse = z.infer<typeof importResponseSchema>;
export type AdminSession = z.infer<typeof adminSessionSchema>;
export type AdminPersona = z.infer<typeof adminPersonaSchema>;
export type Venue = z.infer<typeof venueSchema>;

// Request bodies. "Input" = create (with defaults); "Patch" = partial update, which has
// NO defaults so that omitted fields are left unchanged.

const sessionFields = {
  date: isoDateSchema,
  /** Casino name. Unknown names are added to the venue list automatically. */
  venue: requiredText(80),
  game: requiredText(80),
  tableNumber: optionalText(TABLE_NUMBER_MAX),
  featureBet: optionalText(80),
  buyInCents: cents,
  colorUpCents: cents,
  durationMinutes: z
    .int()
    .min(0)
    .max(72 * 60)
    .nullable()
    .optional(),
  crew: optionalText(200),
  dealerGrade: optionalText(10),
  floorGrade: optionalText(10),
  bonus: optionalText(80),
  notes: optionalText(2000),
};

export const sessionInputSchema = z.object({
  ...sessionFields,
  isPublic: z.boolean().default(true),
});
export const sessionPatchSchema = z
  .object({ ...sessionFields, isPublic: z.boolean() })
  .partial()
  .refine((patch) => Object.keys(patch).length > 0, "Nothing to update");
export const MAX_IMPORT_ROWS = 500;

export const sessionImportSchema = z
  .object({
    sessions: z.array(sessionInputSchema).min(1).max(MAX_IMPORT_ROWS),
    /**
     * Replace mode: first delete every session this persona has in this year, then add these,
     * all in one transaction. Every imported session must be dated in that year.
     */
    replaceYear: yearSchema.optional(),
  })
  .refine(
    ({ sessions, replaceYear }) =>
      replaceYear === undefined || sessions.every((s) => yearOf(s.date) === replaceYear),
    { message: "Every session must be in the season being replaced", path: ["replaceYear"] },
  );

const personaFields = {
  slug: slugSchema,
  displayName: requiredText(80),
  bio: optionalText(1000),
  /** null = the site default colors. */
  winColor: hexColorSchema.nullable().optional(),
  lossColor: hexColorSchema.nullable().optional(),
  sortOrder: z.int().min(-1000).max(1000),
};

export const personaInputSchema = z.object({
  ...personaFields,
  sortOrder: personaFields.sortOrder.default(0),
  isPublic: z.boolean().default(true),
});
export const personaPatchSchema = z
  .object({ ...personaFields, isPublic: z.boolean() })
  .partial()
  .refine((patch) => Object.keys(patch).length > 0, "Nothing to update");

export const managersInputSchema = z.object({ emails: z.array(email).max(20) });
export const visibilityInputSchema = z.object({ isPublic: z.boolean() });

export const venueInputSchema = z.object({
  name: requiredText(80),
  rewardsProgram: optionalText(80),
});
export const venuePatchSchema = venueInputSchema
  .partial()
  .refine((patch) => Object.keys(patch).length > 0, "Nothing to update");

export type SessionInput = z.infer<typeof sessionInputSchema>;
export type SessionPatch = z.infer<typeof sessionPatchSchema>;
export type PersonaInput = z.infer<typeof personaInputSchema>;
export type PersonaPatch = z.infer<typeof personaPatchSchema>;
export type VenueInput = z.infer<typeof venueInputSchema>;
export type VenuePatch = z.infer<typeof venuePatchSchema>;

// ---------------------------------------------------------------- site text
// Text on the site that admins edit in the portal instead of in the code.

/** The home page's introduction, under its heading. About 270 characters to start with. */
export const HOME_INTRO_MAX = 2000;

/** Tidies what was typed: one kind of line break, no blank lines at either end, and at most
 * one blank line between paragraphs. */
export function tidyText(text: string): string {
  return text
    .replace(/\r\n?/g, "\n")
    .replace(/[ \t]+$/gm, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** Paragraphs are separated by a blank line; a single line break stays a line break. */
export function paragraphs(text: string): string[] {
  return tidyText(text)
    .split("\n\n")
    .filter((p) => p.length > 0);
}

export const homeTextInputSchema = z.object({
  intro: z
    .string()
    .transform(tidyText)
    .pipe(
      z
        .string()
        .max(
          HOME_INTRO_MAX,
          `The text can be up to ${HOME_INTRO_MAX.toLocaleString("en-US")} characters`,
        ),
    ),
});

export const homeTextSchema = z.object({
  intro: z.string(),
  updatedAt: z.string(),
  /** Who saved it last; null for the text the site started with. */
  updatedBy: z.string().nullable(),
});

export type HomeText = z.infer<typeof homeTextSchema>;

// ---------------------------------------------------------------- photos and videos
// Proof for a session: a shot of the rack, a clip of the color-up. The files live in
// S3-compatible object storage (DreamObjects); the admin API hands out signed links to
// upload them there.

/** At most this many photos and videos per session, in any mix (unfinished uploads count). */
export const MAX_MEDIA_PER_SESSION = 10;
/** Photos are shrunk in the browser to about 1 MB before upload; this is a generous ceiling. */
export const MAX_PHOTO_BYTES = 20 * 1024 * 1024;
/** About a minute of 4K iPhone video. */
export const MAX_VIDEO_BYTES = 250 * 1024 * 1024;
/**
 * Uploads are sent in parts of this size (the last one smaller), so a dropped connection
 * resumes, not restarts. S3-style storage refuses parts under 5 MiB, except the last.
 */
export const MEDIA_PART_BYTES = 8 * 1024 * 1024;

export const MEDIA_CONTENT_TYPES = ["image/jpeg", "video/mp4", "video/quicktime"] as const;
export type MediaContentType = (typeof MEDIA_CONTENT_TYPES)[number];
export type MediaKind = "photo" | "video";

/** What each accepted file type is stored as. Photos are always converted to JPEG first. */
export const MEDIA_TYPES: Record<
  MediaContentType,
  { kind: MediaKind; ext: "jpg" | "mp4" | "mov"; maxBytes: number }
> = {
  "image/jpeg": { kind: "photo", ext: "jpg", maxBytes: MAX_PHOTO_BYTES },
  "video/mp4": { kind: "video", ext: "mp4", maxBytes: MAX_VIDEO_BYTES },
  "video/quicktime": { kind: "video", ext: "mov", maxBytes: MAX_VIDEO_BYTES },
};

/** A media id: 22 characters of base64url (16 random bytes). */
export const mediaIdSchema = z.string().regex(/^[A-Za-z0-9_-]{22}$/, "Invalid media id");
/** A media file's name in storage: <id>.<ext>. */
export const mediaFileNameSchema = z
  .string()
  .regex(/^[A-Za-z0-9_-]{22}\.(jpg|mp4|mov)$/, "Invalid file name");

/** As the phone recorded it: local time, with its UTC offset when the phone saved one. */
const takenAtSchema = z
  .string()
  .regex(
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2})?$/,
    "Use a date and time like 2026-12-08T23:41:05-08:00",
  );

export const mediaInputSchema = z
  .object({
    contentType: z.enum(MEDIA_CONTENT_TYPES, "Photos must be JPEG; videos MP4 or MOV"),
    /** The exact size of the file that will be uploaded. */
    bytes: z.int().positive(),
    width: z.int().positive().max(20_000).nullable().optional(),
    height: z.int().positive().max(20_000).nullable().optional(),
    durationSeconds: z.number().min(0).max(3600).nullable().optional(),
    takenAt: takenAtSchema.nullable().optional(),
  })
  .superRefine(({ contentType, bytes }, ctx) => {
    const { kind, maxBytes } = MEDIA_TYPES[contentType];
    if (bytes > maxBytes) {
      ctx.addIssue({
        code: "custom",
        path: ["bytes"],
        message: `${kind === "photo" ? "Photos" : "Videos"} can be up to ${maxBytes / 1024 / 1024} MB`,
      });
    }
  });

export const mediaOrderSchema = z.object({
  ids: z.array(mediaIdSchema).min(1).max(MAX_MEDIA_PER_SESSION),
});
export const mediaRestoreSchema = z.object({ fileName: mediaFileNameSchema });

export const adminMediaSchema = z.object({
  id: mediaIdSchema,
  sessionId: id,
  kind: z.enum(["photo", "video"]),
  /** Where the finished file is served. */
  url: z.string(),
  bytes: z.int(),
  width: z.int().nullable(),
  height: z.int().nullable(),
  durationSeconds: z.number().nullable(),
  takenAt: z.string().nullable(),
  /** 'pending' until the whole file has arrived in storage. */
  status: z.enum(["pending", "ready"]),
  sortOrder: z.int(),
  uploadedBy: z.string(),
  createdAt: z.string(),
});

/**
 * How to send a file to storage: part N is bytes (N-1)*partBytes up to N*partBytes, PUT to
 * that part's signed url. Only the parts storage doesn't have yet are listed, so an upload
 * that was cut off carries on where it stopped. No parts left: the file is all there.
 */
export const mediaUploadSchema = z.object({
  bytes: z.int(),
  partBytes: z.int(),
  parts: z.array(z.object({ number: z.int().min(1), url: z.string() })),
  expiresAt: z.string(),
});

export const mediaListResponseSchema = z.array(adminMediaSchema);
export const mediaCreatedResponseSchema = z.object({
  media: adminMediaSchema,
  upload: mediaUploadSchema,
});

export type MediaInput = z.infer<typeof mediaInputSchema>;
export type AdminMedia = z.infer<typeof adminMediaSchema>;
export type MediaUpload = z.infer<typeof mediaUploadSchema>;
