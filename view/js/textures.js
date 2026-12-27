// Paints every surface in the town: ground, walls, roofs, furniture, plants.

import { canvas, darker, easel, hash, lighter, mix, noise, outline, PIXELS, random, rgb } from './pixels.js';

const shade = (colour, amount) => colour.map((n) => n * amount);

// Repeating surfaces ----------------------------------------------------------

/** Rows of brick or stone. Returns a square tile that repeats. */
function masonry(size, { colour, mortar, row, length, vary = 0.18, salt = 1 }) {
  const board = easel(size, size);
  const base = rgb(colour), gap = rgb(mortar);
  board.each((x, y) => {
    const line = Math.floor(y / row);
    const shifted = (x + (line % 2 ? length / 2 : 0) + size) % size;
    const inX = shifted % length, inY = y % row;
    if (inX === 0 || inY === row - 1) return shade(gap, 0.9 + hash(x, y, salt) * 0.15);
    const stone = hash(Math.floor(shifted / length), line, salt);
    const edge = inY === 0 || inX === 1 ? 1.13 : inY === row - 2 ? 0.88 : 1;
    return shade(base, (1 - vary / 2 + stone * vary) * edge * (0.96 + hash(x, y, salt + 9) * 0.08));
  });
  return board.element;
}

function boards(size, colour, width = 8, salt = 3, upright = true) {
  const board = easel(size, size);
  const base = rgb(colour);
  board.each((px, py) => {
    const [x, y] = upright ? [px, py] : [py, px];
    const plank = Math.floor(x / width), inX = x % width;
    const grain = noise(x * 0.9 + plank * 7, y * 0.12, salt);
    const tone = 0.88 + hash(plank, 0, salt) * 0.16 + (grain - 0.5) * 0.18;
    return shade(base, inX === 0 ? 0.55 : inX === 1 ? tone * 1.1 : tone);
  });
  return board.element;
}

function plaster(size, colour, salt = 5) {
  const board = easel(size, size);
  const base = rgb(colour);
  board.each((x, y) => shade(base, 0.95 + noise(x / 6, y / 6, salt) * 0.08 + hash(x, y, salt) * 0.035));
  return board.element;
}

function roofTiles(size, colour, salt = 7) {
  const board = easel(size, size);
  const base = rgb(colour);
  board.each((x, y) => {
    const line = Math.floor(y / 5), inY = y % 5;
    const shifted = (x + (line % 2) * 4) % size, inX = shifted % 8;
    const tile = 0.82 + hash(Math.floor(shifted / 8), line, salt) * 0.3;
    if (inY === 4 || (inY === 3 && (inX === 0 || inX === 7))) return shade(base, 0.5);
    if (inX === 0) return shade(base, 0.62);
    return shade(base, tile * (inY === 0 ? 1.18 : 1));
  });
  return board.element;
}

function metal(size, colour) {
  const board = easel(size, size);
  board.each((x, y) => shade(rgb(colour), 0.92 + hash(x, y, 2) * 0.12));
  return board.element;
}

export const surfaces = {
  brick: (colour) => masonry(64, { colour, mortar: mix(colour, '#d9c9b0', 0.4), row: 4, length: 8 }),
  stone: (colour) => masonry(64, { colour, mortar: darker(colour, 0.35), row: 8, length: 16, vary: 0.14, salt: 4 }),
  rough: (colour) => masonry(64, { colour, mortar: darker(colour, 0.5), row: 6, length: 8, vary: 0.34, salt: 8 }),
  planks: (colour) => boards(64, colour),
  floor: (colour) => boards(64, colour, 6, 11, false),
  timber: (colour) => plaster(64, colour),
  plaster: (colour) => plaster(64, colour, 6),
  roof: (colour) => roofTiles(40, colour),
  metal: (colour) => metal(16, colour),
  tiles(colour) {
    const board = easel(32, 32);
    board.each((x, y) => {
      const light = (Math.floor(x / 8) + Math.floor(y / 8)) % 2;
      const edge = x % 8 === 0 || y % 8 === 0 ? 0.86 : 1;
      return shade(rgb(light ? colour : mix(colour, '#6d5a50', 0.35)), edge * (0.96 + hash(x, y, 3) * 0.06));
    });
    return board.element;
  },
  stripes(colour) {
    const board = easel(16, 16);
    board.each((x) => shade(rgb(x % 16 < 8 ? colour : '#f6ecd6'), x % 8 === 7 ? 0.88 : 1));
    return board.element;
  },
};

// The ground --------------------------------------------------------------------

