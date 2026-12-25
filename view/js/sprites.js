// Paints the townspeople. Each person is one sheet: a row for each direction
// (front, back, side) and a column for each pose.

import { darker, easel, lighter, mix, outline } from './pixels.js';

export const FRAME = { width: 26, height: 36 };
export const POSES = ['stand', 'left', 'pass', 'right', 'sit', 'blink'];
export const ROWS = { s: 0, n: 1, e: 2, w: 2 }; // west is east, mirrored

const CENTRE = 13;
const FEET = 34; // the row just under the shoes

export function paintPerson(look, child = false) {
  const sheet = easel(FRAME.width * POSES.length, FRAME.height * 3);
  for (const [facing, row] of [['s', 0], ['n', 1], ['e', 2]]) {
    POSES.forEach((pose, column) => {
      const frame = easel(FRAME.width, FRAME.height);
      if (look.species === 'cat') cat(frame, look, facing, pose);
      else person(frame, look, facing, pose, child);
      outline(frame);
      sheet.pen.drawImage(frame.element, column * FRAME.width, row * FRAME.height);
    });
  }
  return sheet.element;
}

/** Just the head, for the conversation box. */
export function paintPortrait(sheet, look) {
  const animal = look.species === 'cat';
  const board = easel(20, 20);
  board.pen.drawImage(sheet, 3, animal ? 16 : 1, 20, 20, 0, 0, 20, 20);
  return board.element;
}

// A person

function person(b, look, facing, pose, child) {
  const sit = pose === 'sit';
  const walking = pose === 'left' || pose === 'right';
  // Children are the same drawing with shorter legs and body.
  const legs = sit ? 3 : child ? 5 : 8;
  const body = child ? 7 : 10;
  const hips = FEET - legs - (sit ? 4 : 0) + (walking ? 1 : 0);
  const shoulders = hips - body;
  const colours = {
    skin: look.skin, skinDark: darker(look.skin, 0.22), skinLight: lighter(look.skin, 0.25),
    hair: look.hair, hairDark: darker(look.hair, 0.35), hairLight: lighter(look.hair, 0.28),
    top: look.top, topDark: darker(look.top, 0.28), topLight: lighter(look.top, 0.22),
    bottom: look.bottom, bottomDark: darker(look.bottom, 0.3), shoe: '#3b2a24',
  };
  if (look.style === 'long' && facing !== 'n') hairBehind(b, colours, shoulders, facing);
  drawLegs(b, look, colours, facing, pose, hips);
  drawBody(b, look, colours, facing, pose, shoulders, hips);
  drawHead(b, look, colours, facing, pose, shoulders);
}

function drawLegs(b, look, c, facing, pose, hips) {
  const skirt = look.outfit === 'dress';
  const leg = skirt ? c.skin : c.bottom;
  const legDark = skirt ? c.skinDark : c.bottomDark;
  const floor = pose === 'sit' ? FEET - 2 : FEET;
  if (facing === 'e') {
    const step = { left: 3, right: -3 }[pose] ?? 0;
    if (pose === 'sit') {
      b.rect(CENTRE - 2, hips - 1, 8, 3, leg);
      b.rect(CENTRE + 3, hips + 1, 3, floor - hips - 2, legDark);
      b.rect(CENTRE + 3, floor - 2, 5, 2, c.shoe);
      return;
    }
    // The far leg first, so that the near one overlaps it.
    limb(b, CENTRE - 1 - step, hips, floor, legDark, darker(c.shoe, 0.3), step > 0 ? 1 : 0);
    limb(b, CENTRE - 1 + step, hips, floor, leg, c.shoe, step < 0 ? 1 : 0);
    return;
  }
  const lift = { left: [2, 0], right: [0, 2] }[pose] ?? [0, 0];
  for (const side of [0, 1]) {
    const x = side ? CENTRE + 1 : CENTRE - 4;
    const end = floor - lift[side];
    b.rect(x, hips, 3, end - hips - 2, leg);
    b.rect(x + 2, hips, 1, end - hips - 2, legDark);
    if (lift[side]) b.rect(x, end - 4, 3, 2, legDark);
    b.rect(x, end - 2, 3, 2, c.shoe);
    if (facing === 's') b.dot(x, end - 2, lighter(c.shoe, 0.25));
  }
}

