import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const W = 1024;
const H = 1024;
const SCALE = 2;
const SW = W * SCALE;
const SH = H * SCALE;
const pixels = new Uint8ClampedArray(SW * SH * 3);

function mix(a, b, t) {
  return Math.round(a + (b - a) * t);
}

function blendAt(index, color, alpha = 1) {
  if (alpha >= 1) {
    pixels[index] = color[0];
    pixels[index + 1] = color[1];
    pixels[index + 2] = color[2];
    return;
  }
  const back = 1 - alpha;
  pixels[index] = Math.round(pixels[index] * back + color[0] * alpha);
  pixels[index + 1] = Math.round(pixels[index + 1] * back + color[1] * alpha);
  pixels[index + 2] = Math.round(pixels[index + 2] * back + color[2] * alpha);
}

function background(top, bottom) {
  for (let y = 0; y < SH; y++) {
    const t = y / (SH - 1);
    const eased = t * t * (3 - 2 * t);
    const r = mix(top[0], bottom[0], eased);
    const g = mix(top[1], bottom[1], eased);
    const b = mix(top[2], bottom[2], eased);
    for (let x = 0, i = y * SW * 3; x < SW; x++, i += 3) {
      pixels[i] = r;
      pixels[i + 1] = g;
      pixels[i + 2] = b;
    }
  }
}

function ellipse(cx, cy, rx, ry, color, alpha = 1, rotation = 0) {
  cx *= SCALE; cy *= SCALE; rx *= SCALE; ry *= SCALE;
  const c = Math.cos(rotation);
  const s = Math.sin(rotation);
  const ex = Math.sqrt(rx * rx * c * c + ry * ry * s * s);
  const ey = Math.sqrt(rx * rx * s * s + ry * ry * c * c);
  const minX = Math.max(0, Math.floor(cx - ex));
  const maxX = Math.min(SW - 1, Math.ceil(cx + ex));
  const minY = Math.max(0, Math.floor(cy - ey));
  const maxY = Math.min(SH - 1, Math.ceil(cy + ey));
  const irx = 1 / rx;
  const iry = 1 / ry;
  for (let y = minY; y <= maxY; y++) {
    const dy = y + 0.5 - cy;
    for (let x = minX; x <= maxX; x++) {
      const dx = x + 0.5 - cx;
      const px = (dx * c + dy * s) * irx;
      const py = (-dx * s + dy * c) * iry;
      if (px * px + py * py <= 1) blendAt((y * SW + x) * 3, color, alpha);
    }
  }
}

function polygon(points, color, alpha = 1) {
  const p = points.map(([x, y]) => [x * SCALE, y * SCALE]);
  let minY = SH - 1;
  let maxY = 0;
  for (const point of p) {
    minY = Math.min(minY, point[1]);
    maxY = Math.max(maxY, point[1]);
  }
  minY = Math.max(0, Math.floor(minY));
  maxY = Math.min(SH - 1, Math.ceil(maxY));
  for (let y = minY; y <= maxY; y++) {
    const scanY = y + 0.5;
    const intersections = [];
    for (let i = 0, j = p.length - 1; i < p.length; j = i++) {
      const [xi, yi] = p[i];
      const [xj, yj] = p[j];
      if ((yi > scanY) !== (yj > scanY)) {
        intersections.push(xi + (scanY - yi) * (xj - xi) / (yj - yi));
      }
    }
    intersections.sort((a, b) => a - b);
    for (let k = 0; k + 1 < intersections.length; k += 2) {
      const from = Math.max(0, Math.ceil(intersections[k]));
      const to = Math.min(SW - 1, Math.floor(intersections[k + 1]));
      for (let x = from; x <= to; x++) blendAt((y * SW + x) * 3, color, alpha);
    }
  }
}

