// The carpentry behind the town: materials with crisp pixels, and a Batch that
// welds hundreds of boxes into a few meshes so that they are quick to draw.

import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { PIXELS } from './pixels.js';

export function pixelTexture(canvas, repeat = true) {
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.magFilter = THREE.NearestFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.anisotropy = 8;
  if (repeat) texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  return texture;
}

/** A solid surface that repeats. It remembers how many units one tile covers. */
export function surface(canvas, options = {}) {
  const material = new THREE.MeshLambertMaterial({ map: pixelTexture(canvas), ...options });
  material.userData.tile = [canvas.width / PIXELS, canvas.height / PIXELS];
  return material;
}

/** A box whose texture keeps the same pixel size on every side. */
export function box(width, height, depth, [tileX, tileY] = [4, 4]) {
  const geometry = new THREE.BoxGeometry(width, height, depth);
  const sides = [[depth, height], [depth, height], [width, depth], [width, depth], [width, height], [width, height]];
  scaleUV(geometry, sides.map(([u, v]) => [u / tileX, v / tileY]));
  return geometry;
}

function scaleUV(geometry, sides) {
  const { uv } = geometry.attributes;
  for (let i = 0; i < uv.count; i++) {
    const [u, v] = sides[Math.floor(i / 4)];
    uv.setXY(i, uv.getX(i) * u, uv.getY(i) * v);
  }
}

export function turnUV(geometry) {
  const { uv } = geometry.attributes;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getY(i), uv.getX(i));
  return geometry;
}

export class Batch {
  constructor() {
    this.parts = new Map(); // material -> geometries
  }

  add(material, geometry) {
    if (!this.parts.has(material)) this.parts.set(material, []);
    this.parts.get(material).push(geometry);
    return geometry;
  }

  /** A box standing on y, centred on x and z. */
  box(material, x, y, z, width, height, depth) {
    return this.add(material, box(width, height, depth, material.userData.tile).translate(x, y + height / 2, z));
  }

  /** A flat picture facing the camera, standing on y. */
  card(material, x, y, z, width, height) {
    return this.add(material, new THREE.PlaneGeometry(width, height).translate(x, y + height / 2, z));
  }

  build({ cast = true, receive = true } = {}) {
    const group = new THREE.Group();
    for (const [material, geometries] of this.parts) {
      const mesh = new THREE.Mesh(mergeGeometries(geometries), material);
      mesh.castShadow = cast;
      mesh.receiveShadow = receive;
      group.add(mesh);
    }
    return group;
  }
}

/** Plants and other cut-outs. They sway if `sway` is more than 0. */
export function cutout(canvas, clock = null, sway = 0) {
  const material = new THREE.MeshLambertMaterial({
    map: pixelTexture(canvas, false), alphaTest: 0.5, side: THREE.DoubleSide,
  });
  material.onBeforeCompile = (shader) => {
    // Mirrored plants would count as seen from behind and be lit from the wrong
    // side, so treat every cut-out as facing us.
    shader.fragmentShader = shader.fragmentShader.replace('#include <normal_fragment_begin>',
      THREE.ShaderChunk.normal_fragment_begin.replace('gl_FrontFacing ? 1.0 : - 1.0', '1.0'));
    if (sway) {
      shader.uniforms.time = clock;
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nuniform float time;')
        .replace('#include <begin_vertex>', `#include <begin_vertex>
          #ifdef USE_INSTANCING
            float swayAt = instanceMatrix[3].x * 0.7 + instanceMatrix[3].z * 0.4;
            transformed.x += sin(time * 1.3 + swayAt) * uv.y * uv.y * ${sway.toFixed(3)};
          #endif`);
    }
  };
  material.customProgramCacheKey = () => `cutout${sway}`;
  return material;
}

/** Many cards that share one big picture. Each shows its own piece of it, and
 * can breathe a little. Set `piece` to left, bottom, width and height (0 to 1). */
