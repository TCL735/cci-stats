-- Core schema for cci-stats.
-- Conventions: money is stored as integer cents (never floats); dates are 'YYYY-MM-DD'
-- strings (calendar days, no time zone); booleans are 0/1 integers.
-- A session's win/loss is always computed as color_up_cents - buy_in_cents, never stored.

-- Someone (or some alter ego) whose play is tracked.
CREATE TABLE personas (
  id           INTEGER PRIMARY KEY,
  slug         TEXT    NOT NULL UNIQUE
               CHECK (length(slug) BETWEEN 1 AND 40 AND slug NOT GLOB '*[^a-z0-9-]*'),
  display_name TEXT    NOT NULL CHECK (length(display_name) BETWEEN 1 AND 80),
  bio          TEXT    CHECK (bio IS NULL OR length(bio) <= 1000),
  is_public    INTEGER NOT NULL DEFAULT 1 CHECK (is_public IN (0, 1)),
  sort_order   INTEGER NOT NULL DEFAULT 0,
  created_at   TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at   TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

-- Logins (emails) allowed to manage a persona. A real person manages their own persona;
-- one person can also manage several alter-ego personas. Admins (ADMIN_EMAILS secret)
-- can manage every persona and are not listed here.
CREATE TABLE persona_managers (
  persona_id INTEGER NOT NULL REFERENCES personas (id) ON DELETE CASCADE,
  email      TEXT    NOT NULL CHECK (email = lower(email) AND email LIKE '%_@_%'),
  PRIMARY KEY (persona_id, email)
);
CREATE INDEX persona_managers_by_email ON persona_managers (email);

-- Casinos. Names are unique ignoring case ('aria' = 'Aria').
CREATE TABLE venues (
  id              INTEGER PRIMARY KEY,
  name            TEXT NOT NULL UNIQUE COLLATE NOCASE CHECK (length(name) BETWEEN 1 AND 80),
  rewards_program TEXT CHECK (rewards_program IS NULL OR length(rewards_program) <= 80)
);

-- One sitting at one table: buy in, play, color up.
-- A "trip" is simply all of a persona's sessions on the same date.
CREATE TABLE sessions (
  id               INTEGER PRIMARY KEY,
  persona_id       INTEGER NOT NULL REFERENCES personas (id) ON DELETE CASCADE,
  venue_id         INTEGER NOT NULL REFERENCES venues (id),
  date             TEXT    NOT NULL
                   CHECK (date GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]'),
  game             TEXT    NOT NULL CHECK (length(game) BETWEEN 1 AND 80),
  feature_bet      TEXT    CHECK (feature_bet IS NULL OR length(feature_bet) <= 80),
  buy_in_cents     INTEGER NOT NULL CHECK (buy_in_cents >= 0),
  color_up_cents   INTEGER NOT NULL CHECK (color_up_cents >= 0),
  duration_minutes INTEGER CHECK (duration_minutes IS NULL OR duration_minutes >= 0),
  crew             TEXT    CHECK (crew IS NULL OR length(crew) <= 200),
  dealer_grade     TEXT    CHECK (dealer_grade IS NULL OR length(dealer_grade) <= 10),
  floor_grade      TEXT    CHECK (floor_grade IS NULL OR length(floor_grade) <= 10),
  bonus            TEXT    CHECK (bonus IS NULL OR length(bonus) <= 80),
  notes            TEXT    CHECK (notes IS NULL OR length(notes) <= 2000),
  is_public        INTEGER NOT NULL DEFAULT 1 CHECK (is_public IN (0, 1)),
  created_at       TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at       TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX sessions_by_persona_date ON sessions (persona_id, date);

-- Seasons (calendar years) a persona has hidden from the public site. No row = visible.
CREATE TABLE hidden_seasons (
  persona_id INTEGER NOT NULL REFERENCES personas (id) ON DELETE CASCADE,
  year       INTEGER NOT NULL CHECK (year BETWEEN 1900 AND 2999),
  PRIMARY KEY (persona_id, year)
);

-- A counter bumped by every data change (see triggers below). Public API responses are
-- cached under the current version, so any change instantly invalidates the cache,
-- including edits made directly with `wrangler d1 execute`.
CREATE TABLE data_version (
  id      INTEGER PRIMARY KEY CHECK (id = 1),
  version INTEGER NOT NULL
);
INSERT INTO data_version (id, version) VALUES (1, 1);

CREATE TRIGGER personas_ai AFTER INSERT ON personas BEGIN UPDATE data_version SET version = version + 1; END;
CREATE TRIGGER personas_au AFTER UPDATE ON personas BEGIN UPDATE data_version SET version = version + 1; END;
CREATE TRIGGER personas_ad AFTER DELETE ON personas BEGIN UPDATE data_version SET version = version + 1; END;
CREATE TRIGGER venues_ai AFTER INSERT ON venues BEGIN UPDATE data_version SET version = version + 1; END;
CREATE TRIGGER venues_au AFTER UPDATE ON venues BEGIN UPDATE data_version SET version = version + 1; END;
CREATE TRIGGER venues_ad AFTER DELETE ON venues BEGIN UPDATE data_version SET version = version + 1; END;
CREATE TRIGGER sessions_ai AFTER INSERT ON sessions BEGIN UPDATE data_version SET version = version + 1; END;
CREATE TRIGGER sessions_au AFTER UPDATE ON sessions BEGIN UPDATE data_version SET version = version + 1; END;
CREATE TRIGGER sessions_ad AFTER DELETE ON sessions BEGIN UPDATE data_version SET version = version + 1; END;
CREATE TRIGGER hidden_seasons_ai AFTER INSERT ON hidden_seasons BEGIN UPDATE data_version SET version = version + 1; END;
CREATE TRIGGER hidden_seasons_ad AFTER DELETE ON hidden_seasons BEGIN UPDATE data_version SET version = version + 1; END;