/** The whole ground as one picture, with a border beyond the map on each side. */
export function paintGround(map, border) {
  const width = map.width + border * 2, depth = map.depth + border * 2;
  const kinds = new Array(width * depth).fill('grass');
  for (const area of map.ground) {
    // Streets and paths that reach the edge of the map carry on past it.
    const from = area.x === 0 ? -border : area.x;
    const to = area.x + area.w === map.width ? map.width + border : area.x + area.w;
    for (let z = area.z; z < area.z + area.d; z++) {
      for (let x = from; x < to; x++) kinds[(z + border) * width + x + border] = area.kind;
    }
  }
  const kindAt = (x, z) => kinds[
    Math.min(depth - 1, Math.max(0, Math.floor(z))) * width + Math.min(width - 1, Math.max(0, Math.floor(x)))];
  const fountain = map.props.find(([kind]) => kind === 'fountain');
  const middle = [(fountain[1] + fountain[3] / 2 + border) * PIXELS, (fountain[2] + fountain[4] / 2 + border) * PIXELS];

  const board = easel(width * PIXELS, depth * PIXELS);
  board.each((px, py) => {
    // Soft things have ragged edges; stone has straight ones.
    const wobble = (noise(px / 5, py / 5, 21) - 0.5) * 0.9, wobble2 = (noise(px / 5, py / 5, 22) - 0.5) * 0.9;
    let kind = kindAt(px / PIXELS, py / PIXELS);
    if (kind === 'grass' || kind === 'path' || kind === 'soil') {
      const near = kindAt(px / PIXELS + wobble, py / PIXELS + wobble2);
      if (near === 'grass' || near === 'path' || near === 'soil') kind = near;
    }
    return ground[kind](px, py, middle);
  });
  return board.element;
}

const GRASS = ['#4e7a3a', '#5a8a41', '#679a49', '#77a852'].map(rgb);
const ground = {
  grass(x, y) {
    const lie = noise(x / 38, y / 38, 1) * 0.6 + noise(x / 11, y / 11, 2) * 0.4;
    const blade = hash(x, y >> 1, 3);
    const tone = Math.max(0, Math.min(3, Math.floor(lie * 4 + (blade > 0.86 ? 1 : blade < 0.12 ? -1 : 0))));
    if (hash(x, y, 4) > 0.9985) return rgb('#f3ead0');
    return GRASS[tone];
  },
  cobbles(x, y) {
    const row = Math.floor(y / 5), inY = y % 5;
    const width = 6 + Math.floor(hash(row, 0, 5) * 2);
    const shifted = x + Math.floor(hash(row, 1, 5) * 9), inX = shifted % width;
    const stone = hash(Math.floor(shifted / width), row, 6);
    const corner = (inX === 1 || inX === width - 1) && (inY === 0 || inY === 3);
    if (inX === 0 || inY === 4 || corner) return shade(rgb('#6b5f56'), 0.85 + hash(x, y, 7) * 0.2);
    const base = stone > 0.8 ? '#a48f78' : stone > 0.45 ? '#94877a' : '#877e78';
    return shade(rgb(base), (0.92 + hash(x, y, 8) * 0.08) * (inY === 0 ? 1.15 : inY === 3 ? 0.87 : 1));
  },
  slabs(x, y) {
    const row = Math.floor(y / 8), shifted = x + (row % 2) * 8;
    const inX = shifted % 16, inY = y % 8;
    if (inX === 0 || inY === 7) return shade(rgb('#8d7f6c'), 0.88 + hash(x, y, 9) * 0.15);
    const stone = 0.9 + hash(Math.floor(shifted / 16), row, 10) * 0.16;
    return shade(rgb('#c2b092'), stone * (inY === 0 || inX === 1 ? 1.07 : 1) * (0.96 + hash(x, y, 11) * 0.07));
  },
  plaza(x, y, [cx, cy]) {
    const dx = x - cx, dy = y - cy, far = Math.hypot(dx, dy);
    const ring = Math.floor(far / 9), inRing = far % 9;
    const pieces = Math.max(8, Math.round(ring * 5));
    const turn = ((Math.atan2(dy, dx) / Math.PI + 1) / 2) * pieces + ring * 0.5;
    const seam = (turn % 1) * ((far * Math.PI * 2) / pieces);
    if (inRing < 1 || seam < 1) return shade(rgb('#8a7862'), 0.9 + hash(x, y, 12) * 0.12);
    const stone = 0.92 + hash(Math.floor(turn), ring, 13) * 0.14;
    const colour = ring % 4 === 3 ? '#b1795a' : ring % 4 === 1 ? '#cdb994' : '#bfa988';
    return shade(rgb(colour), stone * (0.97 + hash(x, y, 14) * 0.06));
  },
  path(x, y) {
    const pebble = hash(x >> 1, y >> 1, 15);
    const tone = 0.93 + noise(x / 9, y / 9, 16) * 0.14;
    return shade(rgb(pebble > 0.95 ? '#a8926d' : pebble < 0.04 ? '#e3cf9f' : '#cdb685'), tone);
  },
  soil(x, y) {
    const furrow = y % 6;
    return shade(rgb('#7a5738'), (furrow < 2 ? 0.74 : furrow === 2 ? 1.16 : 1) * (0.9 + hash(x, y, 17) * 0.2));
  },
};

// House fronts ------------------------------------------------------------------

const GLASS = '#58788c';

/**
 * The front of a building, in two layers: what you see, and what glows at night.
 * `cut` is the height in pixels of the ground floor.
 */
