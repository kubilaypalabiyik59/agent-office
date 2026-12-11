// V0 scale-test scene — docs/office-v2-design.md §1.
//
// Result of the V0 eye test: the props' 128 px bucket implies ≈52 px/m while
// the character pack states 64 px/m. Option 1 from §1 is adopted: the floor
// grid moves to the props' integer scale (U = 52 px/m, tile diamond 104×52
// px) so grid and props align exactly with zero fractional scaling. The
// character keeps its native 64 px/m figure (≈1.23× larger relative to the
// room) as documented chibi stylisation.
//
// Ground rule from the design doc applies here too: nothing in this scene is
// animated except the walk loop and the measurement overlays.

import Phaser from "phaser";
import {
  CELL_H,
  CELL_W,
  CHAR_ORIGIN_Y,
  DESK_ORIGIN_Y,
  SHELF_ORIGIN_Y,
  iso,
  rowForHeading,
} from "./iso.ts";

// Shared projection constants + rowForHeading live in ./iso.ts (V0 origin);
// this scene keeps its own local copy-free usage.
const WALK_FRAMES = 8;

export class ScaleTestScene extends Phaser.Scene {
  private walkT = 0;
  private walker!: Phaser.GameObjects.Sprite;
  private walkerX = -4;
  private walkerDir = 1;

  constructor() {
    super("scale-test");
  }

  preload(): void {
    this.load.image("v0desk", "/assets/vendor/props/png_128/office_furniture/office_desk.png");
    this.load.image("v0shelf", "/assets/vendor/props/png_128/office_furniture/bookshelf.png");
    // Spritesheet load: the pack's sheets are 8 frame columns × 8 direction
    // rows of 84×124, so frames are cut row-major by the loader.
    this.load.spritesheet("v0walk", "/assets/vendor/characters/Clara/1x/walk.png", {
      frameWidth: CELL_W,
      frameHeight: CELL_H,
    });
  }

  create(): void {
    this.cameras.main.centerOn(0, 0.5);
    this.drawFloor();
    this.drawProps();
    this.drawRuler();
    this.drawFootprintOverlay();
    this.spawnWalker();
    this.add
      .text(12, 8, "V0 scale test — option 1: floor 52 px/m (104×52 tiles) · props png_128 native · character native 64 px/m (chibi)", {
        fontFamily: "monospace",
        fontSize: "14px",
        color: "#cfd8e3",
      })
      .setScrollFactor(0)
      .setDepth(1000);
    this.add
      .text(12, 616, "cyan: expected 1.6×0.8 m footprint @52 px/m — must land on the grid diamond the desk covers", {
        fontFamily: "monospace",
        fontSize: "13px",
        color: "#9fb0c3",
      })
      .setScrollFactor(0)
      .setDepth(1000);
  }

  private drawFloor(): void {
    const g = this.add.graphics().setDepth(-100);
    for (let ty = -4; ty < 7; ty++) {
      for (let tx = -4; tx < 7; tx++) {
        const a = iso(tx, ty);
        const b = iso(tx + 1, ty);
        const c = iso(tx + 1, ty + 1);
        const d = iso(tx, ty + 1);
        g.fillStyle((tx + ty) % 2 === 0 ? 0x2b3444 : 0x262e3c, 1);
        g.fillPoints([a, b, c, d], true);
        g.lineStyle(1, 0x1b212c, 1);
        g.strokePoints([a, b, c, d], true);
      }
    }
  }

  private drawProps(): void {
    const deskAt = iso(0, 0);
    this.add.image(deskAt.x, deskAt.y, "v0desk").setOrigin(0.5, DESK_ORIGIN_Y).setDepth(Math.round(deskAt.y));
    const shelfAt = iso(3.5, 0);
    this.add.image(shelfAt.x, shelfAt.y, "v0shelf").setOrigin(0.5, SHELF_ORIGIN_Y).setDepth(Math.round(shelfAt.y));
  }

