// The time of day and the weather: sun, moon, street lamps, clouds, rain, smoke
// and dust. Everything that drifts or falls is moved by the graphics chip.

import * as THREE from 'three';
import { random } from './pixels.js';
import { paintGlow } from './textures.js';

// hour, sun strength and colour, sky light and colours, haze, lamps, warmth of the picture
const HOURS = [
  [0, 0.7, '#8fa8ea', 1.6, '#4a5ea8', '#23264a', '#1a2146', 1, 0],
  [5, 0.7, '#8fa8ea', 1.6, '#4a5ea8', '#23264a', '#232a52', 1, 0],
  [6.2, 1.4, '#ff9d6b', 1.6, '#b79fd0', '#5c4a52', '#d3a0a0', 0.65, 0.5],
  [7.6, 2.5, '#ffcf94', 2.2, '#c3cfe6', '#77685a', '#e4d3bd', 0, 0.55],
  [12, 2.9, '#fff0d2', 2.5, '#cfe0f0', '#857a5c', '#d7e4e4', 0, 0.2],
  [16.5, 2.7, '#ffdc9e', 2.3, '#d0d6e2', '#857258', '#ecdcb8', 0, 0.45],
  [18.8, 2.2, '#ff9f58', 1.7, '#c59ab8', '#6b5058', '#e3a184', 0.45, 0.8],
  [20.2, 0.8, '#a08ae0', 1.4, '#6a68b4', '#3a3456', '#4b4176', 1, 0.25],
  [21.5, 0.7, '#8fa8ea', 1.6, '#4a5ea8', '#23264a', '#1a2146', 1, 0],
  [24, 0.7, '#8fa8ea', 1.6, '#4a5ea8', '#23264a', '#1a2146', 1, 0],
].map((row) => row.map((entry) => (typeof entry === 'string' ? new THREE.Color(entry) : entry)));
const SUNRISE = 5.5, SUNSET = 20;
const DROPS = 1400;
const REDRAW = { angle: 0.004, wait: 0.1 }; // how far the sun moves before shadows are redrawn, and how often at most

export function skyAt(minute) {
  const hour = (minute % 1440) / 60;
  const next = HOURS.findIndex(([at]) => at > hour);
  const a = HOURS[next - 1], b = HOURS[next];
  const part = (hour - a[0]) / (b[0] - a[0]);
  const number = (i) => a[i] + (b[i] - a[i]) * part;
  const colour = (i) => a[i].clone().lerp(b[i], part);
  return {
    hour, sun: number(1), sunColour: colour(2), fill: number(3), above: colour(4), below: colour(5),
    haze: colour(6), lamps: number(7), warmth: number(8),
  };
}

export class Sky {
  constructor(scene, town, { shadowSize = 4096, lampLights = 8 } = {}) {
    this.scene = scene;
    this.town = town;
    this.rain = 0;
    this.towards = new THREE.Vector3(0, 1, 0); // where the sun or moon is

    this.sun = new THREE.DirectionalLight();
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(shadowSize, shadowSize);
    this.sun.shadow.bias = -0.0004;
    this.sun.shadow.normalBias = 0.045;
    this.drawnFrom = new THREE.Vector3(); // where the sun was when the shadows were last drawn
    this.sinceDrawn = 1;
    this.fill = new THREE.HemisphereLight();
    scene.add(this.sun, this.sun.target, this.fill);
    scene.fog = new THREE.Fog('#ffffff', 40, 120);
    scene.background = new THREE.Color();

    // Real lights are slow, so the lamps nearest to the camera share a few.
    this.lights = Array.from({ length: lampLights }, () => {
      const light = new THREE.PointLight('#ffb765', 0, 10, 1.7);
      light.userData = { lamp: null, share: 0 };
      scene.add(light);
      return light;
    });

    this.shared = { time: town.clock, focus: { value: new THREE.Vector3() }, wide: { value: 26 }, cells: { value: town.cells },
      mapSize: { value: new THREE.Vector2(town.map.width, town.map.depth) }, dark: { value: 0 } };
    this._drifts();
    this.rainfall = this._rainfall();
    scene.add(this.rainfall, ...Object.values(this.drifts).map((drift) => drift.mesh));
  }