function limb(b, x, top, floor, colour, shoe, lift) {
  const lean = Math.sign(x - (CENTRE - 1));
  const end = floor - lift;
  const middle = Math.round((top + end - 2) / 2);
  b.rect(CENTRE - 2 + lean, top, 4, middle - top, colour);
  b.rect(x, middle, 3, end - 2 - middle, colour);
  b.rect(x, end - 2, 4, 2, shoe);
}

function drawBody(b, look, c, facing, pose, top, hips) {
  const side = facing === 'e';
  const half = side ? 3 : 5;
  const long = look.outfit === 'dress' || look.outfit === 'coat';
  const hem = pose === 'sit' ? hips + 1 : look.outfit === 'dress' ? hips + 4 : look.outfit === 'coat' ? hips + 3 : hips + 1;
  // Torso, a little narrower at the waist
  b.rect(CENTRE - half, top, half * 2, hem - top, c.top);
  b.rect(CENTRE + half - 2, top + 1, 2, hem - top - 1, c.topDark);
  b.rect(CENTRE - half, top + 1, 1, hem - top - 2, c.topLight);
  if (long) {
    b.rect(CENTRE - half - 1, hips, half * 2 + 2, hem - hips, c.top);
    b.rect(CENTRE + half - 1, hips, 2, hem - hips, c.topDark);
    b.rect(CENTRE - half - 1, hem - 1, half * 2 + 2, 1, look.trim ?? c.topDark);
  }

  if (look.outfit === 'apron') {
    const apron = look.apron, shade = darker(apron, 0.2);
    if (facing === 'n') {
      b.rect(CENTRE - 5, hips - 3, 10, 1, apron);
      b.rect(CENTRE - 1, hips - 3, 2, 3, apron);
      b.rect(CENTRE - 2, hips - 2, 4, 1, shade);
    } else {
      const left = side ? CENTRE : CENTRE - 3, width = side ? 3 : 6;
      b.rect(left, top + 2, width, 4, apron);
      b.rect(side ? CENTRE - 1 : CENTRE - 4, top + 6, side ? 5 : 8, hips + 3 - top - 6, apron);
      b.rect(side ? CENTRE + 3 : CENTRE + 3, top + 6, 1, hips + 3 - top - 6, shade);
      if (!side) b.rect(CENTRE - 2, top + 7, 4, 1, shade);
    }
  }
  if (look.outfit === 'dungarees') {
    b.rect(CENTRE - half + 1, top + 4, half * 2 - 2, hips + 1 - top - 4, c.bottom);
    b.rect(CENTRE + half - 2, top + 4, 1, hips + 1 - top - 4, c.bottomDark);
    if (!side) {
      b.rect(CENTRE - 4, top, 2, 4, c.bottom);
      b.rect(CENTRE + 2, top, 2, 4, c.bottom);
      if (facing === 's') {
        b.dot(CENTRE - 3, top + 4, '#e8c45a');
        b.dot(CENTRE + 2, top + 4, '#e8c45a');
        b.rect(CENTRE - 2, top + 6, 4, 2, c.bottomDark);
      }
    }
  }
  if (look.outfit === 'coat' && facing === 's') {
    b.rect(CENTRE, top + 1, 1, hem - top - 1, c.topDark);
    b.rect(CENTRE - 2, top, 4, 2, lighter(c.top, 0.65));
    for (let y = top + 4; y < hem - 1; y += 3) b.dot(CENTRE - 1, y, '#e8c45a');
  }
  if (look.outfit === 'shirt' && facing === 's') {
    b.rect(CENTRE - 1, top, 2, 2, c.skin);
    b.rect(CENTRE - 3, top, 2, 1, c.topLight);
    b.rect(CENTRE + 1, top, 2, 1, c.topLight);
    b.rect(CENTRE - half, hips - 1, half * 2, 1, darker(c.bottom, 0.45));
  }
  if (look.outfit === 'jumper') {
    for (let x = CENTRE - half + 1; x < CENTRE + half - 1; x += 2) b.dot(x, top + 4, c.topLight);
    b.rect(CENTRE - half, hips, half * 2, 1, c.topDark);
  }
  if (look.trim && facing === 's') b.rect(CENTRE - 3, top, 6, 1, look.trim);

  // Arms swing against the legs
  const swing = { left: 1, right: -1 }[pose] ?? 0;
  const reach = Math.max(4, hips - top - 3);
  if (side) {
    const x = CENTRE - 1 - swing * 2;
    b.rect(x, top + 2, 3, reach, c.topDark);
    b.rect(x, top + 2, 2, reach, c.topLight);
    b.rect(x + (swing ? -swing : 0), top + 2 + reach, 3, 2, c.skin);
  } else {
    for (const [x, down, colour] of [[CENTRE - 7, swing, c.top], [CENTRE + 5, -swing, c.topDark]]) {
      b.rect(x, top + 1, 2, reach + down, colour);
      b.rect(x, top + 1 + reach + down, 2, 2, x < CENTRE ? c.skin : c.skinDark);
    }
  }
}