function curvedShape(start, segments, color, alpha = 1, steps = 18) {
  const points = [[start[0], start[1]]];
  let [x0, y0] = start;
  for (const [x1, y1, x2, y2, x3, y3] of segments) {
    for (let n = 1; n <= steps; n++) {
      const t = n / steps;
      const u = 1 - t;
      points.push([
        u * u * u * x0 + 3 * u * u * t * x1 + 3 * u * t * t * x2 + t * t * t * x3,
        u * u * u * y0 + 3 * u * u * t * y1 + 3 * u * t * t * y2 + t * t * t * y3,
      ]);
    }
    x0 = x3; y0 = y3;
  }
  polygon(points, color, alpha);
}

function line(x1, y1, x2, y2, width, color, alpha = 1) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const length = Math.hypot(dx, dy) || 1;
  const nx = -dy * width / (2 * length);
  const ny = dx * width / (2 * length);
  polygon([[x1 + nx, y1 + ny], [x2 + nx, y2 + ny], [x2 - nx, y2 - ny], [x1 - nx, y1 - ny]], color, alpha);
  ellipse(x1, y1, width / 2, width / 2, color, alpha);
  ellipse(x2, y2, width / 2, width / 2, color, alpha);
}

function bezierStroke(start, curve, width, color, alpha = 1, steps = 22) {
  let previous = start;
  const [x0, y0] = start;
  const [x1, y1, x2, y2, x3, y3] = curve;
  for (let n = 1; n <= steps; n++) {
    const t = n / steps;
    const u = 1 - t;
    const next = [
      u * u * u * x0 + 3 * u * u * t * x1 + 3 * u * t * t * x2 + t * t * t * x3,
      u * u * u * y0 + 3 * u * u * t * y1 + 3 * u * t * t * y2 + t * t * t * y3,
    ];
    line(previous[0], previous[1], next[0], next[1], width, color, alpha);
    previous = next;
  }
}

function heart(cx, cy, size, color, alpha = 1) {
  curvedShape([cx, cy + size * 0.78], [
    [cx - size * 0.18, cy + size * 0.56, cx - size, cy + size * 0.13, cx - size * 0.76, cy - size * 0.34],
    [cx - size * 0.55, cy - size * 0.76, cx - size * 0.12, cy - size * 0.57, cx, cy - size * 0.26],
    [cx + size * 0.12, cy - size * 0.57, cx + size * 0.55, cy - size * 0.76, cx + size * 0.76, cy - size * 0.34],
    [cx + size, cy + size * 0.13, cx + size * 0.18, cy + size * 0.56, cx, cy + size * 0.78],
  ], color, alpha, 14);
}

const plum = [88, 56, 72];
const deepBrown = [102, 63, 50];
const gingerDark = [179, 91, 52];
const ginger = [232, 139, 77];
const gingerLight = [247, 178, 105];
const cream = [255, 231, 189];
const blush = [244, 145, 145];
const cardboard = [198, 137, 79];
const cardboardLight = [225, 171, 107];
const cardboardDark = [142, 89, 57];
const aqua = [90, 179, 185];

// Soft peach-and-lilac morning light.
background([250, 218, 221], [190, 184, 221]);
ellipse(512, 400, 440, 440, [255, 238, 216], 0.18);
ellipse(512, 390, 350, 350, [255, 245, 225], 0.16);
ellipse(822, 182, 92, 92, [255, 244, 204], 0.23);
ellipse(822, 182, 60, 60, [255, 246, 211], 0.34);

// Restrained background bokeh and sparkles.
ellipse(143, 227, 31, 31, [255, 247, 234], 0.33);
ellipse(210, 142, 14, 14, [255, 247, 234], 0.36);
ellipse(886, 337, 22, 22, [255, 247, 234], 0.3);
ellipse(107, 466, 17, 17, [255, 247, 234], 0.28);
for (const [x, y, s] of [[763, 105, 12], [913, 261, 10], [126, 343, 11], [281, 94, 8]]) {
  polygon([[x, y - s], [x + s * 0.24, y - s * 0.24], [x + s, y], [x + s * 0.24, y + s * 0.24], [x, y + s], [x - s * 0.24, y + s * 0.24], [x - s, y], [x - s * 0.24, y - s * 0.24]], [255, 247, 224], 0.72);
}

