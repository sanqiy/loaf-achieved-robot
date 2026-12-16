// Loaf Achieved: A Flour-Dusted Robot's First Sourdough
//
// Draws the whole picture programmatically: a tiny software rasterizer
// (signed-distance shapes with anti-aliased edges, painted back to front)
// renders a 1024x1024 scene, and a hand-rolled PNG encoder writes it to
// /output/entry.png (falling back to ./entry.png). No image assets, no
// network, fully deterministic.
//
// Scene: a tiny earnest kitchen robot, apron and face dusted white from a
// lost fight with a flour bag, one glowing eye squinting with pride, both
// arms hoisting a board whose lopsided sourdough loaf leans and sags over
// the edge as if it might slide off.

import { mkdirSync, writeFileSync } from "node:fs";
import { deflateSync } from "node:zlib";

const W = 1024;
const H = 1024;
const px = new Float32Array(W * H * 3);

type RGB = [number, number, number];
const hex = (s: string): RGB => [
  parseInt(s.slice(1, 3), 16),
  parseInt(s.slice(3, 5), 16),
  parseInt(s.slice(5, 7), 16),
];
const mix = (a: RGB, b: RGB, t: number): RGB => [
  a[0] + (b[0] - a[0]) * t,
  a[1] + (b[1] - a[1]) * t,
  a[2] + (b[2] - a[2]) * t,
];
const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);

// Paint every pixel in a bounding box whose signed distance `sdf` is
// inside the shape, with a 1px smooth edge. `shade` picks the colour.
function paint(
  x0: number, y0: number, x1: number, y1: number,
  sdf: (x: number, y: number) => number,
  shade: (x: number, y: number) => RGB,
  alpha = 1,
) {
  const ix0 = Math.max(0, Math.floor(x0)), ix1 = Math.min(W - 1, Math.ceil(x1));
  const iy0 = Math.max(0, Math.floor(y0)), iy1 = Math.min(H - 1, Math.ceil(y1));
  for (let y = iy0; y <= iy1; y++) {
    for (let x = ix0; x <= ix1; x++) {
      const cov = clamp01(0.5 - sdf(x + 0.5, y + 0.5)) * alpha;
      if (cov <= 0) continue;
      const c = shade(x + 0.5, y + 0.5);
      const i = (y * W + x) * 3;
      px[i] += (c[0] - px[i]) * cov;
      px[i + 1] += (c[1] - px[i + 1]) * cov;
      px[i + 2] += (c[2] - px[i + 2]) * cov;
    }
  }
}

const solid = (c: RGB) => () => c;
const vGrad = (top: RGB, bot: RGB, y0: number, y1: number) =>
  (_x: number, y: number) => mix(top, bot, clamp01((y - y0) / (y1 - y0)));

// --- signed-distance shapes -------------------------------------------------
const circle = (cx: number, cy: number, r: number) => (x: number, y: number) =>
  Math.hypot(x - cx, y - cy) - r;

function ellipse(cx: number, cy: number, rx: number, ry: number, rot = 0) {
  const cos = Math.cos(rot), sin = Math.sin(rot);
  return (x: number, y: number) => {
    const dx = x - cx, dy = y - cy;
    const lx = (dx * cos + dy * sin) / rx;
    const ly = (-dx * sin + dy * cos) / ry;
    return (Math.hypot(lx, ly) - 1) * Math.min(rx, ry);
  };
}

function rrect(cx: number, cy: number, hw: number, hh: number, r: number, rot = 0) {
  const cos = Math.cos(rot), sin = Math.sin(rot);
  return (x: number, y: number) => {
    const dx = x - cx, dy = y - cy;
    const lx = Math.abs(dx * cos + dy * sin) - (hw - r);
    const ly = Math.abs(-dx * sin + dy * cos) - (hh - r);
    return Math.hypot(Math.max(lx, 0), Math.max(ly, 0)) +
      Math.min(Math.max(lx, ly), 0) - r;
  };
}

function capsule(xa: number, ya: number, xb: number, yb: number, r: number) {
  const vx = xb - xa, vy = yb - ya;
  const len2 = vx * vx + vy * vy;
  return (x: number, y: number) => {
    const t = clamp01(((x - xa) * vx + (y - ya) * vy) / len2);
    return Math.hypot(x - (xa + vx * t), y - (ya + vy * t)) - r;
  };
}

