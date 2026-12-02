import {
  CanvasTexture,
  Color,
  CylinderGeometry,
  Group,
  LatheGeometry,
  Mesh,
  MeshStandardMaterial,
  RepeatWrapping,
  Vector2,
} from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';

/** Fine diamond pattern used as a bump map on the polymer insert. */
function createGripTexture(size = 128): CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const image = ctx.createImageData(size, size);
  const period = size / 8;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const a = ((x + y) % period) / period;
      const b = ((x - y + size) % period) / period;
      const h = 1 - Math.max(Math.abs(a - 0.5), Math.abs(b - 0.5)) * 2;
      const v = Math.round(255 * Math.min(1, h * 1.4));
      const i = (y * size + x) * 4;
      image.data[i] = image.data[i + 1] = image.data[i + 2] = v;
      image.data[i + 3] = 255;
    }
  }
  ctx.putImageData(image, 0, 0);
  const texture = new CanvasTexture(canvas);
  texture.wrapS = texture.wrapT = RepeatWrapping;
  texture.repeat.set(3, 3);
  return texture;
}

/**
 * Built-in neutral demonstration object (explicitly not a knife). A
 * machined bar with three material reference inserts, used to validate
 * lighting, PBR reflections and controls. Units: metres, like glTF.
 */
export function createDemoSpecimen(): Group {
  const root = new Group();
  root.name = 'CalibrationSpecimen_TB-CAL-01';

  const body = new Mesh(
    new RoundedBoxGeometry(0.24, 0.016, 0.056, 4, 0.004),
    new MeshStandardMaterial({ name: 'specimen_body', color: new Color('#2c2e31'), metalness: 0.85, roughness: 0.42 }),
  );
  body.name = 'Body';
  root.add(body);

  // Chamfered puck profile (revolved).
  const profile = [
    new Vector2(0, 0),
    new Vector2(0.0165, 0),
    new Vector2(0.0165, 0.0035),
    new Vector2(0.0155, 0.0045),
    new Vector2(0, 0.0045),
  ];
  const puckGeometry = new LatheGeometry(profile, 48);

  const inserts: Array<[string, MeshStandardMaterial]> = [
    ['insert_polished_steel', new MeshStandardMaterial({ color: new Color('#d9d9d7'), metalness: 1, roughness: 0.08 })],
    ['insert_satin_steel', new MeshStandardMaterial({ color: new Color('#b3b3b0'), metalness: 1, roughness: 0.32 })],
    ['insert_textured_polymer', new MeshStandardMaterial({ color: new Color('#33372e'), metalness: 0, roughness: 0.78 })],
  ];
  const grip = createGripTexture();
  inserts[2][1].bumpMap = grip;
  inserts[2][1].bumpScale = 1.5;

  inserts.forEach(([name, material], i) => {
    material.name = name;
    const puck = new Mesh(puckGeometry, material);
    puck.name = name;
    puck.position.set(-0.07 + i * 0.07, 0.008 - 0.001, 0);
    root.add(puck);
  });

  // Hex fasteners at the bar ends (shared geometry + material).
  const fastenerGeometry = new CylinderGeometry(0.0035, 0.0035, 0.0024, 6);
  const fastenerMaterial = new MeshStandardMaterial({ name: 'specimen_hardware', color: new Color('#6d6e70'), metalness: 1, roughness: 0.35 });
  for (const x of [-0.108, 0.108]) {
    for (const z of [-0.016, 0.016]) {
      const f = new Mesh(fastenerGeometry, fastenerMaterial);
      f.name = 'Fastener';
      f.position.set(x, 0.008 + 0.0008, z);
      root.add(f);
    }
  }
  return root;
}
