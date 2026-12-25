// The camera's lens: soft focus in front and behind (the "miniature" look),
// glow round bright things, and a little colour and darkness at the edges.

import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { Pass } from 'three/addons/postprocessing/Pass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';

const CORNERS = `
  varying vec2 at;
  void main() {
    at = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }`;

/** Draws the scene and keeps its depth, which the blur needs. */
class ScenePass extends Pass {
  constructor(scene, camera) {
    super();
    this.scene = scene;
    this.camera = camera;
    this.target = new THREE.WebGLRenderTarget(1, 1, {
      type: THREE.HalfFloatType, samples: 4, depthTexture: new THREE.DepthTexture(1, 1),
    });
    this.needsSwap = false;
  }

  setSize(width, height) {
    this.target.setSize(width, height);
  }

  render(renderer) {
    renderer.setRenderTarget(this.target);
    renderer.clear();
    renderer.render(this.scene, this.camera);
  }
}

// One direction of the blur. A pixel only borrows from neighbours that are out
// of focus themselves, so sharp people don't smear into a soft background.
const BLUR = {
  uniforms: {
    tDiffuse: { value: null }, depth: { value: null }, near: { value: 1 }, far: { value: 100 },
    focus: { value: 20 }, clear: { value: 5 }, strength: { value: 1 }, step2: { value: new THREE.Vector2() }, bottom: { value: 1 },
  },
  vertexShader: CORNERS,
  fragmentShader: `
    uniform sampler2D tDiffuse, depth;
    uniform float near, far, focus, clear, strength, bottom;
    uniform vec2 step2;
    varying vec2 at;
    float blurAt(vec2 p) {
      float d = texture2D(depth, p).x;
      float away = near * far / (far - d * (far - near));
      float soft = clamp((abs(away - focus) - clear) / (clear * 2.6), 0.0, 1.0);
      float edge = smoothstep(0.30, 0.52, abs(p.y - 0.5)); // a touch more at top and bottom
      return clamp(max(soft, edge * 0.45) * strength, 0.0, 1.0);
    }
    void main() {
      float mine = blurAt(at);
      vec4 sum = texture2D(tDiffuse, at);
      float total = 1.0;
      if (mine > 0.02) {
        for (int i = 1; i <= 7; i++) {
          float weight = exp(-float(i * i) / 22.0);
          for (int side = -1; side <= 1; side += 2) {
            vec2 p = at + step2 * float(i * side) * mine;
            float w = weight * max(0.04, min(1.0, blurAt(p) / mine));
            sum += texture2D(tDiffuse, p) * w;
            total += w;
          }
        }
      }
      gl_FragColor = sum / total;
    }`,
};

const GRADE = {
  uniforms: { tDiffuse: { value: null }, warmth: { value: 0 }, wet: { value: 0 }, dark: { value: 0 } },
  vertexShader: CORNERS,
  fragmentShader: `
    uniform sampler2D tDiffuse;
    uniform float warmth, wet, dark;
    varying vec2 at;
    void main() {
      vec3 colour = texture2D(tDiffuse, at).rgb;
      float light = dot(colour, vec3(0.299, 0.587, 0.114));
      colour = mix(vec3(light), colour, 0.96 - wet * 0.24);
      // Shadows lean blue, highlights lean gold
      colour += (1.0 - smoothstep(0.0, 0.5, light)) * vec3(-0.012, -0.002, 0.026);
      colour *= mix(vec3(1.0), vec3(1.07, 1.0, 0.9), smoothstep(0.35, 0.95, light) * (0.35 + warmth * 0.65));
      colour = mix(colour, colour * colour * (3.0 - 2.0 * colour), 0.06);
      vec2 out2 = (at - 0.5) * vec2(1.05, 1.0);
      colour *= 1.0 - smoothstep(0.32, 0.86, length(out2)) * 0.34;
      gl_FragColor = vec4(colour, 1.0);
    }`,
};

export class Lens {
  constructor(renderer, scene, camera) {
    this.camera = camera;
    renderer.toneMapping = THREE.NeutralToneMapping;
    this.composer = new EffectComposer(renderer);
    this.scenePass = new ScenePass(scene, camera);
    this.composer.addPass(this.scenePass);
    this.blurs = [new ShaderPass(BLUR), new ShaderPass(BLUR)];
    this.blurs[0].uniforms.tDiffuse.value = this.scenePass.target.texture;
    this.blurs[0].textureID = 'first'; // reads the scene, not the pass before it
    this.blurs.forEach((blur) => this.composer.addPass(blur));
    this.bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), 0.4, 0.55, 0.9);
    this.composer.addPass(this.bloom);
    this.composer.addPass(new OutputPass());
    this.grade = new ShaderPass(GRADE);
    this.composer.addPass(this.grade);
  }

  setSize(width, height, ratio) {
    this.composer.setPixelRatio(ratio);
    this.composer.setSize(width, height);
    this.bloom.setSize((width * ratio) / 2, (height * ratio) / 2);
    const reach = (height * ratio) / 900;
    this.blurs[0].uniforms.step2.value.set((reach * 1.5) / (width * ratio), 0);
    this.blurs[1].uniforms.step2.value.set(0, (reach * 1.5) / (height * ratio));
  }

  render(focusDistance, sky, blur) {
    for (const { uniforms } of this.blurs) {
      uniforms.depth.value = this.scenePass.target.depthTexture;
      uniforms.near.value = this.camera.near;
      uniforms.far.value = this.camera.far;
      uniforms.focus.value = focusDistance;
      uniforms.clear.value = focusDistance * 0.17;
      uniforms.strength.value = blur ? 1 : 0;
    }
    this.bloom.strength = 0.16 + sky.lamps * 0.16;
    this.bloom.threshold = 0.95 - sky.lamps * 0.1;
    this.grade.uniforms.warmth.value = sky.warmth;
    this.grade.uniforms.wet.value = sky.wet;
    this.grade.uniforms.dark.value = sky.lamps;
    this.composer.render();
  }
}
