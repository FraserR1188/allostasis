// Puts the whole town together from the map in the run log.

import * as THREE from 'three';
import { Batch, cutout, instances, pixelTexture, standing } from './build.js';
import { common, furnish, House } from './houses.js';
import { hash, PIXELS, random } from './pixels.js';
import * as paint from './textures.js';

const BORDER = 16; // cells of countryside round the map

/** Remembers what should glow after dark. */
class Night {
  constructor() {
    this.windows = [];
    this.warmed = [];
    this.lamp = new THREE.MeshLambertMaterial({ color: '#fff0c0', emissive: '#ffb554', emissiveIntensity: 0 });
  }

  /** `house` decides whether its lights are on. */
  window(material, house, strength = 1) {
    this.windows.push({ material, house, strength });
  }

  /** A stand-in for a material that may glow has to glow with it. */
  twin(material, stand) {
    const same = this.windows.find((window) => window.material === material);
    if (same) this.windows.push({ ...same, material: stand });
  }

  warm(material) {
    material.emissiveMap = material.map;
    material.emissive = new THREE.Color('#ffb070');
    material.emissiveIntensity = 0;
    this.warmed.push(material);
  }

  set(amount) {
    for (const { material, house, strength } of this.windows) material.emissiveIntensity = amount * 1.25 * strength * house.light;
    for (const material of this.warmed) material.emissiveIntensity = amount * 0.55;
    this.lamp.emissiveIntensity = amount * 2.4;
  }
}

export class Town {
  constructor(map) {
    this.map = map;
    this.clock = { value: 0 }; // seconds, for wind and water
    this.night = new Night();
    this.group = new THREE.Group();
    this.lamps = []; // where lamp light comes from
    this.water = waterMaterial(this.clock);
    this._ground();
    this._hill();
    this._canal();
    this._pond();
    this.houses = map.buildings.map((data) => new House(data, this.heightAt(data.x, data.z), this.night, this.clock));
    this.group.add(...this.houses.map((house) => house.group));
    this._props();
    this._countryside();
    this._bunting();
    this.cells = this._cells();
    // Almost nothing in the town moves, so work out each place once.
    this.group.updateMatrixWorld(true);
    const moving = new Set([...this.ducks, ...this.houses.flatMap((house) => [house.lid, ...(house.hands ?? [])])]);
    this.group.traverse((object) => { object.matrixAutoUpdate = moving.has(object); });
  }

  /** A tiny picture of the map for the weather: ground height and roof height. */
  _cells() {
    const { width, depth, canal, pond } = this.map;
    const data = new Float32Array(width * depth * 4);
    for (let z = 0; z < depth; z++) {
      for (let x = 0; x < width; x++) {
        const inside = this.houses.find(({ data: b }) => x >= b.x && x < b.x + b.w && z >= b.z && z < b.z + b.d);
        const wet = z >= canal.z && z < canal.z + canal.d && !canal.bridges.some((b) => x >= b.x && x < b.x + b.w);
        const pool = x >= pond.x && x < pond.x + pond.w && z >= pond.z && z < pond.z + pond.d;
        const ground = wet ? -0.55 : pool ? -0.18 : this.heightAt(x + 0.5, z + 0.5);
        data.set([ground, inside ? inside.floorY + inside.height : 0, 0, 1], (z * width + x) * 4);
      }
    }
    const texture = new THREE.DataTexture(data, width, depth, THREE.RGBAFormat, THREE.FloatType);
    texture.needsUpdate = true;
    return texture;
  }

