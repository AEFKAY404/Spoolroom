import { describe, expect, it } from "vitest";
import { detectPlatform, validateSourceUrl } from "./sources";

describe("model source links", () => {
  it("detects platforms like the database does", () => {
    expect(detectPlatform("https://www.printables.com/model/3161-3d-benchy")).toBe("printables");
    expect(detectPlatform("https://www.thingiverse.com/thing:763622")).toBe("thingiverse");
    expect(detectPlatform("https://makerworld.com/en/models/1")).toBe("makerworld");
    expect(detectPlatform("https://thangs.com/x")).toBe("thangs");
    expect(detectPlatform("https://cults3d.com/en/3d-model/x")).toBe("cults3d");
    expect(detectPlatform("https://evilprintables.com/x")).toBe("other");
    expect(detectPlatform("https://example.org")).toBe("other");
    expect(detectPlatform(null)).toBeNull();
  });
  it("validates links", () => {
    expect(validateSourceUrl("")).toEqual({ ok: true, url: null });
    expect(validateSourceUrl(" https://example.org/a ")).toEqual({ ok: true, url: "https://example.org/a" });
    for (const bad of ["javascript:alert(1)", "ftp://x.org", "https://u:p@x.org", "printables.com/model/1"]) expect(validateSourceUrl(bad).ok).toBe(false);
  });
});
