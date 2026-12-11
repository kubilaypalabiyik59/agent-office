// Phaser office scene: fixed map, characters, walk-to-desk delegation
// animation with speech bubbles, status icons, raised hand for approvals.

import Phaser from "phaser";
import { store, type AgentView } from "./store.ts";

export const GAME_W = 960;
export const GAME_H = 720;

// Fixed office map: architect in the center, five specialist desks around,
// visitor seat near the door.
export const AGENT_POS: Record<string, { x: number; y: number }> = {
  architect: { x: 480, y: 360 },
  finance: { x: 150, y: 160 },
  procurement: { x: 480, y: 120 },
  sales: { x: 810, y: 160 },
  "inventory-warehouse": { x: 150, y: 560 },
  production: { x: 810, y: 560 },
  visitor: { x: 480, y: 625 },
};

const STATE_ICON: Record<string, string> = {
  researching: "📖",
  waiting: "⏳",
  done: "✅",
  thinking: "💭",
  idle: "",
};

interface CharParts {
  container: Phaser.GameObjects.Container;
  body: Phaser.GameObjects.Arc;
  icon: Phaser.GameObjects.Text;
  hand: Phaser.GameObjects.Text;
  ring: Phaser.GameObjects.Arc;
  ringTween: Phaser.Tweens.Tween | null;
}

export class OfficeScene extends Phaser.Scene {
  private chars = new Map<string, CharParts>();
  private walkQueue = new Map<string, Promise<void>>();
  private bubbleFor = new Map<string, Phaser.GameObjects.Container>();
  private unsub: (() => void) | null = null;

  constructor() {
    super("office");
  }

  create(): void {
    this.drawOffice();
    for (const [id, view] of store.state.agents) this.makeCharacter(id, view);
    this.add
      .text(14, GAME_H - 26, "📖 researching   ⏳ waiting   ✅ done   💭 thinking   ✋ needs your approval", {
        fontSize: "12px",
        color: "#8fa0b8",
      })
      .setDepth(60);

    this.unsub = store.subscribe((event) => {
      if (event) {
        if (event.type === "delegate") this.onDelegate(event.from, event.to, event.summary);
        if (event.type === "answer") this.bounce(event.from);
      }
      this.syncFromState();
    });
    this.events.once("shutdown", () => this.unsub?.());
    this.syncFromState();
  }

  // -- static office ---------------------------------------------------------

  private drawOffice(): void {
    const g = this.add.graphics();
    // Floor + walls
    g.fillStyle(0x232a38, 1);
    g.fillRect(0, 0, GAME_W, GAME_H);
    g.fillStyle(0x2a3345, 1);
    g.fillRoundedRect(40, 40, GAME_W - 80, GAME_H - 80, 18);
    // Door (bottom, visitor side)
    g.fillStyle(0x3d4a63, 1);
    g.fillRoundedRect(430, GAME_H - 46, 100, 14, 4);
    // Desks
    for (const [id, pos] of Object.entries(AGENT_POS)) {
      const color = id === "visitor" ? 0x4a5568 : 0x6b5138;
      g.fillStyle(color, 1);
      g.fillRoundedRect(pos.x - 48, pos.y - 22, 96, 44, 8);
      g.lineStyle(2, id === "visitor" ? 0x333c4d : 0x3f2f20, 1);
      g.strokeRoundedRect(pos.x - 48, pos.y - 22, 96, 44, 8);
      // monitor
      g.fillStyle(0x11151d, 1);
      g.fillRoundedRect(pos.x - 14, pos.y - 16, 28, 16, 3);
    }
    this.add.text(56, 52, "Agent Office — D365 consultant team", {
      fontSize: "14px",
      color: "#8fa0b8",
    });
  }

  private makeCharacter(id: string, view: AgentView): void {
    const pos = AGENT_POS[id] ?? { x: 480, y: 660 };
    const container = this.add.container(pos.x, pos.y).setDepth(5);
    const ring = this.add.circle(0, 0, 27, 0xffd54f, 0);
    ring.setStrokeStyle(3, 0xffd54f, 0.95);
    ring.setVisible(false);
    const body = this.add.circle(0, 0, 19, view.color);
    body.setStrokeStyle(2, 0x11151d, 0.9);
    body.setInteractive({ useHandCursor: true });
    body.on("pointerdown", () => store.select(id === store.state.selected ? null : id));
    const label = this.add
      .text(0, 28, view.label, {
        fontSize: "11px",
        color: "#dfe6f0",
        backgroundColor: "#00000066",
        padding: { x: 5, y: 2 },
      })
      .setOrigin(0.5, 0);
    const icon = this.add.text(0, -40, "", { fontSize: "18px" }).setOrigin(0.5);
    const hand = this.add.text(26, -34, "✋", { fontSize: "18px" }).setOrigin(0.5).setVisible(false);
    container.add([ring, body, label, icon, hand]);
    this.chars.set(id, { container, body, icon, hand, ring, ringTween: null });
  }