  _drifts() {
    const { town, shared } = this;
    const roll = random('sky');
    const glow = new THREE.CanvasTexture(paintGlow());
    const chimneys = town.houses.map((house) => house.chimney).filter(Boolean);
    const anywhere = () => new THREE.Vector3(roll() * 1000, 0, roll() * 1000);
    const make = (options) => new Drift({ shared, glow, ...options });
    this.drifts = {
      halos: make({
        from: town.lamps, colour: '#ffae5a', life: 1, shape: 'smooth', shines: true,
        place: 'size = 3.8; fade = 0.24 + 0.012 * sin(time * 3.0 + index * 5.0);',
      }),
      smoke: make({
        from: Array.from({ length: 90 }, (_, i) => chimneys[i % chimneys.length]), colour: '#d9d3cf', life: 5.5,
        place: `spot.x += sin(index * 7.0 + age * 3.0) * 0.2 + age * age * 1.7;
          spot.y += age * 3.4;
          size = 0.32 + age * 1.35;
          fade = sin(age * PI) * 0.15;`,
      }),
      spray: make({
        from: Array.from({ length: 80 }, () => town.fountain), colour: '#d9f1f6', life: 1.1, shines: true,
        place: `float turn = index * index * 1.7;
          spot += vec3(cos(turn) * age * 0.8, age * 1.5 - age * age * 2.9, sin(turn) * age * 0.8);
          size = 0.13;
          fade = 0.55;`,
      }),
      petals: make({
        from: town.blossoms.flatMap(({ x, y, z }) => Array.from({ length: 9 }, () => new THREE.Vector3(x + roll() * 2.6 - 1.3, y + 1.8 + roll() * 1.8, z + 0.3 + roll()))),
        colour: '#f6bfd0', life: 11, shape: 'square',
        place: `float fall = min(1.0, age * 1.3);
          spot.x += fall * 3.2 + sin(age * 15.0 + index) * 0.35 * (1.0 - fall * 0.6);
          spot.z += fall * 0.8;
          spot.y = mix(spot.y, cell(spot.xz).r + 0.06, fall);
          size = 0.085;
          fade = smoothstep(0.0, 0.05, age) * (1.0 - smoothstep(0.88, 1.0, age));`,
      }),
      // Dust in the daytime, fireflies over the park and the hill after dark
      motes: make({
        from: Array.from({ length: 130 }, anywhere), colour: '#ffffff', life: 9, shines: true,
        place: `vec2 area = vec2(44.0, 30.0);
          spot.xz = focus.xz + mod(from.xz + vec2(sin(time * 0.3 + index) * 1.2, 0.0) - focus.xz, area) - area * 0.5;
          spot.y = cell(spot.xz).r + 0.6 + mod(index * 7.1, 4.0) * mix(1.0, 0.35, dark) + sin(time * 0.5 + index * 3.0) * 0.4;
          float wild = step(28.0, spot.z) + step(spot.z, 0.0);
          size = mix(0.09, 0.21, dark);
          fade = sin(age * PI) * mix(0.4, wild * max(0.0, sin(time * 1.6 + index * 2.0)), dark);`,
      }),
      splashes: make({
        from: Array.from({ length: 320 }, anywhere), colour: '#c9dcf0', life: 0.42, shape: 'ring',
        place: `vec2 area = vec2(wide, wide * 0.7);
          vec2 where = from.xz + vec2(turns * 7.31, turns * 3.17);
          spot.xz = focus.xz + mod(where - focus.xz, area) - area * vec2(0.5, 0.58);
          vec4 ground = cell(spot.xz);
          spot.y = ground.r + 0.06;
          size = 0.1 + age * 0.3;
          fade = (1.0 - age) * 0.55 * step(ground.g, 0.0);`,
      }),
    };
  }

