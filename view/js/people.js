// Stands everybody in the town, wherever the log says they are.
//
// All the drawings of everybody share one big picture, so a hundred people cost
// the graphics chip about as much as one.

import * as THREE from 'three';
import { Cards, copies, move } from './build.js';
import { canvas, hash, PIXELS } from './pixels.js';
import { FRAME, paintPerson, POSES, ROWS } from './sprites.js';
import { paintGlow } from './textures.js';

const WALK = ['left', 'pass', 'right', 'pass'];
const COLUMN = Object.fromEntries(POSES.map((pose, index) => [pose, index]));
const SHEET = { width: FRAME.width * POSES.length, height: FRAME.height * 3 };

export class Crowd {
  constructor(cast, town, scene) {
    this.town = town;
    this.people = new Map();
    this.shown = []; // who is on each card this frame
    const across = Math.ceil(Math.sqrt((cast.length * SHEET.height) / SHEET.width)) || 1;
    const down = Math.ceil(cast.length / across);
    const atlas = canvas(across * SHEET.width, down * SHEET.height);
    const pen = atlas.getContext('2d');
    cast.forEach((person, index) => {
      const sheet = paintPerson(person.look, person.child);
      const x = (index % across) * SHEET.width, y = Math.floor(index / across) * SHEET.height;
      pen.drawImage(sheet, x, y);
      this.people.set(person.name, {
        ...person, sheet, visible: false,
        corner: [x / atlas.width, 1 - y / atlas.height],
        // Nobody walks exactly down the middle of the path.
        aside: (hash(index, 1, 77) - 0.5) * 0.5, blinkAt: hash(index, 2, 77) * 5,
        position: new THREE.Vector3(),
      });
    });
    this.size = [FRAME.width / atlas.width, FRAME.height / atlas.height];

    const card = new THREE.PlaneGeometry(FRAME.width / PIXELS, FRAME.height / PIXELS).translate(0, FRAME.height / PIXELS / 2 - 1 / PIXELS, 0);
    const { normal } = card.attributes;
    for (let i = 0; i < normal.count; i++) normal.setXYZ(i, 0, 0.45, 0.89);
    this.cards = new Cards(card, atlas, cast.length, town.clock);

    // A sprite laid along the ground, away from the sun. It is much cheaper than
    // a real shadow, and it lets the real ones stand still.
    this.lean = { value: new THREE.Vector2() };
    this.shade = { value: 0 };
    const shadow = new THREE.ShaderMaterial({
      uniforms: { map: { value: this.cards.mesh.material.map }, lean: this.lean, shade: this.shade },
      vertexShader: `
        uniform vec2 lean;
        attribute vec4 piece;
        varying vec2 at;
        varying float up;
        void main() {
          at = piece.xy + uv * piece.zw;
          up = uv.y;
          vec4 place = modelMatrix * instanceMatrix * vec4(position.x, 0.0, 0.0, 1.0);
          place.xz += lean * position.y;
          place.y += 0.03;
          gl_Position = projectionMatrix * viewMatrix * place;
        }`,
      fragmentShader: `
        uniform sampler2D map;
        uniform float shade;
        varying vec2 at;
        varying float up;
        void main() {
          if (texture2D(map, at).a < 0.5) discard;
          gl_FragColor = vec4(0.05, 0.035, 0.09, shade * (1.0 - up * 0.45));
        }`,
      transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
    });
    this.shadows = copies(card, shadow, cast.length);
    this.shadows.renderOrder = 1;
    const puddle = new THREE.MeshBasicMaterial({
      map: new THREE.CanvasTexture(paintGlow()), color: '#140f26', transparent: true, opacity: 0.5, depthWrite: false,
    });
    this.puddles = copies(new THREE.PlaneGeometry(1, 0.5).rotateX(-Math.PI / 2), puddle, cast.length);
    scene.add(this.puddles, this.shadows, this.cards.mesh);
  }