function drawHead(b, look, c, facing, pose, shoulders) {
  const top = shoulders - 12; // the head is about a third of the person
  const side = facing === 'e';
  // Neck, face and ears
  b.rect(CENTRE - 1, shoulders - 1, 3, 2, c.skinDark);
  b.rect(CENTRE - 5, top + 2, 10, 9, c.skin);
  b.rect(CENTRE - 4, top + 1, 8, 11, c.skin);
  if (facing !== 'n') {
    b.rect(CENTRE + 4, top + 4, 1, 6, c.skinDark);
    b.rect(CENTRE - 3, top + 11, 6, 1, c.skinDark);
    face(b, look, c, side, pose, top);
  }
  if (!side && facing === 's') {
    b.dot(CENTRE - 6, top + 7, c.skin);
    b.dot(CENTRE + 5, top + 7, c.skinDark);
  }
  hair(b, look, c, facing, top);
}

function face(b, look, c, side, pose, top) {
  const eyes = top + 7;
  const ink = '#2a1c26';
  const blush = mix(c.skin, '#d9544f', 0.32);
  const places = side ? [CENTRE + 2] : [CENTRE - 3, CENTRE + 2];
  for (const x of places) {
    if (pose === 'blink') b.rect(x, eyes + 1, 1, 1, ink);
    else {
      b.rect(x, eyes, 1, 2, ink);
      b.dot(x, eyes - 2, c.hairDark);
    }
  }
  if (!side) {
    b.dot(CENTRE - 4, eyes + 2, blush);
    b.dot(CENTRE + 3, eyes + 2, blush);
    b.rect(CENTRE - 1, eyes + 3, 2, 1, darker(c.skin, 0.4));
  } else {
    b.dot(CENTRE + 5, eyes + 1, c.skin); // nose
    b.dot(CENTRE + 1, eyes + 2, blush);
    b.dot(CENTRE + 3, eyes + 3, darker(c.skin, 0.4));
  }
  if (look.glasses) {
    const frame = '#3a3340', glass = '#d9ecf0';
    for (const x of places) {
      b.rect(x - 1, eyes - 1, 3, 1, frame);
      b.rect(x - 1, eyes + 2, 3, 1, frame);
      b.dot(x - 1, eyes, glass);
      b.dot(x + 1, eyes, glass);
    }
    if (!side) b.rect(CENTRE - 1, eyes, 2, 1, frame);
  }
  if (look.beard) {
    const dark = darker(look.beard, 0.25);
    if (side) {
      b.rect(CENTRE - 1, top + 9, 6, 3, look.beard);
      b.dot(CENTRE + 3, top + 9, darker(c.skin, 0.45));
    } else {
      b.rect(CENTRE - 5, top + 8, 1, 2, look.beard);
      b.rect(CENTRE + 4, top + 8, 1, 2, dark);
      b.rect(CENTRE - 4, top + 9, 8, 3, look.beard);
      b.rect(CENTRE - 1, top + 10, 2, 1, darker(c.skin, 0.45));
      b.rect(CENTRE - 3, top + 12, 6, 1, dark);
    }
  }
}

function hairBehind(b, c, shoulders, facing) {
  if (facing === 'e') b.rect(CENTRE - 7, shoulders - 8, 5, 13, c.hairDark);
  else b.rect(CENTRE - 6, shoulders - 8, 12, 12, c.hairDark);
}