// Grounding shadow and the back of the cardboard box.
ellipse(512, 932, 368, 52, [91, 64, 95], 0.18);
ellipse(512, 918, 320, 33, [91, 64, 95], 0.13);
polygon([[180, 682], [324, 597], [700, 597], [844, 682], [772, 748], [252, 748]], cardboardDark);
polygon([[180, 682], [324, 617], [700, 617], [844, 682], [771, 712], [253, 712]], cardboardLight);
polygon([[252, 712], [771, 712], [730, 768], [294, 768]], [112, 70, 54]);

// A curled tail behind the kitten gives the pose some motion.
bezierStroke([345, 678], [238, 642, 228, 525, 314, 519], 72, deepBrown, 1, 28);
bezierStroke([345, 678], [241, 642, 238, 535, 318, 527], 55, gingerLight, 1, 28);
bezierStroke([300, 574], [273, 556, 269, 538, 287, 520], 14, gingerDark, 0.9, 16);
bezierStroke([281, 612], [254, 590, 252, 570, 264, 551], 14, gingerDark, 0.9, 16);

// Kitten body, mostly tucked into the box.
ellipse(510, 648, 184, 190, deepBrown);
ellipse(510, 644, 169, 180, gingerLight);
ellipse(445, 627, 76, 132, [249, 190, 117], 0.42, -0.16);

// Ears are layered before the face to form a clean silhouette.
curvedShape([293, 401], [
  [296, 329, 316, 220, 369, 168],
  [401, 209, 435, 260, 466, 317],
  [409, 319, 347, 350, 293, 401],
], deepBrown);
curvedShape([315, 374], [
  [320, 318, 332, 244, 369, 202],
  [390, 238, 412, 273, 434, 319],
  [393, 321, 352, 341, 315, 374],
], ginger);
curvedShape([333, 326], [
  [339, 286, 349, 243, 370, 218],
  [387, 247, 402, 274, 416, 305],
  [383, 302, 358, 311, 333, 326],
], [238, 145, 135]);

curvedShape([558, 317], [
  [590, 260, 624, 209, 655, 168],
  [709, 220, 729, 329, 731, 401],
  [678, 350, 616, 319, 558, 317],
], deepBrown);
curvedShape([590, 319], [
  [612, 273, 634, 238, 655, 202],
  [692, 244, 704, 318, 709, 374],
  [672, 341, 631, 321, 590, 319],
], ginger);
curvedShape([608, 305], [
  [622, 274, 637, 247, 654, 218],
  [675, 243, 685, 286, 691, 326],
  [666, 311, 641, 302, 608, 305],
], [238, 145, 135]);

// Fluffy head outline and scalloped cheek fur.
ellipse(512, 414, 226, 210, deepBrown);
ellipse(512, 410, 214, 200, gingerLight);
ellipse(329, 455, 58, 83, gingerLight, 1, -0.2);
ellipse(695, 455, 58, 83, gingerLight, 1, 0.2);
polygon([[310, 448], [277, 469], [313, 480], [288, 511], [343, 500], [364, 453]], gingerLight);
polygon([[714, 448], [747, 469], [711, 480], [736, 511], [681, 500], [660, 453]], gingerLight);

// Face lighting and tabby forehead marks.
ellipse(458, 352, 120, 125, [255, 202, 127], 0.34, -0.2);
ellipse(432, 444, 95, 112, [255, 214, 145], 0.25);
bezierStroke([512, 221], [512, 258, 512, 288, 512, 318], 20, gingerDark, 0.9, 16);
bezierStroke([460, 232], [469, 261, 483, 281, 491, 311], 17, gingerDark, 0.86, 16);
bezierStroke([564, 232], [555, 261, 541, 281, 533, 311], 17, gingerDark, 0.86, 16);
bezierStroke([404, 271], [423, 290, 432, 306, 439, 331], 13, gingerDark, 0.75, 14);
bezierStroke([620, 271], [601, 290, 592, 306, 585, 331], 13, gingerDark, 0.75, 14);

