import {
  BoxGeometry,
  CapsuleGeometry,
  Color,
  ConeGeometry,
  CylinderGeometry,
  DodecahedronGeometry,
  Group,
  IcosahedronGeometry,
  Mesh,
  MeshStandardMaterial,
  SphereGeometry,
  TorusGeometry,
  type Object3D,
} from 'three';
import type { AssetEntry } from './manifest';
import { hashString } from '../utils/math';

// Procedural stand-ins used ONLY when a Meshy asset is missing or failed to
// load. Every object built here carries userData.placeholder = true and the
// developer overlay lists them, so they are never mistaken for final assets.

const matCache = new Map<string, MeshStandardMaterial>();
function mat(color: string, rough = 0.6, metal = 0.05, emissive?: string): MeshStandardMaterial {
  const key = `${color}|${rough}|${metal}|${emissive ?? ''}`;
  let m = matCache.get(key);
  if (!m) {
    m = new MeshStandardMaterial({ color, roughness: rough, metalness: metal });
    if (emissive) {
      m.emissive = new Color(emissive);
      m.emissiveIntensity = 1.5;
    }
    matCache.set(key, m);
  }
  return m;
}

function mesh(geo: ConstructorParameters<typeof Mesh>[0], m: MeshStandardMaterial, x = 0, y = 0, z = 0): Mesh {
  const o = new Mesh(geo, m);
  o.position.set(x, y, z);
  o.castShadow = true;
  o.receiveShadow = true;
  return o;
}

function hueFor(id: string): string {
  const h = hashString(id) % 360;
  return `hsl(${h}, 70%, 55%)`;
}

export function buildPlaceholder(id: string, entry: AssetEntry | undefined): Object3D {
  const kind = entry?.kind ?? (id.startsWith('kart_') ? 'kart-body' : id.startsWith('char_') ? 'character' : id.startsWith('wheel') ? 'wheel' : 'prop');
  const size = entry?.fit.size ?? 1;
  let g: Group;
  switch (kind) {
    case 'kart-body':
      g = kartPlaceholder(hueFor(id));
      break;
    case 'wheel':
      g = wheelPlaceholder(size);
      break;
    case 'character':
      g = characterPlaceholder(hueFor(id), size);
      break;
    case 'item':
      g = new Group();
      g.add(mesh(new IcosahedronGeometry(size * 0.45, 0), mat(hueFor(id), 0.3, 0.2, hueFor(id)), 0, size * 0.5, 0));
      break;
    default:
      g = propPlaceholder(id, size);
  }
  g.name = `${id} (placeholder)`;
  g.userData.placeholder = true;
  return g;
}

function kartPlaceholder(color: string): Group {
  const g = new Group();
  const body = mat(color, 0.35, 0.3);
  const dark = mat('#222428', 0.7);
  g.add(mesh(new BoxGeometry(1.2, 0.3, 2.0), body, 0, 0.42, 0));
  g.add(mesh(new BoxGeometry(0.9, 0.25, 0.7), body, 0, 0.62, 0.65));
  g.add(mesh(new BoxGeometry(0.7, 0.5, 0.25), dark, 0, 0.75, -0.45));
  const sw = mesh(new TorusGeometry(0.16, 0.035, 8, 16), dark, 0, 0.9, 0.25);
  sw.rotation.x = -0.9;
  g.add(sw);
  for (const [n, x, z] of [['wheel_np', -0.72, -0.72], ['wheel_nn', 0.72, -0.72], ['wheel_pp', -0.72, 0.72], ['wheel_pn', 0.72, 0.72]] as const) {
    const w = wheelPlaceholder(0.6);
    w.name = n;
    w.position.set(x, 0.3, z);
    g.add(w);
  }
  return g;
}

function wheelPlaceholder(diameter: number): Group {
  const g = new Group();
  const r = diameter / 2;
  const tire = mesh(new CylinderGeometry(r, r, r * 0.9, 18), mat('#1c1c1f', 0.85));
  tire.rotation.x = Math.PI / 2; // axle along Z like the Meshy wheel
  const rim = mesh(new CylinderGeometry(r * 0.55, r * 0.55, r * 0.95, 12), mat('#c9ccd2', 0.3, 0.8));
  rim.rotation.x = Math.PI / 2;
  g.add(tire, rim);
  return g;
}

function characterPlaceholder(color: string, height: number): Group {
  const g = new Group();
  const s = height / 1.35;
  g.add(mesh(new CapsuleGeometry(0.22 * s, 0.4 * s, 4, 10), mat(color, 0.6), 0, 0.5 * s, 0));
  g.add(mesh(new SphereGeometry(0.32 * s, 18, 14), mat('#f0c8a0', 0.7), 0, 1.0 * s, 0));
  g.add(mesh(new SphereGeometry(0.07 * s, 8, 8), mat('#ffffff', 0.2), -0.1 * s, 1.05 * s, 0.27 * s));
  g.add(mesh(new SphereGeometry(0.07 * s, 8, 8), mat('#ffffff', 0.2), 0.1 * s, 1.05 * s, 0.27 * s));
  return g;
}

function propPlaceholder(id: string, size: number): Group {
  const g = new Group();
  const c = hueFor(id);
  if (id.includes('tree') || id.includes('palm') || id.includes('pine') || id.includes('fern') || id.includes('lollipop')) {
    g.add(mesh(new CylinderGeometry(size * 0.04, size * 0.06, size * 0.6, 7), mat('#8a5a32', 0.9), 0, size * 0.3, 0));
    g.add(mesh(new ConeGeometry(size * 0.3, size * 0.55, 8), mat(c, 0.8), 0, size * 0.75, 0));
  } else if (id.includes('rock') || id.includes('crystal') || id.includes('snowball') || id.includes('gumdrop')) {
    g.add(mesh(new DodecahedronGeometry(size * 0.5, 0), mat(c, 0.9), 0, size * 0.4, 0));
  } else {
    g.add(mesh(new BoxGeometry(size * 0.6, size, size * 0.6), mat(c, 0.7), 0, size * 0.5, 0));
  }
  return g;
}