  // -- state sync (icons, hands, selection) ----------------------------------

  private syncFromState(): void {
    for (const [id, parts] of this.chars) {
      const view = store.state.agents.get(id);
      if (!view) continue;
      const icon = view.state ? (STATE_ICON[view.state] ?? "") : "";
      if (parts.icon.text !== icon) parts.icon.setText(icon);

      const wantsHand = view.raisedApprovalId !== null;
      if (wantsHand && !parts.hand.visible) {
        parts.hand.setVisible(true);
        parts.ring.setVisible(true);
        parts.ringTween = this.tweens.add({
          targets: parts.ring,
          alpha: 0.25,
          duration: 550,
          yoyo: true,
          repeat: -1,
        });
      } else if (!wantsHand && parts.hand.visible) {
        parts.hand.setVisible(false);
        parts.ring.setVisible(false);
        parts.ringTween?.remove();
        parts.ringTween = null;
        parts.ring.setAlpha(1);
      }

      const selected = store.state.selected === id;
      parts.body.setStrokeStyle(2, selected ? 0xffffff : 0x11151d, 0.95);
    }
  }

  // -- delegation walk + speech bubble ---------------------------------------

  private onDelegate(from: string, to: string, summary: string): void {
    const target = AGENT_POS[to];
    const home = AGENT_POS[from];
    if (!target || !home) return;
    const spot = { x: target.x, y: target.y + 56 };
    const prev = this.walkQueue.get(from) ?? Promise.resolve();
    const next = prev
      .catch(() => undefined)
      .then(async () => {
        await this.walkTo(from, spot.x, spot.y);
        const bubble = this.showBubble(from, summary);
        const c = this.chars.get(from)?.container;
        if (c && bubble) bubble.setPosition(c.x, c.y - 48);
        if (bubble) this.bubbleFor.set(from, bubble);
        await new Promise<void>((resolve) => this.time.delayedCall(5000, () => resolve()));
        bubble?.destroy();
        this.bubbleFor.delete(from);
        await this.walkTo(from, home.x, home.y);
      })
      .catch(() => undefined);
    this.walkQueue.set(from, next);
  }

  private walkTo(agentId: string, x: number, y: number): Promise<void> {
    return new Promise((resolve) => {
      const c = this.chars.get(agentId)?.container;
      if (!c) {
        resolve();
        return;
      }
      const dist = Phaser.Math.Distance.Between(c.x, c.y, x, y);
      const duration = Math.max(500, Math.min(2200, dist * 3));
      this.tweens.add({ targets: c, x, y, duration, ease: "Sine.easeInOut", onComplete: () => resolve() });
    });
  }

  private showBubble(agentId: string, text: string): Phaser.GameObjects.Container | null {
    const trimmed = text.length > 280 ? `${text.slice(0, 280)}…` : text;
    const label = store.state.agents.get(agentId)?.label ?? agentId;
    const t = this.add
      .text(0, -12, trimmed, {
        fontSize: "12px",
        color: "#1c2330",
        wordWrap: { width: 250 },
        align: "left",
      })
      .setOrigin(0.5, 1);
    const w = Math.min(274, t.width + 24);
    const h = t.height + 26;
    const g = this.add.graphics();
    g.fillStyle(0xfffdf5, 1);
    g.fillRoundedRect(-w / 2, -h - 6, w, h, 10);
    g.fillTriangle(-9, -8, 9, -8, 0, 6);
    const who = this.add
      .text(-w / 2 + 12, -h - 2, label, { fontSize: "10px", color: "#7a6a4f", fontStyle: "italic" })
      .setOrigin(0, 1);
    const container = this.add.container(0, 0, [g, t, who]).setDepth(50);
    return container;
  }

  private bounce(agentId: string): void {
    const c = this.chars.get(agentId)?.container;
    if (!c) return;
    this.tweens.add({ targets: c, scale: 1.15, duration: 140, yoyo: true, ease: "Quad.easeOut" });
  }
}