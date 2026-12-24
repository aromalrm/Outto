"use client";

import { useEffect, useRef } from "react";

/**
 * Procedural 1-bit pixel scene: dithered sky, horizon hills, water with
 * reflections and paper planes leaving dotted trails. Rendered at low
 * resolution into a canvas and scaled up with `image-rendering: pixelated`.
 */

const BAYER8 = [
  [0, 32, 8, 40, 2, 34, 10, 42],
  [48, 16, 56, 24, 50, 18, 58, 26],
  [12, 44, 4, 36, 14, 46, 6, 38],
  [60, 28, 52, 20, 62, 30, 54, 22],
  [3, 35, 11, 43, 1, 33, 9, 41],
  [51, 19, 59, 27, 49, 17, 57, 25],
  [15, 47, 7, 39, 13, 45, 5, 37],
  [63, 31, 55, 23, 61, 29, 53, 21],
].map((r) => r.map((v) => (v + 0.5) / 64));

// Paper plane seen from above, nose pointing right (direction of travel).
const PLANE_SPRITE = [
  "##..........",
  ".####.......",
  "..#######...",
  "...#########",
  "..##.#.##...",
  ".#.##.......",
  "##..........",
];

function mulberry32(seed: number) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function smoothNoise(rand: () => number, n: number) {
  const pts = Array.from({ length: n + 1 }, () => rand());
  return (t: number) => {
    const x = Math.max(0, Math.min(0.9999, t)) * n;
    const i = Math.floor(x);
    const f = x - i;
    const s = f * f * (3 - 2 * f);
    return pts[i] * (1 - s) + pts[i + 1] * s;
  };
}

const DEFAULT_SUN = { x: 0.76, y: 0.42, r: 0.075 };

export type SceneProps = {
  /** logical pixel width (canvas resolution) */
  w?: number;
  h?: number;
  seed?: number;
  /** 0..1 horizon position from top */
  horizon?: number;
  planes?: number;
  sun?: { x: number; y: number; r: number } | null;
  /** darkness of the sky at the top, 0..1 */
  skyTop?: number;
  /** fade the bottom edge into paper */
  fadeBottom?: boolean;
  /** invert ink/paper (white art on black) */
  invert?: boolean;
  animate?: boolean;
  className?: string;
  label?: string;
};