export function paintFront(building, height, cut) {
  const width = building.w * PIXELS, tall = Math.round(height * PIXELS);
  const wall = easel(width, tall), glow = easel(width, tall);
  const tile = surfaces[building.wall](building.colour);
  wall.pen.fillStyle = wall.pen.createPattern(tile, 'repeat');
  wall.pen.fillRect(0, 0, width, tall);
  glow.rect(0, 0, width, tall, '#000000');
  const { trim } = building, dark = darker(trim, 0.35);
  const doorX = building.door * PIXELS;
  const upper = tall - cut;

  // A stone footing, and shade under the eaves
  if (building.wall !== 'stone') wall.pen.drawImage(surfaces.rough('#8f8577'), 0, 0, width, 6, 0, tall - 6, width, 6);
  for (let i = 0; i < 5; i++) {
    wall.pen.fillStyle = `rgba(25, 18, 48, ${0.3 - i * 0.055})`;
    wall.pen.fillRect(0, i, width, 1);
  }

  if (building.wall === 'timber') {
    const beam = trim, beamDark = darker(trim, 0.35);
    const post = (x, y, w, h) => {
      wall.rect(x, y, w, h, beam);
      wall.rect(w > h ? x : x + w - 1, w > h ? y + h - 1 : y, w > h ? w : 1, w > h ? 1 : h, beamDark);
    };
    for (let x = 0; x <= building.w; x++) if (x % 2 === 0 || x === building.w) post(Math.min(width - 3, x * PIXELS - (x ? 1 : 0)), 0, 3, upper);
    post(0, 0, width, 3);
    post(0, upper - 4, width, 5);
    // Diagonal braces in the end bays
    for (let i = 0; i < 22; i++) {
      wall.rect(4 + i, upper - 6 - i, 3, 1, beam);
      wall.rect(width - 7 - i, upper - 6 - i, 3, 1, beam);
    }
    post(0, upper, 3, cut);
    post(width - 3, upper, 3, cut);
  } else {
    wall.rect(0, upper - 2, width, 3, trim);
    wall.rect(0, upper + 1, width, 1, dark);
    // Corner stones
    if (building.wall !== 'planks') {
      for (let y = 0; y < tall - 6; y += 8) {
        const long = (y / 8) % 2 ? 5 : 8;
        wall.rect(0, y, long, 7, trim);
        wall.rect(width - long, y, long, 7, trim);
        wall.rect(0, y + 6, long, 1, dark);
        wall.rect(width - long, y + 6, long, 1, dark);
      }
    }
  }

  const sills = []; // where the upstairs windows are: left, height, width
  const windowAt = (x, y, w, h, arched = false) => {
    wall.rect(x - 2, y - 2, w + 4, h + 4, trim);
    wall.rect(x - 2, y + h + 1, w + 4, 1, dark);
    wall.rect(x, y, w, h, GLASS);
    wall.rect(x, y, w, 2, darker(GLASS, 0.35));
    for (let i = 0; i < Math.min(w, h) - 2; i++) wall.dot(x + w - 3 - i, y + 2 + i, '#a9cbd6');
    glow.rect(x, y, w, h, '#ffc878');
    glow.rect(x, y + Math.floor(h * 0.6), w, Math.ceil(h * 0.4), '#e89a4c');
    const bar = darker(trim, 0.1);
    for (let i = 1; i < Math.round(w / 6); i++) {
      wall.rect(x + Math.round((w * i) / Math.round(w / 6)) - 1, y, 1, h, bar);
      glow.rect(x + Math.round((w * i) / Math.round(w / 6)) - 1, y, 1, h, '#3a2010');
    }
    wall.rect(x, y + Math.floor(h / 2), w, 1, bar);
    glow.rect(x, y + Math.floor(h / 2), w, 1, '#3a2010');
    if (arched) {
      wall.rect(x - 2, y - 4, w + 4, 2, trim);
      wall.rect(x + w / 2 - 1, y - 5, 3, 4, lighter(trim, 0.3));
    }
  };

  // Upstairs
  if (upper > 24) {
    const gap = building.w > 7 ? 2 : 1;
    for (let cell = 0; cell < building.w; cell += 1) {
      if (building.clock && Math.abs(cell - building.door) < 2) continue;
      if (cell % (gap + 1) !== (building.w % (gap + 1) ? 0 : 1) && building.w > 3) continue;
      const x = cell * PIXELS + 3;
      if (x < 8 || x + 10 > width - 8) continue;
      windowAt(x, 10, 10, 16, building.wall === 'stone');
      sills.push([x, tall - 27, 10]);
      if (building.wall !== 'stone') { // shutters
        const shutter = darker(building.roof, 0.05);
        wall.rect(x - 6, 9, 4, 19, shutter);
        wall.rect(x + 12, 9, 4, 19, shutter);
        for (let y = 11; y < 27; y += 3) {
          wall.rect(x - 6, y, 4, 1, darker(shutter, 0.35));
          wall.rect(x + 12, y, 4, 1, darker(shutter, 0.35));
        }
      }
    }
  }

  // The door
  const doorHeight = 36, doorTop = tall - doorHeight;
  const paint = building.awning ?? darker(building.roof, 0.1);
  wall.rect(doorX - 1, doorTop - 3, 18, doorHeight + 3, trim);
  wall.rect(doorX + 1, doorTop, 14, doorHeight, paint);
  wall.rect(doorX + 13, doorTop, 2, doorHeight, darker(paint, 0.35));
  wall.rect(doorX + 3, doorTop + 3, 10, 12, GLASS);
  wall.rect(doorX + 8, doorTop + 3, 1, 12, darker(paint, 0.3));
  glow.rect(doorX + 3, doorTop + 3, 10, 12, '#ffbe6a');
  wall.rect(doorX + 3, doorTop + 19, 10, 13, darker(paint, 0.22));
  wall.rect(doorX + 4, doorTop + 20, 8, 11, lighter(paint, 0.08));
  wall.rect(doorX + 12, doorTop + 18, 2, 2, '#e8c45a');

  // Downstairs windows, big ones for shops
  const runs = [[0, building.door], [building.door + 1, building.w]];
  for (const [from, to] of runs) {
    const room = (to - from) * PIXELS;
    if (room < 16) continue;
    if (building.shopfront) {
      const x = from * PIXELS + 6, w = room - 12;
      if (w < 12) {
        windowAt(x - 1, tall - 32, w + 2, 16);
        continue;
      }
      windowAt(x, tall - 34, w, 20);
      wall.rect(x - 3, tall - 12, w + 6, 7, paint);
      wall.rect(x - 3, tall - 12, w + 6, 1, lighter(paint, 0.3));
      for (let i = x; i < x + w; i += 12) wall.rect(i, tall - 10, 9, 4, darker(paint, 0.2));
      shopWindow(wall, building.id, x, tall - 14, w);
    } else {
      const count = Math.max(1, Math.floor(room / 26));
      for (let i = 0; i < count; i++) {
        const x = Math.round(from * PIXELS + (room * (i + 0.5)) / count) - 5;
        windowAt(x, tall - 32, 11, 17, building.wall === 'stone' || building.id === 'school');
      }
    }
  }
  if (IVY.has(building.id)) ivy(wall, glow, building.id, width, tall);
  return { wall: wall.element, glow: glow.element, sills };
}