function hair(b, look, c, facing, top) {
  const { style } = look;
  const side = facing === 'e', back = facing === 'n';
  if (style === 'bald') {
    if (!back) b.rect(CENTRE - 2, top + 2, 2, 1, c.skinLight);
    b.rect(CENTRE - 6, top + 6, 1, 3, c.hair);
    if (!side) b.rect(CENTRE + 5, top + 6, 1, 3, c.hairDark);
    if (back) b.rect(CENTRE - 5, top + 7, 10, 3, c.hair);
    return;
  }
  if (style === 'headwrap') {
    b.rect(CENTRE - 5, top - 1, 10, 6, c.hair);
    b.rect(CENTRE - 4, top - 3, 8, 3, c.hair);
    b.rect(CENTRE - 6, top + 1, 12, 3, c.hair);
    b.rect(CENTRE + 2, top - 2, 3, 6, c.hairDark);
    b.rect(CENTRE - 6, top + 4, 12, 1, c.hairDark);
    for (const x of [-4, -1, 2]) b.rect(CENTRE + x, top + 1, 2, 1, c.hairLight);
    b.blob(CENTRE + (side ? -4 : 3), top - 3, 2.5, 2, c.hair);
    if (back) b.rect(CENTRE - 5, top + 4, 10, 6, c.hair);
    return;
  }
  if (style === 'cap') {
    const cap = c.topDark;
    b.rect(CENTRE - 5, top, 10, 4, cap);
    b.rect(CENTRE - 4, top - 1, 8, 1, lighter(cap, 0.2));
    b.rect(CENTRE - 6, top + 6, 1, 3, c.hair);
    if (!side) b.rect(CENTRE + 5, top + 6, 1, 3, c.hairDark);
    if (back) b.rect(CENTRE - 5, top + 5, 10, 5, c.hair);
    else b.rect(side ? CENTRE : CENTRE - 5, top + 4, side ? 8 : 10, 1, darker(cap, 0.35));
    if (side) b.rect(CENTRE - 5, top + 5, 3, 4, c.hair);
    return;
  }

  // The crown is the same for everyone else
  const thick = style === 'curly' ? 1 : 0;
  b.rect(CENTRE - 5 - thick, top, 10 + thick * 2, 4, c.hair);
  b.rect(CENTRE - 4, top - 1 - thick, 8, 2, c.hair);
  b.rect(CENTRE - 6 - thick, top + 2, 2, 5, c.hair);
  if (!side) b.rect(CENTRE + 4, top + 2, 2 + thick, 5, c.hairDark);
  b.rect(CENTRE - 3, top + 1, 4, 1, c.hairLight);
  if (back) {
    b.rect(CENTRE - 5, top + 2, 10, style === 'short' ? 8 : 10, c.hair);
    b.rect(CENTRE + 2, top + 3, 3, style === 'short' ? 7 : 9, c.hairDark);
    b.rect(CENTRE - 3, top + 3, 4, 1, c.hairLight);
  } else if (side) {
    b.rect(CENTRE - 5, top + 2, 5, style === 'short' ? 7 : 9, c.hair);
    b.rect(CENTRE - 5, top + 7, 3, 2, c.hairDark);
    b.rect(CENTRE + 1, top + 3, 4, 1, c.hair);
  } else {
    // A parted fringe
    b.rect(CENTRE - 4, top + 3, 4, 2, c.hair);
    b.rect(CENTRE + 1, top + 3, 3, 1, c.hairDark);
  }

  if (style === 'bob') {
    b.rect(CENTRE - 6, top + 5, 2, 6, c.hair);
    if (!side) b.rect(CENTRE + 4, top + 5, 2, 6, c.hairDark);
    if (back) b.rect(CENTRE - 6, top + 9, 12, 2, c.hairDark);
  }
  if (style === 'long') {
    b.rect(CENTRE - 6, top + 5, 2, 9, c.hair);
    if (!side) b.rect(CENTRE + 4, top + 5, 2, 9, c.hairDark);
    if (back) {
      b.rect(CENTRE - 6, top + 8, 12, 9, c.hair);
      b.rect(CENTRE + 2, top + 8, 4, 9, c.hairDark);
      b.rect(CENTRE - 4, top + 10, 1, 6, c.hairLight);
    }
  }
  if (style === 'bun') {
    const x = side ? CENTRE - 5 : CENTRE;
    b.blob(x, top - 2, 3, 2.4, c.hair);
    b.rect(x - 1, top - 4, 2, 1, c.hairLight);
    b.rect(x - 2, top, 4, 1, c.hairDark);
  }
  if (style === 'ponytail') {
    if (side) {
      b.rect(CENTRE - 9, top + 3, 4, 3, c.hair);
      b.rect(CENTRE - 9, top + 6, 3, 6, c.hairDark);
    } else if (back) {
      b.rect(CENTRE - 2, top + 5, 4, 10, c.hairLight);
      b.rect(CENTRE, top + 5, 2, 10, c.hair);
    } else b.rect(CENTRE + 5, top + 4, 2, 5, c.hairDark);
  }
  if (style === 'curly') {
    for (const [x, y] of [[-6, 0], [-3, -2], [1, -2], [4, 0], [-7, 4], [5, 4], [-7, 7], [5, 7]]) {
      if (side && x > 2 && y > 1) continue;
      b.blob(CENTRE + x + 0.5, top + y + 1, 1.8, 1.6, x < 0 ? c.hair : c.hairDark);
      b.dot(CENTRE + x, top + y, c.hairLight);
    }
  }
}

