// Small helpers for drawing pixel art in code. Nothing here is a downloaded
// picture: every texture in the town is painted when the page opens.

export const PIXELS = 16; // pixels to one unit (one map cell), everywhere

/** The same numbers every time for the same seed. */
export function random(seed) {
  let state = 2166136261;
  for (const letter of String(seed)) state = Math.imul(state ^ letter.charCodeAt(0), 16777619);
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let n = Math.imul(state ^ (state >>> 15), 1 | state);
    n = (n + Math.imul(n ^ (n >>> 7), 61 | n)) ^ n;
    return ((n ^ (n >>> 14)) >>> 0) / 4294967296;
  };
}

/** A fixed random number from 0 to 1 for a point on a grid. */
export function hash(x, y, salt = 0) {
  let n = (Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263) + Math.imul(salt | 0, 1274126177)) | 0;
  n = Math.imul(n ^ (n >>> 13), 1274126177);
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
}

/** Smooth random hills between 0 and 1. */
export function noise(x, y, salt = 0) {
  const x0 = Math.floor(x), y0 = Math.floor(y);
  const u = (x - x0) ** 2 * (3 - 2 * (x - x0)), v = (y - y0) ** 2 * (3 - 2 * (y - y0));
  const top = hash(x0, y0, salt) * (1 - u) + hash(x0 + 1, y0, salt) * u;
  const bottom = hash(x0, y0 + 1, salt) * (1 - u) + hash(x0 + 1, y0 + 1, salt) * u;
  return top * (1 - v) + bottom * v;
}

export const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const two = (n) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, '0');
export const hex = ([r, g, b]) => `#${two(r)}${two(g)}${two(b)}`;

export function mix(a, b, amount) {
  const from = rgb(a), to = rgb(b);
  return hex(from.map((n, i) => n + (to[i] - n) * amount));
}

/** Shadows lean blue and highlights lean yellow, as pixel artists do it. */
export const darker = (colour, amount = 0.25) => mix(colour, '#1d1b3a', amount);
export const lighter = (colour, amount = 0.25) => mix(colour, '#fff3c4', amount);

export function canvas(width, height) {
  const element = document.createElement('canvas');
  element.width = width;
  element.height = height;
  return element;
}

/** A canvas with a tiny set of tools for placing single pixels. */
export function easel(width, height) {
  const element = canvas(width, height);
  const pen = element.getContext('2d', { willReadFrequently: true });
  return {
    element,
    pen,
    width,
    height,
    rect(x, y, w, h, colour) {
      pen.fillStyle = colour;
      pen.fillRect(Math.round(x), Math.round(y), Math.round(w), Math.round(h));
    },
    dot(x, y, colour) {
      pen.fillStyle = colour;
      pen.fillRect(Math.round(x), Math.round(y), 1, 1);
    },
    /** A round blob, drawn row by row so that its edge stays crisp. */
    blob(cx, cy, rx, ry, colour) {
      pen.fillStyle = colour;
      for (let y = Math.ceil(cy - ry); y <= cy + ry; y++) {
        const half = rx * Math.sqrt(Math.max(0, 1 - ((y - cy) / ry) ** 2));
        pen.fillRect(Math.round(cx - half), y, Math.max(1, Math.round(half * 2)), 1);
      }
    },
    /** Set every pixel from a function that returns [r, g, b, a?] or null. */
    each(paint) {
      const image = pen.getImageData(0, 0, width, height);
      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          const i = (y * width + x) * 4;
          const colour = paint(x, y, image.data.subarray(i, i + 4));
          if (!colour) continue;
          image.data[i] = colour[0];
          image.data[i + 1] = colour[1];
          image.data[i + 2] = colour[2];
          image.data[i + 3] = colour[3] ?? 255;
        }
      }
      pen.putImageData(image, 0, 0);
    },
  };
}

/** Put a dark edge round a drawing, tinted by whatever it surrounds. */
export function outline(board, strength = 0.62) {
  const { width, height, pen } = board;
  const before = pen.getImageData(0, 0, width, height).data;
  const at = (x, y) => (x < 0 || y < 0 || x >= width || y >= height || before[(y * width + x) * 4 + 3] < 128
    ? null : before.subarray((y * width + x) * 4, (y * width + x) * 4 + 3));
  board.each((x, y, now) => {
    if (now[3] >= 128) return null;
    const near = at(x, y + 1) || at(x, y - 1) || at(x - 1, y) || at(x + 1, y);
    return near ? [near[0] * (1 - strength), near[1] * (1 - strength), near[2] * (1 - strength) + 12, 255] : null;
  });
}
