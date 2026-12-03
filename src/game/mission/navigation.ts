import { pointInRect, type Rect, type Vec2 } from './geometry';

/**
 * Occupancy grid + A* for NPC movement. Obstacles are inflated by the NPC
 * clearance, so a path through free cells keeps figures out of walls.
 * Built once per level; queries allocate only their result.
 */
export class NavGrid {
  readonly cols: number;
  readonly rows: number;
  private readonly blocked: Uint8Array;
  // Scratch buffers reused across queries.
  private readonly gScore: Float32Array;
  private readonly fScore: Float32Array;
  private readonly cameFrom: Int32Array;
  private readonly state: Uint8Array; // 0 unseen, 1 open, 2 closed
  private readonly heap: Int32Array;

  constructor(
    readonly bounds: Rect,
    obstacles: readonly (Rect & { height: number; base?: number })[],
    readonly cell = 0.5,
    clearance = 0.4,
  ) {
    this.cols = Math.max(1, Math.ceil((bounds.maxX - bounds.minX) / cell));
    this.rows = Math.max(1, Math.ceil((bounds.maxZ - bounds.minZ) / cell));
    const n = this.cols * this.rows;
    this.blocked = new Uint8Array(n);
    this.gScore = new Float32Array(n);
    this.fScore = new Float32Array(n);
    this.cameFrom = new Int32Array(n);
    this.state = new Uint8Array(n);
    this.heap = new Int32Array(n);
    // Low clutter (< 0.3 m) is stepped over; lintels (base ≥ 1.9 m) are walked under.
    const solid = obstacles.filter((o) => o.height > 0.3 && (o.base ?? 0) < 1.9);
    for (let r = 0; r < this.rows; r++) {
      for (let c = 0; c < this.cols; c++) {
        const x = bounds.minX + (c + 0.5) * cell;
        const z = bounds.minZ + (r + 0.5) * cell;
        if (!pointInRect(x, z, bounds, -clearance) || solid.some((o) => pointInRect(x, z, o, clearance))) this.blocked[r * this.cols + c] = 1;
      }
    }
  }

  cellOf(x: number, z: number): number {
    const c = Math.floor((x - this.bounds.minX) / this.cell);
    const r = Math.floor((z - this.bounds.minZ) / this.cell);
    if (c < 0 || r < 0 || c >= this.cols || r >= this.rows) return -1;
    return r * this.cols + c;
  }

  isWalkable(x: number, z: number): boolean {
    const i = this.cellOf(x, z);
    return i >= 0 && this.blocked[i] === 0;
  }

  /** Nearest walkable cell centre (spiral search), or null. */
  nearestWalkable(x: number, z: number, maxRadius = 6): Vec2 | null {
    if (this.isWalkable(x, z)) return { x, z };
    const steps = Math.ceil(maxRadius / this.cell);
    let best: Vec2 | null = null;
    let bestD = Infinity;
    for (let dr = -steps; dr <= steps; dr++) {
      for (let dc = -steps; dc <= steps; dc++) {
        const px = x + dc * this.cell;
        const pz = z + dr * this.cell;
        if (!this.isWalkable(px, pz)) continue;
        const d = dc * dc + dr * dr;
        if (d < bestD) {
          bestD = d;
          best = this.centre(this.cellOf(px, pz));
        }
      }
    }
    return best;
  }