const IVY = new Set(['house1', 'library', 'flats', 'pub']);

/** Leaves climbing one corner, thinner towards the top. */
function ivy(wall, glow, id, width, tall) {
  const roll = random(`ivy${id}`), left = roll() > 0.4;
  for (let i = 0; i < 260; i++) {
    const up = roll() ** 1.3, spread = (1 - up * 0.75) * 24;
    const x = roll() * roll() * spread, y = tall - 2 - up * tall * 0.86;
    const size = 1.5 + roll() * 1.8, at = left ? x : width - x;
    const tone = ['#2f5a36', '#3f7440', '#56904a', '#7fae51'][Math.floor(roll() * 3.4)];
    wall.blob(at, y, size, size * 0.8, darker(tone, 0.3));
    wall.blob(at - 0.5, y - 0.6, size * 0.75, size * 0.6, tone);
    glow.rect(at - 2, y - 2, 4, 4, '#000000');
  }
}

/** Things for sale, standing on the window sill. */
function shopWindow(wall, id, x, bottom, width) {
  const roll = random(id);
  for (let at = x + 2; at < x + width - 5; at += 6) {
    if (id === 'bakery') {
      const crust = ['#c98540', '#b06a30', '#dfa75c'][Math.floor(roll() * 3)];
      wall.blob(at + 2, bottom - 2.5, 2.6, 2, crust);
      wall.rect(at + 1, bottom - 4, 2, 1, lighter(crust, 0.45));
    } else if (id === 'cafe') {
      wall.rect(at, bottom - 3, 3, 3, '#f4ead2');
      wall.dot(at + 3, bottom - 2, '#f4ead2');
    } else if (id === 'workshop') {
      const tyre = ['#24242c', '#5a4334'][Math.floor(roll() * 2)];
      for (const edge of [0, 4]) {
        wall.rect(at + 1, bottom - 5 + edge, 3, 1, tyre);
        wall.rect(at + edge, bottom - 4, 1, 3, tyre);
      }
      wall.dot(at + 2, bottom - 3, '#b9c0c6');
    } else {
      const jar = ['#c8453b', '#d79b35', '#5b8a4a', '#8a4f8f'][Math.floor(roll() * 4)];
      wall.rect(at, bottom - 5, 3, 5, jar);
      wall.rect(at, bottom - 6, 3, 1, '#efe6d2');
    }
  }
}

const LETTERS = {
  A: '25755', B: '65656', C: '34443', D: '65556', E: '74647', F: '74644', G: '34553', H: '55755', I: '72227', K: '55655', L: '44447',
  M: '57755', N: '67555', O: '75557', P: '75744', R: '65655', S: '34216', T: '72222', U: '55557', V: '55552', W: '55775', Y: '55222', ' ': '00000',
};

