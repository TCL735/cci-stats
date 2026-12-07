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

export const personasResponseSchema = z.object({ personas: z.array(personaSummarySchema) });
export const personaResponseSchema = z.object({ persona: personaSummarySchema });
export const seasonResponseSchema = z.object({
  persona: personaSummarySchema,
  year: yearSchema,
  /** Oldest first. */
  sessions: z.array(sessionSchema),
});

export type SeasonSummary = z.infer<typeof seasonSummarySchema>;
export type PersonaSummary = z.infer<typeof personaSummarySchema>;
export type Session = z.infer<typeof sessionSchema>;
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