// Union of shapes (for blobs like the sagging loaf and flour clouds).
const union = (...fs: Array<(x: number, y: number) => number>) =>
  (x: number, y: number) => Math.min(...fs.map((f) => f(x, y)));

// A curved stroke through points, as chained capsules.
function stroke(pts: Array<[number, number]>, r: number) {
  const segs = [];
  for (let i = 0; i + 1 < pts.length; i++)
    segs.push(capsule(pts[i][0], pts[i][1], pts[i + 1][0], pts[i + 1][1], r));
  return union(...segs);
}

// Arc points, angles in radians, y down.
function arc(cx: number, cy: number, r: number, a0: number, a1: number, n = 24) {
  const pts: Array<[number, number]> = [];
  for (let i = 0; i <= n; i++) {
    const a = a0 + ((a1 - a0) * i) / n;
    pts.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]);
  }
  return pts;
}

// Four-point sparkle star.
function sparkle(cx: number, cy: number, r: number) {
  const pts: Array<[number, number]> = [];
  for (let i = 0; i < 8; i++) {
    const a = (Math.PI / 4) * i - Math.PI / 2;
    const rad = i % 2 === 0 ? r : r * 0.28;
    pts.push([cx + rad * Math.cos(a), cy + rad * Math.sin(a)]);
  }
  return polygon(pts);
}

function polygon(pts: Array<[number, number]>) {
  return (x: number, y: number) => {
    let inside = false;
    let d = Infinity;
    for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
      const [xi, yi] = pts[i], [xj, yj] = pts[j];
      if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi)
        inside = !inside;
      const vx = xj - xi, vy = yj - yi;
      const t = clamp01(((x - xi) * vx + (y - yi) * vy) / (vx * vx + vy * vy || 1));
      d = Math.min(d, Math.hypot(x - (xi + vx * t), y - (yi + vy * t)));
    }
    return inside ? -d : d;
  };
}

// Deterministic pseudo-random for flour specks (fixed seed: same picture
// on every run).
let seed = 20261217;
const rand = () => {
  seed = (seed * 1664525 + 1013904223) >>> 0;
  return seed / 4294967296;
};

// --- palette ----------------------------------------------------------------
const wallTop = hex("#f9e3bb"), wallBot = hex("#eda96f");
const wood = hex("#a96a3c"), woodDark = hex("#7d4a26"), woodLight = hex("#c98a52");
const cream = hex("#fff6e8"), flour = hex("#ffffff");
const teal = hex("#3f9d96"), tealDark = hex("#2b726c"), tealLight = hex("#7fc9c0");
const metal = hex("#e8e2d4"), metalShade = hex("#c9bda6");
const screen = hex("#26343f"), glow = hex("#ffc94d"), glowSoft = hex("#ffe9a8");
const crustTop = hex("#e8a84e"), crustBot = hex("#a85e24"), crustPale = hex("#f6cf8d");
const blush = hex("#f49a8a"), red = hex("#d95f4b");

// --- kitchen backdrop -------------------------------------------------------
paint(0, 0, W, H, () => -1, vGrad(wallTop, wallBot, 0, H));

// Window, upper left, with morning sun and curtains.
paint(58, 66, 318, 392, rrect(188, 229, 130, 163, 26), solid(hex("#8a5a34")));
paint(74, 82, 302, 376, rrect(188, 229, 114, 147, 18),
  vGrad(hex("#cdeef7"), hex("#fdf3cf"), 82, 376));
paint(196, 96, 292, 192, circle(244, 144, 44), solid(hex("#ffd968")));
paint(210, 110, 278, 178, circle(244, 144, 34), solid(hex("#ffe89a")));
paint(180, 82, 196, 376, rrect(188, 229, 7, 147, 4), solid(hex("#8a5a34")));
paint(74, 220, 302, 236, rrect(188, 229, 114, 7, 4), solid(hex("#8a5a34")));
for (const s of [-1, 1]) {
  const cx = 188 + s * 122;
  paint(cx - 34, 56, cx + 34, 330,
    union(ellipse(cx, 150, 19, 96), ellipse(cx - s * 4, 268, 15, 66)),
    vGrad(hex("#e2785f"), hex("#c4523d"), 56, 330));
}

