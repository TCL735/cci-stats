-- Tracker colors, and the six tracker groups requested by the site owner (Dec 2026).
--
-- Each persona ("tracker") can have its own chart colors: one for winning trips, one for
-- losing trips. NULL means the site default (neon green #39ff14 / neon pink #ff10f0).
-- Colors are stored as lowercase '#rrggbb'.

ALTER TABLE personas ADD COLUMN win_color TEXT
  CHECK (win_color IS NULL OR win_color GLOB '#[0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f]');
ALTER TABLE personas ADD COLUMN loss_color TEXT
  CHECK (loss_color IS NULL OR loss_color GLOB '#[0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f]');

-- Tracker 1 is the existing persona, renamed. Its slug (and so its URLs) stays the same.
UPDATE personas
SET display_name = 'Ten Ton is Number 1 / Lone Wolf',
    bio          = 'Solo, serious Black Chip Level play in Vegas.',
    win_color    = '#00ff00',
    loss_color   = '#ff00ff',
    sort_order   = 1,
    updated_at   = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
WHERE slug = 'ten-ton';

-- Trackers 2-6 start empty. They're public like everything else; hide any of them in the
-- admin portal (tracker settings) until it has sessions, if wanted.
INSERT INTO personas (slug, display_name, bio, sort_order, win_color, loss_color) VALUES
  ('social-meet-ups', 'Ten Ton / Social Meet Ups',
   'Casual Green Chip Level play during meet ups with no pressure to bet big or impress others.',
   2, '#66f2ff', '#fff000'),
  ('ferret-club', 'Ferret Club',
   'Monthly group play with conditions set in advance.',
   3, '#a65e2e', '#ff8a00'),
  ('slots', 'Slots',
   'Free play, with a $500 maximum buy-in per session.',
   4, '#009944', '#ff5555'),
  ('group-private-tables', 'Group Private Tables',
   'Casino Tears Dice Influence Dice Experience weekend events.',
   5, '#8a8a8a', '#ffffff'),
  ('sports-betting', 'Sports Betting',
   'Future tracker with Circa Survivor as the starting point.',
   6, '#a855f7', '#d8ff6a');
