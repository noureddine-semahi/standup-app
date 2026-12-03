// Builds the articulated Stan layers in public/stan/articulated/ from the EXISTING sprite and rig atlas. No new painting:
// every pixel is copied from public/stan/stan-sprite.webp (arms/hands) or public/stan/stan-rig.webp (body, head).
//   upperarm-{l,r}  shoulder..elbow plus a round joint cap     forearm-{l,r}  elbow..cuff, 16px overlap under the cap
//   hand-{relaxed,curled,open,thumbs}-{l,r}  hands cut from frames 0 (relaxed), 3 (curled), 4 (open palm), 5 (thumbs-up),
//   rotated about the wrist so each registers on its forearm at rest; "l" hands from other frames are mirrored.
//   manifest.json  elbow / shoulder / wrist anchor points, forearm axis, joint radius (228x288 coordinates).
// Needs Playwright and the dev server:  node scripts/make-stan-articulated.mjs http://localhost:3000 public/stan/articulated/
import { chromium } from "playwright";
import fs from "node:fs";
const BASE = process.argv[2] ?? "http://localhost:3000";
const OUT = (process.argv[3] ?? "public/stan/articulated/").replace(/[\\/]?$/, "/"); fs.mkdirSync(OUT, { recursive: true });
const b = await chromium.launch(); const p = await b.newPage();
await p.goto(BASE + "/offline.html");
const res = await p.evaluate(async () => {
  const W = 228, H = 288;
  const load = async (u) => { const im = new Image(); im.src = u; await im.decode(); return im; };
  const spr = await load("/stan/stan-sprite.webp"), rig = await load("/stan/stan-rig.webp");
  const frame = (f) => { const c = document.createElement("canvas"); c.width = W; c.height = H; const x = c.getContext("2d", { willReadFrequently: true }); x.drawImage(spr, f * W, 0, W, H, 0, 0, W, H); return x.getImageData(0, 0, W, H); };
  const toURL = (d) => { const c = document.createElement("canvas"); c.width = W; c.height = H; c.getContext("2d").putImageData(d, 0, 0); return c.toDataURL("image/png"); };
  const blank = () => new ImageData(W, H);
  const inPoly = (poly, x, y) => { let c = false; for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) { const [xi, yi] = poly[i], [xj, yj] = poly[j]; if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) c = !c; } return c; };
  const idx = (x, y) => (y * W + x) * 4;
  const white = (d, x, y) => { const i = idx(x, y); const r = d.data[i], g = d.data[i + 1], bl = d.data[i + 2]; return d.data[i + 3] > 140 && Math.min(r, g, bl) > 150 && Math.max(r, g, bl) - Math.min(r, g, bl) < 45; };
  const yellow = (d, x, y) => { const i = idx(x, y); const r = d.data[i], g = d.data[i + 1], bl = d.data[i + 2]; return d.data[i + 3] > 140 && r > 170 && g > 110 && g < 200 && bl < 90; };
  // connected component of `test` pixels inside rect, seeded at the largest blob
  const comp = (d, test, rect) => {
    const [x0, y0, x1, y1] = rect; const seen = new Uint8Array(W * H); let best = null;
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
      if (seen[y * W + x] || !test(d, x, y)) continue;
      const st = [[x, y]], pts = []; seen[y * W + x] = 1;
      while (st.length) { const [cx, cy] = st.pop(); pts.push([cx, cy]); for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const nx = cx + dx, ny = cy + dy; if (nx < x0 || nx >= x1 || ny < y0 || ny >= y1 || seen[ny * W + nx] || !test(d, nx, ny)) continue; seen[ny * W + nx] = 1; st.push([nx, ny]); } }
      if (!best || pts.length > best.length) best = pts;
    }
    return best || [];
  };
  const dilate = (pts, r) => { const m = new Uint8Array(W * H); for (const [x, y] of pts) for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) { if (dx * dx + dy * dy > r * r + 1) continue; const nx = x + dx, ny = y + dy; if (nx >= 0 && ny >= 0 && nx < W && ny < H) m[ny * W + nx] = 1; } return m; };
  const maskFromPts = (pts) => { const m = new Uint8Array(W * H); for (const [x, y] of pts) m[y * W + x] = 1; return m; };
  // Edges made by cutting through opaque artwork (not the character's own silhouette) are feathered over ~2px so a rotated piece has no hard line.
  const cutSoft = (d, m) => { const o = blank(); for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const k = y * W + x; if (!m[k] || !d.data[k * 4 + 3]) continue; let inside = 0, tot = 0, opaqueOut = false;
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) { const nx = x + dx, ny = y + dy; if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue; tot++; const q = ny * W + nx; if (m[q]) inside++; else if (d.data[q * 4 + 3] > 200) opaqueOut = true; }
    const f = inside / tot; const a = d.data[k * 4 + 3] * (opaqueOut ? Math.min(1, Math.max(0, (f - 0.35) / 0.4)) : 1); o.data.set(d.data.subarray(k * 4, k * 4 + 3), k * 4); o.data[k * 4 + 3] = a; } return o; };
  const cut = (d, m) => { const o = blank(); for (let k = 0; k < W * H; k++) if (m[k] && d.data[k * 4 + 3]) { o.data.set(d.data.subarray(k * 4, k * 4 + 4), k * 4); } return o; };
  const centroid = (pts) => { let sx = 0, sy = 0; for (const [x, y] of pts) { sx += x; sy += y; } return [sx / pts.length, sy / pts.length]; };

  // ---- hand extraction: white blob + the yellow cuff beside it -> axis and wrist anchor
  const handOf = (f, rect, cuffRect) => {
    const d = frame(f);
    const hp = comp(d, white, rect);
    // the white blob plus its shaded underside: low-saturation, non-cuff pixels within 3px of it
    const hm = dilate(hp, 1); { const wide = dilate(hp, 7); for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const k = y * W + x; if (hm[k] || !wide[k]) continue; const i4 = k * 4; const r = d.data[i4], g = d.data[i4 + 1], bl = d.data[i4 + 2]; const lum = (r + g + bl) / 3; if (d.data[i4 + 3] > 40 && Math.max(r, g, bl) - Math.min(r, g, bl) < 60 && lum > 80) hm[k] = 1; }
      // fill pin-holes (closing): a transparent pixel with hand on both sides stays part of the hand
      for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) { const k = y * W + x; if (hm[k] || !d.data[k * 4 + 3]) continue; let c = 0; for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) c += hm[(y + dy) * W + x + dx]; if (c >= 3) hm[k] = 1; } }
    const near = dilate(hp, 16); const cp = []; const sd = d;
    for (let y = cuffRect[1]; y < cuffRect[3]; y++) for (let x = cuffRect[0]; x < cuffRect[2]; x++) if (near[y * W + x] && yellow(sd, x, y)) cp.push([x, y]);
    const C = centroid(cp), Hc = centroid(hp);
    let ax = Hc[0] - C[0], ay = Hc[1] - C[1]; let n = Math.hypot(ax, ay); ax /= n; ay /= n;
    const sl = []; for (let y = Math.max(0, Math.round(C[1] - 34)); y < Math.min(H, Math.round(C[1] + 34)); y++) for (let x = Math.max(0, Math.round(C[0] - 34)); x < Math.min(W, Math.round(C[0] + 34)); x++) {
      const i4 = idx(x, y); const lum = (d.data[i4] + d.data[i4 + 1] + d.data[i4 + 2]) / 3; if (d.data[i4 + 3] < 200 || lum > 75) continue;
      const dx = x - C[0], dy = y - C[1]; if (dx * dx + dy * dy < 100 || dx * dx + dy * dy > 34 * 34) continue; if (dx * ax + dy * ay > -4) continue; if (Math.abs(-dx * ay + dy * ax) > 14) continue; sl.push([x, y]); }
    if (sl.length > 40) { const S2 = centroid(sl); let bx = Hc[0] - S2[0], by = Hc[1] - S2[1]; n = Math.hypot(bx, by); ax = bx / n; ay = by / n; }
    let tmin = 1e9; for (const [x, y] of hp) tmin = Math.min(tmin, x * ax + y * ay);
    const tc = C[0] * ax + C[1] * ay; const Wp = [C[0] + ax * (tmin - tc), C[1] + ay * (tmin - tc)];
    return { f, d, hp, hm, C, Hc, axis: [ax, ay], wrist: Wp, cuffN: cp.length };
  };
  const ARM_L = [[68, 152], [12, 152], [12, 243], [63, 243], [63, 206], [68, 200]];
  const ARM_R = [[138, 152], [200, 152], [200, 243], [143, 243], [143, 186], [138, 176]];
  const f0 = frame(0);
  const handsSrc = {
    "relaxed-r": handOf(0, [130, 196, 200, 246], [120, 170, 205, 215]),
    "relaxed-l": handOf(0, [10, 196, 76, 246], [10, 170, 100, 215]),
    "curled-r": handOf(3, [140, 90, 205, 150], [120, 120, 210, 175]),
    "open-r": handOf(4, [150, 55, 228, 145], [130, 110, 225, 170]),
    "thumbs-r": handOf(5, [140, 100, 195, 175], [120, 120, 200, 200]),
  };
  const info = {}; for (const [k, h] of Object.entries(handsSrc)) info[k] = { n: h.hp.length, cuff: h.cuffN, C: h.C.map((v) => +v.toFixed(1)), H: h.Hc.map((v) => +v.toFixed(1)), axis: h.axis.map((v) => +v.toFixed(3)), wrist: h.wrist.map((v) => +v.toFixed(1)) };
  const out = { info, png: {} };

  // ---- arm segmentation (existing pixels only): upper arm = shoulder..elbow + a round joint cap; forearm = elbow..cuff with 16px of overlap under the cap
  const OV = 16;
  const arms = {
    r: { poly: ARM_R, S: [132, 158], hand: handsSrc["relaxed-r"] },
    l: { poly: ARM_L, S: [70, 158], hand: handsSrc["relaxed-l"] },
  };
  const layers = {}; const manifest = { canvas: [W, H], arms: {} };
  for (const [side, a] of Object.entries(arms)) {
    const C = a.hand.C; let ux = C[0] - a.S[0], uy = C[1] - a.S[1]; const un = Math.hypot(ux, uy); ux /= un; uy /= un;
    const E = [a.S[0] + (C[0] - a.S[0]) * 0.52, a.S[1] + (C[1] - a.S[1]) * 0.52];
    const armM = new Uint8Array(W * H); for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (f0.data[idx(x, y) + 3] && inPoly(a.poly, x + 0.5, y + 0.5)) armM[y * W + x] = 1;
    // sleeve width across the axis at the elbow
    const px = -uy, py = ux; let wcount = 0; for (let t = -40; t <= 40; t += 0.5) { const x = Math.round(E[0] + px * t), y = Math.round(E[1] + py * t); if (armM[y * W + x]) wcount += 0.5; }
    const R = Math.min(Math.max(wcount / 2, 13), 16); const ELEN = Math.hypot(E[0] - a.S[0], E[1] - a.S[1]);
    const up = new Uint8Array(W * H), fo = new Uint8Array(W * H);
    // the forearm keeps a 2px rim of the relaxed hand under the cuff, so there is never a seam at the wrist
    const hmCore = new Uint8Array(W * H); for (let y = 2; y < H - 2; y++) for (let x = 2; x < W - 2; x++) { let all = 1; for (let dy = -2; dy <= 2 && all; dy++) for (let dx = -2; dx <= 2; dx++) if (!a.hand.hm[(y + dy) * W + x + dx]) { all = 0; break; } hmCore[y * W + x] = all; }
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const k = y * W + x; if (!armM[k]) continue; const pr = (x - E[0]) * ux + (y - E[1]) * uy; const dd = Math.hypot(x - E[0], y - E[1]);
      const perp = Math.abs(-(x - E[0]) * uy + (y - E[1]) * ux);
      if (pr <= 0 || dd <= R) up[k] = 1;
      if ((pr >= 0 || dd <= R) && perp <= 18 && !hmCore[k]) fo[k] = 1; }
    a.used = new Uint8Array(W * H); for (let k = 0; k < W * H; k++) a.used[k] = up[k] | fo[k] | a.hand.hm[k]; a.armM = armM;
    layers["upperarm-" + side] = cutSoft(f0, up); layers["forearm-" + side] = cutSoft(f0, fo);
    manifest.arms[side] = { shoulder: a.S, elbow: E.map((v) => +v.toFixed(1)), wrist: a.hand.wrist.map((v) => +v.toFixed(1)), axis: [+ux.toFixed(3), +uy.toFixed(3)], jointRadius: +R.toFixed(1) };
    a.E = E; a.u = [ux, uy];
  }
  // ---- hands registered to each forearm's rest position (rotated about the wrist anchor so each hand's own forearm direction matches this arm's)
  const variants = { relaxed: null, curled: "curled-r", open: "open-r", thumbs: "thumbs-r" };
  const handPng = {};
  for (const [side, a] of Object.entries(arms)) {
    const tgt = a.hand; const a0 = Math.atan2(tgt.axis[1], tgt.axis[0]);
    for (const [vn, key] of Object.entries(variants)) {
      const src = key ? handsSrc[key] : (side === "r" ? handsSrc["relaxed-r"] : handsSrc["relaxed-l"]);
      const mirror = key && side === "l";
      const cutImg = cutSoft(src.d, src.hm);
      const sc = document.createElement("canvas"); sc.width = W; sc.height = H; sc.getContext("2d").putImageData(cutImg, 0, 0);
      let wv = src.wrist, av = src.axis;
      const oc = document.createElement("canvas"); oc.width = W; oc.height = H; const ox = oc.getContext("2d"); ox.imageSmoothingQuality = "high";
      if (!key) { ox.drawImage(sc, 0, 0); }
      else {
        if (mirror) { wv = [W - wv[0], wv[1]]; av = [-av[0], av[1]]; }
        const delta = a0 - Math.atan2(av[1], av[0]);
        ox.translate(tgt.wrist[0], tgt.wrist[1]); ox.rotate(delta); ox.translate(-wv[0], -wv[1]);
        if (mirror) { ox.translate(W, 0); ox.scale(-1, 1); }
        ox.drawImage(sc, 0, 0);
      }
      layers["hand-" + vn + "-" + side] = ox.getImageData(0, 0, W, H);
    }
  }
  // ---- body + head come straight from the shipped rig atlas (unchanged)
  const rc = document.createElement("canvas"); rc.width = rig.width; rc.height = rig.height; const rx = rc.getContext("2d", { willReadFrequently: true }); rx.drawImage(rig, 0, 0);
  const slice = (i) => rx.getImageData(i * W, 0, W, H);
  layers["body"] = slice(0); layers["head"] = slice(3);
  // Pixels the old one-piece arm polygons carried that are really torso (hoodie hem, hip) go back to the body layer, so nothing is lost or dragged along.
  { const bd = layers["body"].data, add = [];
    for (const a of Object.values(arms)) for (let k = 0; k < W * H; k++) if (a.armM[k] && !a.used[k] && !arms.r.used[k] && !arms.l.used[k] && bd[k * 4 + 3] === 0 && (f0.data[k * 4] + f0.data[k * 4 + 1] + f0.data[k * 4 + 2]) / 3 < 100) add.push(k);
    const isAdd = new Set(add);
    for (const k of add) { const x = k % W, y = (k - x) / W; let n = 0; for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { if (!dx && !dy) continue; const q = (y + dy) * W + x + dx; if (bd[q * 4 + 3] > 0 || isAdd.has(q)) n++; } if (n >= 6) bd.set(f0.data.subarray(k * 4, k * 4 + 4), k * 4); } }
  // ---- exactness check: assemble neutral (all relaxed) and diff against production frame 0
  const comp2 = document.createElement("canvas"); comp2.width = W; comp2.height = H; const cx = comp2.getContext("2d");
  const put = (d) => { const c = document.createElement("canvas"); c.width = W; c.height = H; c.getContext("2d").putImageData(d, 0, 0); cx.drawImage(c, 0, 0); };
  for (const n of ["body", "head", "forearm-r", "forearm-l", "hand-relaxed-r", "hand-relaxed-l", "upperarm-r", "upperarm-l"]) put(layers[n]);
  const ng = cx.getImageData(0, 0, W, H); let maxd = 0, nbad = 0, tot = 0;
  for (let k = 0; k < W * H; k++) { const aA = f0.data[k * 4 + 3], aB = ng.data[k * 4 + 3]; if (!aA && !aB) continue; tot++; let m = Math.abs(aA - aB); if (aA > 0 && aB > 0) for (let c = 0; c < 3; c++) m = Math.max(m, Math.abs(f0.data[k * 4 + c] - ng.data[k * 4 + c])); if (m > 24) nbad++; maxd = Math.max(maxd, m); }
  out.check = { pixels: tot, over24: nbad, maxDiff: maxd };
  out.manifest = manifest; out.hands = info;
  for (const [n, d] of Object.entries(layers)) out.png[n] = toURL(d);
  out.png["neutral"] = comp2.toDataURL("image/png"); out.png["original"] = toURL(f0);
  // debug: masks overlay for each source frame
  for (const [k, h] of Object.entries(handsSrc)) { const o = blank(); o.data.set(h.d.data); for (let q = 0; q < W * H; q++) if (h.hm[q]) { o.data[q * 4] = Math.min(255, o.data[q * 4] + 120); } out.png["dbg-" + k] = toURL(o); }
  return out;
});
console.log(JSON.stringify({check:res.check,manifest:res.manifest},null,1));
for (const [k, v] of Object.entries(res.png)) { if (k.startsWith("dbg-") || k === "neutral" || k === "original") { if (process.env.DEBUG) fs.writeFileSync(OUT + "../_" + k + ".png", Buffer.from(v.split(",")[1], "base64")); continue; } fs.writeFileSync(OUT + k + ".png", Buffer.from(v.split(",")[1], "base64")); }
fs.writeFileSync(OUT + "manifest.json", JSON.stringify({ ...res.manifest, hands: res.hands, check: res.check }, null, 1));
await b.close();
