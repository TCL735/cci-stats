import { describe, expect, it } from "vitest";
import type { AdminSession } from "../../shared/schema";
import { parseDelimited, toCsv } from "./csv";
import {
  emptyValues,
  matchVenue,
  parseHours,
  todayIso,
  toSessionInput,
  valuesFromSession,
} from "./sessionForm";
import { parseSheetDate, readSheet, sessionsToCsv, TEMPLATE_CSV } from "./spreadsheet";

const saved: AdminSession = {
  id: 7,
  personaId: 1,
  date: "2025-03-10",
  venue: "Palms",
  rewardsProgram: "Club Serrano",
  game: "$15 Craps",
  tableNumber: "252",
  featureBet: null,
  buyInCents: 700_000,
  colorUpCents: 1_823_050,
  durationMinutes: 90,
  crew: "Ed, J-Bird",
  dealerGrade: null,
  floorGrade: null,
  bonus: null,
  notes: 'shot 5x, "hot" table',
  isPublic: false,
};

describe("session form", () => {
  it("converts dollars to cents and hours to minutes", () => {
    const result = toSessionInput({
      ...emptyValues("2026-12-06"),
      venue: " Aria ",
      game: "$25 Crapless",
      buyIn: "$5,000",
      colorUp: "8125.50",
      hours: "1:45",
      notes: "  ",
    });
    expect(result).toEqual({
      ok: true,
      input: expect.objectContaining({
        date: "2026-12-06",
        venue: "Aria",
        buyInCents: 500_000,
        colorUpCents: 812_550,
        durationMinutes: 105,
        notes: null,
        isPublic: true,
      }),
    });
  });

  it("explains every wrong field at once, in plain words", () => {
    const result = toSessionInput({ ...emptyValues("2026-02-30"), buyIn: "-5", hours: "lots" });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(Object.keys(result.errors).sort()).toEqual([
      "buyIn",
      "colorUp",
      "date",
      "game",
      "hours",
      "venue",
    ]);
    expect(result.errors.venue).toBe("Where did you play?");
  });

  it("round-trips a saved session through the form unchanged", () => {
    const result = toSessionInput(valuesFromSession(saved));
    expect(result).toEqual({
      ok: true,
      input: {
        date: saved.date,
        venue: saved.venue,
        game: saved.game,
        tableNumber: "252",
        featureBet: null,
        buyInCents: saved.buyInCents,
        colorUpCents: saved.colorUpCents,
        durationMinutes: 90,
        crew: saved.crew,
        dealerGrade: null,
        floorGrade: null,
        bonus: null,
        notes: saved.notes,
        isPublic: false,
      },
    });
  });

  it.each([
    ["", null],
    ["2", 120],
    ["1.5", 90],
    [".25", 15],
    ["1:30", 90],
    ["abc", undefined],
    ["-1", undefined],
  ])("reads hours %j as %s minutes", (text, minutes) => {
    expect(parseHours(text)).toBe(minutes);
  });

  it("uses the phone's own calendar day for today", () => {
    expect(todayIso(new Date(2026, 0, 5, 23, 59))).toBe("2026-01-05");
  });
});

describe("venue matching", () => {
  const venues = ["Aria", "Caesars Palace", "Harrah's", "Rio"];

  it("recognizes a saved venue despite case and punctuation", () => {
    expect(matchVenue("harrahs", venues)).toEqual({ exact: "Harrah's", similar: [] });
  });

  it("suggests close names for typos and partial names", () => {
    expect(matchVenue("Ceasars Palace", venues).similar).toEqual(["Caesars Palace"]);
    expect(matchVenue("caesars", venues).similar).toEqual(["Caesars Palace"]);
  });

  it("treats a genuinely new name as new", () => {
    expect(matchVenue("Circa", venues)).toEqual({ exact: null, similar: [] });
  });
});

