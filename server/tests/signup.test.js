import { describe, it, expect } from "vitest";
import { parseName, parseDistrict } from "../whatsapp/signup.js";
import { kampalaDay } from "../whatsapp/quota.js";

describe("sign-up answers", () => {
  it("takes a name from how people usually write it", () => {
    expect(parseName("sarah nakato")).toBe("Sarah Nakato");
    expect(parseName("My name is Okello John.")).toBe("Okello John");
    expect(parseName("I'm Ödegaard")).toBe("Ödegaard");
    expect(parseName("mary-jane auma")).toBe("Mary-Jane Auma");
  });

  it("refuses things that aren't names", () => {
    for (const text of ["", "hi", "HELP", "yes", "0772123456", "[image]", "x", "visit www.spam.example", "a".repeat(61)]) {
      expect(parseName(text)).toBeNull();
    }
    expect(parseName("0.3476,32.5825", { location: { lat: 0.3476, lng: 32.5825 } })).toBeNull();
  });

  it("takes a district and drops filler words", () => {
    expect(parseDistrict("masaka")).toBe("Masaka");
    expect(parseDistrict("I'm in Gulu district")).toBe("Gulu");
    expect(parseDistrict("from Kyotera.")).toBe("Kyotera");
    expect(parseDistrict("menu")).toBeNull();
    expect(parseDistrict("[unsupported: sticker]")).toBeNull();
  });
});

describe("kampalaDay", () => {
  it("uses Uganda's date, which runs 3 hours ahead of UTC", () => {
    expect(kampalaDay(new Date("2026-12-11T20:59:00Z"))).toBe("2026-12-11");
    expect(kampalaDay(new Date("2026-12-11T21:00:00Z"))).toBe("2026-12-12");
  });
});