// Shelf with jars, upper right.
paint(712, 404, 982, 434, rrect(847, 419, 135, 13, 6), solid(wood));
paint(712, 426, 982, 438, rrect(847, 430, 135, 5, 3), solid(woodDark));
const jars: Array<[number, number, number, string]> = [
  [756, 356, 32, "#f2c14e"], [830, 342, 38, "#e2785f"],
  [904, 360, 30, "#7fb069"], [954, 376, 21, "#f6e3c5"],
];
for (const [jx, jy, jr, col] of jars) {
  paint(jx - jr, jy - jr - 16, jx + jr, 410,
    rrect(jx, (jy + 410) / 2, jr, (410 - jy) / 2, 12),
    vGrad(mix(hex(col), cream, 0.35), hex(col), jy, 410));
  paint(jx - jr, jy - 22, jx + jr, jy + 2, rrect(jx, jy - 10, jr * 0.82, 11, 6),
    solid(woodDark));
  paint(jx - jr * 0.55, jy + 6, jx - jr * 0.2, 400,
    rrect(jx - jr * 0.38, (jy + 400) / 2, jr * 0.16, (400 - jy) / 2, 8),
    solid(cream), 0.35);
}

// Bunting across the top.
const buntCols = ["#e2785f", "#f2c14e", "#7fb069", "#5aa9c9", "#e88bb0"];
for (let i = 0; i < 9; i++) {
  const x = 356 + i * 72;
  const y = 44 + Math.sin((i / 8) * Math.PI) * 34;
  paint(x - 4, y - 4, x + 64, y + 66,
    polygon([[x, y], [x + 60, y + 4], [x + 30, y + 62]]),
    solid(hex(buntCols[i % buntCols.length])), 0.92);
}

// Counter: wooden top the robot stands behind, plank lines, front face.
paint(0, 806, W, H, () => -1, vGrad(woodLight, wood, 806, H));
paint(0, 806, W, 836, () => -1, solid(mix(woodLight, cream, 0.25)));
for (const y of [884, 952]) paint(0, y, W, y + 5, () => -1, solid(woodDark), 0.55);
for (let i = 0; i < 6; i++)
  paint(90 + i * 170, 840, 95 + i * 170, H, () => -1, solid(woodDark), 0.3);

// Soft shadow the robot casts on the counter.
paint(300, 812, 724, 896, ellipse(512, 854, 212, 40), solid(hex("#5d3a1e")), 0.35);

// Tipped-over flour bag, lower left, spilling its contents.
paint(96, 700, 330, 880,
  union(rrect(205, 792, 96, 74, 22, -0.32), ellipse(288, 838, 52, 30, -0.3)),
  vGrad(hex("#f3e2c2"), hex("#ddbd8d"), 700, 880));
paint(150, 690, 300, 760, rrect(222, 724, 84, 22, 10, -0.32), solid(hex("#e6c491")));
paint(158, 742, 256, 842, ellipse(207, 792, 42, 38, -0.32), solid(red), 0.9);
paint(180, 764, 234, 820, ellipse(207, 792, 24, 21, -0.32), solid(cream));
paint(196, 772, 220, 812, ellipse(208, 792, 11, 17, -0.32), solid(hex("#e8a84e")));
paint(238, 820, 470, 900, ellipse(352, 862, 112, 30), solid(flour), 0.95);
paint(286, 806, 420, 868, ellipse(352, 838, 66, 24), solid(flour));

// Mixing bowl and rolling pin, lower right, kept quiet.
paint(742, 786, 958, 884,
  union(ellipse(850, 836, 104, 46), rrect(850, 806, 104, 16, 8)),
  vGrad(hex("#5aa9c9"), hex("#3a7ca0"), 786, 884));
paint(758, 782, 942, 826, ellipse(850, 804, 92, 20), solid(hex("#f6e3c5")));
paint(640, 880, 968, 934, capsule(676, 908, 932, 896, 17),
  vGrad(hex("#e0aa6e"), wood, 880, 934));
paint(636, 892, 700, 924, capsule(646, 910, 684, 908, 9), solid(woodDark));
paint(908, 878, 972, 910, capsule(924, 897, 962, 895, 9), solid(woodDark));

// --- the robot ---------------------------------------------------------------
// Legs and feet peeking below the apron, on the counter.
for (const s of [-1, 1]) {
  paint(512 + s * 74 - 26, 792, 512 + s * 74 + 26, 862,
    rrect(512 + s * 74, 826, 24, 36, 12), solid(tealDark));
  paint(512 + s * 80 - 46, 842, 512 + s * 80 + 46, 884,
    ellipse(512 + s * 80, 864, 46, 19), solid(red));
}