/** A painted sign with real pixel lettering. */
export function paintSign(text, back, ink) {
  const board = easel(text.length * 8 + 10, 18);
  board.rect(0, 0, board.width, 18, ink);
  board.rect(1, 1, board.width - 2, 16, darker(back, 0.25));
  board.rect(2, 2, board.width - 4, 13, back);
  [...text].forEach((letter, index) => {
    [...LETTERS[letter]].forEach((row, y) => {
      for (let x = 0; x < 3; x++) {
        if ((Number(row) >> (2 - x)) & 1) board.rect(6 + index * 8 + x * 2, 4 + y * 2, 2, 2, ink);
      }
    });
  });
  return board.element;
}

export function paintClock() {
  const board = easel(28, 28);
  board.blob(13.5, 13.5, 13.5, 13.5, '#4b3a2c');
  board.blob(13.5, 13.5, 12, 12, '#d8b45a');
  board.blob(13.5, 13.5, 10.5, 10.5, '#f7edd2');
  for (let i = 0; i < 12; i++) {
    const turn = (i / 12) * Math.PI * 2;
    board.rect(13 + Math.sin(turn) * 8.6, 13 - Math.cos(turn) * 8.6, i % 3 ? 1 : 2, i % 3 ? 1 : 2, '#4b3a2c');
  }
  return board.element;
}

export function paintWallpaper(building) {
  const board = easel(32, 48);
  const paper = mix(building.colour, '#f2e3c4', 0.55), stripe = mix(paper, building.roof, 0.16);
  board.each((x, y) => {
    if (y > 40) return shade(rgb(y === 41 ? '#c9a87c' : '#8a6444'), 0.95 + hash(x, y, 1) * 0.08);
    const flower = (x % 16 === 8 && y % 12 === 4) || (x % 16 === 0 && y % 12 === 10);
    return shade(rgb(flower ? darker(stripe, 0.18) : x % 8 < 3 ? stripe : paper), 0.98 + hash(x, y, 2) * 0.04);
  });
  return board.element;
}

// Plants --------------------------------------------------------------------------

const LEAVES = {
  tree: ['#2c4f35', '#3b6b3a', '#558a42', '#7fae51', '#b2cf6a'],
  blossom: ['#8a4a6c', '#b8698a', '#d98fa8', '#f0b7c4', '#fbe0e0'],
  bush: ['#2a4a33', '#3a6638', '#4f8040', '#74a24c', '#a4c463'],
};

export function paintTree(kind, seed) {
  if (kind === 'pine') return paintPine(seed);
  const roll = random(`${kind}${seed}`);
  const board = easel(88, 104);
  const trunk = kind === 'blossom' ? '#5a3d3a' : '#6a4a35';
  for (let y = 50; y < 104; y++) {
    const half = 3 + (y > 96 ? (y - 96) * 0.8 : 0) - (y < 70 ? 0.8 : 0);
    const lean = Math.round(Math.sin(y / 17 + seed) * 1.5);
    board.rect(44 - half + lean, y, half * 2, 1, trunk);
    board.rect(44 + half - 2 + lean, y, 2, 1, darker(trunk, 0.35));
    board.rect(44 - half + lean, y, 1, 1, lighter(trunk, 0.2));
    if (hash(y, seed, 5) > 0.7) board.rect(43 + lean, y, 2, 1, darker(trunk, 0.22));
  }
  for (let i = 0; i < 16; i++) {
    board.rect(44 - 6 - i, 62 - i, 3, 2, trunk);
    board.rect(44 + 4 + i, 66 - i, 3, 2, darker(trunk, 0.25));
  }
  const clumps = [];
  for (let i = 0; i < 30; i++) {
    const turn = roll() * Math.PI * 2, far = Math.sqrt(roll());
    clumps.push([44 + Math.cos(turn) * far * 30, 36 + Math.sin(turn) * far * 24, 9 + roll() * 6]);
  }
  leaves(board, clumps, LEAVES[kind], roll);
  outline(board, 0.72);
  return board.element;
}

export function paintBush(seed) {
  const roll = random(`bush${seed}`);
  const board = easel(28, 24);
  const clumps = Array.from({ length: 9 }, () => [6 + roll() * 16, 10 + roll() * 8, 4 + roll() * 2.5]);
  leaves(board, clumps, LEAVES.bush, roll);
  if (seed % 2) {
    for (let i = 0; i < 9; i++) board.rect(5 + roll() * 18, 6 + roll() * 13, 2, 2, ['#f3d9e2', '#e58fa0'][i % 2]);
  }
  outline(board, 0.7);
  return board.element;
}