  /** Little flags strung between the lamps round the square. */
  _bunting() {
    const colours = ['#d9604f', '#f0c96a', '#5f9f96', '#f3ead6', '#6a86b8'].map((colour) => new THREE.Color(colour));
    const points = [], tints = [], uvs = [];
    const flags = (from, to) => {
      const count = Math.round(from.distanceTo(to) * 2.2);
      const on = (part) => from.clone().lerp(to, part).setY(from.y - Math.sin(part * Math.PI) * 0.55);
      for (let i = 0; i < count; i++) {
        const a = on(i / count), b = on((i + 1) / count), middle = a.clone().lerp(b, 0.5);
        const string = [a, b, a.clone().setY(a.y - 0.035), b, b.clone().setY(b.y - 0.035), a.clone().setY(a.y - 0.035)];
        const flag = [a.clone().lerp(b, 0.12), b.clone().lerp(a, 0.12), middle.setY(middle.y - 0.36)];
        string.forEach((p) => { points.push(p.x, p.y, p.z); tints.push(0.1, 0.09, 0.12); uvs.push(0, 0); });
        flag.forEach((p, corner) => { points.push(p.x, p.y, p.z); tints.push(...colours[i % colours.length].toArray()); uvs.push(corner === 2 ? 1 : 0, 0); });
      }
    };
    const top = ([x, z]) => new THREE.Vector3(x + 0.5, this.heightAt(x + 0.5, z + 0.5) + 2.3, z + 0.5);
    for (const [from, to] of [[[26, 19], [38, 19]], [[26, 19], [26, 24]], [[38, 19], [38, 24]], [[29, 11], [35, 11]]]) flags(top(from), top(to));
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(points, 3));
    geometry.setAttribute('color', new THREE.Float32BufferAttribute(tints, 3));
    geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geometry.setAttribute('normal', new THREE.Float32BufferAttribute(points.map((_, i) => [0, 0.6, 0.8][i % 3]), 3));
    const material = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide });
    material.onBeforeCompile = (shader) => {
      shader.uniforms.time = this.clock;
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nuniform float time;')
        .replace('#include <begin_vertex>', `#include <begin_vertex>
          float wind = sin(time * 2.6 + position.x * 1.7 + position.z) * uv.x;
          transformed += vec3(wind * 0.05, abs(wind) * 0.05, wind * 0.12);`);
      shader.fragmentShader = shader.fragmentShader.replace('#include <normal_fragment_begin>',
        THREE.ShaderChunk.normal_fragment_begin.replace('gl_FrontFacing ? 1.0 : - 1.0', '1.0'));
    };
    material.customProgramCacheKey = () => 'bunting';
    this.group.add(new THREE.Mesh(geometry, material));
  }

  /** The height of the ground at any point, in cells: x 3.5 is the middle of cell 3. */
  heightAt(x, z) {
    const { rise, stairs, z: edge } = this.map.terrace;
    for (const stair of stairs) {
      if (x >= stair.x && x < stair.x + stair.w && z >= stair.z && z < stair.z + stair.d) {
        return (rise * (stair.z + stair.d - z)) / stair.d;
      }
    }
    return z < edge ? rise : 0;
  }

  houseAt(x, z) {
    return this.houses.find((house) => house.contains(x, z)) ?? null;
  }

  _ground() {
    const { map } = this;
    const picture = paint.paintGround(map, BORDER);
    const material = new THREE.MeshLambertMaterial({ map: pixelTexture(picture, false) });
    this.groundMaterial = material;
    const wide = map.width + BORDER * 2, deep = map.depth + BORDER * 2;
    const batch = new Batch();
    const piece = (x0, z0, x1, z1, y) => {
      const geometry = new THREE.PlaneGeometry(x1 - x0, z1 - z0).rotateX(-Math.PI / 2).translate((x0 + x1) / 2, y, (z0 + z1) / 2);
      const { position, uv } = geometry.attributes;
      for (let i = 0; i < uv.count; i++) {
        uv.setXY(i, (position.getX(i) + BORDER) / wide, 1 - (position.getZ(i) + BORDER) / deep);
      }
      batch.add(material, geometry);
    };
    const left = -BORDER, right = map.width + BORDER, front = map.depth + BORDER;
    const { terrace, canal, pond } = map;
    piece(left, -BORDER, right, terrace.z, terrace.rise);
    piece(left, terrace.z, right, canal.z, 0);
    const bank = canal.z + canal.d;
    piece(left, bank, right, pond.z, 0);
    piece(left, pond.z, pond.x, pond.z + pond.d, 0);
    piece(pond.x + pond.w, pond.z, right, pond.z + pond.d, 0);
    piece(left, pond.z + pond.d, right, front, 0);
    this.group.add(batch.build({ cast: false }));

    // Plain grass far beyond, for the widest views
    const far = new THREE.MeshLambertMaterial({ color: '#5a8a41' });
    for (const [z, y] of [[-BORDER - 60, terrace.rise - 0.02], [front + 60, -0.02]]) {
      const field = new THREE.Mesh(new THREE.PlaneGeometry(400, 120).rotateX(-Math.PI / 2), far);
      field.position.set(map.width / 2, y, z);
      this.group.add(field);
    }
    for (const side of [left - 60, right + 60]) {
      const upper = new THREE.Mesh(new THREE.PlaneGeometry(120, terrace.z + BORDER).rotateX(-Math.PI / 2), far);
      upper.position.set(side, terrace.rise - 0.02, (terrace.z - BORDER) / 2);
      const lower = new THREE.Mesh(new THREE.PlaneGeometry(120, front - terrace.z).rotateX(-Math.PI / 2), far);
      lower.position.set(side, -0.02, (front + terrace.z) / 2);
      this.group.add(upper, lower);
    }
  }

  /** The retaining wall, its railings and the stairs. */
  _hill() {
    const { terrace, width } = this.map;
    const batch = new Batch();
    const stone = common('rough', '#9a8f7e'), cap = common('stone', '#c4b698'), iron = common('metal', '#3a3d4a');
    const left = -BORDER - 60, right = width + BORDER + 60;
    batch.box(stone, (left + right) / 2, 0, terrace.z - 0.2, right - left, terrace.rise - 0.02, 0.4);
    const onStairs = (x) => terrace.stairs.some((stair) => x > stair.x && x < stair.x + stair.w);
    for (let x = -BORDER; x < width + BORDER; x++) {
      if (onStairs(x + 0.5)) continue;
      batch.box(cap, x + 0.5, terrace.rise - 0.06, terrace.z - 0.16, 1, 0.16, 0.44);
      batch.box(iron, x + 0.5, terrace.rise + 0.1, terrace.z - 0.16, 0.07, 0.8, 0.07);
      for (const y of [0.45, 0.84]) batch.box(iron, x + 0.5, terrace.rise + y, terrace.z - 0.16, 1, 0.06, 0.06);
      if (x % 6 === 0) { // buttresses with moss
        batch.box(stone, x, 0, terrace.z + 0.1, 0.5, terrace.rise - 0.5, 0.4);
        batch.box(cap, x, terrace.rise - 0.5, terrace.z + 0.1, 0.56, 0.12, 0.46);
      }
    }
    const tread = common('stone', '#cbbd9e'), riser = common('stone', '#a99b80');
    const steps = 12;
    for (const stair of terrace.stairs) {
      const deep = stair.d / steps, middle = stair.x + stair.w / 2;
      for (let i = 0; i < steps; i++) {
        const high = (terrace.rise * (steps - i - 0.5)) / steps, z = stair.z + (i + 0.5) * deep;
        batch.box(riser, middle, 0, z, stair.w, high - 0.05, deep);
        batch.box(tread, middle, high - 0.05, z + 0.02, stair.w, 0.05, deep + 0.05);
        for (const x of [stair.x + 0.12, stair.x + stair.w - 0.12]) batch.box(stone, x, 0, z, 0.24, high + 0.42, deep);
      }
      for (const x of [stair.x + 0.12, stair.x + stair.w - 0.12]) {
        batch.box(cap, x, 0, stair.z + stair.d + 0.05, 0.42, 1.05, 0.42);
        batch.box(cap, x, 1.05, stair.z + stair.d + 0.05, 0.52, 0.12, 0.52);
        if (stair.w > 3) batch.add(cap, new THREE.SphereGeometry(0.22, 8, 6).translate(x, 1.36, stair.z + stair.d + 0.05));
      }
    }
    this.group.add(batch.build());
  }

  _canal() {
    const { canal, width } = this.map;
    const batch = new Batch();
    const stone = common('rough', '#857b70'), cap = common('stone', '#bdae92'), iron = common('metal', '#3a3d4a');
    const left = -BORDER, right = width + BORDER, far = canal.z + canal.d;
    batch.box(stone, (left + right) / 2, -1.4, canal.z - 0.1, right - left, 1.38, 0.2);
    const surfaceWater = new THREE.Mesh(new THREE.PlaneGeometry(right - left + 120, canal.d).rotateX(-Math.PI / 2), this.water);
    surfaceWater.position.set(width / 2, -0.55, canal.z + canal.d / 2);
    this.group.add(surfaceWater);
    const onBridge = (x) => canal.bridges.some((bridge) => x >= bridge.x && x < bridge.x + bridge.w);
    for (let x = left; x < right; x++) {
      if (onBridge(x)) continue;
      batch.box(cap, x + 0.5, -0.02, canal.z - 0.12, 1, 0.14, 0.36);
      batch.box(cap, x + 0.5, -0.4, far + 0.1, 1, 0.52, 0.3);
      if (x % 4 === 0) {
        batch.add(iron, new THREE.CylinderGeometry(0.09, 0.12, 0.42, 8).translate(x + 0.5, 0.32, canal.z - 0.12));
        batch.add(iron, new THREE.CylinderGeometry(0.14, 0.14, 0.07, 8).translate(x + 0.5, 0.5, canal.z - 0.12));
      }
    }
    const deck = common('stone', '#b9aa8c');
    for (const bridge of canal.bridges) {
      const middle = bridge.x + bridge.w / 2, z = canal.z + canal.d / 2;
      batch.box(deck, middle, -0.3, z, bridge.w, 0.31, canal.d + 0.3);
      for (const x of [bridge.x + 0.06, bridge.x + bridge.w - 0.06]) {
        batch.box(stone, x, -0.3, z, 0.26, 0.92, canal.d + 0.5);
        batch.box(cap, x, 0.62, z, 0.36, 0.1, canal.d + 0.6);
        for (const end of [canal.z - 0.3, far + 0.3]) {
          batch.box(cap, x, 0, end, 0.42, 0.92, 0.42);
          batch.box(cap, x, 0.92, end, 0.5, 0.1, 0.5);
        }
      }
      batch.box(stone, middle, -1.4, z, bridge.w * 0.4, 1.1, 0.7); // the pier in the water
    }
    this.group.add(batch.build());
  }

  _pond() {
    const { pond } = this.map;
    const water = new THREE.Mesh(new THREE.PlaneGeometry(pond.w, pond.d).rotateX(-Math.PI / 2), this.water);
    water.position.set(pond.x + pond.w / 2, -0.18, pond.z + pond.d / 2);
    this.group.add(water);
    const batch = new Batch();
    const roll = random('pond');
    const stone = common('flat', '#9a9184'), pale = common('flat', '#b9ae9c');
    const edge = (x, z) => batch.box(roll() > 0.5 ? stone : pale, x + (roll() - 0.5) * 0.2, -0.22, z + (roll() - 0.5) * 0.2, 0.5 + roll() * 0.3, 0.3 + roll() * 0.16, 0.42 + roll() * 0.2);
    for (let x = pond.x; x <= pond.x + pond.w; x += 0.55) {
      edge(x, pond.z);
      edge(x, pond.z + pond.d);
    }
    for (let z = pond.z; z <= pond.z + pond.d; z += 0.5) {
      edge(pond.x, z);
      edge(pond.x + pond.w, z);
    }
    const lily = common('flat', '#4f8a4a'), flower = common('flat', '#f0b7c4');
    for (let i = 0; i < 9; i++) {
      const x = pond.x + 0.8 + roll() * (pond.w - 1.6), z = pond.z + 0.6 + roll() * (pond.d - 1.2);
      batch.add(lily, new THREE.CylinderGeometry(0.2 + roll() * 0.12, 0.2, 0.03, 8).translate(x, -0.15, z));
      if (i % 3 === 0) batch.box(flower, x, -0.13, z, 0.14, 0.12, 0.14);
    }
    this.group.add(batch.build());

    const duck = cutout(paint.paintDuck(), this.clock);
    this.ducks = [[pond.x + 2, pond.z + 1.4, 1.1], [pond.x + 4, pond.z + 1.9, 0.8], [22, 26.6, 2.6], [44, 26.3, 3]].map(([x, z, swim], i) => {
      const mesh = new THREE.Mesh(new THREE.PlaneGeometry(0.8, 0.6), duck);
      mesh.userData = { x, y: i < 2 ? 0.04 : -0.33, z, swim, speed: 0.12 + i * 0.03 };
      this.group.add(mesh);
      return mesh;
    });
  }

  _props() {
    const batch = new Batch();
    const plants = new Map(); // picture name -> places
    const plant = (name, x, z, options = {}) => {
      if (!plants.has(name)) plants.set(name, []);
      plants.get(name).push({ x: x + 0.5, y: this.heightAt(x + 0.5, z + 0.5) - 0.02, z: z + 0.5, ...options });
    };
    this.blossoms = [];
    this.map.props.forEach(([kind, x, z, w = 1, d = 1], index) => {
      const y = this.heightAt(x + 0.5, z + 0.5);
      const cx = x + w / 2, cz = z + d / 2;
      const size = 0.88 + hash(x, z, 31) * 0.26, flip = hash(x, z, 32) > 0.5;
      if (kind === 'blossom') this.blossoms.push(new THREE.Vector3(cx, y, cz));
      switch (kind) {
        case 'tree': case 'blossom': case 'pine': plant(`${kind}${index % 3}`, x, z, { scale: size, flip }); break;
        case 'bush': plant(`bush${index % 4}`, x, z, { scale: size, flip }); break;
        case 'crops': plant(`crop${index % 3}`, x, z); break;
        case 'reeds': case 'scarecrow': plant(kind, x, z); break;
        case 'lamp': this._lamp(batch, cx, y, cz); break;
        case 'bench': bench(batch, cx, y, cz); break;
        case 'fountain': this._fountain(batch, cx, y, cz); break;
        case 'rowboat': boat(batch, cx, -0.5, cz, index); break;
        case 'postbox':
          batch.add(common('metal', '#c23b34'), new THREE.CylinderGeometry(0.24, 0.24, 1.15, 12).translate(cx, y + 0.6, cz));
          batch.add(common('metal', '#a02f2b'), new THREE.CylinderGeometry(0.29, 0.29, 0.12, 12).translate(cx, y + 1.2, cz));
          batch.box(common('metal', '#20202a'), cx, y + 0.92, cz + 0.23, 0.24, 0.05, 0.03);
          batch.box(common('flat', '#f0e6cf'), cx, y + 0.62, cz + 0.235, 0.18, 0.2, 0.02);
          break;
        case 'noticeboard':
          for (const side of [-0.42, 0.42]) batch.box(common('planks', '#6f4a30'), cx + side, y, cz, 0.1, 1.7, 0.1);
          batch.box(common('flat', '#b98a58'), cx, y + 0.75, cz, 0.84, 0.8, 0.07);
          batch.box(common('planks', '#6f4a30'), cx, y + 1.62, cz, 1.1, 0.1, 0.34);
          for (const [a, b, colour] of [[-0.24, 0.95, '#f3ead6'], [0.05, 1.1, '#f0d27a'], [0.26, 0.88, '#a9cbd6'], [0, 0.82, '#f3ead6']]) batch.box(common('flat', colour), cx + a, y + b, cz + 0.045, 0.2, 0.24, 0.01);
          break;
        case 'bicycle': bicycle(batch, cx, y, cz); break;
        default: furnish(batch, kind, cx, y, cz, index, this.night, this.clock);
      }
    });
    this.group.add(batch.build());

    for (const [name, places] of plants) {
      const [, kind, number] = name.match(/([a-z]+)(\d*)/);
      const picture = kind === 'bush' ? paint.paintBush(+number) : kind === 'crop' ? paint.paintCrop(+number)
        : kind === 'reeds' ? paint.paintReeds() : kind === 'scarecrow' ? paint.paintScarecrow() : paint.paintTree(kind, +number);
      const tall = ['tree', 'blossom', 'pine'].includes(kind);
      const material = cutout(picture, this.clock, tall ? 0.09 : 0.05);
      this.group.add(instances(standing(picture.width / PIXELS, picture.height / PIXELS), material, places));
    }
  }

  _lamp(batch, x, y, z) {
    const iron = common('metal', '#2f3240');
    batch.box(iron, x, y, z, 0.3, 0.16, 0.3);
    batch.box(iron, x, y + 0.16, z, 0.17, 0.3, 0.17);
    batch.box(iron, x, y + 0.4, z, 0.09, 1.9, 0.09);
    batch.box(iron, x, y + 2.2, z, 0.44, 0.07, 0.09);
    batch.box(this.night.lamp, x, y + 2.34, z, 0.24, 0.36, 0.24);
    batch.box(iron, x, y + 2.29, z, 0.32, 0.06, 0.32);
    batch.box(iron, x, y + 2.7, z, 0.38, 0.07, 0.38);
    batch.box(iron, x, y + 2.77, z, 0.18, 0.12, 0.18);
    this.lamps.push(new THREE.Vector3(x, y + 2.5, z));
  }

  _fountain(batch, x, y, z) {
    const stone = common('stone', '#cfc2a4'), dark = common('stone', '#a89a80');
    const ring = (radius, tall, at, material) => batch.add(material, new THREE.CylinderGeometry(radius, radius * 1.03, tall, 16).translate(x, y + at + tall / 2, z));
    ring(1.5, 0.12, 0, dark);
    // An open basin: the rim is a tube, so the water sits inside it.
    const rim = new THREE.LatheGeometry([[1.12, 0.1], [1.12, 0.56], [1.4, 0.56], [1.4, 0.1]].map(([r, h]) => new THREE.Vector2(r, h)), 16);
    batch.add(stone, rim.translate(x, y, z));
    ring(0.3, 1.15, 0.1, stone);
    ring(0.66, 0.14, 1.2, stone);
    ring(0.17, 0.6, 1.3, dark);
    ring(0.32, 0.1, 1.86, stone);
    const pool = new THREE.CircleGeometry(1.13, 16).rotateX(-Math.PI / 2);
    for (const [size, at] of [[1, 0.42], [0.52, 1.36]]) {
      const water = new THREE.Mesh(pool, this.water);
      water.scale.setScalar(size);
      water.position.set(x, y + at, z);
      this.group.add(water);
    }
    this.fountain = new THREE.Vector3(x, y + 1.95, z);
  }

  /** Grass, flowers and trees where nobody walks. */
  _countryside() {
    const { map } = this;
    const roll = random('countryside');
    const soft = this._softCells();
    const tufts = Array.from({ length: 8 }, () => []);
    for (let i = 0; i < 5200; i++) {
      const x = -BORDER + roll() * (map.width + BORDER * 2), z = -8 + roll() * (map.depth + BORDER);
      if (!soft(x, z)) continue;
      const kind = roll() < 0.8 ? Math.floor(roll() * 3) : 3 + Math.floor(roll() * 5);
      tufts[kind].push({ x, y: this.heightAt(x, z) - 0.02, z, scale: 0.75 + roll() * 0.5, flip: roll() > 0.5 });
    }
    const sheet = paint.paintTufts();
    tufts.forEach((places, kind) => {
      const picture = document.createElement('canvas');
      picture.width = picture.height = 12;
      picture.getContext('2d').drawImage(sheet, -kind * 12, 0);
      this.group.add(instances(standing(0.75, 0.75), cutout(picture, this.clock, 0.09), places, { cast: false, receive: true }));
    });

    // Woods behind the hill and at each end
    const woods = { pine0: [], pine1: [], tree0: [], tree2: [], blossom1: [] };
    for (let i = 0; i < 230; i++) {
      const z = -1.5 - roll() ** 1.4 * 26, x = -30 + roll() * (map.width + 60);
      woods[roll() < 0.7 ? `pine${i % 2}` : 'tree0'].push({ x, y: map.terrace.rise, z, scale: 0.9 + roll() * 0.5, flip: roll() > 0.5 });
    }
    for (let i = 0; i < 90; i++) {
      const left = roll() < 0.5, x = left ? -2 - roll() * 26 : map.width + 2 + roll() * 26, z = roll() * map.depth;
      if (!soft(x, z)) continue;
      woods[['pine0', 'tree0', 'tree2', 'blossom1'][Math.floor(roll() * 4)]].push({ x, y: this.heightAt(x, z), z, scale: 0.85 + roll() * 0.4, flip: roll() > 0.5 });
    }
    for (const [name, places] of Object.entries(woods)) {
      const picture = paint.paintTree(name.slice(0, -1), Number(name.at(-1)));
      this.group.add(instances(standing(picture.width / PIXELS, picture.height / PIXELS), cutout(picture, this.clock, 0.09), places));
    }
  }

  _softCells() {
    const { map } = this;
    const inside = (x, z, area, grow = 0) => x > area.x - grow && x < area.x + area.w + grow && z > area.z - grow && z < area.z + area.d + grow;
    return (x, z) => {
      if (z > map.canal.z - 0.4 && z < map.canal.z + map.canal.d + 0.4) return false;
      if (Math.abs(z - map.terrace.z) < 0.7 || inside(x, z, map.pond, 0.4)) return false;
      if (map.buildings.some((b) => inside(x, z, b, 0.3)) || map.terrace.stairs.some((s) => inside(x, z, s, 0.4))) return false;
      return !map.ground.some((area) => {
        const from = area.x === 0 ? -99 : area.x - 0.2, to = area.x + area.w === map.width ? 999 : area.x + area.w + 0.2;
        return x > from && x < to && z > area.z - 0.2 && z < area.z + area.d + 0.2;
      });
    };
  }

  update(seconds, minute) {
    this.clock.value += seconds;
    for (const house of this.houses) {
      house.update(seconds);
      house.tellTime(minute);
    }
    for (const duck of this.ducks) {
      const { x, y, z, swim, speed } = duck.userData;
      const turn = this.clock.value * speed;
      duck.position.set(x + Math.sin(turn) * swim, y + 0.24 + Math.sin(this.clock.value * 2 + x) * 0.02, z + Math.sin(turn * 2) * 0.3);
      duck.scale.x = Math.cos(turn) >= 0 ? 1 : -1;
    }
  }
}

