import { describe, it, expect } from "vitest";
import { parseScannedItems, SCAN_MAX_ITEMS, SCAN_MAX_ITEM_LENGTH } from "./scanList";

describe("parseScannedItems", () => {
  it("parses a plain JSON array", () => {
    expect(parseScannedItems('["Milk","Eggs","Bread"]')).toEqual(["Milk", "Eggs", "Bread"]);
  });

  it("parses a fenced JSON array with surrounding prose", () => {
    expect(parseScannedItems('Here you go:\n```json\n["Milk", "Eggs"]\n```')).toEqual(["Milk", "Eggs"]);
  });

  it("strips bullets, numbering and checkbox glyphs", () => {
    expect(parseScannedItems('["- Milk","1. Eggs","2) Bread","☐ Rice","- [ ] Beans","[x] Salt","• Oil"]')).toEqual([
      "Milk",
      "Eggs",
      "Bread",
      "Rice",
      "Beans",
      "Salt",
      "Oil",
    ]);
  });

  it("keeps quantities and does not eat words that merely start with a letter", () => {
    expect(parseScannedItems('["Milk x2","a lot of tea","2 apples"]')).toEqual(["Milk x2", "a lot of tea", "2 apples"]);
  });

  it("falls back to line-based parsing when the reply is not JSON", () => {
    expect(parseScannedItems("- Milk\n- Eggs\n\n3. Bread")).toEqual(["Milk", "Eggs", "Bread"]);
  });

  it("de-duplicates case-insensitively, drops blanks and non-strings", () => {
    expect(parseScannedItems('["Milk","milk","  ","",5,null,"Eggs"]')).toEqual(["Milk", "Eggs"]);
  });

  it("returns [] for an empty list or empty reply", () => {
    expect(parseScannedItems("[]")).toEqual([]);
    expect(parseScannedItems("")).toEqual([]);
  });

  it("caps item count and item length", () => {
    const many = JSON.stringify(Array.from({ length: SCAN_MAX_ITEMS + 20 }, (_, i) => `item ${i}`));
    expect(parseScannedItems(many)).toHaveLength(SCAN_MAX_ITEMS);
    expect(parseScannedItems(JSON.stringify(["x".repeat(SCAN_MAX_ITEM_LENGTH + 50)]))[0]).toHaveLength(SCAN_MAX_ITEM_LENGTH);
  });
});
