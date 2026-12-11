// V1 office layout — a single MAP constant in world metres (design doc §6:
// "code it as a MAP constant ... in world metres"). One world metre = one
// floor tile; the iso projection (U = V = 52 px/m) turns these into pixels.
//
// Coordinate system: +x runs to the screen's lower-right, +y to the
// lower-left. The room's far walls are y = 0 (north, bookshelf wall) and
// x = 0 (west, door wall); the camera looks in from the +x+y side, so the
// near walls (x = 12, y = 8) are left open and never drawn.
//
// This file is layout only: prop placements, character homes and the
// waypoint node list. The edge list (waypoint graph) lands with the
// movement step, after the layout is approved.

export type PropKind = "desk" | "chair" | "bookshelf" | "whiteboard" | "monitor" | "coffee";

/** Integer iso bucket (32/64/128) per prop, chosen so the sprite's measured
 *  alpha bbox best matches its real dimensions (reference/DIMENSIONS.md) at
 *  the 52 px/m floor — the pack fits every item to its canvas, so small
 *  items are oversized in the 128 bucket. Never scale fractionally.
 *
 *  | item       | real m            | bucket | bbox px | implied m @52        |
 *  |------------|-------------------|--------|---------|----------------------|
 *  | desk       | 1.6x0.8, top 0.74 | 128    | 126x108 | 7% err — exact fit   |
 *  | bookshelf  | 0.8x0.3x1.8       | 128    | 46x126  | 0.88 x 1.98          |
 *  | whiteboard | board 1.2x0.9     | 128    | 80x126  | 1.54 x 1.65 (art has a stand) |
 *  | chair      | base dia 0.7      | 64     | 38x62   | 0.73 x 0.83          |
 *  | monitor    | panel 0.53x0.30   | 32     | 22x29   | 0.42 x 0.56          |
 *  | coffee     | (no DIMENSIONS entry) | 64 | 47x61 | 0.90 x 0.73 counter unit; 128 would read as a 1.9 m vending machine |
 *
 *  Kept in sync with scripts/sync-vendor-assets.mjs (copies png_<bucket>/). */
export type Bucket = 32 | 64 | 128;

export const PROP_BUCKETS: Record<PropKind, Bucket> = {
  desk: 128,
  chair: 64,
  bookshelf: 128,
  whiteboard: 128,
  monitor: 32,
  coffee: 64,
};

export interface MapNode {
  id: string;
  x: number;
  y: number;
}

export interface MapProp {
  kind: PropKind;
  x: number;
  y: number;
  /** Height above the floor in metres (monitors sit on the 0.74 m desk top;
   *  the whiteboard is wall-mounted). */
  z?: number;
  /** Domain label (bookshelf blocks) or scene annotation. */
  label?: string;
}

export interface MapChar {
  /** Agent id from the backend event vocabulary. */
  id: string;
  /** Pack character name (OfficeCharacters_Basic_v1.0.1). */
  pack: string;
  x: number;
  y: number;
  /** Facing direction in world space (rowForHeading projects it to a sheet
   *  row). */
  fx: number;
  fy: number;
  label: string;
}

// -- room shell ------------------------------------------------------------------

export const ROOM = { x0: 0, y0: 0, x1: 12, y1: 8 } as const;

/** Corridor alcove outside the west door (drawn as floor + far walls). */
export const CORRIDOR = { x0: -4, y0: 5.5, x1: 0, y1: 7.5 } as const;

/** Wall height in metres. */
export const WALL_H = 2.2;

/** Screen-space bounds of everything the v1 scene draws, in px at zoom 1
 *  (iso projection applied): sx -598..624 plus label/headroom margins,
 *  sy -114 (wall top) ..520 (front corner) plus margins. The camera fits
 *  this box at an INTEGER zoom — no fractional scaling (Kubi review). */
export const CONTENT = { x0: -640, y0: -150, x1: 660, y1: 560 } as const;

/** Door gap in the west wall (x = 0), between y0 and y1. */
export const DOOR = { y0: 6, y1: 7 } as const;

// -- props -------------------------------------------------------------------------

const DESK_D = 0.8;

/** One desk station: desk + monitor on its north edge + chair at the south
 *  edge. The character stands behind the chair facing north. */
