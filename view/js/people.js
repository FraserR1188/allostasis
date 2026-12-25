// Stands everybody in the town, wherever the log says they are.

import * as THREE from 'three';
import { cutout } from './build.js';
import { hash, PIXELS } from './pixels.js';
import { FRAME, paintPerson, POSES, ROWS } from './sprites.js';
import { paintGlow } from './textures.js';

const WALK = ['left', 'pass', 'right', 'pass'];
const COLUMN = Object.fromEntries(POSES.map((pose, index) => [pose, index]));

export class Crowd {
  constructor(cast, town, scene) {
    this.town = town;
    this.people = new Map();
    const shape = new THREE.PlaneGeometry(FRAME.width / PIXELS, FRAME.height / PIXELS).translate(0, FRAME.height / PIXELS / 2 - 1 / PIXELS, 0);
    const { normal } = shape.attributes;
    for (let i = 0; i < normal.count; i++) normal.setXYZ(i, 0, 0.45, 0.89);
    const puddle = new THREE.MeshBasicMaterial({
      map: new THREE.CanvasTexture(paintGlow()), color: '#140f26', transparent: true, opacity: 0.55, depthWrite: false,
    });
    const flat = new THREE.PlaneGeometry(1, 0.5).rotateX(-Math.PI / 2);
    cast.forEach((person, index) => {
      const sheet = paintPerson(person.look, person.child);
      const material = cutout(sheet, null);
      const { map } = material;
      map.repeat.set(1 / POSES.length, 1 / 3);
      const mesh = new THREE.Mesh(shape, material);
      mesh.castShadow = true;
      mesh.userData.name = person.name;
      const shadow = new THREE.Mesh(flat, puddle);
      shadow.scale.setScalar(person.kind === 'animal' ? 0.7 : 1);
      scene.add(mesh, shadow);
      this.people.set(person.name, {
        ...person, sheet, mesh, shadow, map, visible: false,
        // Nobody walks exactly down the middle of the path.
        aside: (hash(index, 1, 77) - 0.5) * 0.5, blinkAt: hash(index, 2, 77) * 5,
        position: new THREE.Vector3(),
      });
    });
  }

  update(playback, t, seconds) {
    for (const house of this.town.houses) house.occupied = false;
    for (const person of this.people.values()) {
      const { mesh, shadow, map } = person;
      const now = playback.personAt(person.name, t);
      person.now = now;
      const shown = Boolean(now) && !now.hidden;
      // Standing exactly on the spot, or a little to one side while walking
      let x = 0, z = 0;
      if (now) {
        const aside = now.arrived ? 0 : person.aside;
        person.drift = (person.drift ?? aside) + (aside - (person.drift ?? aside)) * Math.min(1, seconds * 6);
        const across = now.facing === 'e' || now.facing === 'w';
        x = now.x + 0.5 + (across ? 0 : person.drift);
        z = now.z + 0.5 + (across ? person.drift * 0.6 : 0);
      }
      person.indoors = now ? this.town.houseAt(now.x + 0.5, now.z + 0.5) : null;
      if (person.indoors && shown && now.arrived) person.indoors.occupied = true;
      // Behind a closed front there is nobody to draw.
      person.visible = shown && (!person.indoors || person.indoors.lift > 0.05);
      mesh.visible = shadow.visible = person.visible;
      if (now) person.position.set(x, this.town.heightAt(x, z), z);
      if (!person.visible) continue;

      const floor = person.indoors ? 0.05 : 0.01;
      mesh.position.set(x, person.position.y + floor, z + 0.1);
      shadow.position.set(x, person.position.y + floor + 0.015, z + 0.12);
      let pose = 'stand';
      const clock = this.town.clock.value;
      if (!now.arrived) pose = WALK[Math.floor(now.steps * 2.2) % 4];
      else if (now.sitting) pose = 'sit';
      else if ((clock + person.blinkAt) % 4.6 < 0.13) pose = 'blink';
      const mirror = now.facing === 'w';
      map.repeat.x = (mirror ? -1 : 1) / POSES.length;
      map.offset.set((COLUMN[pose] + (mirror ? 1 : 0)) / POSES.length, 1 - (ROWS[now.facing] + 1) / 3);
      // A small hop in each step
      mesh.position.y += !now.arrived && pose === 'pass' ? 0.05 : 0;
    }
  }

  /** Who is under the pointer? */
  at(raycaster) {
    const meshes = [...this.people.values()].filter((p) => p.visible).map((p) => p.mesh);
    return raycaster.intersectObjects(meshes)[0]?.object.userData.name ?? null;
  }
}
