import { describe, expect, it } from "vitest";
import { friendlyError } from "./errors";

describe("friendlyError", () => {
  it("maps codes to plain language and milligrams to grams", () => {
    expect(friendlyError({ message: "INSUFFICIENT_QUOTA: needs 42600 mg, 17500 mg available" })).toBe(
      "You don't have enough filament left on this spool. (needs 42.6 g, 17.5 g available)",
    );
    expect(friendlyError({ message: "INVALID_TRANSITION: cannot complete a failed print" })).toBe("That action isn't possible for this print any more.");
    expect(friendlyError({ message: "JWT expired" })).toMatch(/sign in again/i);
  });
});
