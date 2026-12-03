// Builds public/stan/stan-rig.webp from frame 0 of the existing sprite (public/stan/stan-sprite.webp).
// No new artwork: the same pixels are only SPLIT into four layers so the head and arms can move independently.
//   atlas = [ body | armL | armR | head ], each 228x288, side by side.
// "L"/"R" are the viewer's left/right. Needs Playwright (Chromium canvas); run with the dev server up:
//   node scripts/make-stan-rig.mjs http://localhost:3000 public/stan/stan-rig.webp   (playwright is not a project dependency)
import { chromium } from "playwright";
import fs from "node:fs";

const base = process.argv[2] ?? "http://localhost:3000";
const outFile = process.argv[3] ?? "public/stan/stan-rig.webp";
const W = 228, H = 288;
const HEAD_CUT = 134; // rows above are the head; body keeps a 2-row overlap so there is no seam
const ARM_L = [[68, 152], [12, 152], [12, 243], [63, 243], [63, 206], [68, 200]];
const ARM_R = [[138, 152], [200, 152], [200, 243], [143, 243], [143, 186], [138, 176]];
const FILL_BAND = 12; // px of "torso behind the arm" painted so a small outward swing shows body, not a hole

const b = await chromium.launch();
const p = await b.newPage();
await p.goto(base + "/offline.html");
const out = await p.evaluate(async ({ base, W, H, HEAD_CUT, ARM_L, ARM_R, FILL_BAND }) => {
  const img = new Image(); img.src = base + "/stan/stan-sprite.webp"; await img.decode();
  const src = document.createElement("canvas"); src.width = W; src.height = H;
  const sx = src.getContext("2d", { willReadFrequently: true }); sx.drawImage(img, 0, 0, W, H, 0, 0, W, H);
  const s = sx.getImageData(0, 0, W, H).data;
  const inPoly = (poly, x, y) => { let c = false; for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) { const [xi, yi] = poly[i], [xj, yj] = poly[j]; if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) c = !c; } return c; };
  const mk = () => new Uint8ClampedArray(W * H * 4);
  const body = mk(), armL = mk(), armR = mk(), head = mk();
  const copy = (dst, i) => { dst[i] = s[i]; dst[i + 1] = s[i + 1]; dst[i + 2] = s[i + 2]; dst[i + 3] = s[i + 3]; };
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = (y * W + x) * 4;
    if (y < HEAD_CUT) copy(head, i);
    const l = y >= HEAD_CUT && inPoly(ARM_L, x + 0.5, y + 0.5), r = y >= HEAD_CUT && inPoly(ARM_R, x + 0.5, y + 0.5);
    if (l) copy(armL, i); else if (r) copy(armR, i); else if (y >= HEAD_CUT - 2) copy(body, i);
  }
  // Torso behind each arm: continue the body colour just inside the cut outward, only within the arm's own silhouette.
  const fill = (poly, cutX, toLeft) => {
    for (let y = 160; y < 230; y++) {
      const k = (y * W + (toLeft ? cutX + 3 : cutX - 3)) * 4;
      const col = s[k + 3] > 200 ? [s[k], s[k + 1], s[k + 2]] : [22, 22, 28];
      for (let d = 0; d < FILL_BAND; d++) {
        const xx = toLeft ? cutX - 1 - d : cutX + d;
        const i = (y * W + xx) * 4;
        if (s[i + 3] > 40 && inPoly(poly, xx + 0.5, y + 0.5)) { body[i] = col[0]; body[i + 1] = col[1]; body[i + 2] = col[2]; body[i + 3] = 255; }
      }
    }
  };
  fill(ARM_L, 68, true); fill(ARM_R, 138, false);
  const atlas = document.createElement("canvas"); atlas.width = W * 4; atlas.height = H; const ax = atlas.getContext("2d");
  [body, armL, armR, head].forEach((d, n) => { const c = document.createElement("canvas"); c.width = W; c.height = H; c.getContext("2d").putImageData(new ImageData(d, W, H), 0, 0); ax.drawImage(c, n * W, 0); });
  return atlas.toDataURL("image/webp", 0.95);
}, { base, W, H, HEAD_CUT, ARM_L, ARM_R, FILL_BAND });
fs.writeFileSync(outFile, Buffer.from(out.split(",")[1], "base64"));
console.log("wrote", outFile, fs.statSync(outFile).size, "bytes");
await b.close();
