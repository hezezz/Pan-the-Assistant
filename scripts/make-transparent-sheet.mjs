import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import jpeg from 'jpeg-js';
import { PNG } from 'pngjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');

const SRC_PATH = path.join(ROOT, 'assets', 'pan-emotions-grid.jpg');
const OUT_PATH = path.join(ROOT, 'assets', 'pan-emotions-transparent.png');

const rawJpeg = fs.readFileSync(SRC_PATH);
const decoded = jpeg.decode(rawJpeg, { useTArray: true });
const { width: srcW, height: srcH, data: srcData } = decoded;

const COLS = 5;
const ROWS = 6;

// Measured non-uniform sticker bands in 853x1024 grid (excludes all bottom text labels)
const X_BANDS = [
  [8, 174],
  [186, 342],
  [344, 506],
  [514, 672],
  [678, 844],
];
const Y_BANDS = [
  [10, 154],
  [186, 323],
  [354, 492],
  [525, 661],
  [692, 840],
  [848, 989],
];

// Output cell 180x160 (exact 9:8 aspect ratio -> 900x960 total sheet)
const OUT_CELL_W = 180;
const OUT_CELL_H = 160;
const MAX_CONTENT_W = 152;
const MAX_CONTENT_H = 132;
const MOAT_MIN_PX = 10;
const outW = OUT_CELL_W * COLS;
const outH = OUT_CELL_H * ROWS;

const png = new PNG({ width: outW, height: outH });

function colorDist(r, g, b, br, bg, bb) {
  const dr = r - br;
  const dg = g - bg;
  const db = b - bb;
  return Math.sqrt(dr * dr + dg * dg + db * db);
}

function sampleCreamBackground(x0, y0, x1, y1) {
  const corners = [
    [x0, y0],
    [x1, y0],
    [x0, y1],
    [x1, y1],
  ];
  const creamSamples = [];
  for (const [cx, cy] of corners) {
    const idx = (cy * srcW + cx) * 4;
    const r = srcData[idx];
    const g = srcData[idx + 1];
    const b = srcData[idx + 2];
    if (colorDist(r, g, b, 253, 248, 241) < 35) {
      creamSamples.push([r, g, b]);
    }
  }
  const pool = creamSamples.length > 0 ? creamSamples : [[253, 248, 241]];
  let sr = 0;
  let sg = 0;
  let sb = 0;
  for (const [r, g, b] of pool) {
    sr += r;
    sg += g;
    sb += b;
  }
  return [sr / pool.length, sg / pool.length, sb / pool.length];
}

