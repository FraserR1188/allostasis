// The camera's lens: soft focus in front and behind (the "miniature" look),
// glow round bright things, drifting cloud shadows and the final colours.
//
// The soft parts are worked out at a half or a quarter of the size, because a
// blur has no fine detail to lose, and everything is put together in one go.

import * as THREE from 'three';
import { noise } from './pixels.js';

const CORNERS = `
  varying vec2 at;
  void main() {
    at = position.xy * 0.5 + 0.5;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }`;

// How far out of focus a point is, from 0 to 1
const FOCUS = `
  uniform sampler2D depth;
  uniform float near, far, focus, clear, strength;
  float blurAt(vec2 p) {
    float d = texture2D(depth, p).x;
    float away = near * far / (far - d * (far - near));
    float soft = clamp((abs(away - focus) - clear) / (clear * 2.6), 0.0, 1.0);
    float edge = smoothstep(0.30, 0.52, abs(p.y - 0.5)); // a touch more at top and bottom
    return clamp(max(soft, edge * 0.45) * strength, 0.0, 1.0);
  }`;

const SOFTEN = `
  uniform sampler2D picture;
  varying vec2 at;
  ${FOCUS}
  void main() {
    gl_FragColor = vec4(min(texture2D(picture, at).rgb, vec3(8.0)), blurAt(at));
  }`;

// One direction of the blur. A pixel only borrows from neighbours that are out
// of focus themselves, so sharp people don't smear into a soft background.
const BLUR = `
  uniform sampler2D picture;
  uniform vec2 stride;
  varying vec2 at;
  void main() {
    vec4 middle = texture2D(picture, at);
    vec3 sum = middle.rgb;
    float total = 1.0;
    float reach = max(middle.a, 0.05);
    for (int i = 1; i <= 5; i++) {
      float weight = exp(-float(i * i) / 11.0);
      vec2 shift = stride * float(i) * reach;
      vec4 a = texture2D(picture, at + shift), b = texture2D(picture, at - shift);
      float wa = weight * clamp(a.a / reach, 0.04, 1.0), wb = weight * clamp(b.a / reach, 0.04, 1.0);
      sum += a.rgb * wa + b.rgb * wb;
      total += wa + wb;
    }
    gl_FragColor = vec4(sum / total, middle.a);
  }`;

const BRIGHT = `
  uniform sampler2D picture;
  uniform vec2 stride;
  uniform float threshold;
  varying vec2 at;
  vec3 bright(vec2 p) {
    vec3 c = min(texture2D(picture, p).rgb, vec3(6.0));
    return c * smoothstep(threshold, threshold + 0.35, max(c.r, max(c.g, c.b)));
  }
  void main() {
    gl_FragColor = vec4((bright(at + stride) + bright(at - stride) + bright(at + vec2(stride.x, -stride.y)) + bright(at - vec2(stride.x, -stride.y))) * 0.25, 1.0);
  }`;

// Shrinking and growing the glow a few times spreads it widely for very little.
const SPREAD = `
  uniform sampler2D picture;
  uniform vec2 stride;
  varying vec2 at;
  void main() {
    vec3 sum = texture2D(picture, at).rgb * 4.0;
    vec2 x = vec2(stride.x, 0.0), y = vec2(0.0, stride.y);
    sum += (texture2D(picture, at + x).rgb + texture2D(picture, at - x).rgb + texture2D(picture, at + y).rgb + texture2D(picture, at - y).rgb) * 2.0;
    sum += texture2D(picture, at + x + y).rgb + texture2D(picture, at + x - y).rgb + texture2D(picture, at - x + y).rgb + texture2D(picture, at - x - y).rgb;
    gl_FragColor = vec4(sum / 16.0, 1.0);
  }`;