/** Clumps of leaves lit from the top left, back ones first. */
function leaves(board, clumps, tones, roll) {
  clumps.sort((a, b) => a[1] - b[1]);
  for (const [x, y, r] of clumps) board.blob(x + 1, y + 3, r, r * 0.86, tones[0]);
  for (const [x, y, r] of clumps) {
    board.blob(x, y, r, r * 0.86, tones[1]);
    board.blob(x - r * 0.14, y - r * 0.16, r * 0.82, r * 0.66, tones[2]);
    board.blob(x - r * 0.3, y - r * 0.34, r * 0.52, r * 0.4, tones[3]);
    // Loose leaves break up the round edges
    for (let i = 0; i < r * 3.4; i++) {
      const turn = roll() * Math.PI * 2, far = r * (0.45 + roll() * 0.62);
      const px = x + Math.cos(turn) * far, py = y + Math.sin(turn) * far * 0.86;
      const tone = Math.sin(turn) < -0.2 && Math.cos(turn) < 0.4 ? 3 + (roll() > 0.55) : roll() > 0.5 ? 1 : 2;
      board.rect(px, py, 2, 1, tones[tone]);
    }
  }
}

function paintPine(seed) {
  const roll = random(`pine${seed}`);
  const board = easel(60, 116);
  board.rect(27, 98, 6, 18, '#5b4031');
  board.rect(31, 98, 2, 18, '#3c2a28');
  const tones = ['#1f3d38', '#2b5344', '#3b6b4c', '#5a8c58'];
  for (let layer = 0; layer < 8; layer++) {
    const top = 92 - layer * 12, half = 27 - layer * 3;
    for (let y = 0; y < 22; y++) {
      const reach = half * (y / 22) + 1;
      for (let x = -reach; x < reach; x++) {
        const fringe = y > 17 && hash(x | 0, layer, seed) > 0.45;
        if (fringe) continue;
        const light = x < -reach * 0.25 ? 2 : x > reach * 0.4 ? 0 : 1;
        const tone = Math.min(3, light + (roll() > 0.82 ? 1 : 0) - (y < 5 && layer < 7 ? 1 : 0));
        board.dot(30 + x, top - 8 + y, tones[Math.max(0, tone)]);
      }
    }
  }
  outline(board, 0.6);
  return board.element;
}

/** Geraniums for a window sill. */
export function paintWindowBox(seed) {
  const board = easel(16, 8);
  const roll = random(`sill${seed}`);
  const petals = [['#e05a5a', '#f08a7a'], ['#f0a7bd', '#fbe0e0'], ['#f0c14f', '#f7e0a0']][seed % 3];
  for (let i = 0; i < 22; i++) board.rect(roll() * 14, 3 + roll() * 5, 2, 2, ['#3b6b3a', '#558a42', '#7fae51'][i % 3]);
  for (let i = 0; i < 9; i++) board.rect(1 + roll() * 13, 1 + roll() * 4, 2, 2, petals[i % 2]);
  return board.element;
}

/** A pigeon: standing, pecking, wings up, wings down. 14 by 12 pixels each. */
export function paintPigeon() {
  const board = easel(56, 12);
  for (const frame of [0, 1, 2, 3]) {
    const b = easel(14, 12), flying = frame > 1, head = frame === 1 ? 6 : 2;
    b.rect(1, 6, 3, 1, '#4c5468'); // tail
    b.rect(3, 5, 6, 3, '#7c869c');
    b.rect(4, 8, 4, 1, '#667087');
    b.rect(4, 5, 3, 1, '#97a1b5');
    b.rect(4, 7, 3, 1, '#434a5e'); // the bar on its wing
    b.rect(8, head + 2, 2, frame === 1 ? 1 : 2, '#4f8a78');
    b.rect(8, head, 3, 2, '#525d76');
    b.dot(9, head, '#f0a04a');
    b.dot(11, head + 1, '#d9cfc0');
    if (frame === 2) b.rect(3, 1, 4, 4, '#97a1b5');
    if (frame === 3) b.rect(3, 8, 4, 3, '#97a1b5');
    if (!flying) for (const x of [5, 7]) b.rect(x, 9, 1, 2, '#c8705a');
    outline(b, 0.4);
    board.pen.drawImage(b.element, frame * 14, 0);
  }
  return board.element;
}

/** A row of little plants to scatter: 8 pictures, 12 by 12 pixels each. */
export function paintTufts() {
  const board = easel(96, 12);
  const roll = random('tufts');
  const petals = [null, null, null, '#f7f2df', '#f0c14f', '#d9655f', '#8f7fd0', '#f0a7bd'];
  petals.forEach((petal, index) => {
    const x0 = index * 12;
    for (let i = 0; i < (petal ? 5 : 9); i++) {
      const x = x0 + 2 + Math.floor(roll() * 8), tall = 3 + Math.floor(roll() * (petal ? 3 : 6));
      const green = ['#4a7a38', '#679a49', '#86b45a'][Math.floor(roll() * 3)];
      board.rect(x, 12 - tall, 1, tall, green);
      if (roll() > 0.5) board.dot(x + (roll() > 0.5 ? 1 : -1), 12 - tall, green);
    }
    if (!petal) return;
    for (let i = 0; i < 3; i++) {
      const x = x0 + 2 + i * 3, y = 3 + Math.floor(roll() * 4);
      board.rect(x, y + 2, 1, 10 - y, '#4a7a38');
      board.rect(x - 1, y, 3, 2, petal);
      board.dot(x, y + 1, index === 4 ? '#a8632c' : '#f5d56a');
    }
  });
  return board.element;
}