  /** Straight walk between two points crosses only free cells. */
  clearLine(ax: number, az: number, bx: number, bz: number): boolean {
    const len = Math.hypot(bx - ax, bz - az);
    const steps = Math.max(1, Math.ceil(len / (this.cell * 0.5)));
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      if (!this.isWalkable(ax + (bx - ax) * t, az + (bz - az) * t)) return false;
    }
    return true;
  }

  /**
   * Shortest 8-connected path (no corner cutting), smoothed with line-of-walk
   * checks. Returns waypoints excluding the start, ending exactly at `to`
   * (or the nearest walkable point). Null when unreachable.
   */
  findPath(fromX: number, fromZ: number, toX: number, toZ: number): Vec2[] | null {
    const startP = this.nearestWalkable(fromX, fromZ);
    const goalP = this.nearestWalkable(toX, toZ);
    if (!startP || !goalP) return null;
    if (this.clearLine(fromX, fromZ, goalP.x, goalP.z)) return [goalP];
    const start = this.cellOf(startP.x, startP.z);
    const goal = this.cellOf(goalP.x, goalP.z);
    const { cols, rows, gScore, fScore, cameFrom, state, heap } = this;
    state.fill(0);
    let heapSize = 0;
    const push = (i: number) => {
      let k = heapSize++;
      heap[k] = i;
      while (k > 0) {
        const parent = (k - 1) >> 1;
        if (fScore[heap[parent]] <= fScore[heap[k]]) break;
        [heap[parent], heap[k]] = [heap[k], heap[parent]];
        k = parent;
      }
    };
    const pop = () => {
      const top = heap[0];
      heap[0] = heap[--heapSize];
      let k = 0;
      for (;;) {
        const l = 2 * k + 1;
        const r = l + 1;
        let m = k;
        if (l < heapSize && fScore[heap[l]] < fScore[heap[m]]) m = l;
        if (r < heapSize && fScore[heap[r]] < fScore[heap[m]]) m = r;
        if (m === k) break;
        [heap[m], heap[k]] = [heap[k], heap[m]];
        k = m;
      }
      return top;
    };
    const gc = goal % cols;
    const gr = (goal / cols) | 0;
    const h = (i: number) => {
      const dx = Math.abs((i % cols) - gc);
      const dz = Math.abs(((i / cols) | 0) - gr);
      return Math.max(dx, dz) + (Math.SQRT2 - 1) * Math.min(dx, dz);
    };
    gScore[start] = 0;
    fScore[start] = h(start);
    cameFrom[start] = -1;
    state[start] = 1;
    push(start);
    let found = false;
    while (heapSize > 0) {
      const cur = pop();
      if (state[cur] === 2) continue;
      if (cur === goal) {
        found = true;
        break;
      }
      state[cur] = 2;
      const c = cur % cols;
      const r = (cur / cols) | 0;
      for (let dr = -1; dr <= 1; dr++) {
        for (let dc = -1; dc <= 1; dc++) {
          if (!dr && !dc) continue;
          const nc = c + dc;
          const nr = r + dr;
          if (nc < 0 || nr < 0 || nc >= cols || nr >= rows) continue;
          const ni = nr * cols + nc;
          if (this.blocked[ni] || state[ni] === 2) continue;
          // No diagonal corner cutting.
          if (dc && dr && (this.blocked[r * cols + nc] || this.blocked[nr * cols + c])) continue;
          const g = gScore[cur] + (dc && dr ? Math.SQRT2 : 1);
          if (state[ni] === 1 && g >= gScore[ni]) continue;
          gScore[ni] = g;
          fScore[ni] = g + h(ni);
          cameFrom[ni] = cur;
          state[ni] = 1;
          push(ni);
        }
      }
    }
    if (!found) return null;
    const cells: Vec2[] = [];
    for (let i = goal; i !== -1; i = cameFrom[i]) cells.push(this.centre(i));
    cells.reverse();
    cells[cells.length - 1] = goalP;
    // String pulling: keep only the points needed to stay on free cells.
    const out: Vec2[] = [];
    let anchor: Vec2 = { x: fromX, z: fromZ };
    let i = 0;
    while (i < cells.length) {
      let j = cells.length - 1;
      while (j > i && !this.clearLine(anchor.x, anchor.z, cells[j].x, cells[j].z)) j--;
      out.push(cells[j]);
      anchor = cells[j];
      i = j + 1;
    }
    return out;
  }

  private centre(i: number): Vec2 {
    return { x: this.bounds.minX + ((i % this.cols) + 0.5) * this.cell, z: this.bounds.minZ + (((i / this.cols) | 0) + 0.5) * this.cell };
  }
}
