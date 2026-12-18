-- Text on the site that admins edit in the portal (Home page), instead of in the code.
-- One row per piece of text; for now just the home page's introduction under its heading.
CREATE TABLE site_text (
  key        TEXT PRIMARY KEY CHECK (key IN ('home_intro')),
  -- As typed: the site shows it in capitals. A blank line starts a new paragraph.
  value      TEXT NOT NULL CHECK (length(value) <= 2000),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  -- Who saved it last (their sign-in email); null for the text the site started with.
  updated_by TEXT
);

INSERT INTO site_text (key, value) VALUES (
  'home_intro',
  'Follow all of my bankrolls, up and (hopefully) not down. This is the honest record of a disciplined, strategic Vegas player and the part most betting posers, gambling gurus, and Vegas content creators leave out. Don’t let the casinos make you cry.'
);

-- The home page is served from the public cache, so a change must invalidate it.
CREATE TRIGGER site_text_ai AFTER INSERT ON site_text BEGIN UPDATE data_version SET version = version + 1; END;
CREATE TRIGGER site_text_au AFTER UPDATE ON site_text BEGIN UPDATE data_version SET version = version + 1; END;
CREATE TRIGGER site_text_ad AFTER DELETE ON site_text BEGIN UPDATE data_version SET version = version + 1; END;