function deskProps(label: string, dx: number, dy: number): MapProp[] {
  return [
    { kind: "desk", x: dx, y: dy, label },
    { kind: "monitor", x: dx, y: dy - DESK_D / 2 + 0.18, z: 0.74 },
    { kind: "chair", x: dx, y: dy + DESK_D / 2 + 0.3 },
  ];
}

// Bookshelf wall: five domain shelves along the north wall (y = 0), two
// bookshelf sprites each (0.8 m wide, centres ±0.4 m) so the wall reads as a
// library. The whiteboard sits between sales and inventory.
const SHELF_Y = 0.35;
const SHELF_BLOCKS: ReadonlyArray<readonly [string, number]> = [
  ["finance", 1.4],
  ["procurement", 3.2],
  ["sales", 5.0],
  // whiteboard at x = 6.9
  ["inventory-warehouse", 8.8],
  ["production", 10.6],
];

export const SHELF_LABELS: ReadonlyArray<readonly [string, number]> = SHELF_BLOCKS;

export const PROPS: MapProp[] = [
  // Bookshelf wall.
  ...SHELF_BLOCKS.flatMap(([, cx]) => [
    { kind: "bookshelf" as const, x: cx - 0.4, y: SHELF_Y },
    { kind: "bookshelf" as const, x: cx + 0.4, y: SHELF_Y },
  ]),
  // Whiteboard on the north wall.
  { kind: "whiteboard", x: 6.9, y: 0.25, z: 0.9, label: "whiteboard" },
  // Six desks: architect centre, four specialists flanking. Production sits
  // south-west of centre (5.0, 6.4), NOT due south: at (6, 6.6) its sprite
  // covered the architect's sight line (screen-x overlap with Clara's band).
  ...deskProps("architect", 6, 4.2),
  ...deskProps("finance", 2.8, 2.6),
  ...deskProps("sales", 9.2, 2.6),
  ...deskProps("procurement", 2.8, 5.8),
  ...deskProps("inventory-warehouse", 9.2, 5.8),
  ...deskProps("production", 5.0, 6.4),
  // Coffee machine in the south-east corner (break corner, away from the door).
  { kind: "coffee", x: 11.3, y: 7.2, label: "coffee" },
];

// -- characters -----------------------------------------------------------------------

// Facing: (0,-1) = toward the north wall (whiteboard/bookshelves);
// (1,0) = east; (-1,0) = west.
export const CHARACTERS: MapChar[] = [
  { id: "architect", pack: "Clara", x: 6, y: 5.45, fx: 0, fy: -1, label: "Clara · architect" },
  { id: "finance", pack: "Hugo", x: 2.8, y: 3.85, fx: 0, fy: -1, label: "Hugo · finance" },
  { id: "procurement", pack: "Leo", x: 2.8, y: 7.05, fx: 0, fy: -1, label: "Leo · procurement" },
  { id: "sales", pack: "Lia", x: 9.2, y: 3.85, fx: 0, fy: -1, label: "Lia · sales" },
  { id: "inventory-warehouse", pack: "Nina", x: 9.2, y: 7.05, fx: 0, fy: -1, label: "Nina · inventory/warehouse" },
  { id: "production", pack: "Otto", x: 5.0, y: 7.95, fx: 0, fy: -1, label: "Otto · production" },
  { id: "visitor", pack: "Sam", x: -2, y: 6.5, fx: 1, fy: 0, label: "Sam · visitor" },
  // V2b (Kubi #7): was (1.3, 6.5) right in the door recess where the sprite
  // never read as visible; now stands in the open floor south of the door.
  { id: "kubi", pack: "Jade", x: 1.9, y: 7.3, fx: 1, fy: 0, label: "Jade · Kubi" },
];

// -- waypoint nodes (edges land with the movement step) --------------------------------