// Subtle, deterministic fur glints keep the coat soft without cluttering the face.
for (const [x1, y1, x2, y2, width, opacity] of [
  [367, 337, 382, 328, 5, 0.42], [390, 318, 403, 310, 4, 0.34],
  [621, 310, 634, 318, 4, 0.34], [642, 328, 657, 337, 5, 0.42],
  [340, 451, 357, 445, 5, 0.35], [345, 474, 363, 470, 4, 0.3],
  [664, 445, 681, 451, 5, 0.35], [661, 470, 679, 474, 4, 0.3],
  [478, 285, 486, 272, 4, 0.32], [538, 272, 546, 285, 4, 0.32],
]) {
  line(x1, y1, x2, y2, width, cream, opacity);
}

// Big glossy eyes.
ellipse(421, 408, 76, 91, plum);
ellipse(603, 408, 76, 91, plum);
ellipse(423, 416, 59, 72, [96, 111, 92]);
ellipse(601, 416, 59, 72, [96, 111, 92]);
ellipse(425, 426, 45, 58, [53, 58, 57]);
ellipse(599, 426, 45, 58, [53, 58, 57]);
ellipse(397, 379, 24, 30, [255, 252, 240]);
ellipse(577, 379, 24, 30, [255, 252, 240]);
ellipse(438, 436, 10, 13, [255, 249, 229], 0.9);
ellipse(618, 436, 10, 13, [255, 249, 229], 0.9);
ellipse(448, 463, 17, 9, [190, 210, 174], 0.34, -0.25);
ellipse(628, 463, 17, 9, [190, 210, 174], 0.34, 0.25);

// Cream muzzle, heart-like nose, tiny smile and blush.
ellipse(463, 510, 74, 57, cream, 1, 0.1);
ellipse(561, 510, 74, 57, cream, 1, -0.1);
ellipse(380, 492, 42, 18, blush, 0.25, -0.1);
ellipse(644, 492, 42, 18, blush, 0.25, 0.1);
heart(512, 489, 22, [181, 87, 92]);
bezierStroke([511, 506], [507, 527, 486, 532, 472, 522], 7, deepBrown, 0.9, 14);
bezierStroke([513, 506], [517, 527, 538, 532, 552, 522], 7, deepBrown, 0.9, 14);
ellipse(512, 540, 19, 11, [229, 120, 121], 0.88);

// Fine curved whiskers.
bezierStroke([421, 516], [366, 506, 326, 502, 282, 510], 4, deepBrown, 0.6, 15);
bezierStroke([424, 535], [370, 536, 329, 545, 294, 562], 4, deepBrown, 0.55, 15);
bezierStroke([603, 516], [658, 506, 698, 502, 742, 510], 4, deepBrown, 0.6, 15);
bezierStroke([600, 535], [654, 536, 695, 545, 730, 562], 4, deepBrown, 0.55, 15);

// Front of box and its softly shaded panels.
polygon([[150, 704], [874, 704], [815, 951], [209, 951]], cardboardDark);
polygon([[169, 720], [855, 720], [800, 934], [224, 934]], cardboard);
polygon([[169, 720], [512, 738], [512, 934], [224, 934]], [211, 151, 89], 0.55);
polygon([[512, 738], [855, 720], [800, 934], [512, 934]], [177, 113, 69], 0.34);
polygon([[150, 704], [512, 682], [874, 704], [855, 740], [512, 756], [169, 740]], cardboardLight);
line(512, 756, 512, 933, 6, [144, 91, 57], 0.35);
line(226, 912, 800, 912, 5, [132, 81, 55], 0.25);

// Paws spilling over the rim.
ellipse(389, 712, 78, 62, deepBrown, 1, -0.08);
ellipse(389, 704, 69, 55, cream, 1, -0.08);
ellipse(635, 712, 78, 62, deepBrown, 1, 0.08);
ellipse(635, 704, 69, 55, cream, 1, 0.08);
bezierStroke([367, 704], [365, 716, 366, 724, 369, 731], 4, [177, 126, 91], 0.6, 8);
bezierStroke([399, 700], [398, 714, 400, 723, 402, 730], 4, [177, 126, 91], 0.6, 8);
bezierStroke([657, 704], [659, 716, 658, 724, 655, 731], 4, [177, 126, 91], 0.6, 8);
bezierStroke([625, 700], [626, 714, 624, 723, 622, 730], 4, [177, 126, 91], 0.6, 8);

