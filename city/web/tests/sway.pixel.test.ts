// @vitest-environment happy-dom
// Follows city/godot/tests/test_sway.gd: its pixel-art tests.
//
// In pixel art a meadow's clump plays its three rustle frames as people
// pass, and returns to rest; each frame is drawn in the time of day's
// colours, from textures made when the meadow was planted.

import { describe, expect, test } from "vitest";
import * as CityGeometry from "../src/core/city_geometry";
import type { Dict } from "../src/core/gd";
import { Rect2, Vec2 } from "../src/core/gd";
import type { SoftContacts } from "../src/core/soft_contacts";
import type { Main } from "../src/main";
import type { Sprite2D, Texture2D } from "../src/styles/pixel_art/canvas";
import type { PixelArtPack } from "../src/styles/pixel_art/pack";
import { bootedPixelMain } from "./suite";

const MEADOW = "placement:park-meadow-2";
const FRAME_S = 1.0 / 60.0;

async function booted(): Promise<{ main: Main; pack: PixelArtPack; soft: SoftContacts }> {
  const main = await bootedPixelMain(["--crowd=0", "--as=none", "--style=pixel_art"]);
  expect(main.host.soft, "booted: the host has the pack's soft ground").not.toBeNull();
  return { main, pack: main.host.pack as PixelArtPack, soft: main.host.soft as SoftContacts };
}

function lotOf(manifest: Dict, id: string): Rect2 {
  for (const p of CityGeometry.placements(manifest)) {
    if (p.id === id) {
      return CityGeometry.lot(p);
    }
  }
  return new Rect2();
}

/** String.get_file(). */
function file(path: string): string {
  return path.slice(path.lastIndexOf("/") + 1);
}

/** String.get_basename() of a file name. */
function basename(name: string): string {
  const dot = name.lastIndexOf(".");
  return dot < 0 ? name : name.slice(0, dot);
}

/** A Vector2 as Godot prints one. */
function shown(v: Vec2): string {
  return `(${v.x}, ${v.y})`;
}

function clumpsOf(pack: PixelArtPack): Sprite2D[] {
  const node = pack.placementNodes.get(MEADOW);
  expect(node, "the meadow is drawn").toBeDefined();
  return (node?.children ?? []) as Sprite2D[];
}

function texturePath(c: Sprite2D): string {
  return (c.texture as Texture2D).resourcePath;
}

describe("sway (pixel art)", () => {
  test("pixel art rustles over three frames and returns", async () => {
    const { main, pack, soft } = await booted();
    const lot = lotOf(main.manifest, MEADOW);
    const clumps = clumpsOf(pack);
    pack.setTimeOfDay(720);
    const body = lot.center();
    const seen = new Map<number, number>();
    // Stood in the grass, then gone: the clumps round the body push over,
    // swing back, and come to rest.
    for (let k = 0; k < 90; k++) {
      const here = k < 10 ? 1 : 0;
      soft.update(body, [body], here, FRAME_S);
      for (const c of clumps) {
        const frames: unknown[] = c.getMeta("rustle");
        for (let f = 0; f < 3; f++) {
          if (basename(file(texturePath(c))) === basename(file(String(frames[f])))) {
            seen.set(f, (seen.get(f) ?? 0) + 1);
          }
        }
      }
    }
    expect((seen.get(1) ?? 0) > 0, "pixel art: a clump pushed over").toBe(true);
    expect((seen.get(2) ?? 0) > 0, "pixel art: and swinging back").toBe(true);
    for (const c of clumps) {
      const frames: unknown[] = c.getMeta("rustle");
      expect(file(texturePath(c)), `pixel art: the clump at ${shown(pack.groundOf(c))} is back at rest`).toBe(file(String(frames[0])));
      const a = pack.anchors[String(frames[0]).replace(/^assets\//, "")] ?? [0, 0];
      expect(c.offset.equals(new Vec2(-a[0], -a[1])), "pixel art: standing on its root again").toBe(true);
    }
  });

  test("a pixel rustle keeps to the time of day", async () => {
    const { main, pack, soft } = await booted();
    const lot = lotOf(main.manifest, MEADOW);
    pack.setTimeOfDay(1320);
    const body = lot.center();
    // A body is looked at every other frame.
    for (let k = 0; k < 2; k++) {
      soft.update(body, [body], 1, FRAME_S);
    }
    let pushed = 0;
    for (const c of clumpsOf(pack)) {
      if (file(texturePath(c)).endsWith("_1_night.png")) {
        pushed += 1;
      }
      expect(texturePath(c).endsWith("_night.png"), "pixel art: a clump at night draws its night twin").toBe(true);
    }
    expect(pushed > 0, "pixel art: pushed over at night in its night colours").toBe(true);
    // Day breaks while the grass still stands pushed: the frame it shows
    // keeps its place in the rustle.
    pack.setTimeOfDay(720);
    let still = 0;
    for (const c of clumpsOf(pack)) {
      if (file(texturePath(c)).includes("_1.png")) {
        still += 1;
      }
    }
    expect(still, "pixel art: daybreak keeps each clump's frame").toBe(pushed);
  });

  // A rustle frame shows its textures and anchor as they were made when the
  // meadow was planted: changing frames loads and builds nothing.
  test("a pixel rustle frame uses textures made at planting", async () => {
    const { pack } = await booted();
    const clump = clumpsOf(pack)[0];
    const look: [(Texture2D | null)[], (Texture2D | null)[], Vec2[]] = clump.getMeta("rustle_look");
    expect(look.length, "day textures, night textures, offsets").toBe(3);
    for (let f = 0; f < 3; f++) {
      pack.showRustle(clump, f);
      expect(clump.texture === look[0][f], `frame ${f}'s day texture, made at planting`).toBe(true);
      expect(clump.offset.equals(look[2][f]), `frame ${f}'s anchor`).toBe(true);
    }
    pack.setTimeOfDay(1320);
    pack.showRustle(clump, 1);
    expect(clump.texture === look[1][1], "and its night twin").toBe(true);
  });
});
