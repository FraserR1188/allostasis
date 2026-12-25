// Pigeons in the square. They are scenery, like the leaves: they are not in the
// log, nobody in the town notices them, and they mean nothing.

import * as THREE from 'three';
import { Cards, move } from './build.js';
import { PIXELS, random } from './pixels.js';
import { paintPigeon } from './textures.js';

const FLOCK = 11;
const SQUARE = { x: 26.6, z: 18.8, w: 11.8, d: 5.4 };
const FRIGHT = 1.25; // how close is too close
const AWAY = { x: 33, y: 13, z: 6 }; // over the roofs at night and in the rain

export class Pigeons {
  constructor(town, scene) {
    this.town = town;
    this.roll = random('pigeons');
    const card = new THREE.PlaneGeometry(14 / PIXELS, 12 / PIXELS).scale(0.78, 0.78, 1).translate(0, 0.25, 0);
    const { normal } = card.attributes;
    for (let i = 0; i < normal.count; i++) normal.setXYZ(i, 0, 0.6, 0.8);
    this.cards = new Cards(card, paintPigeon(), FLOCK, town.clock);
    this.birds = Array.from({ length: FLOCK }, (_, i) => ({ ...this._spot(), y: 0, left: i % 2 === 0, wait: this.roll() * 3, pecks: 0, flight: null, gone: false }));
    scene.add(this.cards.mesh);
  }

  _spot() {
    for (;;) {
      const x = SQUARE.x + this.roll() * SQUARE.w, z = SQUARE.z + this.roll() * SQUARE.d;
      if (Math.hypot(x - 32.5, z - 21.5) > 1.9) return { x, z }; // not in the fountain
    }
  }

  _fly(bird, to, high) {
    const from = { x: bird.x, y: bird.y, z: bird.z };
    bird.flight = { from, to: { y: 0, ...to }, high, age: 0, time: 0.7 + Math.hypot(to.x - bird.x, to.z - bird.z) * 0.13 };
    bird.left = to.x < bird.x;
  }

  update(seconds, people, sky) {
    const home = sky.lamps > 0.6 || sky.wet > 0.3;
    this.birds.forEach((bird, i) => {
      if (bird.flight) this._flap(bird, seconds);
      else if (bird.gone !== home) {
        if ((bird.wait -= seconds) < 0) {
          bird.gone = home;
          this._fly(bird, home ? AWAY : this._spot(), 1);
          bird.wait = this.roll() * 2;
        }
      } else if (!home) this._potter(bird, seconds, people);
      const now = this.town.clock.value * 11 + i;
      const frame = bird.flight ? 2 + (Math.floor(now) % 2) : bird.pecks > 0 && Math.floor(now / 2) % 2 ? 1 : 0;
      this.cards.pieces.setXYZW(i, (frame + (bird.left ? 1 : 0)) / 4, 0, bird.left ? -0.25 : 0.25, 1);
      move(this.cards.mesh, i, bird.x, bird.y + 0.02, bird.z, bird.gone && !bird.flight ? 0 : 1);
    });
    this.cards.changed(FLOCK);
  }

  _flap(bird, seconds) {
    const { flight } = bird;
    flight.age = Math.min(1, flight.age + seconds / flight.time);
    const { from, to, age, high } = flight, part = age * age * (3 - 2 * age);
    for (const axis of ['x', 'y', 'z']) bird[axis] = from[axis] + (to[axis] - from[axis]) * part;
    bird.y += Math.sin(age * Math.PI) * high;
    if (age === 1) bird.flight = null;
  }

  _potter(bird, seconds, people) {
    for (const { position } of people) {
      if (Math.abs(position.y) > 1 || Math.hypot(position.x - bird.x, position.z - bird.z) > FRIGHT) continue;
      return this._fly(bird, this._spot(), 1.8);
    }
    bird.wait -= seconds;
    bird.pecks -= seconds;
    if (bird.wait > 0) return;
    // A few steps, or a few pecks
    bird.wait = 1 + this.roll() * 3;
    if (this.roll() < 0.6) bird.pecks = 1.2;
    else {
      const x = bird.x + (this.roll() - 0.5) * 1.2, z = bird.z + (this.roll() - 0.5) * 0.5;
      const inside = x > SQUARE.x && x < SQUARE.x + SQUARE.w && z > SQUARE.z && z < SQUARE.z + SQUARE.d;
      if (inside && Math.hypot(x - 32.5, z - 21.5) > 1.9) this._fly(bird, { x, z }, 0.08);
    }
  }
}