// A treasured teal fish toy tucked under one paw.
ellipse(690, 671, 68, 37, [55, 115, 125], 0.2, -0.2);
ellipse(684, 661, 61, 32, aqua, 1, -0.2);
polygon([[730, 649], [778, 619], [770, 674], [790, 709], [735, 684]], [72, 151, 160]);
ellipse(651, 648, 7, 7, [247, 240, 211]);
ellipse(650, 648, 3, 3, plum);
bezierStroke([676, 647], [690, 660, 701, 666, 718, 669], 5, [232, 223, 180], 0.75, 12);

// Heart seal makes the box read as a loving little delivery.
ellipse(350, 842, 67, 62, [245, 221, 174], 0.95, -0.04);
ellipse(350, 842, 55, 51, [255, 235, 195], 0.8, -0.04);
heart(350, 839, 26, [205, 94, 94]);

// Foreground glints tie the toy and seal into the scene.
for (const [x, y, s] of [[756, 586, 12], [279, 651, 9], [867, 619, 8]]) {
  polygon([[x, y - s], [x + s * 0.22, y - s * 0.22], [x + s, y], [x + s * 0.22, y + s * 0.22], [x, y + s], [x - s * 0.22, y + s * 0.22], [x - s, y], [x - s * 0.22, y - s * 0.22]], [255, 245, 211], 0.82);
}

// Downsample the 2x scene for smooth edges.
const rgb = Buffer.alloc(W * H * 3);
for (let y = 0; y < H; y++) {
  for (let x = 0; x < W; x++) {
    const target = (y * W + x) * 3;
    const a = ((y * 2) * SW + x * 2) * 3;
    const b = a + 3;
    const c = a + SW * 3;
    const d = c + 3;
    rgb[target] = Math.round((pixels[a] + pixels[b] + pixels[c] + pixels[d]) / 4);
    rgb[target + 1] = Math.round((pixels[a + 1] + pixels[b + 1] + pixels[c + 1] + pixels[d + 1]) / 4);
    rgb[target + 2] = Math.round((pixels[a + 2] + pixels[b + 2] + pixels[c + 2] + pixels[d + 2]) / 4);
  }
}

const crcTable = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
  let crc = n;
  for (let k = 0; k < 8; k++) crc = (crc & 1) ? (0xedb88320 ^ (crc >>> 1)) : (crc >>> 1);
  crcTable[n] = crc >>> 0;
}

function crc32(buffer) {
  let crc = 0xffffffff;
  for (const byte of buffer) crc = crcTable[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const name = Buffer.from(type, 'ascii');
  const body = Buffer.concat([name, data]);
  const result = Buffer.alloc(data.length + 12);
  result.writeUInt32BE(data.length, 0);
  body.copy(result, 4);
  result.writeUInt32BE(crc32(body), data.length + 8);
  return result;
}

const raw = Buffer.alloc((W * 3 + 1) * H);
for (let y = 0; y < H; y++) {
  const row = y * (W * 3 + 1);
  raw[row] = 0;
  rgb.copy(raw, row + 1, y * W * 3, (y + 1) * W * 3);
}

const ihdr = Buffer.alloc(13);
ihdr.writeUInt32BE(W, 0);
ihdr.writeUInt32BE(H, 4);
ihdr[8] = 8;
ihdr[9] = 2;
ihdr[10] = 0;
ihdr[11] = 0;
ihdr[12] = 0;
const png = Buffer.concat([
  Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
  chunk('IHDR', ihdr),
  chunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
  chunk('IEND', Buffer.alloc(0)),
]);

const outputDirectory = process.env.MAKEFUN_OUTPUT_DIR || '/output';
fs.mkdirSync(outputDirectory, { recursive: true });
fs.writeFileSync(path.join(outputDirectory, 'entry.png'), png);