function bench(batch, x, y, z) {
  const wood = common('planks', '#a06a42'), iron = common('metal', '#3a3d4a');
  batch.box(wood, x, y + 0.4, z, 0.95, 0.08, 0.46);
  batch.box(wood, x, y + 0.62, z - 0.27, 0.95, 0.32, 0.07);
  for (const side of [-0.38, 0.38]) {
    batch.box(iron, x + side, y, z, 0.08, 0.42, 0.42);
    batch.box(iron, x + side, y + 0.4, z - 0.27, 0.07, 0.6, 0.06);
  }
}

function boat(batch, x, y, z, seed) {
  const hull = common('planks', seed % 2 ? '#3f6a8c' : '#b5533c'), wood = common('planks', '#b98a58');
  batch.box(wood, x, y, z, 2.2, 0.08, 0.86);
  for (const side of [-0.46, 0.46]) batch.box(hull, x, y, z + side, 2.3, 0.36, 0.09);
  for (const [end, turn] of [[-1, 1], [1, -1]]) {
    for (const side of [-1, 1]) {
      const plank = new THREE.BoxGeometry(0.72, 0.42, 0.09).rotateY(-turn * side * 0.72);
      batch.add(hull, plank.translate(x + end * 1.4, y + 0.21, z + side * 0.24));
    }
  }
  for (const seat of [-0.5, 0.45]) batch.box(wood, x + seat, y + 0.26, z, 0.26, 0.05, 0.9);
  batch.add(wood, new THREE.BoxGeometry(1.9, 0.05, 0.07).rotateY(0.3).translate(x, y + 0.4, z));
}