  update(playback, t, seconds, sky) {
    for (const house of this.town.houses) house.occupied = false;
    this.shown.length = 0;
    this.anyoneUp = false;
    for (const person of this.people.values()) this._place(person, playback.personAt(person.name, t), seconds);
    const count = this.shown.length;
    this.cards.changed(count);
    for (const mesh of [this.shadows, this.puddles]) {
      mesh.count = count;
      mesh.visible = count > 0;
      mesh.instanceMatrix.needsUpdate = true;
    }
    if (sky) {
      // Long shadows in the evening, but never silly ones
      const { x, y, z } = sky.towards;
      this.lean.value.set(-x / y, -z / y).clampLength(0, 1.25);
      this.shade.value = 0.36 * Math.min(1, sky.sunlight / 1.8);
    }
  }

  _place(person, now, seconds) {
    person.now = now;
    person.visible = false;
    if (!now) return;
    if (!now.hidden) this.anyoneUp = true;
    // Standing exactly on the spot, or a little to one side while walking
    const aside = now.arrived ? 0 : person.aside;
    person.drift = (person.drift ?? aside) + (aside - (person.drift ?? aside)) * Math.min(1, seconds * 6);
    const sideways = now.facing === 'e' || now.facing === 'w';
    const x = now.x + 0.5 + (sideways ? 0 : person.drift), z = now.z + 0.5 + (sideways ? person.drift * 0.6 : 0);
    person.position.set(x, this.town.heightAt(x, z), z);
    person.indoors = this.town.houseAt(now.x + 0.5, now.z + 0.5);
    if (person.indoors && !now.hidden && now.arrived) person.indoors.occupied = true;
    // Behind a closed front there is nobody to draw.
    person.visible = !now.hidden && (!person.indoors || person.indoors.lift > 0.05);
    if (!person.visible) return;

    let pose = 'stand';
    if (!now.arrived) pose = WALK[Math.floor(now.steps * 2.2) % 4];
    else if (now.sitting) pose = 'sit';
    else if ((this.town.clock.value + person.blinkAt) % 4.6 < 0.13) pose = 'blink';
    const i = this.shown.push(person) - 1;
    const [wide, tall] = this.size, mirror = now.facing === 'w';
    this.cards.pieces.setXYZW(i, person.corner[0] + (COLUMN[pose] + (mirror ? 1 : 0)) * wide,
      person.corner[1] - (ROWS[now.facing] + 1) * tall, mirror ? -wide : wide, tall);
    this.cards.breaths.setX(i, now.arrived ? 1 : 0);

    const floor = person.position.y + (person.indoors ? 0.05 : 0.01);
    const hop = !now.arrived && pose === 'pass' ? 0.05 : 0; // a small hop in each step
    move(this.cards.mesh, i, x, floor + hop, z + 0.1);
    // Indoors the sun is somewhere else, so only the puddle of shade is left.
    move(this.shadows, i, x, floor, z + 0.08, person.indoors ? 0 : 1);
    move(this.puddles, i, x, floor + 0.015, z + 0.12, person.kind === 'animal' ? 0.7 : 1);
  }

  /** Who is under the pointer? A fingertip may miss by `reach` pixels. */
  at(raycaster, camera, reach = 0) {
    const hit = raycaster.intersectObject(this.cards.mesh)[0];
    if (hit) return this.shown[hit.instanceId]?.name ?? null;
    if (!reach) return null;
    const finger = raycaster.ray.direction.clone().add(raycaster.ray.origin).project(camera), spot = new THREE.Vector3();
    let nearest = null, best = reach;
    for (const person of this.shown) {
      spot.copy(person.position).setY(person.position.y + 1).project(camera);
      const apart = Math.hypot((spot.x - finger.x) * innerWidth, (spot.y - finger.y) * innerHeight) / 2;
      if (apart < best) [nearest, best] = [person.name, apart];
    }
    return nearest;
  }
}