export class Cards {
  constructor(geometry, picture, count, clock) {
    const each = (size) => new THREE.InstancedBufferAttribute(new Float32Array(count * size), size).setUsage(THREE.DynamicDrawUsage);
    this.pieces = each(4);
    this.breaths = each(1);
    geometry.setAttribute('piece', this.pieces);
    geometry.setAttribute('breath', this.breaths);
    const material = cutout(picture);
    const facing = material.onBeforeCompile;
    material.onBeforeCompile = (shader) => {
      facing(shader);
      shader.uniforms.time = clock;
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nuniform float time;\nattribute vec4 piece;\nattribute float breath;')
        .replace('#include <uv_vertex>', '#include <uv_vertex>\nvMapUv = piece.xy + uv * piece.zw;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\ntransformed.y *= 1.0 + breath * 0.014 * sin(time * 2.4 + instanceMatrix[3].x * 3.0);');
    };
    material.customProgramCacheKey = () => 'cards';
    this.mesh = copies(geometry, material, count);
    this.mesh.receiveShadow = true;
  }

  /** Call after moving the cards about. */
  changed(count) {
    this.mesh.count = count;
    this.mesh.visible = count > 0;
    this.mesh.instanceMatrix.needsUpdate = this.pieces.needsUpdate = this.breaths.needsUpdate = true;
  }
}

/** Copies of one shape that will be moved often. */
export function copies(geometry, material, count) {
  const mesh = new THREE.InstancedMesh(geometry, material, count);
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  mesh.frustumCulled = false;
  mesh.boundingSphere = new THREE.Sphere(new THREE.Vector3(), Infinity);
  return mesh;
}

/** Put one copy somewhere, without making any new objects. */
export function move(mesh, index, x, y, z, size = 1) {
  const { array } = mesh.instanceMatrix, at = index * 16;
  array.fill(0, at, at + 16);
  array[at] = array[at + 5] = array[at + 10] = size;
  array[at + 12] = x;
  array[at + 13] = y;
  array[at + 14] = z;
  array[at + 15] = 1;
}

/** A twin of a material that can crumble away, pixel by pixel, as `gone` goes from 0 to 1. */
export function crumbling(material, gone) {
  const twin = material.clone();
  twin.onBeforeCompile = (shader) => {
    shader.uniforms.gone = gone;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 crumbAt;')
      .replace('#include <project_vertex>', '#include <project_vertex>\ncrumbAt = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 crumbAt;\nuniform float gone;')
      .replace('#include <clipping_planes_fragment>', `#include <clipping_planes_fragment>
        vec3 crumb = floor(crumbAt * 8.0 + 0.01);
        if (fract(sin(dot(crumb, vec3(12.99, 78.23, 37.72))) * 43758.55) < gone) discard;`);
  };
  twin.customProgramCacheKey = () => 'crumbling';
  return twin;
}

/** A standing card, lit as if it were round rather than flat. */
export function standing(width, height) {
  const geometry = new THREE.PlaneGeometry(width, height).translate(0, height / 2, 0);
  const { normal } = geometry.attributes;
  for (let i = 0; i < normal.count; i++) normal.setXYZ(i, 0, 0.6, 0.8);
  return geometry;
}

export function instances(geometry, material, places, { cast = true, receive = false } = {}) {
  const mesh = new THREE.InstancedMesh(geometry, material, places.length);
  const matrix = new THREE.Matrix4(), turn = new THREE.Quaternion(), position = new THREE.Vector3(), size = new THREE.Vector3();
  places.forEach(({ x, y, z, scale = 1, flip = false }, i) => {
    matrix.compose(position.set(x, y, z), turn, size.set(flip ? -scale : scale, scale, 1));
    mesh.setMatrixAt(i, matrix);
  });
  mesh.castShadow = cast;
  mesh.receiveShadow = receive;
  mesh.computeBoundingSphere();
  return mesh;
}
