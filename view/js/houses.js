// Builds one house from its entry in the map. Every house is a real room with a
// lid: the front wall, upper floor and roof lift away so you can look inside.

import * as THREE from 'three';
import { Batch, box, crumbling, cutout, pixelTexture, surface, turnUV } from './build.js';
import { darker, lighter, PIXELS } from './pixels.js';
import * as paint from './textures.js';

const GROUND_FLOOR = 3;
const UPPER_FLOOR = 2.6;
const WALL = 0.16;

const shared = new Map();
/** One material per surface and colour, shared by everything inside the houses. */
export function common(kind, colour, options) {
  const key = `${kind}${colour}`;
  if (!shared.has(key)) shared.set(key, surface((paint.surfaces[kind] ?? paint.flat)(colour), options));
  return shared.get(key);
}

export class House {
  constructor(data, floorY, night, clock) {
    this.data = data;
    this.floorY = floorY;
    this.night = night; // materials that glow after dark are added here
    this.clock = clock;
    this.height = GROUND_FLOOR + (data.storeys > 1 ? UPPER_FLOOR : 0);
    this.centre = new THREE.Vector3(data.x + data.w / 2, floorY, data.z + data.d / 2);
    this.chimney = null;
    this.open = false;
    this.lift = 0; // 0 closed, 1 open
    this.light = 0; // the lights are on while somebody is up
    this.occupied = false;
    this.gone = { value: 0 }; // how much of the lid has crumbled away
    this.group = new THREE.Group();
    this.room = this._room();
    this.lid = this._lid();
    this.changed = true; // its shadow needs drawing again
    this.room.visible = false;
    // Crumbling costs a little, so a closed lid wears plain materials.
    this.dress = [];
    for (const mesh of this.lid.children) {
      const twin = crumbling(mesh.material, this.gone);
      night.twin(mesh.material, twin);
      this.dress.push([mesh, mesh.material, twin]);
    }
    if (this.hands) this.lid.add(...this.hands);
    this.group.add(this._shell(), this.room, this.lid);
  }

  /** Move towards open or closed. */
  update(seconds) {
    this.light += ((this.occupied ? 1 : 0) - this.light) * Math.min(1, seconds * 2);
    const goal = this.open ? 1 : 0;
    if (this.lift === goal) return;
    const step = seconds / 0.45;
    this.lift = this.lift < goal ? Math.min(goal, this.lift + step) : Math.max(goal, this.lift - step);
    this.show();
  }

  show() {
    const eased = this.lift ** 2 * (3 - 2 * this.lift);
    this.gone.value = eased;
    const before = this.look;
    this.look = [this.lift < 1, this.lift > 0, this.lift < 0.5].join();
    this.changed ||= this.look !== before;
    this.lid.position.y = eased * 0.7;
    this.lid.visible = this.lift < 1;
    this.room.visible = this.lift > 0;
    for (const [mesh, solid, twin] of this.dress) {
      mesh.material = this.lift > 0 ? twin : solid;
      mesh.castShadow = this.lift < 0.5;
    }
  }

  contains(x, z) {
    const { data } = this;
    return x >= data.x - 0.5 && x < data.x + data.w && z >= data.z - 0.5 && z < data.z + data.d - 0.45;
  }

  /** Ground-floor side and back walls and the floor: always there. */
  _shell() {
    const { data, floorY: y } = this;
    const batch = new Batch();
    const wall = common(data.wall, data.colour);
    const { x, z, w, d } = data;
    batch.box(wall, x + WALL / 2, y, z + d / 2, WALL, GROUND_FLOOR, d);
    batch.box(wall, x + w - WALL / 2, y, z + d / 2, WALL, GROUND_FLOOR, d);
    batch.box(wall, x + w / 2, y, z + WALL / 2, w, GROUND_FLOOR, WALL);
    return batch.build();
  }

