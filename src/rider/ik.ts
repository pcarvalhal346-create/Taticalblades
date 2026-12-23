import { Matrix4, Quaternion, Vector3, type Object3D } from 'three';

const _x = new Vector3(), _y = new Vector3(), _z = new Vector3(), _m = new Matrix4();
const _d = new Vector3(), _elbow = new Vector3(), _p = new Vector3(), _q = new Quaternion(), _q2 = new Quaternion();

/** Orientação com +Y local ao longo de `dir` e +Z local o mais próximo possível de `fwd`. */
export function basisQuat(dir: Vector3, fwd: Vector3, out: Quaternion): Quaternion {
  _y.copy(dir).normalize();
  _z.copy(fwd).addScaledVector(_y, -fwd.dot(_y));
  if (_z.lengthSq() < 1e-6) _z.set(0, 0, 1).addScaledVector(_y, -_y.z);
  _z.normalize();
  _x.crossVectors(_y, _z);
  return out.setFromRotationMatrix(_m.makeBasis(_x, _y, _z));
}

/**
 * IK analítica de dois ossos. `target` e `pole` estão no espaço do pai de `upper`;
 * `pole` é a direção para onde aponta a articulação intermédia. A ponta coincide com o alvo
 * sempre que está ao alcance: é o que mantém as mãos presas ao guiador.
 */
export function solveTwoBone(upper: Object3D, fore: Object3D, l1: number, l2: number, target: Vector3, pole: Vector3): void {
  _d.subVectors(target, upper.position);
  const dist = Math.min(Math.max(_d.length(), Math.abs(l1 - l2) + 0.01), (l1 + l2) * 0.999);
  _d.normalize();
  const cos = (l1 * l1 + dist * dist - l2 * l2) / (2 * l1 * dist);
  const a = cos * l1;
  const h = Math.sqrt(Math.max(0, l1 * l1 - a * a));
  _p.copy(pole).addScaledVector(_d, -pole.dot(_d)).normalize();
  _elbow.copy(_d).multiplyScalar(a).addScaledVector(_p, h);
  const end = _d.multiplyScalar(dist);
  basisQuat(_elbow, pole, _q);
  upper.quaternion.copy(_q);
  end.sub(_elbow);
  basisQuat(end, pole, _q2);
  fore.quaternion.copy(_q.invert().multiply(_q2));
}