export function paintCrop(seed) {
  const board = easel(16, 20);
  const roll = random(`crop${seed}`);
  const kind = seed % 3;
  if (kind === 0) { // beans up a pole
    board.rect(7, 1, 2, 19, '#8a6a42');
    for (let y = 3; y < 19; y += 2) {
      board.rect(3 + roll() * 3, y, 4, 2, '#4f8040');
      board.rect(9 + roll() * 2, y + 1, 4, 2, '#6d9e4b');
      if (roll() > 0.6) board.rect(10, y, 1, 3, '#a9d06a');
    }
  } else if (kind === 1) { // cabbages
    for (const x of [4, 11]) {
      board.blob(x, 16, 4, 3.4, '#5d9a63');
      board.blob(x - 0.5, 15, 2.6, 2.2, '#8cc58a');
      board.dot(x - 1, 14, '#c5e6b0');
    }
  } else { // sunflowers
    for (const x of [4, 11]) {
      board.rect(x, 6, 1, 14, '#4f8040');
      board.rect(x + 1, 13, 2, 1, '#6d9e4b');
      board.blob(x + 0.5, 5, 3, 3, '#f0b93a');
      board.rect(x, 4, 2, 2, '#6b4128');
    }
  }
  outline(board, 0.6);
  return board.element;
}

export function paintReeds() {
  const board = easel(32, 32);
  const roll = random('reeds');
  for (let i = 0; i < 26; i++) {
    const x = 2 + roll() * 28, tall = 14 + roll() * 16;
    board.rect(x, 32 - tall, 1, tall, ['#4f7a48', '#6d9a50', '#3d6242'][i % 3]);
    if (i % 4 === 0) board.rect(x - 0.5, 32 - tall, 2, 5, '#7a4f33');
  }
  return board.element;
}

export function paintScarecrow() {
  const board = easel(26, 34);
  board.rect(12, 8, 2, 26, '#7a5738');
  board.rect(2, 14, 22, 2, '#7a5738');
  board.rect(7, 13, 12, 11, '#9c4a5d');
  board.rect(3, 13, 5, 4, '#9c4a5d');
  board.rect(18, 13, 5, 4, '#7c3a4c');
  board.rect(9, 17, 3, 3, '#d79b35');
  board.rect(8, 5, 10, 8, '#e0c48a');
  board.rect(4, 4, 18, 2, '#a8843f');
  board.rect(8, 0, 10, 4, '#c29a4c');
  board.rect(10, 8, 1, 2, '#2a1c26');
  board.rect(15, 8, 1, 2, '#2a1c26');
  for (const x of [1, 3, 22, 24]) board.rect(x, 16, 1, 4, '#d8b45a');
  outline(board, 0.6);
  return board.element;
}

export function paintDuck() {
  const board = easel(16, 12);
  board.rect(2, 6, 10, 4, '#8a6a4a');
  board.rect(3, 5, 7, 2, '#b39a78');
  board.rect(1, 5, 2, 2, '#efe6d2');
  board.rect(10, 1, 4, 5, '#2f6f52');
  board.rect(10, 5, 4, 1, '#efe6d2');
  board.rect(14, 3, 2, 1, '#e8a93a');
  board.dot(12, 2, '#101018');
  outline(board, 0.55);
  return board.element;
}

/** A sun, a moon or a rain cloud for the clock. 16 by 16 pixels. */
export function paintWeather(kind) {
  const board = easel(16, 16);
  if (kind === 'sun') {
    for (const [x, y] of [[7, 0], [7, 13], [0, 7], [13, 7]]) board.rect(x, y, x === 7 ? 2 : 3, x === 7 ? 3 : 2, '#f0c96a');
    for (const [x, y] of [[2, 2], [12, 2], [2, 12], [12, 12]]) board.rect(x, y, 2, 2, '#d9a93f');
    board.blob(8, 8, 4, 4, '#f0c96a');
    board.blob(7.5, 7.5, 2.6, 2.6, '#fbe7a8');
  } else if (kind === 'moon') {
    board.blob(8, 8, 6, 6, '#dfe4f5');
    board.pen.globalCompositeOperation = 'destination-out';
    board.blob(11, 6, 5, 5, '#000000');
  } else {
    board.blob(5, 6, 4, 3, '#a9b3c9');
    board.blob(10, 5, 4.5, 4, '#c9d1e2');
    board.rect(2, 6, 12, 3, '#a9b3c9');
    for (const [x, y] of [[3, 11], [7, 12], [11, 11]]) board.rect(x, y, 1, 3, '#7fb0dc');
  }
  return board.element;
}

