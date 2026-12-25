// The time of day and the weather: sun, moon, street lamps, rain, smoke, dust.

import * as THREE from 'three';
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
];
const LAMP_LIGHTS = 8; // real lights are slow, so the nearest lamps share these
const DROPS = 1400;

export function skyAt(minute) {
  const hour = (minute % 1440) / 60;
  const next = HOURS.findIndex(([at]) => at > hour);
  const a = HOURS[next - 1], b = HOURS[next];
  const part = (hour - a[0]) / (b[0] - a[0]);
  const number = (i) => a[i] + (b[i] - a[i]) * part;
  const colour = (i) => new THREE.Color(a[i]).lerp(new THREE.Color(b[i]), part);
  return {
    hour, sun: number(1), sunColour: colour(2), fill: number(3), above: colour(4), below: colour(5),
    haze: colour(6), lamps: number(7), warmth: number(8),
  };
}

export class Sky {
  constructor(scene, town) {
    this.scene = scene;
    this.town = town;
    this.rain = 0;
    this.sun = new THREE.DirectionalLight();
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(3072, 3072);
    this.sun.shadow.bias = -0.0004;
    this.sun.shadow.normalBias = 0.035;
    Object.assign(this.sun.shadow.camera, { near: 1, far: 130 });
    this.fill = new THREE.HemisphereLight();
    scene.add(this.sun, this.sun.target, this.fill);
    scene.fog = new THREE.Fog('#ffffff', 40, 120);
    scene.background = new THREE.Color();
    this.lights = Array.from({ length: LAMP_LIGHTS }, () => {
      const light = new THREE.PointLight('#ffb765', 0, 10, 1.7);
      scene.add(light);
      return light;
    });
    const glow = new THREE.CanvasTexture(paintGlow());
    this.halos = town.lamps.map((place) => {
      const halo = new THREE.Sprite(new THREE.SpriteMaterial({
        map: glow, color: '#ffae5a', blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, fog: false,
      }));
      halo.position.copy(place);
      halo.scale.setScalar(3.4);
      scene.add(halo);
      return halo;
    });
    this.smoke = new Drift(scene, glow, 90, '#d9d3cf', 0.9, false);
    this.motes = new Drift(scene, glow, 110, '#ffe9b0', 0.11, true);
    this.spray = new Drift(scene, glow, 70, '#d9f1f6', 0.13, true);
    this.rainfall = this._rainfall();
    this._setUpDrifts();
  }

  _setUpDrifts() {
    const chimneys = this.town.houses.map((house) => house.chimney).filter(Boolean);
    this.smoke.place = (i, age) => {
      const from = chimneys[i % chimneys.length];
      const rise = age * 3.4;
      return [from.x + Math.sin(i * 7 + age * 3) * 0.2 + age * age * 1.7, from.y + rise, from.z, (0.35 + age * 1.5), Math.sin(age * Math.PI) * 0.2];
    };
    const top = this.town.fountain;
    this.spray.place = (i, age) => {
      const turn = i * i * 1.7, out = age * 0.8;
      return [top.x + Math.cos(turn) * out, top.y + age * 1.5 - age * age * 2.9, top.z + Math.sin(turn) * out, 1, 0.55];
    };
  }