// Body: rounded enamel torso.
paint(382, 500, 642, 848, rrect(512, 674, 128, 172, 64),
  (x, y) => mix(vGrad(tealLight, teal, 500, 848)(x, y), tealDark,
    clamp01((Math.abs(x - 512) - 60) / 90) * 0.55));
// Belly panel and its little gauge.
paint(440, 640, 584, 800, rrect(512, 720, 70, 78, 30), solid(cream), 0.92);
paint(478, 676, 546, 744, circle(512, 710, 33), solid(metalShade));
paint(486, 684, 538, 736, circle(512, 710, 25), solid(cream));
paint(508, 688, 544, 716, capsule(512, 710, 533, 694, 4), solid(red));
paint(504, 702, 520, 718, circle(512, 710, 7), solid(woodDark));

// Apron over the torso: bib, skirt, straps, pocket — all flour-dusted.
paint(414, 540, 610, 852,
  union(
    polygon([[448, 548], [576, 548], [612, 846], [412, 846]]),
    rrect(512, 560, 66, 34, 14),
  ),
  vGrad(hex("#fffaf0"), hex("#f0e2cb"), 540, 852));
paint(430, 520, 486, 600, capsule(452, 528, 470, 592, 11), solid(hex("#f0e2cb")));
paint(538, 520, 594, 600, capsule(572, 528, 554, 592, 11), solid(hex("#f0e2cb")));
paint(462, 726, 562, 812, rrect(512, 769, 48, 40, 12), solid(hex("#f7ecd6")));
paint(462, 726, 562, 748, rrect(512, 737, 48, 10, 5), solid(hex("#e3cfa9")));
// A wooden spoon tucked in the pocket.
paint(528, 656, 580, 760, capsule(556, 700, 544, 752, 7), solid(wood));
paint(534, 640, 582, 700, ellipse(558, 670, 21, 29, 0.25), solid(woodLight));

// Arms raised high, holding the board. Drawn before the head so the
// shoulders tuck behind it.
for (const s of [-1, 1]) {
  const handX = 512 + s * 218, handY = s < 0 ? 322 : 288;
  paint(Math.min(512 + s * 118, handX) - 44, handY - 44,
    Math.max(512 + s * 118, handX) + 44, 620,
    stroke([[512 + s * 116, 588], [512 + s * 196, 452], [handX, handY + 16]], 30),
    vGrad(tealLight, tealDark, handY, 620));
  // Cuff of flour where the arm meets the hand.
  paint(handX - 40, handY - 8, handX + 40, handY + 52,
    circle(handX, handY + 22, 34), solid(flour), 0.85);
}

// Head: a domed tin with ear caps and an antenna.
paint(336, 356, 392, 476, rrect(364, 416, 26, 56, 18), solid(red));
paint(632, 356, 688, 476, rrect(660, 416, 26, 56, 18), solid(red));
paint(352, 258, 672, 548, rrect(512, 404, 158, 142, 92),
  (x, y) => mix(vGrad(hex("#fdf8ec"), metal, 262, 546)(x, y), metalShade,
    clamp01((Math.abs(x - 512) - 84) / 80) * 0.6));
paint(500, 196, 524, 282, capsule(512, 276, 512, 214, 7), solid(metalShade));
paint(478, 158, 546, 226, sparkle(512, 192, 34), solid(glow));
paint(494, 174, 530, 210, circle(512, 192, 13), solid(glowSoft));
// A proud tuft of flour sitting on the dome like a chef's hat gone wrong.
paint(420, 238, 612, 330,
  union(ellipse(512, 282, 88, 40), ellipse(462, 264, 46, 34),
    ellipse(560, 266, 42, 30), ellipse(512, 252, 44, 30)),
  solid(flour), 0.96);

// Face screen.
paint(396, 322, 628, 510, rrect(512, 416, 114, 92, 46),
  vGrad(hex("#33465a"), screen, 322, 510));
// Left eye: big, glowing, hopeful.
paint(418, 362, 510, 454, circle(464, 408, 44), solid(glow), 0.35);
paint(430, 374, 498, 442, circle(464, 408, 33), solid(glow));
paint(444, 388, 484, 428, circle(464, 408, 19), solid(hex("#7a4a12")));
paint(448, 382, 472, 406, circle(460, 394, 9), solid(flour));
// Right eye: squinting shut with pride, a happy arc.
paint(522, 378, 606, 436, stroke(arc(564, 424, 34, Math.PI * 1.12, Math.PI * 1.88), 9),
  solid(glow));