/** A soft round glow for lamps, dust and fireflies. */
export function paintGlow() {
  const element = canvas(64, 64);
  const pen = element.getContext('2d');
  const fade = pen.createRadialGradient(32, 32, 0, 32, 32, 32);
  fade.addColorStop(0, 'rgba(255,255,255,1)');
  fade.addColorStop(0.25, 'rgba(255,255,255,0.45)');
  fade.addColorStop(1, 'rgba(255,255,255,0)');
  pen.fillStyle = fade;
  pen.fillRect(0, 0, 64, 64);
  return element;
}

/** Fronts for furniture: books, tools, bread and so on. 32 pixels a cell. */
export function paintShelf(kind, seed) {
  const board = easel(16, 32);
  const roll = random(`${kind}${seed}`);
  const pegs = kind === 'toolwall' || kind === 'biketools';
  const wood = pegs ? '#a08a68' : '#7a5236';
  board.rect(0, 0, 16, 32, wood);
  board.rect(1, 1, 14, 30, darker(wood, pegs ? 0.08 : 0.45));
  if (kind === 'biketools') {
    for (const [x, tall] of [[2, 6], [5, 8], [8, 5]]) { // spanners
      board.rect(x, 4, 1, tall, '#b9c0c6');
      board.rect(x - 1, 3, 3, 1, '#b9c0c6');
      board.dot(x, 4 + tall, '#8f97a0');
    }
    board.rect(12, 3, 2, 9, '#c8453b'); // a pump
    board.rect(11, 2, 4, 1, '#30303a');
    for (const edge of [0, 10]) { // a spare wheel
      board.rect(5, 17 + edge, 7, 1, '#24242c');
      board.rect(3 + edge, 19, 1, 7, '#24242c');
    }
    for (const [x, y] of [[4, 18], [12, 18], [4, 26], [12, 26]]) board.dot(x, y, '#24242c');
    board.rect(4, 22, 9, 1, '#b9c0c6');
    board.rect(8, 18, 1, 9, '#b9c0c6');
    return board.element;
  }
  if (kind === 'toolwall') {
    board.rect(3, 4, 2, 9, '#7a5236');
    board.rect(1, 3, 6, 3, '#8f97a0');
    board.rect(10, 3, 3, 3, '#c8453b');
    board.rect(11, 6, 1, 10, '#b9c0c6');
    board.rect(3, 18, 10, 4, '#b9c0c6');
    board.rect(11, 17, 3, 6, '#7a5236');
    for (let x = 3; x < 11; x += 2) board.dot(x, 22, '#8f97a0');
    return board.element;
  }
  for (let y = 7; y < 32; y += 8) {
    board.rect(0, y, 16, 1, lighter(wood, 0.15));
    let x = 1;
    while (x < 14) {
      if (kind === 'bookcase') {
        const w = 1 + Math.floor(roll() * 2), tall = 4 + Math.floor(roll() * 3);
        const colour = ['#b5533c', '#3f6a8c', '#c08f3a', '#4f7d6b', '#8a4f8f', '#e0d2b0'][Math.floor(roll() * 6)];
        board.rect(x, y - tall, w, tall, colour);
        board.rect(x, y - tall + 1, w, 1, lighter(colour, 0.35));
        x += w;
      } else if (kind === 'breadshelf') {
        const crust = ['#c98540', '#b06a30', '#dfa75c'][Math.floor(roll() * 3)];
        board.rect(x, y - 3, 4, 3, crust);
        board.rect(x, y - 4, 3, 1, lighter(crust, 0.35));
        x += 5;
      } else {
        const jar = ['#c8453b', '#d79b35', '#5b8a4a', '#6a8fb0', '#e6d9bd'][Math.floor(roll() * 5)];
        board.rect(x, y - 5, 3, 5, jar);
        board.rect(x, y - 6, 3, 1, '#efe6d2');
        x += 4;
      }
    }
  }
  return board.element;
}

export function paintBlackboard() {
  const board = easel(16, 32);
  board.rect(0, 0, 16, 32, '#7a5236');
  board.rect(0, 2, 16, 19, '#27463c');
  board.rect(2, 5, 9, 1, '#d9e6dc');
  board.rect(2, 9, 12, 1, '#b9cabe');
  board.rect(2, 13, 7, 1, '#e8d9a0');
  board.rect(3, 22, 4, 1, '#f4f4ec');
  return board.element;
}

export function paintOven() {
  const board = easel(16, 32), glow = easel(16, 32);
  board.pen.drawImage(surfaces.brick('#a35a43'), 0, 0);
  board.rect(2, 12, 12, 12, '#3b2f33');
  board.rect(3, 13, 10, 8, '#f0913a');
  board.rect(4, 17, 8, 4, '#ffd06a');
  board.rect(1, 25, 14, 2, '#5b5560');
  glow.rect(0, 0, 16, 32, '#000000');
  glow.rect(3, 13, 10, 8, '#ff7a22');
  glow.rect(4, 17, 8, 4, '#ffc050');
  return { wall: board.element, glow: glow.element };
}

export const flat = (colour) => {
  const board = easel(8, 8);
  board.each((x, y) => shade(rgb(colour), 0.96 + hash(x, y, 1) * 0.07));
  return board.element;
};