  /** Streaks of rain round whatever the camera is looking at. */
  _rainfall() {
    const points = new Float32Array(DROPS * 6);
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(points, 3).setUsage(THREE.DynamicDrawUsage));
    const material = new THREE.LineBasicMaterial({ color: '#c9dcf0', transparent: true, opacity: 0, depthWrite: false });
    const lines = new THREE.LineSegments(geometry, material);
    lines.frustumCulled = false;
    this.scene.add(lines);
    return lines;
  }

  update(seconds, minute, raining, focus, span, camera) {
    const sky = skyAt(minute);
    this.rain += ((raining ? 1 : 0) - this.rain) * Math.min(1, seconds * 0.8);
    const wet = this.rain;
    const grey = new THREE.Color('#8d97a8').multiplyScalar(0.35 + 0.65 * Math.min(1, sky.sun / 2.5));

    // The sun crosses from right to left and is always a little in front, so
    // that house fronts are lit and shadows fall behind.
    const day = Math.max(0, Math.min(1, (sky.hour - 5.5) / 14.5));
    const night = sky.hour < 5.5 || sky.hour > 20;
    const turn = night ? 0.62 : 0.12 + day * 0.76;
    const across = Math.cos(turn * Math.PI), high = night ? 0.9 : 0.38 + Math.sin(turn * Math.PI) * 0.75;
    const reach = Math.max(18, Math.min(46, span * 1.25));
    const texel = (reach * 2) / this.sun.shadow.mapSize.x;
    const snapped = new THREE.Vector3(Math.round(focus.x / texel) * texel, 0, Math.round(focus.z / texel) * texel);
    this.sun.target.position.copy(snapped);
    this.sun.position.copy(snapped).add(new THREE.Vector3(across, high, 0.62).normalize().multiplyScalar(60));
    const box = this.sun.shadow.camera;
    if (Math.abs(box.right - reach) > 0.5) {
      Object.assign(box, { left: -reach, right: reach, top: reach, bottom: -reach });
      box.updateProjectionMatrix();
    }
    this.sun.color.copy(sky.sunColour).lerp(grey, wet * 0.7);
    this.sun.intensity = sky.sun * (1 - wet * 0.68);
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

    const nearest = [...this.town.lamps].sort((a, b) => a.distanceToSquared(focus) - b.distanceToSquared(focus));
    this.lights.forEach((light, i) => {
      light.position.copy(nearest[i]).add(new THREE.Vector3(0, -0.1, 0.3));
      light.intensity = lamps * 5.5;
    });
    for (const halo of this.halos) {
      halo.material.opacity = lamps * 0.2;
      halo.visible = lamps > 0.02;
    }

    const now = this.town.clock.value;
    this.smoke.update(now, 5.5, this.fill.color, 0.75);
    this.spray.update(now, 1.1, this.fill.color, 1);
    // Dust in the daytime, fireflies over the park and canal after dark
    const dark = sky.lamps > 0.8;
    this.motes.place = (i, age) => {
      const x = focus.x + (((i * 37.7) % 40) - 20) + Math.sin(now * 0.3 + i) * 1.2;
      const z = focus.z + (((i * 17.3) % 26) - 13);
      const show = dark ? (z > 27 || z < 0 ? Math.max(0, Math.sin(now * 1.6 + i * 2)) : 0) : 0.4;
      const y = this.town.heightAt(x, z) + 0.6 + ((i * 7.1) % 4) * (dark ? 0.35 : 1) + Math.sin(now * 0.5 + i * 3) * 0.4;
      return [x, y, z, dark ? 1.9 : 0.8, show * Math.sin(age * Math.PI) * (1 - wet)];
    };
    this.motes.update(now, 9, new THREE.Color(dark ? '#d9ff7a' : '#fff0c0'), 1);

    this.rainfall.visible = wet > 0.02;
    if (this.rainfall.visible) this._fall(now, focus, span, wet);
    return { ...sky, wet, lamps };
  }

  _fall(now, focus, span, wet) {
    const { position } = this.rainfall.geometry.attributes;
    const wide = Math.max(26, span * 1.6);
    for (let i = 0; i < DROPS; i++) {
      const x = focus.x + (((i * 0.618034) % 1) - 0.5) * wide, z = focus.z + (((i * 0.754877) % 1) - 0.6) * wide;
      const y = 16 - ((now * 21 + i * 3.77) % 16);
      position.setXYZ(i * 2, x, y, z);
      position.setXYZ(i * 2 + 1, x + 0.05, y + 0.55, z);
    }
    position.needsUpdate = true;
    this.rainfall.material.opacity = wet * 0.34;
  }
}

/** Many small soft dots, each looping through its own short life. */
class Drift {
  constructor(scene, texture, count, colour, size, shines) {
    this.count = count;
    this.size = size;
    this.place = null;
    const geometry = new THREE.InstancedBufferGeometry();
    const plane = new THREE.PlaneGeometry(1, 1);
    geometry.index = plane.index;
    geometry.setAttribute('position', plane.attributes.position);
    geometry.setAttribute('uv', plane.attributes.uv);
    this.spots = new THREE.InstancedBufferAttribute(new Float32Array(count * 4), 4).setUsage(THREE.DynamicDrawUsage);
    this.fades = new THREE.InstancedBufferAttribute(new Float32Array(count), 1).setUsage(THREE.DynamicDrawUsage);
    geometry.setAttribute('spot', this.spots);
    geometry.setAttribute('fade', this.fades);
    this.base = new THREE.Color(colour);
    this.material = new THREE.ShaderMaterial({
      uniforms: { picture: { value: texture }, tint: { value: new THREE.Color(colour) } },
      vertexShader: `
        attribute vec4 spot;
        attribute float fade;
        varying vec2 at;
        varying float seen;
        void main() {
          at = uv;
          seen = fade;
          vec4 middle = viewMatrix * vec4(spot.xyz, 1.0);
          middle.xy += position.xy * spot.w;
          gl_Position = projectionMatrix * middle;
        }`,
      fragmentShader: `
        uniform sampler2D picture;
        uniform vec3 tint;
        varying vec2 at;
        varying float seen;
        void main() {
          vec2 chunky = (floor(at * 9.0) + 0.5) / 9.0;
          gl_FragColor = vec4(tint, texture2D(picture, chunky).a * seen);
        }`,
      transparent: true, depthWrite: false,
      blending: shines ? THREE.AdditiveBlending : THREE.NormalBlending,
    });
    this.mesh = new THREE.Mesh(geometry, this.material);
    this.mesh.frustumCulled = false;
    scene.add(this.mesh);
  }

  update(now, life, light, strength) {
    for (let i = 0; i < this.count; i++) {
      const age = (now / life + i * 0.6180339) % 1;
      const [x, y, z, size, fade] = this.place(i, age);
      this.spots.setXYZW(i, x, y, z, size * this.size);
      this.fades.setX(i, fade * strength);
    }
    this.spots.needsUpdate = this.fades.needsUpdate = true;
    this.material.uniforms.tint.value.copy(this.base).multiply(light);
  }
}
