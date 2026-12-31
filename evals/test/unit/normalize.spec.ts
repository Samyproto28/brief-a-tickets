import { describe, expect, it } from "vitest";
import { matchesTerm, normalizeText, tokenize } from "../../src/metrics/index.js";

describe("normalizeText", () => {
  it("applies NFKC normalization to fullwidth and compatibility characters", () => {
    expect(normalizeText("ＲＥＤＯＮＤＥＯ　１２３")).toBe("redondeo 123");
    expect(normalizeText("ﬁchero ²")).toBe("fichero 2");
    expect(normalizeText("ＡＢＣ")).toBe("abc");
  });

  it("lowercases while preserving accents and Unicode letters", () => {
    expect(normalizeText("  ÁÉÍÓÚ Ñandú  ")).toBe("áéíóú ñandú");
    expect(normalizeText("Canción 日本")).toBe("canción 日本");
  });

  it("collapses whitespace sequences and trims the ends", () => {
    expect(normalizeText("\tHola   mundo\n\ncruel  ")).toBe("hola mundo cruel");
    expect(normalizeText("a\u00a0\u00a0b")).toBe("a b");
    expect(normalizeText("   ")).toBe("");
  });
});

describe("tokenize", () => {
  it("splits on punctuation and whitespace into Unicode letter and number tokens", () => {
    expect(tokenize("Hola, mundo! Foo-bar_baz 42")).toEqual([
      "hola",
      "mundo",
      "foo",
      "bar",
      "baz",
      "42",
    ]);
    expect(tokenize(normalizeText("Canción, año 2026; 日本"))).toEqual([
      "canción",
      "año",
      "2026",
      "日本",
    ]);
  });

  it("returns no tokens for punctuation and whitespace only", () => {
    expect(tokenize("... --- ___")).toEqual([]);
    expect(tokenize("")).toEqual([]);
  });

  it("normalizes its input before tokenizing", () => {
    expect(tokenize("ＦＵＬＬ-ＭＯＤＥ １２")).toEqual(["full", "mode", "12"]);
  });
});

describe("matchesTerm", () => {
  it("matches multiword phrases as contiguous token sequences", () => {
    expect(matchesTerm("Aplica redondeo half-up a dos decimales", "redondeo half-up")).toBe(true);
    expect(matchesTerm("Aplica redondeo half-up a dos decimales", "dos decimales")).toBe(true);
    expect(matchesTerm("Aplica redondeo half-up a dos decimales", "half up")).toBe(true);
    expect(matchesTerm("Aplica redondeo half-up a dos decimales", "half redondeo")).toBe(false);
    expect(matchesTerm("Aplica redondeo half-up a dos decimales", "redondeo decimales")).toBe(
      false,
    );
  });

  it("matches token boundaries and rejects free substrings", () => {
    expect(matchesTerm("redondeo half-up", "redondeo")).toBe(true);
    expect(matchesTerm("redondeo half-up", "redonde")).toBe(false);
    expect(matchesTerm("redondeos half-up", "redondeo")).toBe(false);
    expect(matchesTerm("rounding half-up", "round")).toBe(false);
    expect(matchesTerm("idempotencykey", "idempotency")).toBe(false);
    expect(matchesTerm("modelo de lanzamiento", "lanzamiento")).toBe(true);
  });

  it("normalizes NFKC, case, accents and whitespace on both sides", () => {
    expect(matchesTerm("ＲＥＤＯＮＤＥＯ   ＨＡＬＦ－ＵＰ", "redondeo half-up")).toBe(true);
    expect(matchesTerm("CANCIÓN   anual", "canción anual")).toBe(true);
    expect(matchesTerm("línea redondeada", "LINEA")).toBe(false);
  });

  it("treats punctuation as token boundaries without matching across tokens", () => {
    expect(matchesTerm("redondeo, half-up; dos decimales", "redondeo half-up")).toBe(true);
    expect(matchesTerm("redondeo-half-up", "redondeo half up")).toBe(true);
    expect(matchesTerm("redondeo half", "half-up")).toBe(false);
  });

  it("never matches an empty or punctuation-only term", () => {
    expect(matchesTerm("cualquier texto", "")).toBe(false);
    expect(matchesTerm("cualquier texto", "   ")).toBe(false);
    expect(matchesTerm("cualquier texto", "!!!")).toBe(false);
    expect(matchesTerm("", "redondeo")).toBe(false);
  });
});