const FINISH = `
  uniform sampler2D picture, soft, glow, clouds;
  uniform mat4 unproject;
  uniform float glowing, warmth, wet, cloudy, beams, aspect;
  uniform vec2 drift, slant;
  uniform vec3 sunward;
  varying vec2 at;
  ${FOCUS}
  // Khronos neutral tone mapping: keeps colours as they were painted
  vec3 tone(vec3 colour) {
    float x = min(colour.r, min(colour.g, colour.b));
    float offset = x < 0.08 ? x - 6.25 * x * x : 0.04;
    colour -= offset;
    float peak = max(colour.r, max(colour.g, colour.b));
    if (peak < 0.76) return colour;
    float d = 0.24;
    float squeezed = 1.0 - d * d / (peak + d - 0.76);
    colour *= squeezed / peak;
    return mix(colour, vec3(squeezed), 1.0 - 1.0 / (0.15 * (peak - squeezed) + 1.0));
  }
  void main() {
    vec4 far4 = texture2D(soft, at);
    float amount = smoothstep(0.03, 0.35, blurAt(at));
    vec3 colour = mix(texture2D(picture, at).rgb, far4.rgb, amount);
    if (cloudy > 0.01) {
      vec4 place = unproject * vec4(at * 2.0 - 1.0, texture2D(depth, at).x * 2.0 - 1.0, 1.0);
      place /= place.w;
      // Follow the sunbeam back up, so a roof and the street under it differ
      vec2 sky = (place.xz + slant * place.y) / 70.0 + drift;
      float cloud = texture2D(clouds, sky).r * 0.65 + texture2D(clouds, sky * 2.3 + 0.4).r * 0.35;
      colour *= 1.0 - smoothstep(0.5, 0.68, cloud) * cloudy * vec3(0.36, 0.31, 0.22);
    }
    colour += texture2D(glow, at).rgb * glowing;
    if (beams > 0.01) {
      // Slanting light, early and late: soft stripes that fan out from the sun's side
      vec2 from = vec2(sunward.x > 0.0 ? 1.25 : -0.25, 1.5);
      vec2 way = (at - from) * vec2(aspect, 1.0);
      float stripe = texture2D(clouds, vec2(atan(way.x, -way.y) * 0.9 + drift.x * 0.6, 0.3 + drift.y)).r;
      colour += vec3(1.0, 0.62, 0.3) * smoothstep(0.5, 0.8, stripe) * smoothstep(1.7, 0.5, length(way)) * beams;
    }
    colour = clamp(tone(colour), 0.0, 1.0);
    colour = mix(colour * 12.92, 1.055 * pow(colour, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, colour));

    float light = dot(colour, vec3(0.299, 0.587, 0.114));
    colour = mix(vec3(light), colour, 1.0 - wet * 0.24);
    // Shadows lean blue, highlights lean gold
    colour += (1.0 - smoothstep(0.0, 0.5, light)) * vec3(-0.012, -0.002, 0.026);
    colour *= mix(vec3(1.0), vec3(1.07, 1.0, 0.9), smoothstep(0.35, 0.95, light) * (0.35 + warmth * 0.65));
    colour = mix(colour, colour * colour * (3.0 - 2.0 * colour), 0.08);
    vec2 out2 = (at - 0.5) * vec2(1.05, 1.0);
    colour *= 1.0 - smoothstep(0.32, 0.86, length(out2)) * 0.32;
    // A pinch of noise hides the bands in dark skies and glows
    colour += (fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) - 0.5) / 255.0;
    gl_FragColor = vec4(colour, 1.0);
  }`;

export class Lens {
  constructor(renderer, scene, camera, samples = 4) {
    Object.assign(this, { renderer, scene, camera });
    const soft = { type: THREE.HalfFloatType, depthBuffer: false };
    this.sharp = new THREE.WebGLRenderTarget(1, 1, {
      type: THREE.HalfFloatType, samples, depthTexture: new THREE.DepthTexture(1, 1),
    });
    this.half = [new THREE.WebGLRenderTarget(1, 1, soft), new THREE.WebGLRenderTarget(1, 1, soft)];
    this.glows = [0, 1, 2, 3, 4].map(() => new THREE.WebGLRenderTarget(1, 1, soft));

    const focus = {
      depth: { value: this.sharp.depthTexture }, near: { value: camera.near }, far: { value: camera.far },
      focus: { value: 20 }, clear: { value: 5 }, strength: { value: 1 },
    };
    this.focus = focus;
    const step = (fragmentShader, uniforms, blending = THREE.NoBlending) => new THREE.ShaderMaterial({
      vertexShader: CORNERS, fragmentShader, uniforms, blending, depthTest: false, depthWrite: false,
      transparent: blending !== THREE.NoBlending,
    });
    const picture = () => ({ picture: { value: null }, stride: { value: new THREE.Vector2() } });
    this.soften = step(SOFTEN, { picture: { value: this.sharp.texture }, ...focus });
    this.blur = step(BLUR, picture());
    this.bright = step(BRIGHT, { ...picture(), threshold: { value: 0.9 } });
    this.shrink = step(SPREAD, picture());
    this.grow = step(SPREAD, picture(), THREE.AdditiveBlending);
    this.finish = step(FINISH, {
      picture: { value: this.sharp.texture }, soft: { value: this.half[0].texture }, glow: { value: this.glows[0].texture },
      clouds: { value: cloudTexture() }, unproject: { value: new THREE.Matrix4() }, glowing: { value: 0 }, warmth: { value: 0 },
      wet: { value: 0 }, cloudy: { value: 0 }, beams: { value: 0 }, aspect: { value: 1 }, sunward: { value: new THREE.Vector3() }, drift: { value: new THREE.Vector2() }, slant: { value: new THREE.Vector2() },
      ...focus,
    });

    // One big triangle covers the screen.
    const triangle = new THREE.BufferGeometry();
    triangle.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
    this.sheet = new THREE.Mesh(triangle, this.finish);
    this.sheet.frustumCulled = false;
    this.flat = new THREE.OrthographicCamera();
  }

