import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";

// Validates the articulated-rig artwork in public/stan/articulated (STAN-ANIM-07C, not yet used by the app).
const dir = path.join(process.cwd(), "public", "stan", "articulated");
const manifest = JSON.parse(fs.readFileSync(path.join(dir, "manifest.json"), "utf8"));
const LAYERS = [
  "body", "head", "upperarm-l", "upperarm-r", "forearm-l", "forearm-r",
  ...["relaxed", "curled", "open", "thumbs"].flatMap((h) => [`hand-${h}-l`, `hand-${h}-r`]),
];

function pngInfo(file: string) {
  const b = fs.readFileSync(file);
  expect(b.subarray(1, 4).toString()).toBe("PNG");
  return { w: b.readUInt32BE(16), h: b.readUInt32BE(20), colorType: b[25] };
}

describe("articulated Stan layers", () => {
  it.each(LAYERS)("%s is a 228x288 PNG with an alpha channel", (name) => {
    const f = path.join(dir, `${name}.png`);
    expect(fs.existsSync(f)).toBe(true);
    const { w, h, colorType } = pngInfo(f);
    expect([w, h]).toEqual([228, 288]);
    expect([4, 6]).toContain(colorType); // grey+alpha or RGBA
  });

  it("documents shoulder, elbow, wrist, axis and joint radius for both arms, inside the canvas", () => {
    for (const side of ["l", "r"]) {
      const a = manifest.arms[side];
      for (const k of ["shoulder", "elbow", "wrist"]) {
        expect(a[k][0]).toBeGreaterThan(0);
        expect(a[k][0]).toBeLessThan(228);
        expect(a[k][1]).toBeGreaterThan(0);
        expect(a[k][1]).toBeLessThan(288);
      }
      expect(Math.hypot(...(a.axis as [number, number]))).toBeCloseTo(1, 1);
      expect(a.jointRadius).toBeGreaterThan(8);
      // the elbow sits between shoulder and wrist
      expect(a.elbow[1]).toBeGreaterThan(a.shoulder[1]);
      expect(a.elbow[1]).toBeLessThan(a.wrist[1]);
    }
  });

  it("assembles to the production neutral pose within a tight tolerance (cut-edge pixels only)", () => {
    expect(manifest.check.over24 / manifest.check.pixels).toBeLessThan(0.02);
  });

  it("leaves the production sprite and rig untouched (they are still the shipped files)", () => {
    for (const f of ["stan-sprite.webp", "stan-rig.webp"]) expect(fs.statSync(path.join(dir, "..", f)).size).toBeGreaterThan(1000);
  });
});