export const NODES: MapNode[] = [
  // Entrance
  { id: "door", x: 0, y: 6.5 },
  { id: "corridor", x: -2, y: 6.5 },
  { id: "kubi-home", x: 1.9, y: 7.3 },
  // North wall: whiteboard + one waypoint per shelf block. "library" is the
  // centre of the shelf wall — the stand spot for a domain-less kb read/glob
  // (V2a: a real event, so it is visible — walk there, all shelves glow).
  { id: "library", x: 6.0, y: 1.1 },
  { id: "whiteboard", x: 6.9, y: 1.1 },
  { id: "shelf-finance", x: 1.4, y: 1.1 },
  { id: "shelf-procurement", x: 3.2, y: 1.1 },
  { id: "shelf-sales", x: 5.0, y: 1.1 },
  { id: "shelf-inventory-warehouse", x: 8.8, y: 1.1 },
  { id: "shelf-production", x: 10.6, y: 1.1 },
  // Coffee corner
  { id: "coffee", x: 10.4, y: 7.2 },
  // Desks (character-home positions)
  { id: "desk-architect", x: 6, y: 5.45 },
  { id: "desk-finance", x: 2.8, y: 3.85 },
  { id: "desk-procurement", x: 2.8, y: 7.05 },
  { id: "desk-sales", x: 9.2, y: 3.85 },
  { id: "desk-inventory-warehouse", x: 9.2, y: 7.05 },
  { id: "desk-production", x: 5.0, y: 7.95 },
  // Aisle junctions: north aisle y=1.9, middle aisle y=4.7, south aisle y=7.3
  { id: "jn-n1", x: 1.4, y: 1.9 },
  { id: "jn-n2", x: 4.5, y: 1.9 },
  { id: "jn-n3", x: 7.5, y: 1.9 },
  { id: "jn-n4", x: 10.6, y: 1.9 },
  { id: "jn-m1", x: 1.4, y: 4.7 },
  { id: "jn-m2", x: 4.5, y: 4.7 },
  { id: "jn-m3", x: 7.5, y: 4.7 },
  { id: "jn-m4", x: 10.6, y: 4.7 },
  { id: "jn-s1", x: 6.6, y: 7.3 },
  { id: "jn-s2", x: 8.6, y: 7.3 },
  // Behind the architect's desk (waypoint + occlusion-test target).
  { id: "desk-architect-back", x: 6, y: 3.4 },
];

// -- edges (hand-written adjacency, design doc §6: no pathfinding) ---------------

// Every edge is a straight walk between two nodes that does not cross a desk,
// chair or shelf footprint. Aisles: north y=1.9, middle y=4.7, south y=7.3,
// plus the vertical corridors x=1.4 / 4.5 / 7.5 / 10.6 and the wall row y=1.1.
export const EDGES: ReadonlyArray<readonly [string, string]> = [
  // entrance
  ["corridor", "door"],
  ["door", "kubi-home"],
  ["kubi-home", "jn-m1"],
  ["kubi-home", "desk-procurement"],
  // north wall row (bookshelves + whiteboard)
  ["jn-n1", "shelf-finance"],
  ["shelf-finance", "shelf-procurement"],
  ["shelf-procurement", "shelf-sales"],
  ["shelf-sales", "jn-n2"],
  ["shelf-sales", "library"],
  ["library", "whiteboard"],
  ["shelf-sales", "whiteboard"],
  ["whiteboard", "jn-n3"],
  ["whiteboard", "shelf-inventory-warehouse"],
  ["shelf-inventory-warehouse", "shelf-production"],
  ["shelf-production", "jn-n4"],
  // north aisle
  ["jn-n2", "jn-n3"],
  ["jn-n3", "jn-n4"],
  // vertical aisles north -> middle
  ["jn-n2", "jn-m2"],
  ["jn-n3", "jn-m3"],
  ["jn-n4", "jn-m4"],
  ["jn-m1", "jn-n1"],
  // middle aisle
  ["jn-m1", "jn-m2"],
  ["jn-m2", "jn-m3"],
  ["jn-m3", "jn-m4"],
  // desk fronts -> aisles
  ["desk-finance", "jn-m1"],
  ["desk-finance", "jn-m2"],
  ["desk-sales", "jn-m3"],
  ["desk-sales", "jn-m4"],
  ["desk-architect", "jn-m2"],
  ["desk-architect", "jn-m3"],
  // south
  ["desk-architect", "jn-s1"],
  ["jn-s1", "jn-s2"],
  ["jn-s2", "coffee"],
  ["jn-s2", "desk-inventory-warehouse"],
  ["desk-inventory-warehouse", "coffee"],
  ["desk-production", "jn-s1"],
  // architect's back (behind-desk waypoint)
  ["jn-n2", "desk-architect-back"],
  ["jn-n3", "desk-architect-back"],
  ["desk-architect-back", "whiteboard"],
];