  /** Streaks of rain round whatever the camera is looking at, but not indoors. */
  _rainfall() {
    const roll = random('rain');
    const drops = Array.from({ length: DROPS }, () => [roll() * 1000, roll() * 16, roll() * 1000]);
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(drops.flatMap((drop) => [...drop, ...drop]), 3));
    geometry.setAttribute('end', new THREE.Float32BufferAttribute(drops.flatMap(() => [0, 1]), 1));
    const material = new THREE.ShaderMaterial({
      uniforms: { ...this.shared, amount: { value: 0 }, tint: { value: new THREE.Color('#c9dcf0') } },
      vertexShader: `
        ${COMMON}
        attribute float end;
        varying float seen;
        void main() {
          vec2 area = vec2(wide);
          vec3 spot = vec3(0.0, mod(position.y - time * 21.0, 16.0), 0.0);
          spot.xz = focus.xz + mod(position.xz - focus.xz, area) - area * vec2(0.5, 0.6);
          seen = step(cell(spot.xz).g, spot.y) * (0.4 + 0.6 * end);
          spot += vec3(0.05, 0.6, 0.0) * end;
          gl_Position = projectionMatrix * viewMatrix * vec4(spot, 1.0);
        }`,
      fragmentShader: `
        uniform float amount;
        uniform vec3 tint;
        varying float seen;
        void main() { gl_FragColor = vec4(tint, amount * seen); }`,
      transparent: true, depthWrite: false,
    });
    const lines = new THREE.LineSegments(geometry, material);
    lines.frustumCulled = false;
    return lines;
  }

  update(seconds, minute, raining, focus, span, camera) {
    const sky = skyAt(minute);
    this.rain += ((raining ? 1 : 0) - this.rain) * Math.min(1, seconds * 0.8);
    const wet = this.rain;
    const grey = new THREE.Color('#8d97a8').multiplyScalar(0.35 + 0.65 * Math.min(1, sky.sun / 2.5));

    const light = this._moveSun(sky);
    this.sun.color.copy(sky.sunColour).lerp(grey, wet * 0.7);
    this.sun.intensity = sky.sun * (1 - wet * 0.68) * light;
    this.fill.color.copy(sky.above).lerp(grey, wet * 0.5);
    this.fill.groundColor.copy(sky.below);
    this.fill.intensity = sky.fill * (1 + wet * 0.12);
    this.scene.fog.color.copy(sky.haze).lerp(grey, wet * 0.75);
    this.scene.background.copy(this.scene.fog.color);
    const distance = camera.position.distanceTo(focus);
    this.scene.fog.near = distance * (1.15 - wet * 0.35);
    this.scene.fog.far = distance * (3.4 - wet * 1.1);

    const lamps = Math.max(sky.lamps, wet * 0.45);
    this.town.night.set(lamps);
    this.town.groundMaterial.color.setScalar(1 - wet * 0.26);
    const { uniforms } = this.town.water;
    uniforms.light.value.copy(this.fill.color).multiplyScalar(0.25 + this.fill.intensity * 0.25 + this.sun.intensity * 0.18);
    uniforms.sky.value.copy(sky.haze).lerp(grey, wet * 0.6);
    uniforms.glow.value = lamps;
    uniforms.rain.value = wet;
    this._shareLights(seconds, focus, lamps);

    const { shared, drifts } = this;
    const dark = sky.lamps > 0.8;
    shared.focus.value.copy(focus);
    shared.wide.value = Math.max(26, span * 1.6);
    shared.dark.value = dark ? 1 : 0;
    drifts.halos.show(lamps);
    drifts.smoke.show(1, this.fill.color);
    drifts.spray.show(1, this.fill.color);
    drifts.petals.show(1 - wet, this.fill.color);
    drifts.motes.show(1 - wet, dark ? FIREFLY : DUST);
    drifts.splashes.show(wet);
    this.rainfall.visible = wet > 0.02;
    this.rainfall.material.uniforms.amount.value = wet * 0.4;
    return { ...sky, wet, lamps, towards: this.towards, sunlight: this.sun.intensity };
  }

  /** The sun crosses from right to left and is always a little in front, so that
   * house fronts are lit and shadows fall behind. Returns how bright it is while
   * the sun and the moon change places. */
  _moveSun({ hour }) {
    const day = Math.max(0, Math.min(1, (hour - SUNRISE) / (SUNSET - SUNRISE)));
    const night = hour < SUNRISE || hour > SUNSET;
    const turn = (night ? 0.62 : 0.12 + day * 0.76) * Math.PI;
    this.towards.set(Math.cos(turn), night ? 0.9 : 0.38 + Math.sin(turn) * 0.75, 0.62).normalize();
    return Math.min(1, Math.abs(hour - SUNRISE) / 0.4, Math.abs(hour - SUNSET) / 0.4);
  }

  /** The town's shadows are only drawn again when the sun has moved or a house
   * has opened. The rest of the time they cost nothing. */
  refreshShadows(renderer, seconds) {
    this.sinceDrawn += seconds;
    const changed = this.town.houses.some((house) => house.changed);
    const turned = this.drawnFrom.angleTo(this.towards) > REDRAW.angle && this.sinceDrawn >= REDRAW.wait;
    if (!changed && !turned) return;
    for (const house of this.town.houses) house.changed = false;
    this.sinceDrawn = 0;
    this.drawnFrom.copy(this.towards);
    this._fitShadows();
    renderer.shadowMap.needsUpdate = true;
  }

  /** Aim the shadow picture so that the whole town just fits. */
  _fitShadows() {
    const { width, depth } = this.town.map;
    const { sun } = this;
    sun.target.position.set(width / 2, 0, depth / 2);
    sun.position.copy(sun.target.position).addScaledVector(this.towards, 80);
    sun.updateMatrixWorld();
    sun.target.updateMatrixWorld();
    const across = new THREE.Vector3(), up = new THREE.Vector3(), back = new THREE.Vector3();
    new THREE.Matrix4().lookAt(sun.position, sun.target.position, sun.up).extractBasis(across, up, back);
    const edges = { left: Infinity, right: -Infinity, bottom: Infinity, top: -Infinity, near: Infinity, far: -Infinity };
    const corner = new THREE.Vector3();
    for (const x of [-12, width + 12]) {
      for (const y of [-2, 13]) {
        for (const z of [-7, depth + 7]) {
          corner.set(x, y, z).sub(sun.position);
          const a = corner.dot(across), b = corner.dot(up), c = -corner.dot(back);
          edges.left = Math.min(edges.left, a);
          edges.right = Math.max(edges.right, a);
          edges.bottom = Math.min(edges.bottom, b);
          edges.top = Math.max(edges.top, b);
          edges.near = Math.min(edges.near, c - 4);
          edges.far = Math.max(edges.far, c + 4);
        }
      }
    }
    Object.assign(sun.shadow.camera, edges);
    sun.shadow.camera.updateProjectionMatrix();
  }

  /** Lights fade from one lamp to the next instead of jumping. */
  _shareLights(seconds, focus, lamps) {
    const nearest = [...this.town.lamps]
      .sort((a, b) => a.distanceToSquared(focus) - b.distanceToSquared(focus)).slice(0, this.lights.length);
    for (const light of this.lights) {
      const own = light.userData;
      if (!nearest.includes(own.lamp)) {
        own.share = own.lamp ? Math.max(0, own.share - seconds * 3) : 0;
        if (own.share === 0) {
          const first = own.lamp === null;
          own.lamp = nearest.find((lamp) => !this.lights.some((other) => other.userData.lamp === lamp));
          light.position.copy(own.lamp).add(LAMP_OFFSET);
          if (first) own.share = 1;
        }
      } else own.share = Math.min(1, own.share + seconds * 3);
      light.intensity = lamps * 5.5 * own.share;
      light.visible = lamps > 0.01; // with no lamps lit, every surface is quicker to draw
    }
  }
}

