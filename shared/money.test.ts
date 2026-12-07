import { describe, expect, it } from "vitest";
import { dollarsInput, parseDollars } from "./money";

describe("typed dollar amounts", () => {
  it.each([
    ["1250", 125_000],
    ["$1,250.50", 125_050],
    [" 7.5 ", 750],
    ["$ 20", 2000],
    ["0", 0],
    [".25", 25],
    ["10.", 1000],
  ])("reads %j as %i cents", (text, cents) => {
    expect(parseDollars(text)).toBe(cents);
  });

  it.each(["", " ", ".", "-5", "1.234", "abc", "12a", "1 000", "$-1"])("rejects %j", (text) => {
    expect(parseDollars(text)).toBeNull();
  });

  it("writes cents back as an editable amount", () => {
    expect(dollarsInput(125_000)).toBe("1250");
    expect(dollarsInput(750)).toBe("7.50");
    expect(dollarsInput(0)).toBe("0");
    expect(parseDollars(dollarsInput(123_456))).toBe(123_456);
  });
});