// A cat

function cat(b, look, facing, pose) {
  const fur = look.fur, dark = darker(fur, 0.3), stripe = darker(fur, 0.42), { belly } = look;
  const step = { left: 1, right: -1 }[pose] ?? 0;
  const floor = FEET;
  if (facing === 'e') {
    b.rect(5, floor - 10, 12, 5, fur);
    b.rect(5, floor - 6, 12, 1, dark);
    b.rect(8, floor - 5, 7, 1, belly);
    for (const x of [7, 10, 13]) b.rect(x, floor - 10, 1, 3, stripe);
    for (const [x, move] of [[5, step], [7, -step], [13, -step], [15, step]]) b.rect(x + move, floor - 5, 2, 5, x % 4 === 3 ? dark : fur);
    b.rect(2, floor - 14 - step, 2, 6, fur); // tail
    b.rect(3, floor - 9, 3, 2, fur);
    b.rect(2, floor - 15 - step, 2, 1, stripe);
    b.rect(15, floor - 15, 7, 6, fur); // head
    b.rect(16, floor - 17, 2, 2, fur);
    b.rect(20, floor - 17, 2, 2, dark);
    b.rect(20, floor - 11, 3, 2, belly);
    b.rect(20, floor - 13, 1, pose === 'blink' ? 1 : 2, '#2a1c26');
    b.dot(22, floor - 11, '#d9736a');
    return;
  }
  const back = facing === 'n';
  b.rect(9, floor - 8, 8, 6, fur);
  b.rect(15, floor - 8, 2, 6, dark);
  if (!back) b.rect(11, floor - 6, 4, 4, belly);
  b.rect(9, floor - 3 + Math.max(0, step), 3, 3 - Math.max(0, step), fur);
  b.rect(14, floor - 3 + Math.max(0, -step), 3, 3 - Math.max(0, -step), dark);
  b.rect(8, floor - 15, 10, 7, fur); // head
  b.rect(8, floor - 17, 3, 2, fur);
  b.rect(15, floor - 17, 3, 2, dark);
  b.rect(12, floor - 15, 2, 2, stripe);
  if (back) {
    b.rect(9, floor - 8, 8, 1, dark);
    b.rect(12, floor - 13, 2, 3, stripe);
    b.rect(17, floor - 4, 3, 2, fur);
    b.rect(19, floor - 9 - step, 2, 6, stripe);
    return;
  }
  for (const x of [10, 15]) b.rect(x, floor - 12, 1, pose === 'blink' ? 1 : 2, '#2a1c26');
  b.rect(11, floor - 10, 4, 2, belly);
  b.dot(13, floor - 10, '#d9736a');
  b.rect(17, floor - 6, 3, 2, fur);
  b.rect(19, floor - 10 - step, 2, 5, fur);
}