describe("csv", () => {
  it("reads quoted cells, escaped quotes and line breaks inside quotes", () => {
    expect(parseDelimited('a,"b, c","say ""hi"""\r\n1,"two\nlines",3\n')).toEqual([
      ["a", "b, c", 'say "hi"'],
      ["1", "two\nlines", "3"],
    ]);
  });

  it("reads tab-separated text pasted from a spreadsheet", () => {
    expect(parseDelimited("Date\tGame\n3/10/2025\t$15, Craps")).toEqual([
      ["Date", "Game"],
      ["3/10/2025", "$15, Craps"],
    ]);
  });

  it("writes cells that survive a round trip", () => {
    const rows = [["plain", 'with "quotes"', "comma, here", "line\nbreak", ""]];
    expect(parseDelimited(toCsv(rows))).toEqual(rows);
  });
});

describe("spreadsheet import", () => {
  it.each([
    ["2025-03-10", "2025-03-10"],
    ["3/10/2025", "2025-03-10"],
    ["3/1/25", "2025-03-01"],
    ["Mar 10, 2025", "2025-03-10"],
    ["Mon, March 10, 2025", "2025-03-10"],
    ["soon", "soon"],
  ])("reads the date %j as %j", (text, iso) => {
    expect(parseSheetDate(text)).toBe(iso);
  });

  it("reads back its own export, and flags those sessions as already saved", () => {
    const reading = readSheet(parseDelimited(sessionsToCsv([saved])), [saved]);
    expect(reading.problems).toEqual([]);
    expect(reading.ignored).toEqual([
      "Program (worked out by the site)",
      "W/L (worked out by the site)",
    ]);
    expect(reading.rows).toHaveLength(1);
    expect(reading.rows[0]).toMatchObject({ line: 2, errors: [], duplicate: true });
    expect(reading.rows[0]?.input).toMatchObject({
      venue: "Palms",
      colorUpCents: 1_823_050,
      durationMinutes: 90,
      notes: 'shot 5x, "hot" table',
      isPublic: false,
    });
  });

  it("accepts columns in any order under common names, and skips blank rows", () => {
    const cells = parseDelimited(
      [
        "Casino,Cash out,Buy in,Game,Date,Minutes,Comments",
        "Wynn,$1,500,ignored", // (an incomplete row, reported below)
        "",
        'Wynn,"$1,500.00",1000,$25 Craps,12/6/2026,45,good shoot',
      ].join("\n"),
    );
    const { rows } = readSheet(cells, []);
    expect(rows.map((r) => r.line)).toEqual([2, 4]);
    expect(rows[0]?.errors.length).toBeGreaterThan(0);
    expect(rows[1]).toMatchObject({
      errors: [],
      duplicate: false,
      input: {
        date: "2026-12-06",
        venue: "Wynn",
        buyInCents: 100_000,
        colorUpCents: 150_000,
        durationMinutes: 45,
        notes: "good shoot",
      },
    });
  });

  it("names the problem in each bad row", () => {
    const cells = parseDelimited(
      "Date,Location,Game,Buy-in,Color up,Public\n2/30/2025,Aria,Craps,abc,100,maybe",
    );
    const [row] = readSheet(cells, []).rows;
    expect(row?.input).toBeNull();
    expect(row?.errors).toEqual([
      'Public: write yes or no, not "maybe"',
      "Buy-in: Enter the buy-in in dollars, like 500 or 1,250",
      "Date: Pick a real date",
    ]);
  });

  it("explains which required columns are missing", () => {
    const reading = readSheet(
      [
        ["Date", "Notes"],
        ["2025-01-01", "x"],
      ],
      [],
    );
    expect(reading.problems[0]).toMatch(/^Missing columns: Location, Game, Buy-in, Color up\./);
  });

  it("offers a template that imports cleanly once filled in", () => {
    const [header] = parseDelimited(TEMPLATE_CSV);
    expect(header).toEqual([
      "Date",
      "Location",
      "Game",
      "Table #",
      "Feature bet",
      "Buy-in",
      "Color up",
      "Hours",
      "Crew",
      "Dealers",
      "Floor/Box",
      "Bonus",
      "Notes",
      "Public",
    ]);
    const filled = `${TEMPLATE_CSV}2026-12-06,Aria,$25 Craps,252,,500,750,,,,,,,\r\n`;
    const [row] = readSheet(parseDelimited(filled), []).rows;
    expect(row?.errors).toEqual([]);
    expect(row?.input?.tableNumber).toBe("252");
  });
});
