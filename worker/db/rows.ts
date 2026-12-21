// SQL rows (snake_case, 0/1 booleans) ↔ API objects (camelCase, real booleans).
import type { AdminSession, Session } from "../../shared/schema";

export const SESSION_SELECT = `
  SELECT s.id, s.persona_id, s.date, v.name AS venue, v.rewards_program, s.game,
         s.table_number, s.feature_bet, s.buy_in_cents, s.color_up_cents, s.duration_minutes, s.crew,
         s.dealer_grade, s.floor_grade, s.bonus, s.notes, s.is_public
  FROM sessions s
  JOIN venues v ON v.id = s.venue_id`;

export interface SessionRow {
  id: number;
  persona_id: number;
  date: string;
  venue: string;
  rewards_program: string | null;
  game: string;
  table_number: string | null;
  feature_bet: string | null;
  buy_in_cents: number;
  color_up_cents: number;
  duration_minutes: number | null;
  crew: string | null;
  dealer_grade: string | null;
  floor_grade: string | null;
  bonus: string | null;
  notes: string | null;
  is_public: number;
}

export function toSession(row: SessionRow): Session {
  return {
    id: row.id,
    date: row.date,
    venue: row.venue,
    rewardsProgram: row.rewards_program,
    game: row.game,
    tableNumber: row.table_number,
    featureBet: row.feature_bet,
    buyInCents: row.buy_in_cents,
    colorUpCents: row.color_up_cents,
    durationMinutes: row.duration_minutes,
    crew: row.crew,
    dealerGrade: row.dealer_grade,
    floorGrade: row.floor_grade,
    bonus: row.bonus,
    notes: row.notes,
  };
}

export function toAdminSession(row: SessionRow): AdminSession {
  return { ...toSession(row), personaId: row.persona_id, isPublic: row.is_public === 1 };
}