  _room() {
    const { data, floorY: y, night } = this;
    const { x, z, w, d } = data;
    const batch = new Batch();
    const paper = surface(paint.paintWallpaper(data));
    const floor = data.id === 'bakery' || data.id === 'cafe' || data.id === 'surgery'
      ? surface(paint.surfaces.tiles('#e2d2b4')) : surface(paint.surfaces.floor('#a87c50'));
    // Indoors stays warm and readable after dark, as if lamps were lit.
    for (const material of [paper, floor]) night.warm(material);
    batch.box(floor, x + w / 2, y + 0.01, z + d / 2, w - WALL * 2, 0.03, d - 0.05);
    batch.card(paper, x + w / 2, y, z + WALL + 0.01, w - WALL * 2, GROUND_FLOOR);
    for (const side of [0, 1]) {
      const inner = new THREE.PlaneGeometry(d, GROUND_FLOOR).rotateY(side ? -Math.PI / 2 : Math.PI / 2);
      batch.add(paper, inner.translate(side ? x + w - WALL - 0.01 : x + WALL + 0.01, y + GROUND_FLOOR / 2, z + d / 2));
    }
    for (const part of batch.parts.get(paper)) {
      const { uv } = part.attributes;
      const across = part === batch.parts.get(paper)[0] ? w : d;
      for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * across / 2, uv.getY(i));
    }
    // The cut edge of the front wall, with a gap for the door
    const cut = common('flat', darker(data.colour, 0.35));
    if (data.door > 0) batch.box(cut, x + data.door / 2, y, z + d - 0.06, data.door, 0.22, 0.12);
    const right = data.w - data.door - 1;
    if (right > 0) batch.box(cut, x + data.door + 1 + right / 2, y, z + d - 0.06, right, 0.22, 0.12);
    const mat = common('flat', data.awning ?? data.roof);
    batch.box(mat, x + data.door + 0.5, y + 0.04, z + d - 0.55, 0.9, 0.02, 0.7);
    if (['flats', 'house1', 'house2', 'house3', 'pub', 'library', 'townhall'].includes(data.id)) {
      const rug = common('flat', darker(data.roof, 0.05)), edge = common('flat', '#d9b45a');
      batch.box(edge, x + w / 2 - 0.5, y + 0.04, z + 2.6, 3.6, 0.015, 2.5);
      batch.box(rug, x + w / 2 - 0.5, y + 0.045, z + 2.6, 3.3, 0.02, 2.2);
    }
    data.furniture.forEach(([kind, fx, fz], index) => {
      furnish(batch, kind, x + fx + 0.5, y + 0.04, z + fz + 0.5, index + data.x * 7, night);
    });
    return batch.build();
  }

  _lid() {
    const { data, floorY: y, height, night } = this;
    const { x, z, w, d } = data;
    const batch = new Batch();
    const wall = surface(paint.surfaces[data.wall](data.colour));
    const roof = surface(paint.surfaces.roof(data.roof));
    const trim = surface(paint.flat(data.wall === 'timber' ? data.trim : darker(data.trim, 0.12)));
    const stone = surface(paint.surfaces.rough('#8f8577'));

    // The front, painted as one picture with windows that light up
    const cut = GROUND_FLOOR * PIXELS;
    const { wall: picture, glow, sills } = paint.paintFront(data, height, cut);
    const front = new THREE.MeshLambertMaterial({
      map: pixelTexture(picture, false), emissiveMap: pixelTexture(glow, false), emissive: '#ffffff', emissiveIntensity: 0,
      side: THREE.DoubleSide,
    });
    night.window(front, this);
    batch.card(front, x + w / 2, y, z + d + 0.012, w, height); // just clear of the side walls

    // Flowers on the upstairs sills, unless a shop sign hangs there
    if (!data.sign) {
      const flowers = cutout(paint.paintWindowBox(data.x), this.clock);
      for (const [left, bottom, wide] of sills) {
        const at = x + (left + wide / 2) / PIXELS, sill = y + bottom / PIXELS;
        batch.box(trim, at, sill - 0.2, z + d + 0.13, wide / PIXELS + 0.2, 0.2, 0.24);
        batch.card(flowers, at, sill - 0.06, z + d + 0.27, wide / PIXELS + 0.3, 0.42);
      }
    }

    if (height > GROUND_FLOOR) {
      const up = height - GROUND_FLOOR;
      batch.box(wall, x + WALL / 2, y + GROUND_FLOOR, z + d / 2, WALL, up, d);
      batch.box(wall, x + w - WALL / 2, y + GROUND_FLOOR, z + d / 2, WALL, up, d);
      batch.box(wall, x + w / 2, y + GROUND_FLOOR, z + WALL / 2, w, up, WALL);
    }
    const top = y + height;
    if (data.roof_shape === 'side') this._sideRoof(batch, wall, roof, trim, top);
    else this._frontRoof(batch, wall, roof, trim, top);
    batch.box(stone, x + data.door + 0.5, y, z + d + 0.2, 1.3, 0.08, 0.4); // doorstep

    if (data.awning) {
      const stripes = surface(paint.surfaces.stripes(data.awning));
      const slope = box(w - 0.3, 0.06, 1.25, stripes.userData.tile).rotateX(0.42);
      batch.add(stripes, slope.translate(x + w / 2, y + 2.62, z + d + 0.56));
      batch.box(stripes, x + w / 2, y + 2.14, z + d + 1.12, w - 0.3, 0.24, 0.04);
    }
    if (data.sign) {
      const board = paint.paintSign(data.sign, data.awning ? darker(data.awning, 0.2) : darker(data.roof, 0.15), '#f6e7bd');
      const sign = new THREE.MeshLambertMaterial({ map: pixelTexture(board, false) });
      const wide = Math.min(w - 0.6, board.width / PIXELS), tall = (wide / board.width) * board.height;
      // Over the ground floor, or fixed to the gutter if there is only one floor
      const high = data.awning || data.storeys > 1 || data.roof_shape === 'front';
      const at = high ? y + 2.94 : y + 2.36, front = z + d + (high ? 0 : 0.5);
      batch.box(trim, x + w / 2, at - 0.05, front + 0.07, wide + 0.12, tall + 0.1, 0.1);
      batch.card(sign, x + w / 2, at, front + 0.13, wide, tall);
    }
    if (data.clock) this._clockTower(batch, wall, roof, trim, top);
    if (data.bell) this._bell(batch, trim, roof, top);
    return batch.build();
  }

  /** The ridge runs along the street, so you see one big slope. */
  _sideRoof(batch, wall, roof, trim, top) {
    const { x, z, w, d } = this.data;
    const rise = d * 0.4, angle = Math.atan(rise / (d / 2)), reach = d / 2 + 0.45;
    const length = reach / Math.cos(angle), drop = reach * Math.tan(angle);
    for (const side of [1, -1]) {
      const slope = box(w + 0.7, 0.16, length, roof.userData.tile).rotateX(angle * side);
      batch.add(roof, slope.translate(x + w / 2, top + rise - drop / 2 + 0.08, z + d / 2 + (reach / 2) * side));
    }
    batch.box(trim, x + w / 2, top + rise + 0.05, z + d / 2, w + 0.75, 0.16, 0.26);
    batch.box(trim, x + w / 2, top + rise - drop - 0.06, z + d / 2 + reach, w + 0.74, 0.13, 0.1); // gutter
    for (const at of [x + 0.02, x + w - 0.02]) batch.add(wall, gable(d, rise).rotateY(Math.PI / 2).translate(at, top, z + d / 2));
    this._stack(batch, x + w - 1.1, top + rise - 0.7, z + d / 2 - 0.5);
    if (this.data.storeys > 1 && !this.data.clock) this._dormers(batch, wall, roof, trim, top, rise, angle);
  }

  /** The ridge runs front to back, so you see a pointed gable. */
  _frontRoof(batch, wall, roof, trim, top) {
    const { x, z, w, d } = this.data;
    const rise = w * 0.42, angle = Math.atan(rise / (w / 2)), reach = w / 2 + 0.4;
    const length = reach / Math.cos(angle), drop = reach * Math.tan(angle);
    for (const side of [1, -1]) {
      const slope = turnUV(box(length, 0.16, d + 0.8, [roof.userData.tile[1], roof.userData.tile[0]])).rotateZ(-angle * side);
      batch.add(roof, slope.translate(x + w / 2 + (reach / 2) * side, top + rise - drop / 2 + 0.08, z + d / 2));
      const edge = box(length, 0.22, 0.12).rotateZ(-angle * side);
      batch.add(trim, edge.translate(x + w / 2 + (reach / 2) * side, top + rise - drop / 2 + 0.03, z + d + 0.42));
    }
    batch.add(wall, gable(w, rise).translate(x + w / 2, top, z + d - 0.01));
    batch.add(wall, gable(w, rise).translate(x + w / 2, top, z + 0.01));
    // A little round window under the point
    const glass = new THREE.MeshLambertMaterial({ color: '#58788c', emissive: '#ffb45c', emissiveIntensity: 0 });
    this.night.window(glass, this);
    batch.add(trim, new THREE.CircleGeometry(0.46, 10).translate(x + w / 2, top + rise * 0.4, z + d + 0.02));
    batch.add(glass, new THREE.CircleGeometry(0.33, 10).translate(x + w / 2, top + rise * 0.4, z + d + 0.04));
    batch.box(trim, x + w / 2, top + rise * 0.4 - 0.33, z + d + 0.05, 0.06, 0.66, 0.03);
    batch.box(trim, x + w / 2, top - 0.08, z + d + 0.05, w + 0.1, 0.16, 0.12);
    this._stack(batch, x + w - 1.3, top + rise * 0.35, z + d / 2 - 1);
  }

  _dormers(batch, wall, roof, trim, top, rise, angle) {
    const { x, z, w, d } = this.data;
    const glass = new THREE.MeshLambertMaterial({ color: '#58788c', emissive: '#ffb45c', emissiveIntensity: 0 });
    this.night.window(glass, this);
    const front = z + d / 2 + 1.75, floor = top + rise - 1.75 * Math.tan(angle);
    for (const at of w > 6 ? [x + w * 0.3, x + w * 0.66] : [x + w * 0.42]) {
      batch.box(wall, at, floor, front - 0.65, 1.1, 0.95, 1.3);
      batch.card(trim, at, floor + 0.16, front + 0.015, 0.76, 0.72);
      batch.card(glass, at, floor + 0.22, front + 0.03, 0.62, 0.58);
      batch.box(trim, at, floor + 0.22, front + 0.04, 0.06, 0.58, 0.02);
      for (const side of [1, -1]) {
        batch.add(roof, box(0.86, 0.1, 1.6, roof.userData.tile).rotateZ(-0.62 * side).translate(at + 0.33 * side, floor + 1.17, front - 0.6));
      }
      batch.add(wall, gable(1.1, 0.4).translate(at, floor + 0.95, front));
    }
  }

  _stack(batch, x, y, z) {
    const brick = surface(paint.surfaces.brick('#9c5a45'));
    const cap = surface(paint.flat('#c9b48f'));
    const pot = surface(paint.flat('#b5653f'));
    batch.box(brick, x, y, z, 0.75, 1.9, 0.6);
    batch.box(cap, x, y + 1.9, z, 0.9, 0.14, 0.75);
    for (const side of [-0.18, 0.18]) batch.add(pot, new THREE.CylinderGeometry(0.1, 0.13, 0.36, 8).translate(x + side, y + 2.22, z));
    this.chimney = new THREE.Vector3(x, y + 2.45, z);
  }

  _clockTower(batch, wall, roof, trim, top) {
    const { x, z, w, d } = this.data;
    const middle = x + this.data.door + 0.5, front = z + d - 0.5;
    batch.box(wall, middle, top - 0.4, front - 1, 2.7, 4.1, 2.7);
    batch.box(trim, middle, top + 3.6, front - 1, 3.1, 0.25, 3.1);
    batch.box(trim, middle, top - 0.4, front - 1, 2.95, 0.2, 2.95);
    const spire = new THREE.ConeGeometry(2.15, 2.7, 4).rotateY(Math.PI / 4).toNonIndexed();
    spire.setIndex([...Array(spire.attributes.position.count).keys()]);
    batch.add(roof, spire.translate(middle, top + 5.2, front - 1));
    batch.box(trim, middle, top + 6.4, front - 1, 0.08, 1, 0.08);
    const face = new THREE.MeshLambertMaterial({
      map: pixelTexture(paint.paintClock(), false), alphaTest: 0.5, emissive: '#ffd890', emissiveIntensity: 0,
    });
    this.night.window(face, { light: 1 }, 0.5);
    batch.card(face, middle, top + 1.3, front + 0.37, 1.9, 1.9);
    // The hands are separate so that they can tell the town's time.
    const ink = new THREE.MeshLambertMaterial({ color: '#3a2a22' });
    this.hands = [[0.09, 0.5], [0.06, 0.74]].map(([wide, long]) => {
      const hand = new THREE.Mesh(new THREE.PlaneGeometry(wide, long).translate(0, long / 2 - 0.05, 0), ink);
      hand.position.set(middle, top + 2.25, front + 0.4);
      return hand;
    });
    // Pillars and steps for the grand entrance
    for (const side of [-1.05, 1.05]) batch.box(trim, middle + side, this.floorY, z + d + 0.32, 0.3, 2.75, 0.3);
    batch.box(trim, middle, this.floorY + 2.75, z + d + 0.3, 2.9, 0.22, 0.6);
    batch.add(wall, gable(2.9, 0.7).translate(middle, this.floorY + 2.97, z + d + 0.58));
    batch.box(trim, x + w / 2, top - 0.1, z + d + 0.1, w + 0.3, 0.24, 0.2);
  }

  _bell(batch, trim, roof, top) {
    const { x, z, w, d } = this.data;
    const middle = x + w / 2, peak = top + d * 0.4, depth = z + d / 2;
    const brass = new THREE.MeshLambertMaterial({ color: '#d9a93f' });
    batch.box(trim, middle, peak - 0.3, depth, 1.3, 0.5, 1.3);
    for (const [a, b] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) batch.box(trim, middle + a * 0.5, peak + 0.2, depth + b * 0.5, 0.13, 1, 0.13);
    batch.add(brass, new THREE.CylinderGeometry(0.12, 0.3, 0.45, 10).translate(middle, peak + 0.75, depth));
    batch.add(roof, new THREE.ConeGeometry(1.1, 0.95, 4).rotateY(Math.PI / 4).translate(middle, peak + 1.65, depth));
  }

  tellTime(minute) {
    if (!this.hands) return;
    this.hands[0].rotation.z = -(((minute / 60) % 12) / 12) * Math.PI * 2;
    this.hands[1].rotation.z = -((minute % 60) / 60) * Math.PI * 2;
  }
}

