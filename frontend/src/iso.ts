// Shared iso projection + character-sheet helpers (design doc §6).
// Extracted from scale-test.ts (V0) so the V1 scene uses the same constants.

// px per metre along an iso axis / vertical. Option 1 (V0 resolution):
// integer 52 px/m floor (the prop art's own scale), so 1 m tile = 104×52 px
// diamond; the character keeps its native 64 px/m figure (chibi stylisation).
export const U = 52;
export const V = 52;

// World metres -> screen px, standard 2:1 iso projection (design doc §6).
export function iso(x: number, y: number, z = 0): { x: number; y: number } {
  return { x: (x - y) * U, y: (x + y) * (U / 2) - z * V };
}

// Sprite origins for floor contact, from measured alpha bboxes (128px canvas):
// desk bbox bottom row 118, bookshelf bbox bottom row 127.
export const DESK_ORIGIN_Y = 118 / 128;
export const SHELF_ORIGIN_Y = 127 / 128;
// Character cell is 84x124; measured figure feet sit at ~y=105 in the cell.
export const CHAR_ORIGIN_Y = 105 / 124;
export const CELL_W = 84;
export const CELL_H = 124;

// Sheet rows, clockwise from camera-facing (character.json `rows`):
// S, SW, W, NW, N, NE, E, SE. Screen angles (y-down, degrees) of each row's
// facing direction; world heading is projected to screen first, then snapped.
const ROW_ANGLES: ReadonlyArray<readonly [number, number]> = [
  [90, 0],
  [135, 1],
  [180, 2],
  [-135, 3],
  [-90, 4],
  [-45, 5],
  [0, 6],
  [45, 7],
];

/** Snap a world heading (dx, dy) to the nearest of the 8 sheet rows. */
export function rowForHeading(dx: number, dy: number): number {
  const phi = (Math.atan2((dx + dy) / 2, dx - dy) * 180) / Math.PI;
  let best = 0;
  let bestDist = 361;
  for (const [angle, row] of ROW_ANGLES) {
    let d = Math.abs(phi - angle);
    if (d > 180) d = 360 - d;
    if (d < bestDist) {
      bestDist = d;
      best = row;
    }
  }
  return best;
}