  setSize(width, height) {
    this.width = width;
    this.height = height;
    this.sharp.setSize(width, height);
    for (const target of this.half) target.setSize(Math.ceil(width / 2), Math.ceil(height / 2));
    this.glows.forEach((target, i) => target.setSize(Math.ceil(width / (4 << i)), Math.ceil(height / (4 << i))));
  }

  _pass(material, target) {
    this.sheet.material = material;
    this.renderer.setRenderTarget(target);
    this.renderer.render(this.sheet, this.flat);
  }

  _from(material, target, x, y) {
    material.uniforms.picture.value = target.texture;
    material.uniforms.stride.value.set(x / target.width, y / target.height);
  }

  render(focusDistance, sky, blurred, seconds) {
    const { renderer, camera, half, glows, focus } = this;
    focus.focus.value = focusDistance;
    focus.clear.value = focusDistance * 0.17;
    focus.strength.value = blurred ? 1 : 0;

    renderer.setRenderTarget(this.sharp);
    renderer.render(this.scene, camera);

    // Soft focus. The reach is a share of the height, so it looks the same on any screen.
    if (blurred) {
      this._pass(this.soften, half[0]);
      const reach = (this.height / 900) * 1.15;
      this._from(this.blur, half[0], reach, 0);
      this._pass(this.blur, half[1]);
      this._from(this.blur, half[1], 0, reach);
      this._pass(this.blur, half[0]);
    }

    // Glow
    this.bright.uniforms.threshold.value = 0.95 - sky.lamps * 0.1;
    this._from(this.bright, this.sharp, 1.5, 1.5);
    this._pass(this.bright, glows[0]);
    for (let i = 1; i < glows.length; i++) {
      this._from(this.shrink, glows[i - 1], 1, 1);
      this._pass(this.shrink, glows[i]);
    }
    renderer.autoClear = false;
    for (let i = glows.length - 1; i > 0; i--) {
      this._from(this.grow, glows[i], 1, 1);
      this._pass(this.grow, glows[i - 1]);
    }
    renderer.autoClear = true;

    const { uniforms } = this.finish;
    uniforms.unproject.value.copy(camera.matrixWorld).multiply(camera.projectionMatrixInverse);
    uniforms.glowing.value = 0.09 + sky.lamps * 0.21;
    uniforms.warmth.value = sky.warmth;
    uniforms.wet.value = sky.wet;
    uniforms.cloudy.value = Math.max(0, 1 - sky.lamps * 1.6) * (1 - sky.wet);
    uniforms.beams.value = 0.3 * smooth(0.42, 0.8, sky.warmth) * (1 - sky.wet);
    uniforms.aspect.value = this.width / this.height;
    uniforms.sunward.value.copy(sky.towards);
    uniforms.drift.value.x = (uniforms.drift.value.x + seconds * 0.011) % 100;
    uniforms.drift.value.y = (uniforms.drift.value.y + seconds * 0.004) % 100;
    uniforms.slant.value.set(-sky.towards.x / sky.towards.y, -sky.towards.z / sky.towards.y);
    this._pass(this.finish, null);
  }
}

const smooth = (from, to, x) => THREE.MathUtils.smoothstep(x, from, to);

/** Soft blotches that tile, for the shadows of clouds. */
function cloudTexture() {
  const size = 64, data = new Uint8Array(size * size * 4);
  const wrap = (x, y, cells) => {
    // Blend each edge into the opposite one
    const u = (x / size) * cells, v = (y / size) * cells, a = x / size, b = y / size;
    return (noise(u, v, cells) * (1 - a) + noise(u - cells, v, cells) * a) * (1 - b)
      + (noise(u, v - cells, cells) * (1 - a) + noise(u - cells, v - cells, cells) * a) * b;
  };
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const value = (wrap(x, y, 4) * 0.7 + wrap(x, y, 9) * 0.3 - 0.5) * 1.5 + 0.5;
      data.fill(Math.max(0, Math.min(255, value * 255)), (y * size + x) * 4, (y * size + x) * 4 + 4);
    }
  }
  const texture = new THREE.DataTexture(data, size, size);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.minFilter = texture.magFilter = THREE.LinearFilter;
  texture.needsUpdate = true;
  return texture;
}
