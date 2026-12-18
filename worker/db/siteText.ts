// Text on the site that admins edit in the portal (the site_text table, migration 0006).
import type { HomeText } from "../../shared/schema";

const NOW = "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')";

interface Row {
  value: string;
  updated_at: string;
  updated_by: string | null;
}

/** The home page's introduction; empty if there's none. */
export async function getHomeText(db: D1Database): Promise<HomeText> {
  const row = await db
    .prepare("SELECT value, updated_at, updated_by FROM site_text WHERE key = 'home_intro'")
    .first<Row>();
  return {
    intro: row?.value ?? "",
    updatedAt: row?.updated_at ?? "",
    updatedBy: row?.updated_by ?? null,
  };
}

export async function setHomeText(db: D1Database, intro: string, updatedBy: string) {
  await db
    .prepare(
      `INSERT INTO site_text (key, value, updated_by) VALUES ('home_intro', ?1, ?2)
       ON CONFLICT (key) DO UPDATE SET value = ?1, updated_by = ?2, updated_at = ${NOW}`,
    )
    .bind(intro, updatedBy)
    .run();
}