function gable(width, rise) {
  const geometry = new THREE.BufferGeometry();
  const half = width / 2;
  geometry.setAttribute('position', new THREE.Float32BufferAttribute([-half, 0, 0, half, 0, 0, 0, rise, 0, half, 0, 0, -half, 0, 0, 0, rise, 0], 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, -1, 0, 0, -1, 0, 0, -1], 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, width / 4, 0, width / 8, rise / 4, width / 4, 0, 0, 0, width / 8, rise / 4], 2));
  geometry.setIndex([0, 1, 2, 3, 4, 5]);
  return geometry;
}

// Furniture and street things ------------------------------------------------------

const shelves = new Map();
function shelfFront(kind, seed) {
  const key = `${kind}${seed % 4}`;
  if (!shelves.has(key)) {
    const picture = kind === 'blackboard' ? paint.paintBlackboard() : paint.paintShelf(kind, seed % 4);
    shelves.set(key, new THREE.MeshLambertMaterial({ map: pixelTexture(picture, false) }));
  }
  return shelves.get(key);
}

let oven = null;
const plants = new Map();

export function furnish(batch, kind, x, y, z, seed, night, clock = { value: 0 }) {
  const wood = common('planks', '#9a6b42'), dark = common('planks', '#6f4a30'), pale = common('flat', '#ead9b8');
  const iron = common('metal', '#4a4a55'), top = common('flat', '#c79a66');
  const legs = (w, d, h, material = dark) => {
    for (const [a, b] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) batch.box(material, x + a * w, y, z + b * d, 0.09, h, 0.09);
  };
  switch (kind) {
    case 'oven':
      if (!oven) {
        const { wall, glow } = paint.paintOven();
        oven = new THREE.MeshLambertMaterial({ map: pixelTexture(wall, false), emissiveMap: pixelTexture(glow, false), emissive: '#ffffff', emissiveIntensity: 1.6 });
      }
      batch.box(common('brick', '#a35a43'), x, y, z, 1, 2, 0.9);
      batch.card(oven, x, y, z + 0.46, 1, 2);
      break;
    case 'bookcase': case 'shelf': case 'breadshelf': case 'toolwall': case 'biketools': case 'blackboard':
      batch.box(dark, x, y, z - 0.18, 0.98, 2, 0.5);
      batch.card(shelfFront(kind, seed), x, y, z + 0.08, 0.98, 2);
      break;
    case 'counter': case 'breadcounter': case 'bar': case 'coffee': {
      const body = kind === 'bar' ? common('planks', '#6a3f2c') : wood;
      batch.box(body, x, y, z, 1, 0.92, 0.7);
      batch.box(kind === 'bar' ? common('flat', '#8f5a38') : top, x, y + 0.92, z, 1.02, 0.09, 0.84);
      if (kind === 'breadcounter') loaves(batch, x, y + 1.01, z, seed);
      if (kind === 'bar') for (const side of [-0.25, 0.15]) batch.box(common('flat', side < 0 ? '#d9a93f' : '#8f4a34'), x + side, y + 1.01, z, 0.12, 0.26, 0.12);
      if (kind === 'coffee') {
        batch.box(common('metal', '#b9643f'), x, y + 1.01, z, 0.6, 0.5, 0.4);
        batch.box(iron, x, y + 1.51, z, 0.66, 0.06, 0.46);
        batch.box(pale, x - 0.12, y + 1.05, z + 0.26, 0.12, 0.12, 0.12);
      }
      break;
    }
    case 'table': case 'desk': case 'workbench': case 'wheelbench': case 'cafetable': {
      const bench = kind === 'workbench' || kind === 'wheelbench';
      const w = kind === 'cafetable' ? 0.34 : 0.4;
      if (kind === 'cafetable') {
        batch.box(iron, x, y, z, 0.1, 0.78, 0.1);
        batch.box(iron, x, y, z, 0.5, 0.05, 0.5);
        batch.add(pale, new THREE.CylinderGeometry(0.46, 0.46, 0.07, 14).translate(x, y + 0.8, z));
      } else {
        legs(w, 0.28, 0.78);
        batch.box(bench ? wood : top, x, y + 0.78, z, bench ? 1.02 : 0.98, 0.1, 0.78);
      }
      if (kind === 'desk') {
        batch.box(pale, x - 0.18, y + 0.88, z, 0.3, 0.02, 0.36);
        batch.box(common('flat', '#3f6a8c'), x + 0.26, y + 0.88, z - 0.1, 0.2, 0.14, 0.26);
      } else if (kind === 'workbench') {
        batch.box(common('flat', '#d9b27c'), x - 0.1, y + 0.88, z, 0.7, 0.06, 0.16);
        batch.box(iron, x + 0.3, y + 0.88, z + 0.2, 0.12, 0.12, 0.22);
      } else if (kind === 'wheelbench') {
        const lying = (geometry) => geometry.rotateX(Math.PI / 2).translate(x - 0.12, y + 0.92, z);
        batch.add(common('metal', '#24242c'), lying(new THREE.TorusGeometry(0.28, 0.035, 6, 16)));
        for (const turn of [0, 1, 2]) batch.add(common('metal', '#b9c0c6'), lying(new THREE.BoxGeometry(0.52, 0.02, 0.02).rotateZ(turn * Math.PI / 3)));
        batch.box(common('metal', '#c8453b'), x + 0.34, y + 0.88, z + 0.1, 0.16, 0.14, 0.24);
      } else {
        batch.box(common('flat', '#d9655f'), x, y + 0.88, z, 0.13, 0.2, 0.13);
        batch.box(common('flat', '#5b8a4a'), x, y + 1.08, z, 0.2, 0.12, 0.16);
      }
      break;
    }
    case 'chair':
      legs(0.2, 0.18, 0.44);
      batch.box(top, x, y + 0.42, z, 0.5, 0.07, 0.46);
      break;
    case 'stairs':
      for (let i = 0; i < 6; i++) batch.box(i % 2 ? wood : top, x - 0.4 + i * 0.16, y, z, 0.16, 0.3 + i * 0.36, 0.86);
      break;
    case 'bed':
      batch.box(dark, x, y, z, 0.9, 0.34, 1);
      batch.box(common('flat', '#e9eeec'), x, y + 0.34, z, 0.84, 0.14, 0.94);
      batch.box(common('flat', '#6a9aa8'), x, y + 0.36, z + 0.2, 0.88, 0.16, 0.56);
      break;
    case 'stove':
      batch.box(iron, x, y, z, 0.9, 1, 0.7);
      batch.box(common('metal', '#2e2e38'), x, y + 1, z, 0.94, 0.06, 0.74);
      batch.box(iron, x + 0.2, y + 1, z - 0.2, 0.16, 1.95, 0.16);
      batch.box(common('metal', '#b9643f'), x - 0.2, y + 1.06, z, 0.3, 0.22, 0.3);
      break;
    case 'sacks':
      for (const [a, b, h] of [[-0.2, -0.1, 0.62], [0.22, 0, 0.5], [0, 0.22, 0.42]]) {
        batch.box(common('flat', '#d8c49a'), x + a, y, z + b, 0.42, h, 0.36);
        batch.box(common('flat', '#b89c6a'), x + a, y + h, z + b, 0.2, 0.09, 0.16);
      }
      break;
    case 'crates':
      batch.box(wood, x - 0.12, y, z, 0.66, 0.5, 0.6);
      batch.box(wood, x + 0.02, y + 0.5, z - 0.05, 0.56, 0.4, 0.5);
      for (const [i, colour] of ['#d9655f', '#d79b35', '#7fae51', '#d9655f'].entries()) batch.box(common('flat', colour), x - 0.16 + (i % 2) * 0.24, y + 0.9, z - 0.14 + (i >> 1) * 0.2, 0.17, 0.12, 0.15);
      break;
    case 'barrels':
      for (const [a, b, h] of [[-0.2, 0.05, 0], [0.26, -0.12, 0]]) {
        batch.add(wood, new THREE.CylinderGeometry(0.24, 0.24, 0.8, 10).translate(x + a, y + h + 0.4, z + b));
        for (const ring of [0.18, 0.58]) batch.add(iron, new THREE.CylinderGeometry(0.255, 0.255, 0.07, 10).translate(x + a, y + ring, z + b));
      }
      break;
    case 'timber':
      for (let i = 0; i < 6; i++) batch.box(common('planks', '#c69a63'), x - 0.24 + (i % 3) * 0.24, y + Math.floor(i / 3) * 0.2, z, 0.2, 0.18, 0.96);
      break;
    case 'bicycle':
      bicycle(batch, x, y, z, '#2f7f86', { basket: true });
      break;
    case 'parkedbike': // stands along the side wall
      bicycle(batch, x + 0.1, y, z, '#d79b35', { along: true });
      break;
    case 'bikestand':
      batch.box(iron, x + 0.14, y, z - 0.12, 0.5, 0.05, 0.4);
      batch.box(iron, x + 0.14, y, z - 0.12, 0.07, 1.15, 0.07);
      bicycle(batch, x + 0.14, y + 0.5, z, '#c8453b');
      break;
    case 'tyres':
      for (const [level, lean] of [0, 0.03, -0.02, 0.02].entries()) {
        batch.add(common('metal', level % 2 ? '#30303a' : '#24242c'), new THREE.TorusGeometry(0.27, 0.07, 6, 16).rotateX(Math.PI / 2).translate(x + lean, y + 0.07 + level * 0.13, z + lean));
      }
      break;
    case 'plant': case 'planter': case 'flowers': {
      const pot = kind === 'plant' ? common('flat', '#b5653f') : common('planks', '#8a6a4a');
      batch.box(pot, x, y, z, kind === 'plant' ? 0.44 : 0.8, 0.4, 0.44);
      if (!plants.has(kind)) plants.set(kind, cutout(paint.paintBush(kind === 'plant' ? 4 : 3), clock));
      batch.card(plants.get(kind), x, y + 0.28, z + 0.05, 1.25, 1.05);
      break;
    }
    default:
      throw new Error(`Nobody has built a "${kind}" yet`);
  }
}