const LAMP_OFFSET = new THREE.Vector3(0, -0.1, 0.3);
const FIREFLY = new THREE.Color('#d9ff7a'), DUST = new THREE.Color('#fff0c0');

const COMMON = `
  #define PI 3.14159265
  uniform float time, wide, dark;
  uniform vec3 focus;
  uniform vec2 mapSize;
  uniform sampler2D cells;
  // What is at a point of the map: ground height, then roof height if indoors
  vec4 cell(vec2 p) { return texture2D(cells, p / mapSize); }`;

const SHAPES = {
  soft: 'texture2D(picture, (floor(at * 9.0) + 0.5) / 9.0).a',
  smooth: 'texture2D(picture, at).a',
  square: '1.0',
  ring: 'step(abs(length((floor(at * 9.0) + 0.5) / 9.0 - 0.5) - 0.36), 0.09)',
};

/** Many small dots, each looping through its own short life. `place` is the
 * shader code that decides where a dot is at its age (0 to 1). */
class Drift {
  constructor({ shared, glow, from, colour, life, place, shape = 'soft', shines = false }) {
    const geometry = new THREE.InstancedBufferGeometry();
    const plane = new THREE.PlaneGeometry(1, shape === 'ring' ? 0.55 : 1);
    geometry.index = plane.index;
    geometry.setAttribute('position', plane.attributes.position);
    geometry.setAttribute('uv', plane.attributes.uv);
    geometry.setAttribute('from', new THREE.InstancedBufferAttribute(new Float32Array(from.flatMap(({ x, y, z }) => [x, y, z])), 3));
    geometry.setAttribute('index', new THREE.InstancedBufferAttribute(Float32Array.from(from, (_, i) => i), 1));
    this.base = new THREE.Color(colour);
    this.tint = { value: this.base.clone() };
    this.amount = { value: 1 };
    const material = new THREE.ShaderMaterial({
      uniforms: { ...shared, picture: { value: glow }, tint: this.tint, amount: this.amount },
      vertexShader: `
        ${COMMON}
        attribute vec3 from;
        attribute float index;
        varying vec2 at;
        varying float seen;
        void main() {
          float turns = time / ${life.toFixed(2)} + index * 0.6180339;
          float age = fract(turns);
          turns = floor(turns);
          vec3 spot = from;
          float size = 1.0, fade = 1.0;
          ${place}
          at = uv;
          seen = fade;
          vec4 middle = viewMatrix * vec4(spot, 1.0);
          middle.xy += position.xy * size;
          gl_Position = projectionMatrix * middle;
        }`,
      fragmentShader: `
        uniform sampler2D picture;
        uniform vec3 tint;
        uniform float amount;
        varying vec2 at;
        varying float seen;
        void main() {
          float alpha = ${SHAPES[shape]} * seen * amount;
          if (alpha < 0.004) discard;
          gl_FragColor = vec4(tint, alpha);
        }`,
      transparent: true, depthWrite: false, blending: shines ? THREE.AdditiveBlending : THREE.NormalBlending,
    });
    this.mesh = new THREE.Mesh(geometry, material);
    this.mesh.frustumCulled = false;
  }

  show(amount, light = null) {
    this.mesh.visible = amount > 0.02;
    this.amount.value = amount;
    if (light) this.tint.value.copy(this.base).multiply(light);
  }
}
