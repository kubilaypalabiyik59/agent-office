// Waypoint walker (design doc §6): fixed node list + hand-written edge list,
// BFS for a path, lerp along edges at speed with the walk clip. No
// pathfinding beyond graph edges; positions are only sampled at nodes and
// along their edges, so every walk terminates.

import { EDGES, NODES } from "./map.ts";

export interface Vec {
  x: number;
  y: number;
}

const NODE_BY_ID = new Map(NODES.map((n) => [n.id, n]));

const ADJ = new Map<string, string[]>();
for (const [a, b] of EDGES) {
  if (!ADJ.has(a)) ADJ.set(a, []);
  if (!ADJ.has(b)) ADJ.set(b, []);
  ADJ.get(a)!.push(b);
  ADJ.get(b)!.push(a);
}

/** BFS shortest path as a list of node ids to visit (excluding `from`).
 *  Empty list = same node or unreachable. */
export function pathBetween(from: string, to: string): string[] {
  if (from === to) return [];
  const prev = new Map<string, string>([[from, from]]);
  const queue: string[] = [from];
  while (queue.length > 0) {
    const cur = queue.shift()!;
    for (const nb of ADJ.get(cur) ?? []) {
      if (prev.has(nb)) continue;
      prev.set(nb, cur);
      if (nb === to) {
        const path = [nb];
        let p = nb;
        while (p !== from) {
          p = prev.get(p)!;
          path.push(p);
        }
        // path is [to, …, from] reversed to [from, …, to]; callers walk
        // from `from`, so the start node itself must not be in the list
        // (a zero-length first edge would stall the walker forever).
        return path.reverse().slice(1);
      }
      queue.push(nb);
    }
  }
  return [];
}

/** Adjacent node ids of a waypoint (the hand-written edge list). */
export function neighborsOf(nodeId: string): string[] {
  return [...(ADJ.get(nodeId) ?? [])];
}

export const WALK_SPEED = 1.6; // m/s at rate 1 (no queue speed-up in V1b)

export class Walker {
  /** Node the walker is standing on (or the edge's far end when stopped). */
  nodeId: string;
  x: number;
  y: number;
  /** Live movement heading (world space); kept when idle so the sprite keeps
   *  its last facing. */
  heading: Vec = { x: 0, y: -1 };
  walking = false;

  /** True while the walker is moving or still owes a goTo target — the
   *  animation queue uses this to finish walk jobs on arrival. */
  get busy(): boolean {
    return this.walking || this.target !== null;
  }

  /** The current goTo target (null when idle). The scene claims it so two
   *  characters never walk to — or stand on — the same spot (V2a). */
  get targetNode(): string | null {
    return this.target;
  }

  private target: string | null = null;
  private queue: string[] = [];
  private edgeFrom: Vec = { x: 0, y: 0 };
  private edgeTo: Vec = { x: 0, y: 0 };
  private edgeLen = 0;
  private t = 0;

  constructor(nodeId: string) {
    this.nodeId = nodeId;
    const n = NODE_BY_ID.get(nodeId);
    if (!n) throw new Error(`walker: unknown node ${nodeId}`);
    this.x = n.x;
    this.y = n.y;
  }

  /** Queue a walk to a node; the current edge finishes first, then the path
   *  is computed from the edge's far node (design §6: recompute at arrival). */
  goTo(target: string): void {
    this.target = target;
  }

  reset(nodeId: string): void {
    const n = NODE_BY_ID.get(nodeId);
    if (!n) throw new Error(`walker: unknown node ${nodeId}`);
    this.target = null;
    this.queue = [];
    this.walking = false;
    this.nodeId = nodeId;
    this.x = n.x;
    this.y = n.y;
  }

  update(dt: number, speed = WALK_SPEED): void {
    if (this.walking) {
      this.t += (speed * dt) / this.edgeLen;
      if (this.t >= 1) {
        this.x = this.edgeTo.x;
        this.y = this.edgeTo.y;
        this.t = 0;
        this.walking = false;
        this.nodeId = this.queue.shift() ?? this.nodeId;
      } else {
        this.x = this.edgeFrom.x + (this.edgeTo.x - this.edgeFrom.x) * this.t;
        this.y = this.edgeFrom.y + (this.edgeTo.y - this.edgeFrom.y) * this.t;
      }
    }
    if (!this.walking && this.target !== null) {
      if (this.target === this.nodeId) {
        this.target = null;
      } else {
        const path = pathBetween(this.nodeId, this.target);
        if (path.length === 0) {
          this.target = null; // unreachable: stop instead of spinning
        } else {
          this.queue = path;
          this.startEdge(path[0]);
        }
      }
    }
    if (this.walking) {
      const dx = this.edgeTo.x - this.edgeFrom.x;
      const dy = this.edgeTo.y - this.edgeFrom.y;
      const len = Math.hypot(dx, dy) || 1;
      this.heading = { x: dx / len, y: dy / len };
    }
  }

  private startEdge(toId: string): void {
    const from = NODE_BY_ID.get(this.nodeId)!;
    const to = NODE_BY_ID.get(toId)!;
    this.edgeFrom = { x: from.x, y: from.y };
    this.edgeTo = { x: to.x, y: to.y };
    this.edgeLen = Math.hypot(to.x - from.x, to.y - from.y);
    this.t = 0;
    this.walking = true;
  }
}