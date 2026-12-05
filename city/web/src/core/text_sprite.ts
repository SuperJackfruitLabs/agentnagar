// Text and glyphs that stand in the world and face the camera: Godot's
// Label3D with billboarding on. This file follows no GDScript file. The
// text is drawn to a canvas once each time it changes and shown as a
// sprite, a pixel of its font `pixelSize` metres, as Label3D's pixel_size.
// Without a page (the unit tests) it keeps its text and draws nothing.

import { CanvasTexture, LinearFilter, Sprite, SpriteMaterial } from "three";
import { flatOut } from "./lit";

export interface TextStyle {
  /** The font's size in the label's own pixels (Label3D.font_size). */
  fontSize: number;
  /** The outline's width in the same pixels (Label3D.outline_size). */
  outlineSize: number;
  /** Metres a pixel (Label3D.pixel_size). */
  pixelSize: number;
  /** CSS font family. */
  family?: string;
  colour?: string;
  outline?: string;
}

export class TextSprite extends Sprite {
  private shown = "";
  private drawn = "";

  constructor(private readonly style: TextStyle) {
    // Drawn over everything, as Label3D's no_depth_test.
    super(flatOut(new SpriteMaterial({ depthTest: false, depthWrite: false, transparent: true, fog: false }), "over"));
    this.renderOrder = 10;
    this.userData.noBatch = true;
  }

  get text(): string {
    return this.shown;
  }

  set text(value: string) {
    this.shown = value;
    if (this.visible) {
      this.draw();
    }
  }

  /** Shows or hides the text; it is drawn only once it shows. */
  show(on: boolean): void {
    this.visible = on;
    if (on) {
      this.draw();
    }
  }

  private draw(): void {
    if (this.drawn === this.shown || typeof document === "undefined") {
      return;
    }
    this.drawn = this.shown;
    const s = this.style;
    const font = `${s.fontSize}px ${s.family ?? "system-ui, sans-serif"}`;
    const canvas = document.createElement("canvas");
    const g = canvas.getContext("2d");
    if (g === null) {
      return;
    }
    const lines = this.shown.split("\n");
    g.font = font;
    const pad = s.outlineSize;
    const lineHeight = Math.ceil(s.fontSize * 1.25);
    let width = 1;
    for (const line of lines) {
      width = Math.max(width, Math.ceil(g.measureText(line).width));
    }
    canvas.width = width + pad * 2;
    canvas.height = lineHeight * lines.length + pad * 2;
    g.font = font;
    g.textAlign = "center";
    g.textBaseline = "middle";
    g.lineJoin = "round";
    for (let k = 0; k < lines.length; k++) {
      const y = pad + lineHeight * (k + 0.5);
      if (s.outlineSize > 0) {
        g.strokeStyle = s.outline ?? "#000000";
        g.lineWidth = s.outlineSize;
        g.strokeText(lines[k], canvas.width / 2, y);
      }
      g.fillStyle = s.colour ?? "#FFFFFF";
      g.fillText(lines[k], canvas.width / 2, y);
    }
    const texture = new CanvasTexture(canvas);
    texture.colorSpace = "srgb";
    texture.minFilter = LinearFilter;
    texture.generateMipmaps = false;
    this.material.map?.dispose();
    this.material.map = texture;
    this.material.needsUpdate = true;
    this.scale.set(canvas.width * s.pixelSize, canvas.height * s.pixelSize, 1);
  }

  /** Lets go of its picture. */
  release(): void {
    this.material.map?.dispose();
    this.material.dispose();
  }
}