  // Metric ruler: 0.25 m ticks up to 1.0 m, plus the 0.74 m desk-top line.
  private drawRuler(): void {
    const g = this.add.graphics().setDepth(999);
    const base = iso(-2.5, 1.5);
    const top = iso(-2.5, 1.5, 1);
    g.lineStyle(2, 0x8fa3b8, 1);
    g.lineBetween(base.x, base.y, top.x, top.y);
    for (let m = 0.25; m <= 1.001; m += 0.25) {
      const p = iso(-2.5, 1.5, m);
      g.lineStyle(2, 0x8fa3b8, 1);
      g.lineBetween(p.x - 6, p.y, p.x + 6, p.y);
      this.add.text(p.x + 10, p.y - 7, `${m.toFixed(2)} m`, {
        fontFamily: "monospace",
        fontSize: "11px",
        color: "#8fa3b8",
      }).setDepth(1000);
    }
    // Desk-top height line (0.74 m) across the desk footprint.
    const t0 = iso(-0.8, 0, 0.74);
    const t1 = iso(0.8, 0, 0.74);
    g.lineStyle(2, 0xffcd3c, 1);
    g.lineBetween(t0.x, t0.y, t1.x, t1.y);
    this.add.text(t1.x + 8, t1.y - 7, "desk top 0.74 m", {
      fontFamily: "monospace",
      fontSize: "11px",
      color: "#ffcd3c",
    }).setDepth(1000);
  }

  // Footprint alignment check (design doc §1, V0 check 5): at the adopted
  // 52 px/m floor the expected 1.6×0.8 m diamond is drawn once (cyan). It
  // must coincide with both the floor-grid diamond and the desk sprite's own
  // projected footprint — the previous two-diamond mismatch overlay is no
  // longer needed because grid and props now share one integer scale.
  private drawFootprintOverlay(): void {
    const g = this.add.graphics().setDepth(999);
    const diamond = (hw: number, hd: number, cx: number, cy: number): Phaser.Types.Math.Vector2Like[] => [
      iso(cx - hw, cy - hd),
      iso(cx + hw, cy - hd),
      iso(cx + hw, cy + hd),
      iso(cx - hw, cy + hd),
    ];
    g.lineStyle(2, 0x35d0e0, 1);
    g.strokePoints(diamond(0.8, 0.4, 0, 0), true);
  }

  private spawnWalker(): void {
    // No anims system: frames are stepped manually at the pack's 10 fps from
    // the spritesheet texture (row-major: index = row * 8 + frame). Heading
    // +x snaps to row 7 (SE), -x to row 3 (NW).
    this.walkTex = this.textures.get("v0walk");
    this.walkerRow = rowForHeading(1, 0);
    this.walker = this.add.sprite(0, 0, "v0walk", this.walkerRow * WALK_FRAMES).setOrigin(0.5, CHAR_ORIGIN_Y);
  }

  private walkerRow = 7;
  private walkTex!: Phaser.Textures.Texture;

  update(time: number, delta: number): void {
    // Ping-pong walk along the grid line y=1.5, in front of desk and shelf.
    const speed = 1.2; // m/s
    this.walkT += (delta / 1000) * speed;
    const span = 8;
    const cycle = (this.walkT % (2 * span) + 2 * span) % (2 * span);
    const prev = this.walkerX;
    this.walkerX = cycle <= span ? -4 + cycle : -4 + (2 * span - cycle);
    this.walkerDir = this.walkerX >= prev ? 1 : -1;
    const p = iso(this.walkerX, 1.5);
    this.walker.setPosition(p.x, p.y);
    // Direction row follows the live heading (SE going +x, NW going -x);
    // walk cycle steps at 10 fps, the pack's walk clip rate.
    const row = rowForHeading(this.walkerDir, 0);
    this.walkerRow = row;
    const frame = this.walkTex.get(row * WALK_FRAMES + (Math.floor(time / 100) % WALK_FRAMES));
    this.walker.setFrame(frame);
    this.walker.setDepth(Math.round(p.y) + 1);
  }
}