function bicycle(batch, x, y, z) {
  const tyre = common('metal', '#24242c'), frame = common('metal', '#2f7f86'), tan = common('flat', '#8a5a33');
  for (const side of [-0.4, 0.4]) batch.add(tyre, new THREE.TorusGeometry(0.28, 0.035, 6, 16).translate(x + side, y + 0.31, z));
  batch.add(frame, new THREE.BoxGeometry(0.62, 0.05, 0.05).rotateZ(0.2).translate(x + 0.05, y + 0.62, z));
  batch.add(frame, new THREE.BoxGeometry(0.5, 0.05, 0.05).rotateZ(-0.75).translate(x - 0.02, y + 0.42, z));
  batch.box(frame, x + 0.36, y + 0.34, z, 0.05, 0.56, 0.05);
  batch.box(tyre, x + 0.34, y + 0.9, z, 0.08, 0.05, 0.42);
  batch.box(frame, x - 0.2, y + 0.4, z, 0.05, 0.34, 0.05);
  batch.box(tan, x - 0.2, y + 0.74, z, 0.24, 0.07, 0.14);
  batch.box(tan, x + 0.5, y + 0.62, z, 0.24, 0.22, 0.32);
}

/** Water in flat pixel colours, with drifting highlights. */
function waterMaterial(clock) {
  return new THREE.ShaderMaterial({
    uniforms: {
      time: clock,
      light: { value: new THREE.Color('#ffffff') }, // how bright the day is
      sky: { value: new THREE.Color('#bcd8e8') },
      glow: { value: 0 }, // lamplight on the water at night
      rain: { value: 0 },
    },
    vertexShader: `
      varying vec3 place;
      void main() {
        vec4 world = modelMatrix * vec4(position, 1.0);
        place = world.xyz;
        gl_Position = projectionMatrix * viewMatrix * world;
      }`,
    fragmentShader: `
      uniform float time, glow, rain;
      uniform vec3 light, sky;
      varying vec3 place;
      float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
      float noise(vec2 p) {
        vec2 i = floor(p), f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
      }
      void main() {
        vec2 p = floor(place.xz * 16.0) / 16.0;
        float swell = noise(p * vec2(0.7, 2.2) + vec2(time * 0.22, time * 0.1)) * 0.6
                    + noise(p * vec2(1.8, 5.0) - vec2(time * 0.35, 0.0)) * 0.4;
        vec3 colour = mix(vec3(0.045, 0.16, 0.21), vec3(0.10, 0.31, 0.35), smoothstep(0.25, 0.75, swell));
        colour = mix(colour, sky * 0.62, smoothstep(0.56, 0.6, swell) * 0.4);
        float glint = step(0.77, noise(p * vec2(2.4, 9.0) + vec2(time * 0.5, time * 0.25))) * step(0.5, swell);
        colour = colour * light + glint * sky * 0.75;
        float ripple = step(0.985, hash(floor(p * 5.0) + floor(time * 7.0))) * rain;
        colour += ripple * sky * 0.35;
        float streak = smoothstep(0.55, 0.9, noise(vec2(p.x * 0.55, 3.0))) * step(0.45, noise(p * vec2(3.0, 11.0) + time * 0.6));
        colour += vec3(1.0, 0.55, 0.2) * streak * glow * 0.42;
        gl_FragColor = vec4(colour, 1.0);
      }`,
  });
}