export function PixelScene({
  w = 320,
  h = 140,
  seed = 7,
  horizon = 0.58,
  planes = 4,
  sun = DEFAULT_SUN,
  skyTop = 0.62,
  fadeBottom = true,
  invert = false,
  animate = true,
  className,
  label = "Pixel art of paper planes flying over a horizon",
}: SceneProps) {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    canvas.width = w;
    canvas.height = h;

    const rand = mulberry32(seed);
    const hy = Math.round(h * horizon);
    const hillL = smoothNoise(rand, 6);
    const hillR = smoothNoise(rand, 7);
    const far = smoothNoise(rand, 18);
    const cloud = smoothNoise(rand, 9);
    const sunX = sun ? sun.x * w : -999;
    const sunY = sun ? sun.y * h : -999;
    const sunR = sun ? sun.r * w : 0;

    // Static intensity field (1 = ink)
    const base = new Float32Array(w * h);
    const hillHeight = (x: number) => {
      const t = x / w;
      const left = Math.max(0, 1 - t / 0.28) ** 1.4 * (0.55 + 0.45 * hillL(t / 0.28)) * h * 0.22;
      const right = Math.max(0, (t - 0.74) / 0.26) ** 1.3 * (0.55 + 0.45 * hillR((t - 0.74) / 0.26)) * h * 0.26;
      const ridge = far(t) * h * 0.035 + h * 0.008;
      return Math.max(left, right, ridge);
    };
    const hills = Array.from({ length: w }, (_, x) => hillHeight(x));

    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        let v: number;
        if (y < hy) {
          const t = y / hy;
          v = skyTop * (1 - t) ** 1.25 + 0.04;
          // soft cloud bands
          const band = cloud((x / w + y / h * 0.3) % 1);
          if (Math.abs(t - 0.32 - band * 0.18) < 0.025) v -= 0.16;
          if (sun) {
            const d = Math.hypot(x - sunX, (y - sunY) * 1.05);
            if (d < sunR - 1.2) v = 0;
            else if (d < sunR) v = 1; // crisp ring so the sun reads on a light sky
            else v -= Math.max(0, 0.22 * (1 - (d - sunR) / (sunR * 2.2)));
          }
          if (hy - y < hills[x]) v = 0.94;
        } else {
          const t = (y - hy) / (h - hy);
          const wave = Math.sin(y * 1.7 + x * 0.045) * 0.5 + Math.sin(y * 0.6 - x * 0.02) * 0.5;
          // reflection of hills
          const reflect = y - hy < hills[Math.min(w - 1, Math.max(0, Math.round(x + wave * 2)))] * 0.7;
          v = reflect ? 0.72 - t * 0.5 : 0.34 * (1 - t) + 0.06;
          v += wave * 0.07;
          // sun glitter column
          if (sun && Math.abs(x - sunX + wave * 3) < sunR * (0.9 + t * 1.8)) v -= 0.32 * (1 - t * 0.6);
          // horizontal streaks
          if ((y * 7 + Math.floor(x / 11)) % 23 === 0) v -= 0.18;
          if (fadeBottom) v *= Math.max(0, 1 - t ** 1.6 * 1.15);
        }
        base[y * w + x] = Math.max(0, Math.min(1, v));
      }
    }

    // Paper planes: x0, y0, speed, phase, trail length
    const fleet = Array.from({ length: planes }, (_, i) => ({
      x0: rand() * w,
      y: h * (0.12 + rand() * Math.max(0.1, horizon - 0.32)),
      speed: 6 + rand() * 10,
      bob: rand() * Math.PI * 2,
      trail: 18 + Math.floor(rand() * 40),
      scale: i % 3 === 0 ? 2 : 1,
    }));

    const img = ctx.createImageData(w, h);
    const ink = invert ? [254, 254, 254] : [6, 6, 6];
    const paper = invert ? [6, 6, 6] : [254, 254, 254];

    const draw = (time: number) => {
      const field = base.slice();
      const overlay = new Uint8Array(w * h); // 1 = force ink, 2 = force paper
      const sec = time / 1000;

      for (const p of fleet) {
        const span = w + 120;
        const px = ((p.x0 + sec * p.speed) % span) - 60;
        const py = p.y + Math.sin(sec * 0.8 + p.bob) * 2;
        const sw = PLANE_SPRITE[0].length * p.scale;
        const sh = PLANE_SPRITE.length * p.scale;
        // dotted trail
        for (let i = 2; i < p.trail; i += 3) {
          const tx = Math.round(px - i);
          const ty = Math.round(py + sh / 2 + Math.sin((px - i) * 0.08 + p.bob) * 1.5);
          if (tx >= 0 && tx < w && ty >= 0 && ty < h) overlay[ty * w + tx] = field[ty * w + tx] > 0.5 ? 2 : 1;
        }
        // sprite with 1px paper halo
        for (let sy = -1; sy <= sh; sy++) {
          for (let sx = -1; sx <= sw; sx++) {
            const X = Math.round(px + sx);
            const Y = Math.round(py + sy);
            if (X < 0 || X >= w || Y < 0 || Y >= h) continue;
            const row = PLANE_SPRITE[Math.floor(sy / p.scale)];
            const on = row && row[Math.floor(sx / p.scale)] === "#";
            if (on) overlay[Y * w + X] = 1;
            else if (overlay[Y * w + X] === 0) overlay[Y * w + X] = 2;
          }
        }
      }

      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const i = y * w + x;
          let on = field[i] > BAYER8[y & 7][x & 7];
          if (overlay[i] === 1) on = true;
          else if (overlay[i] === 2) on = false;
          const c = on ? ink : paper;
          img.data[i * 4] = c[0];
          img.data[i * 4 + 1] = c[1];
          img.data[i * 4 + 2] = c[2];
          img.data[i * 4 + 3] = 255;
        }
      }
      ctx.putImageData(img, 0, 0);
    };

    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (!animate || reduce) {
      draw(4000);
      return;
    }
    let raf = 0;
    let last = 0;
    const loop = (t: number) => {
      if (t - last > 83) {
        draw(t);
        last = t;
      }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [w, h, seed, horizon, planes, sun, skyTop, fadeBottom, invert, animate]);

  return (
    <canvas
      ref={ref}
      role="img"
      aria-label={label}
      className={`pixelated block h-full w-full object-cover ${className ?? ""}`}
    />
  );
}