// Raised brow over the squint, and a small open smile.
paint(526, 344, 604, 382, stroke(arc(565, 392, 40, Math.PI * 1.18, Math.PI * 1.72), 7),
  solid(glowSoft), 0.9);
paint(470, 440, 554, 506, stroke(arc(512, 452, 38, Math.PI * 0.18, Math.PI * 0.82), 9),
  solid(glow));
paint(496, 472, 528, 500, ellipse(512, 486, 15, 10), solid(hex("#e88bb0")));
// Blush, and flour smudged across the screen.
paint(404, 436, 472, 486, ellipse(438, 461, 32, 17), solid(blush), 0.75);
paint(552, 436, 620, 486, ellipse(586, 461, 32, 17), solid(blush), 0.75);
paint(560, 322, 640, 392,
  union(ellipse(604, 348, 34, 20, 0.5), ellipse(582, 368, 22, 14, 0.4)),
  solid(flour), 0.8);
paint(384, 452, 452, 512, ellipse(414, 484, 30, 18, -0.4), solid(flour), 0.65);

// --- the board and the lopsided loaf -----------------------------------------
// Board, tilted so the heavy end dips toward the viewer's left.
paint(238, 238, 796, 356, rrect(517, 296, 272, 27, 24, -0.055),
  vGrad(hex("#d99a5b"), wood, 250, 344));
paint(252, 300, 782, 348, rrect(517, 322, 258, 12, 10, -0.055), solid(woodDark), 0.5);
// Hands gripping the underside.
for (const s of [-1, 1]) {
  const handX = 512 + s * 218, handY = s < 0 ? 322 : 288;
  paint(handX - 38, handY - 30, handX + 38, handY + 38,
    circle(handX, handY + 4, 34), vGrad(metal, metalShade, handY - 30, handY + 38));
  for (let f = -1; f <= 1; f++)
    paint(handX + f * 20 - 12, handY - 34, handX + f * 20 + 12, handY + 6,
      capsule(handX + f * 20, handY - 26, handX + f * 20, handY - 2, 10),
      solid(metal));
}

// The loaf: a great golden dome whose left side sags and droops over the
// board's edge, clearly about to slide. Shaded by height for a baked crust.
const loafShape = union(
  ellipse(534, 184, 198, 94, -0.06),
  ellipse(362, 240, 84, 72, 0.4),    // the sagging, drooping end
  ellipse(664, 168, 96, 72, -0.1),   // the proud high end
  ellipse(520, 238, 196, 46, -0.03), // belly settling onto the board
);
paint(240, 70, 800, 340, loafShape, (x, y) => {
  const t = clamp01((y - 92) / 220);
  let c = mix(crustTop, crustBot, t * t);
  // Warm highlight toward the upper right.
  const hi = clamp01(1 - Math.hypot(x - 620, y - 130) / 300);
  c = mix(c, crustPale, hi * 0.45);
  return c;
});
// Pale under-baked patch where the sag stretched thin.
paint(272, 196, 452, 322, ellipse(362, 258, 84, 52, 0.35), solid(crustPale), 0.55);
// Scoring slashes opening along the top, cream inside.
for (const [sx, sy, len] of [[440, 142, 44], [536, 122, 50], [630, 132, 42]] as const) {
  paint(sx - len, sy - 26, sx + len, sy + 26,
    capsule(sx - len * 0.8, sy + 16, sx + len * 0.8, sy - 16, 15),
    solid(hex("#8a4d1a")), 0.85);
  paint(sx - len, sy - 24, sx + len, sy + 24,
    capsule(sx - len * 0.78, sy + 14, sx + len * 0.78, sy - 18, 9),
    solid(hex("#fbe8c4")));
}
// A dusting of flour left on the crust, heavier on the sag.
paint(300, 84, 760, 240,
  union(ellipse(500, 122, 170, 40, -0.05), ellipse(366, 196, 74, 34, 0.3),
    ellipse(656, 112, 80, 30, -0.1)),
  solid(flour), 0.5);
// Crumbs tumbling off the drooping end.
for (const [cx, cy, r] of [[292, 330, 9], [318, 372, 7], [272, 398, 6],
  [340, 416, 5], [300, 448, 4]] as const)
  paint(cx - r, cy - r, cx + r, cy + r, circle(cx, cy, r), solid(crustTop), 0.95);