for (let row = 0; row < ROWS; row++) {
  const [y0, y1] = Y_BANDS[row];
  const bandH = y1 - y0 + 1;

  for (let col = 0; col < COLS; col++) {
    const [x0, x1] = X_BANDS[col];
    const bandW = x1 - x0 + 1;
    const [bgR, bgG, bgB] = sampleCreamBackground(x0, y0, x1, y1);

    const buf = new Uint8ClampedArray(bandW * bandH * 4);
    for (let sy = 0; sy < bandH; sy++) {
      for (let sx = 0; sx < bandW; sx++) {
        const sIdx = ((y0 + sy) * srcW + (x0 + sx)) * 4;
        const dIdx = (sy * bandW + sx) * 4;
        buf[dIdx] = srcData[sIdx];
        buf[dIdx + 1] = srcData[sIdx + 1];
        buf[dIdx + 2] = srcData[sIdx + 2];
        buf[dIdx + 3] = 255;
      }
    }

    // BFS flood-fill from all 4 outer edges to remove exterior cream background
    const visited = new Uint8Array(bandW * bandH);
    const isBg = new Uint8Array(bandW * bandH);
    const queue = new Int32Array(bandW * bandH);
    let head = 0;
    let tail = 0;

    const BG_THRESHOLD = 30;

    const trySeed = (x, y) => {
      const p = y * bandW + x;
      if (visited[p]) return;
      const idx = p * 4;
      const d = colorDist(buf[idx], buf[idx + 1], buf[idx + 2], bgR, bgG, bgB);
      if (d <= BG_THRESHOLD) {
        visited[p] = 1;
        isBg[p] = 1;
        queue[tail++] = p;
      }
    };

    for (let x = 0; x < bandW; x++) {
      trySeed(x, 0);
      trySeed(x, bandH - 1);
    }
    for (let y = 0; y < bandH; y++) {
      trySeed(0, y);
      trySeed(bandW - 1, y);
    }

    const dirs = [-1, 1, -bandW, bandW];
    while (head < tail) {
      const p = queue[head++];
      const px = p % bandW;
      for (const delta of dirs) {
        const np = p + delta;
        if (delta === -1 && px === 0) continue;
        if (delta === 1 && px === bandW - 1) continue;
        if (np < 0 || np >= bandW * bandH || visited[np]) continue;
        const idx = np * 4;
        const d = colorDist(buf[idx], buf[idx + 1], buf[idx + 2], bgR, bgG, bgB);
        if (d <= BG_THRESHOLD) {
          visited[np] = 1;
          isBg[np] = 1;
          queue[tail++] = np;
        }
      }
    }

    // Clear exterior bg, strip 2px outermost border specks, and gently feather 1px edges
    for (let y = 0; y < bandH; y++) {
      for (let x = 0; x < bandW; x++) {
        const p = y * bandW + x;
        const idx = p * 4;
        if (isBg[p] || x < 2 || x >= bandW - 2 || y < 2 || y >= bandH - 2) {
          buf[idx + 3] = 0;
        } else {
          let touchesBg = false;
          if (x > 0 && isBg[p - 1]) touchesBg = true;
          else if (x < bandW - 1 && isBg[p + 1]) touchesBg = true;
          else if (y > 0 && isBg[p - bandW]) touchesBg = true;
          else if (y < bandH - 1 && isBg[p + bandW]) touchesBg = true;

          if (touchesBg) {
            const d = colorDist(buf[idx], buf[idx + 1], buf[idx + 2], bgR, bgG, bgB);
            if (d < 54) {
              const alpha = Math.max(0, Math.min(255, Math.round(((d - BG_THRESHOLD) / (54 - BG_THRESHOLD)) * 255)));
              buf[idx + 3] = alpha;
            }
          }
        }
      }
    }

    // Compute tight non-transparent bounding box (alpha > 10)
    let minX = bandW;
    let minY = bandH;
    let maxX = -1;
    let maxY = -1;
    for (let y = 0; y < bandH; y++) {
      for (let x = 0; x < bandW; x++) {
        const a = buf[(y * bandW + x) * 4 + 3];
        if (a > 10) {
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
        } else if (a > 0) {
          buf[(y * bandW + x) * 4 + 3] = 0;
        }
      }
    }

    if (maxX < minX || maxY < minY) {
      throw new Error(`Cell r${row}c${col} produced an empty sprite`);
    }

    const boxW = maxX - minX + 1;
    const boxH = maxY - minY + 1;
    const scale = Math.min(1, MAX_CONTENT_W / boxW, MAX_CONTENT_H / boxH);
    const dstW = Math.max(1, Math.round(boxW * scale));
    const dstH = Math.max(1, Math.round(boxH * scale));
    const offsetX = Math.floor((OUT_CELL_W - dstW) / 2);
    const offsetY = Math.floor((OUT_CELL_H - dstH) / 2);

    // Bilinear resample centered inside the 180x160 cell with guaranteed >=14px transparent moat
    for (let dy = 0; dy < dstH; dy++) {
      const syFloat = minY + (dstH === 1 ? 0 : (dy * (boxH - 1)) / (dstH - 1));
      const sy0 = Math.floor(syFloat);
      const sy1 = Math.min(maxY, sy0 + 1);
      const fy = syFloat - sy0;

      for (let dx = 0; dx < dstW; dx++) {
        const sxFloat = minX + (dstW === 1 ? 0 : (dx * (boxW - 1)) / (dstW - 1));
        const sx0 = Math.floor(sxFloat);
        const sx1 = Math.min(maxX, sx0 + 1);
        const fx = sxFloat - sx0;

        const i00 = (sy0 * bandW + sx0) * 4;
        const i10 = (sy0 * bandW + sx1) * 4;
        const i01 = (sy1 * bandW + sx0) * 4;
        const i11 = (sy1 * bandW + sx1) * 4;

        const w00 = (1 - fx) * (1 - fy);
        const w10 = fx * (1 - fy);
        const w01 = (1 - fx) * fy;
        const w11 = fx * fy;

        const outIdx = ((row * OUT_CELL_H + offsetY + dy) * outW + (col * OUT_CELL_W + offsetX + dx)) * 4;
        png.data[outIdx] = Math.round(buf[i00] * w00 + buf[i10] * w10 + buf[i01] * w01 + buf[i11] * w11);
        png.data[outIdx + 1] = Math.round(
          buf[i00 + 1] * w00 + buf[i10 + 1] * w10 + buf[i01 + 1] * w01 + buf[i11 + 1] * w11,
        );
        png.data[outIdx + 2] = Math.round(
          buf[i00 + 2] * w00 + buf[i10 + 2] * w10 + buf[i01 + 2] * w01 + buf[i11 + 2] * w11,
        );
        png.data[outIdx + 3] = Math.round(
          buf[i00 + 3] * w00 + buf[i10 + 3] * w10 + buf[i01 + 3] * w01 + buf[i11 + 3] * w11,
        );
      }
    }
  }
}

// Strict edge-moat assertion across all 30 cells: zero non-transparent pixels within 10px of any cell edge
for (let row = 0; row < ROWS; row++) {
  for (let col = 0; col < COLS; col++) {
    for (let y = 0; y < OUT_CELL_H; y++) {
      for (let x = 0; x < OUT_CELL_W; x++) {
        if (x < MOAT_MIN_PX || x >= OUT_CELL_W - MOAT_MIN_PX || y < MOAT_MIN_PX || y >= OUT_CELL_H - MOAT_MIN_PX) {
          const idx = ((row * OUT_CELL_H + y) * outW + (col * OUT_CELL_W + x)) * 4;
          if (png.data[idx + 3] > 0) {
            throw new Error(`Cell r${row}c${col} has non-transparent pixel inside ${MOAT_MIN_PX}px moat at (${x},${y}) alpha=${png.data[idx + 3]}`);
          }
        }
      }
    }
  }
}

const outBuf = PNG.sync.write(png, { colorType: 6 });
fs.writeFileSync(OUT_PATH, outBuf);
console.log(`Generated ${OUT_PATH} (${outW}x${outH}, ${(outBuf.length / 1024).toFixed(1)} KB) — 30/30 cells passed ${MOAT_MIN_PX}px moat check`);
