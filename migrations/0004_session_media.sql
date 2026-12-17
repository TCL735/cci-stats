-- Photos and videos attached to a session, as proof (a shot of the rack, a clip of the
-- color-up). The files themselves live on the media host (media-host/, on DreamHost); this
-- table is the list of them. A row starts 'pending' while the file uploads and becomes
-- 'ready' once the media host confirms the whole file arrived.
CREATE TABLE session_media (
  -- Random, unguessable (22 characters of base64url). Also the file's name on the media
  -- host, with `ext` appended: <id>.<ext>.
  id               TEXT    PRIMARY KEY CHECK (length(id) = 22),
  -- RESTRICT, not CASCADE: a session can't be deleted while it still has media, so no code
  -- path can drop the rows and leave their files behind. Deleting a session first moves its
  -- files to the media host's trash, then deletes these rows, then the session.
  session_id       INTEGER NOT NULL REFERENCES sessions (id) ON DELETE RESTRICT,
  kind             TEXT    NOT NULL CHECK (kind IN ('photo', 'video')),
  ext              TEXT    NOT NULL CHECK (ext IN ('jpg', 'mp4', 'mov')),
  bytes            INTEGER NOT NULL CHECK (bytes > 0),
  width            INTEGER CHECK (width IS NULL OR width > 0),
  height           INTEGER CHECK (height IS NULL OR height > 0),
  duration_seconds REAL    CHECK (duration_seconds IS NULL OR duration_seconds >= 0),
  -- When the photo or video was taken, from the file's own metadata, as the phone recorded
  -- it (local time, with its UTC offset when the phone saved one). Shown as part of the proof.
  taken_at         TEXT    CHECK (taken_at IS NULL OR length(taken_at) <= 40),
  sort_order       INTEGER NOT NULL DEFAULT 0,
  status           TEXT    NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'ready')),
  -- Who uploaded it (their sign-in email). For the record only; never shown publicly.
  uploaded_by      TEXT    NOT NULL,
  created_at       TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ready_at         TEXT
);
CREATE INDEX session_media_by_session ON session_media (session_id, sort_order);

-- Public pages will show ready media, so changes must invalidate the public cache too.
CREATE TRIGGER session_media_ai AFTER INSERT ON session_media BEGIN UPDATE data_version SET version = version + 1; END;
CREATE TRIGGER session_media_au AFTER UPDATE ON session_media BEGIN UPDATE data_version SET version = version + 1; END;
CREATE TRIGGER session_media_ad AFTER DELETE ON session_media BEGIN UPDATE data_version SET version = version + 1; END;