// --- flour everywhere ---------------------------------------------------------
// Puffs still hanging in the air around the robot.
const puffs: Array<[number, number, number, number]> = [
  [300, 470, 52, 0.5], [724, 440, 58, 0.5], [262, 580, 40, 0.42],
  [762, 566, 44, 0.42], [356, 330, 34, 0.45], [684, 318, 30, 0.45],
];
for (const [cx, cy, r, a] of puffs) {
  paint(cx - r * 1.7, cy - r * 1.2, cx + r * 1.7, cy + r * 1.2,
    union(ellipse(cx, cy, r * 1.25, r * 0.78),
      ellipse(cx - r * 0.7, cy + r * 0.2, r * 0.62, r * 0.5),
      ellipse(cx + r * 0.72, cy + r * 0.16, r * 0.58, r * 0.46)),
    solid(flour), a);
}
// Speckles on the apron, head and arms; drifting motes in the light.
for (let i = 0; i < 340; i++) {
  const zone = rand();
  let x: number, y: number;
  if (zone < 0.45) { x = 420 + rand() * 190; y = 552 + rand() * 292; }       // apron
  else if (zone < 0.65) { x = 366 + rand() * 292; y = 272 + rand() * 260; }  // head
  else { x = 180 + rand() * 664; y = 120 + rand() * 640; }                   // air
  const r = 1.6 + rand() * 4.6;
  paint(x - r, y - r, x + r, y + r, circle(x, y, r), solid(flour),
    zone < 0.65 ? 0.85 : 0.5);
}
// A big proud handprint of flour on the apron skirt.
paint(448, 770, 540, 856, ellipse(494, 818, 34, 30, 0.2), solid(flour), 0.8);
for (let f = 0; f < 4; f++) {
  const fx = 464 + f * 20;
  paint(fx - 10, 742, fx + 10, 800, capsule(fx, 792, fx + (f - 1.5) * 6, 752, 8),
    solid(flour), 0.8);
}

// Sparkles of triumph around the loaf.
for (const [cx, cy, r] of [[238, 150, 26], [812, 196, 30], [764, 92, 20],
  [300, 84, 18], [852, 320, 18]] as const)
  paint(cx - r, cy - r, cx + r, cy + r, sparkle(cx, cy, r), solid(glowSoft), 0.95);

// Gentle vignette to keep the eye on robot and loaf.
for (let y = 0; y < H; y++) {
  for (let x = 0; x < W; x++) {
    const d = Math.hypot(x - 512, y - 470) / 760;
    const v = clamp01((d - 0.72) / 0.5) * 0.3;
    if (v <= 0) continue;
    const i = (y * W + x) * 3;
    px[i] += (90 - px[i]) * v;
    px[i + 1] += (48 - px[i + 1]) * v;
    px[i + 2] += (24 - px[i + 2]) * v;
  }
}

// --- PNG encoder --------------------------------------------------------------
const crcTable = new Int32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  crcTable[n] = c;
}
function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++)
    c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}

const raw = Buffer.alloc(H * (1 + W * 3));
for (let y = 0; y < H; y++) {
  raw[y * (1 + W * 3)] = 0; // filter: none
  for (let x = 0; x < W; x++) {
    const src = (y * W + x) * 3;
    const dst = y * (1 + W * 3) + 1 + x * 3;
    raw[dst] = Math.round(clamp01(px[src] / 255) * 255);
    raw[dst + 1] = Math.round(clamp01(px[src + 1] / 255) * 255);
    raw[dst + 2] = Math.round(clamp01(px[src + 2] / 255) * 255);
  }
}
const ihdr = Buffer.alloc(13);
ihdr.writeUInt32BE(W, 0);
ihdr.writeUInt32BE(H, 4);
ihdr[8] = 8; // bit depth
ihdr[9] = 2; // colour type: RGB
const png = Buffer.concat([
  Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
  chunk("IHDR", ihdr),
  chunk("IDAT", deflateSync(raw, { level: 9 })),
  chunk("IEND", Buffer.alloc(0)),
]);

let outPath = "/output/entry.png";
try {
  mkdirSync("/output", { recursive: true });
  writeFileSync(outPath, png);
} catch {
  outPath = "./entry.png";
  writeFileSync(outPath, png);
}
console.log(`Loaf achieved: wrote ${W}x${H} PNG (${png.length} bytes) to ${outPath}`);