/** A bike side on, or along the depth of the room. */
function bicycle(batch, x, y, z, colour, { basket = false, along = false } = {}) {
  const tyre = common('metal', '#24242c'), frame = common('metal', colour), tan = common('flat', '#8a5a33');
  const add = (material, geometry) => batch.add(material, (along ? geometry.rotateY(Math.PI / 2) : geometry).translate(x, y, z));
  const bar = (material, atX, atY, w, h, d, tilt = 0) => add(material, new THREE.BoxGeometry(w, h, d).rotateZ(tilt).translate(atX, atY, 0));
  for (const side of [-0.4, 0.4]) add(tyre, new THREE.TorusGeometry(0.28, 0.035, 6, 16).translate(side, 0.31, 0));
  bar(frame, 0.05, 0.62, 0.62, 0.05, 0.05, 0.2);
  bar(frame, -0.02, 0.42, 0.5, 0.05, 0.05, -0.75);
  bar(frame, 0.36, 0.62, 0.05, 0.56, 0.05);
  bar(tyre, 0.34, 0.925, 0.08, 0.05, 0.42);
  bar(frame, -0.2, 0.57, 0.05, 0.34, 0.05);
  bar(tan, -0.2, 0.775, 0.24, 0.07, 0.14);
  if (basket) bar(tan, 0.5, 0.73, 0.24, 0.22, 0.32);
}

function loaves(batch, x, y, z, seed) {
  for (let i = 0; i < 4; i++) {
    const crust = ['#c98540', '#b06a30', '#dfa75c'][(seed + i) % 3];
    const at = x - 0.34 + i * 0.23;
    batch.box(common('flat', crust), at, y, z + (i % 2 ? 0.12 : -0.1), 0.18, 0.15, 0.32);
    batch.box(common('flat', lighter(crust, 0.4)), at, y + 0.15, z + (i % 2 ? 0.12 : -0.1), 0.1, 0.03, 0.22);
  }
}
