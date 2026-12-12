// @vitest-environment happy-dom
// Follows city/godot/tests/test_first_person.gd.
//
// First-person view in the running client: F enters and leaves it in the
// 3D styles, the eye rides the avatar, and the crosshair picks what
// `interact` acts on.
//
// It boots main.gd on lowpoly_tropical, as Godot's does, in the test's page,
// as a test run does (no title: `forTool`). The viewport's current camera is the pack's
// `activeCamera()`. Godot's "casts only a shadow" (SHADOWS_ONLY) is here a
// mesh on SHADOW_ONLY_LAYER, which only the sun's shadow camera sees.
//
// test_c_keeps_the_roofs_on is ported but for its step into pixel art
// ("in every style").

import { Box3, Vector3 } from "three";
import type { Mesh, Object3D } from "three";
import { expect, test } from "vitest";
import * as CityGeometry from "../src/core/city_geometry";
import type { CityWorld } from "../src/core/city_world";
import { parse } from "../src/core/args";
import { FpvCamera } from "../src/core/fpv_camera";
import type { Dict } from "../src/core/gd";
import { Rect2, Vec2 } from "../src/core/gd";
import { radToDeg } from "../src/core/gd";
import type { InputEvent } from "../src/core/input_router";
import { InputMap, JOY, KEY } from "../src/core/input_router";
import { Interact } from "../src/core/interact";
import type { NavQuery } from "../src/core/nav_query";
import type { PlayerWorld } from "../src/core/player";
import { GameMenu } from "../src/core/ui/screens/game_menu";
import { RebindScreen } from "../src/core/ui/screens/rebind";
import type { Pack3D } from "../src/styles/pack_3d";
import { SHADOW_ONLY_LAYER, StylePack } from "../src/styles/style_pack";
import type { Main } from "../src/main";
import { bootedMainInStyle } from "./suite";

const STYLE = "lowpoly_tropical";
const KEY_F = 70;
const KEY_C = 67;

async function booted(args: string[], prepared?: readonly string[]): Promise<Main> {
  InputMap.reset();
  RebindScreen.forgetDefaults();
  const main = await bootedMainInStyle(args, { forTool: true, prepared });
  expect(!main.hud.errorShown(), "booted").toBe(true);
  return main;
}

/** Whether any tram's body lies within one tram length of the Square stop (tests/suite.gd's tram_by_the_square). */
function tramByTheSquare(world: CityWorld): boolean {
  const lines = new Map<string, Dict>();
  for (const l of JSON.parse(world.layoutJson()).lines ?? []) {
    lines.set(l.id, l);
  }
  const p = JSON.parse(world.projectJson("public"));
  for (const v of p.vehicles ?? []) {
    const line = lines.get(v.line) as Dict;
    const length = Number(line.vehicle.length);
    const front = Number(v.along);
    // An eastbound tram's body trails west of its front, a westbound's east.
    const back = v.direction === "east" ? front - length : front + length;
    for (const stop of line.stops) {
      if (stop.id !== "stop:square") {
        continue;
      }
      const at = Number(stop.at);
      if (Math.max(front, back) > at - length && Math.min(front, back) < at + length) {
        return true;
      }
    }
  }
  return false;
}

/**
 * Steps whole ticks until the player stands still in the city, then
 * until no tram is by the Square: the player rides in and steps off there
 * among the tram's other riders, who walk on past it, and the tests below
 * start with it standing alone and the tracks clear.
 */
function arrive(main: Main): void {
  for (let i = 0; i < 80; i++) {
    main.driver.stepOnce();
    if (main.player.present && !(main.player.view.moving ?? false)) {
      break;
    }
  }
  for (let i = 0; i < 40; i++) {
    if (!tramByTheSquare(main.driver.world as CityWorld)) {
      break;
    }
    main.driver.stepOnce();
  }
  expect(!tramByTheSquare(main.driver.world as CityWorld), "the trams have left the Square").toBe(true);
}

function frames(main: Main, seconds: number): void {
  for (let f = 0; f < Math.round(seconds * 60.0); f++) {
    main.process(1.0 / 60.0);
    main.driver.advance(1.0 / 60.0);
  }
}

function key(code: number, pressed = true): InputEvent {
  return { type: "key", keycode: code, physical: code, pressed, echo: false, shift: false };
}

function startButton(pressed = true): InputEvent {
  return { type: "joy_button", device: 0, button: JOY.START, pressed };
}

/** Presses and releases `code` through the router. */
function tap(main: Main, code: number): void {
  main.router.handle(key(code));
  main.router.handle(key(code, false));
}

/** The camera the view is seen through now (Godot's viewport camera). */
function camera(main: Main): unknown {
  return main.host.pack?.activeCamera() ?? null;
}

/** Walks to `pos` (cm) by a Go, a tick and some frames at a time, until it stands. */
function goAndStand(main: Main, pos: Vec2, seconds: number): void {
  main.player.goPoint(pos);
  for (let i = 0; i < 60; i++) {
    main.driver.stepOnce();
    frames(main, seconds);
    if (!(main.player.view.moving ?? false) && !main.player.following) {
      break;
    }
  }
}

/** Every mesh under `node`. */
function meshesOf(node: Object3D): Mesh[] {
  const out: Mesh[] = [];
  node.traverse((g) => {
    if ((g as Mesh).isMesh === true) {
      out.push(g as Mesh);
    }
  });
  return out;
}

/** Passes a world's calls through, noting each command sent. */
class Recorder implements PlayerWorld {
  constructor(
    readonly world: PlayerWorld,
    readonly sent: Dict[],
  ) {}

  join(as: string, look: string): string {
    return this.world.join(as, look);
  }

  command(json: string): string {
    this.sent.push(JSON.parse(json));
    return this.world.command(json);
  }

  board(): string {
    return this.world.board();
  }

  alight(): string {
    return this.world.alight();
  }

  leave(): string {
    return this.world.leave();
  }
}

test("f enters and leaves first person at eye height", async () => {
  const main = await booted(["--crowd=0", "--style=" + STYLE]);
  arrive(main);
  tap(main, KEY_F);
  frames(main, 0.1);
  expect(main.host.firstPerson, "F: first person").toBe(true);
  const acted = [0];
  main.router.interact.connect(() => {
    acted[0] += 1;
  });
  tap(main, KEY.SPACE);
  expect(acted[0], "Space interacts").toBe(1);
  let cam = camera(main);
  expect(cam instanceof FpvCamera, "the first-person camera is current").toBe(true);
  expect(Math.abs((cam as FpvCamera).position.y - FpvCamera.EYE_HEIGHT) < 0.0001, "at eye height").toBe(true);
  const at = main.player.shown.div(100.0);
  expect(new Vec2((cam as FpvCamera).position.x, (cam as FpvCamera).position.z).distanceTo(at) < 0.01, "over the avatar").toBe(true);
  expect(!main.hud.crosshair.hidden, "with a crosshair").toBe(true);
  // Walk forward a while: the eye stays at eye height over the avatar.
  main.router.steering = new Vec2(0, -1);
  frames(main, 1.5);
  main.router.steering = new Vec2();
  cam = camera(main);
  expect(Math.abs((cam as FpvCamera).position.y - FpvCamera.EYE_HEIGHT) < 0.0001, "still at eye height after walking").toBe(true);
  tap(main, KEY_F);
  frames(main, 0.1);
  expect(!main.host.firstPerson, "F again: back overhead").toBe(true);
  expect(!(camera(main) instanceof FpvCamera), "the overhead camera is back").toBe(true);
  expect(main.hud.crosshair.hidden, "no crosshair").toBe(true);
});

test("fpv launch option starts in first person", async () => {
  expect(parse(["--fpv"]).fpv, "--fpv").toBe(true);
  const main = await booted(["--crowd=0", "--style=voxel", "--ticks=40", "--fpv"]);
  expect(main.host.firstPerson, "starts in first person once the ticks have run").toBe(true);
});

test("the avatar body is hidden but casts its shadow", async () => {
  const main = await booted(["--crowd=0", "--style=" + STYLE]);
  arrive(main);
  main.toggleFpv();
  frames(main, 0.1);
  const body = (main.host.pack as StylePack).nodes.get(main.player.id) as Object3D;
  const parts = meshesOf(body);
  expect(parts.length > 0, "the avatar has meshes").toBe(true);
  for (const g of parts) {
    expect(g.layers.mask, `${g.name} only casts a shadow`).toBe(1 << SHADOW_ONLY_LAYER);
  }
  main.toggleFpv();
  frames(main, 0.1);
  for (const g of meshesOf(body)) {
    expect(g.layers.mask, `${g.name} shows again`).toBe(1);
  }
});

test("the crosshair picks a seat it is aimed at", async () => {
  const main = await booted(["--crowd=0", "--style=" + STYLE]);
  arrive(main);
  const nav = main.nav as NavQuery;
  // The nearest free seat, 2 m off: the crosshair reaches 3 m.
  const near = main.player.shown;
  let best: { id: string; pos: Vec2; d: number } | null = null;
  for (const s of nav.seats) {
    const d = s.pos.distanceTo(near);
    if (best === null || d < best.d) {
      best = { id: s.id, pos: s.pos.div(100.0), d };
    }
  }
  const seat = best as { id: string; pos: Vec2; d: number };
  main.player.goPoint(seat.pos.mul(100.0).add(near.sub(seat.pos.mul(100.0)).normalized().mul(200.0)));
  for (let i = 0; i < 60; i++) {
    main.driver.stepOnce();
    frames(main, 0.05);
    if (!(main.player.view.moving ?? false) && !main.player.following) {
      break;
    }
  }
  main.toggleFpv();
  frames(main, 0.1);
  const cam = main.host.pack?.fpv as FpvCamera;
  const eye = new Vec2(cam.position.x, cam.position.z);
  // The view turned onto it.
  const to = seat.pos.sub(eye);
  expect(to.length() < Interact.FIRST_PERSON_REACH_M, `within reach: ${to.length().toFixed(1)} m`).toBe(true);
  cam.yaw = radToDeg(Math.atan2(-to.x, -to.y));
  cam.pitch = -radToDeg(Math.atan2(FpvCamera.EYE_HEIGHT, to.length()));
  cam.look(0, 0);
  frames(main, 1.0 / 60.0);
  const hit: Dict = main.interaction.fpvTarget();
  expect(hit.type, `aimed at a seat: ${hit.target}`).toBe("seat");
  expect(hit.target, "that seat").toBe(seat.id);
  const text = main.hud.promptLabel.textContent ?? "";
  expect(!main.hud.prompt.hidden && text.startsWith("Sit"), "the prompt says what A does: " + text).toBe(true);
});

/**
 * Aimed at a building whose room "Go in" enters is closed to the player
 * (full, or queued for by others), the prompt says "Full" beside "Go in".
 */
test("go in says full at a full room", async () => {
  const main = await booted(["--crowd=0", "--style=" + STYLE]);
  arrive(main);
  const nav = main.nav as NavQuery;
  // 3 m out from the commons' door in the guild hall's east front, at
  // (-18, 6) m, facing it and a little down.
  goAndStand(main, new Vec2(-1500, 600), 0.05);
  main.toggleFpv();
  const cam = main.host.pack?.fpv as FpvCamera;
  cam.yaw = FpvCamera.yawAlong(new Vec2(-1, 0));
  cam.pitch = 0.0;
  cam.look(0.0, -5.0);
  frames(main, 0.05);
  const hit: Dict = main.interaction.fpvTarget();
  expect([hit.type, hit.target], "the crosshair on the commons' door").toEqual(["building", "room:commons"]);
  nav.setClosed([]);
  expect(main.interaction.choice().text, "open").toBe("Go in");
  nav.setClosed(["room:commons"]);
  expect(main.interaction.choice().text, "full").toBe("Go in · Full");
  main.updatePrompt();
  expect(main.hud.promptLabel.textContent, "on the HUD").toBe("Go in · Full");
});

/**
 * "Go in" enters the room behind the door nearest the crosshair's hit on
 * the building, within 3 m of its span; only with no door that near does
 * it fall back to the building's first room.
 */
test("go in enters the room behind the door faced", async () => {
  const main = await booted(["--crowd=0", "--style=" + STYLE]);
  arrive(main);
  main.toggleFpv();
  frames(main, 0.05);
  const it = main.interact as Interact;
  let hall = "";
  for (const b of it.buildings) {
    if (b.rooms.includes("room:workshop")) {
      hall = b.id;
    }
  }
  expect(hall !== "", "the guild hall").toBe(true);
  // Its east front: the workshop's door at z -6 m, the commons' at +6 m,
  // each 2 m wide.
  const cases: [Vec2, string, string][] = [
    [new Vec2(-18, 6), "room:commons", "the commons' door"],
    [new Vec2(-18, 8.5), "room:commons", "beside the commons' door"],
    [new Vec2(-18, -6), "room:workshop", "the workshop's door"],
    [new Vec2(-18, -3.5), "room:workshop", "beside the workshop's door"],
    [new Vec2(-18, 3.5), "room:commons", "nearer the commons' door"],
    [new Vec2(-18, 0), "room:workshop", "no door within 3 m: the first room"],
  ];
  for (const c of cases) {
    expect(it.goInRoom({ kind: "building", id: hall, point: c[0] }), c[2]).toBe(c[1]);
  }
});

/**
 * Inside a building, "Walk here" walks to the building's own floor
 * nearest the crosshair, never to the ground beyond its walls: in the
 * workshop, facing the commons' doorway, it walks into the commons.
 */
test("inside walk here stays on the building s floor", async () => {
  const main = await booted(["--crowd=0", "--style=" + STYLE]);
  arrive(main);
  const nav = main.nav as NavQuery;
  goAndStand(main, new Vec2(-2600, -100), 0.1);
  expect(nav.roomAt(main.player.cell), "standing in the workshop").toBe("room:workshop");
  main.toggleFpv();
  const cam = main.host.pack?.fpv as FpvCamera;
  cam.yaw = FpvCamera.yawAlong(new Vec2(0, 1));
  cam.pitch = 0.0;
  cam.look(0.0, -5.0);
  frames(main, 0.05);
  const hit: Dict = main.interaction.fpvTarget();
  expect((main.interact as Interact).verbs(hit), `the prompt: ${hit.type}`).toEqual(["Walk here"]);
  expect(main.interaction.choice().text, "on the HUD").toBe("Walk here");
  const sent: Dict[] = [];
  main.player.world = new Recorder(main.player.world as PlayerWorld, sent);
  main.interactNow();
  expect(sent.length, "one Go").toBe(1);
  const to: Dict = sent[0].to;
  const at = new Vec2(to.pos.x, to.pos.z);
  expect(nav.roomAt(nav.cellOf(at)), `to the commons' floor, not beyond its walls: (${at.x}, ${at.y})`).toBe("room:commons");
});

test("w walks ahead whatever the pitch", async () => {
  const main = await booted(["--crowd=0", "--style=" + STYLE]);
  arrive(main);
  main.toggleFpv();
  frames(main, 0.1);
  const cam = main.host.pack?.fpv as FpvCamera;
  for (const pitch of [-60.0, 0.0, 45.0, 70.0]) {
    cam.pitch = 0.0;
    cam.look(0.0, pitch);
    const ahead = main.fpvSteer(new Vec2(0, -1));
    const f = cam.forward();
    expect(ahead.distanceTo(f) < 0.01, `pitch ${pitch}: W is (${ahead.x}, ${ahead.y}), ahead is (${f.x}, ${f.y})`).toBe(true);
    const right = main.fpvSteer(new Vec2(1, 0));
    expect(Math.abs(right.dot(cam.forward())) < 0.01 && right.length() > 0.99, `pitch ${pitch}: D steps sideways`).toBe(true);
  }
});

// Godot switches from lowpoly_tropical to voxel; here voxel is shown again.
test("a style switch keeps the mouse captured and the view", async () => {
  const main = await booted(["--crowd=0", "--style=" + STYLE]);
  arrive(main);
  main.toggleFpv();
  frames(main, 0.1);
  (main.host.pack?.fpv as FpvCamera).captured = true;
  (main.host.pack?.fpv as FpvCamera).look(40.0, 25.0);
  const yaw = (main.host.pack?.fpv as FpvCamera).yaw;
  const pitch = (main.host.pack?.fpv as FpvCamera).pitch;
  for (const d of main.styles) {
    if (d === "voxel") {
      main.activate(d);
    }
  }
  frames(main, 0.1);
  const cam = main.host.pack?.fpv as FpvCamera;
  expect(cam.captured, "still captured: the mouse still looks around").toBe(true);
  expect(Math.abs(cam.pitch - pitch) < 0.01 && Math.abs(cam.yaw - yaw) < 0.01, `the view kept its yaw and pitch: ${cam.yaw}, ${cam.pitch}`).toBe(true);
});

/**
 * Inside in first person a building stays whole: roof on and every wall
 * standing, whatever the camera rule or the overhead rig would open.
 */
test("in first person a building stays whole around you", async () => {
  const main = await booted(["--crowd=0", "--style=" + STYLE]);
  arrive(main);
  main.toggleFpv();
  const pack = main.host.pack as Pack3D;
  const updateCutaway = (room: string, selected: string | null): void => main.host.updateCutaway(room, selected);
  // The eye inside the library, just by its west wall.
  (pack.fpv as FpvCamera).follow(new Vec2(20.0, -2.0));
  updateCutaway("room:reading", null);
  pack.process(1.0 / 60.0);
  expect(!pack.isOpen("facility:library"), "the library does not open round you").toBe(true);
  const lib = pack.shells.get("facility:library");
  expect(lib !== undefined, "the library is drawn as a shell").toBe(true);
  expect(pack.shellState("facility:library").roof, "its roof is on").toBe(true);
  for (const side of Object.keys(lib?.sides ?? {})) {
    expect(lib?.sides[side].full.visible, `its ${side} wall stands`).toBe(true);
  }
  main.toggleFpv();
  updateCutaway("room:reading", null);
  expect(pack.isOpen("facility:library"), "overhead, it opens as before").toBe(true);
});

/**
 * Standing anywhere a person may stand, the first-person eye never sits
 * inside a wall: it keeps clear of every wall's surface by more than the
 * camera's near plane reaches, in every 3D style (voxel here).
 */
test("the eye never sits inside a wall", async () => {
  for (const style of ["lowpoly_tropical", "voxel"]) {
    const main = await booted(["--crowd=0", "--style=" + style]);
    arrive(main);
    main.toggleFpv();
    const pack = main.host.pack as Pack3D;
    const cam = pack.fpv as FpvCamera;
    const fov = ((cam.fov * Math.PI) / 180.0) / 2.0;
    const reach = cam.near * Math.sqrt(1.0 + Math.tan(fov) ** 2 * (1.0 + (16.0 / 9.0) ** 2));
    main.scene.updateMatrixWorld(true);
    const boxes: Rect2[] = [];
    for (const shell of pack.shells.values()) {
      for (const side of Object.values(shell.sides)) {
        side.full.traverse((mi) => {
          if ((mi as Mesh).isMesh !== true || mi === side.full) {
            return;
          }
          const piece = String(mi.parent?.name ?? "");
          if (piece.includes("door") || piece.includes("entrance")) {
            return;
          }
          const box = new Box3().setFromObject(mi);
          const size = box.getSize(new Vector3());
          if (size.y > 2.0) {
            boxes.push(new Rect2(box.min.x, box.min.z, size.x, size.z));
          }
        });
      }
    }
    const nav = main.nav as NavQuery;
    let worst = Infinity;
    let at = new Vec2();
    for (const room of ["room:workshop", "room:commons", "room:reading"]) {
      for (let j = 0; j < nav.rows; j++) {
        for (let i = 0; i < nav.cols; i++) {
          const c = { x: i, y: j };
          if (nav.roomAt(c) !== room) {
            continue;
          }
          pack.fpvFollow(nav.centre(c));
          const eye = new Vec2(cam.position.x, cam.position.z);
          for (const r of boxes) {
            const d = new Vec2(Math.max(Math.max(r.x - eye.x, 0.0), eye.x - r.endX), Math.max(Math.max(r.y - eye.y, 0.0), eye.y - r.endY)).length();
            if (d < worst) {
              worst = d;
              at = nav.centre(c);
            }
          }
        }
      }
    }
    expect(worst > reach, `${style}: the eye keeps ${worst.toFixed(2)} m from a wall (at (${at.x}, ${at.y})), past the near plane's ${reach.toFixed(2)} m`).toBe(true);
  }
});

test("walking along the library s front the eye stays with the walker", async () => {
  // The library's banners hang out over the square far above head height:
  // the eye keeps clear of what stands at its own height, the wall, so
  // someone walking beside the west front sees from where they are. Godot
  // runs this for lowpoly_tropical and anime_cel, as here.
  for (const style of ["lowpoly_tropical", "anime_cel"]) {
    const main = await booted(["--crowd=0", "--style=" + style]);
    arrive(main);
    main.toggleFpv();
    const pack = main.host.pack as StylePack;
    const nav = main.nav as NavQuery;
    const library = CityGeometry.buildings(main.manifest, StylePack.kinds()).filter((b) => b.id === "facility:library")[0];
    const fp = library.footprint;
    const face = fp.x - library.wall;
    let walked = 0;
    let worst = 0.0;
    let at = new Vec2();
    for (let j = 0; j < nav.rows; j++) {
      for (let i = 0; i < nav.cols; i++) {
        const c = { x: i, y: j };
        const p = nav.centre(c).div(100.0);
        if (p.x < face - 0.3 || p.x > face || p.y < fp.y || p.y > fp.endY || !nav.walkable(c)) {
          continue;
        }
        walked += 1;
        pack.fpvFollow(nav.centre(c));
        const fpv = pack.fpv as FpvCamera;
        const off = new Vec2(fpv.position.x, fpv.position.z).distanceTo(p);
        if (off > worst) {
          worst = off;
          at = p;
        }
      }
    }
    expect(walked > 30, `${style}: cells beside the west front (${walked})`).toBe(true);
    expect(worst <= 0.15, `${style}: the eye stays within ${worst.toFixed(2)} m of the walker (at (${at.x}, ${at.y}))`).toBe(true);
  }
});

// The voxel pack draws presence as a glyph and has no Icon node: the
// presence icon's half of Godot's test has nothing to hold here.
test("leaving first person restores the avatar as it was", async () => {
  const main = await booted(["--crowd=0", "--style=" + STYLE]);
  arrive(main);
  const pack = main.host.pack as StylePack;
  const body = pack.nodes.get(main.player.id) as Object3D;
  const glyph = body.getObjectByName("Glyph") as Object3D;
  expect(glyph !== undefined, "the avatar has a glyph").toBe(true);
  const glyphBefore = glyph.visible;
  main.toggleFpv();
  frames(main, 0.1);
  main.toggleFpv();
  frames(main, 0.1);
  expect(glyph.visible, "the glyph as before").toBe(glyphBefore);
  const marker = pack.playerMarker();
  expect(marker !== null && marker.visible, "the you-marker is back").toBe(true);
});

/**
 * Inside in first person, the roof stays overhead: you see the ceiling,
 * not the sky. Overhead again, the building opens as before.
 */
test("in first person a building keeps its roof", async () => {
  const main = await booted(["--crowd=0", "--style=" + STYLE]);
  arrive(main);
  const pack = main.host.pack as StylePack;
  main.toggleFpv();
  pack.setOpen("facility:library", true);
  expect(pack.shellState("facility:library").roof, "the roof over the eye stays").toBe(true);
  main.toggleFpv();
  expect(pack.shellState("facility:library").roof, "overhead, the open library shows its inside").toBe(false);
});

/** C keeps roofs on overhead too, and C again lets them lift (Godot's step into pixel art between is not taken). */
test("c keeps the roofs on", async () => {
  const main = await booted(["--crowd=0", "--style=" + STYLE, "--dev"]);
  arrive(main);
  const pack = main.host.pack as StylePack;
  pack.setOpen("facility:library", true);
  tap(main, KEY_C);
  expect(pack.shellState("facility:library").roof, "C: roofs stay on").toBe(true);
  (main.host.pack as StylePack).setOpen("facility:library", true);
  tap(main, KEY_C);
  expect((main.host.pack as StylePack).shellState("facility:library").roof, "C again: they lift").toBe(false);
});

test("start on a controller frees the mouse and opens the menu at once", async () => {
  const main = await booted(["--crowd=0", "--style=" + STYLE]);
  arrive(main);
  main.toggleFpv();
  frames(main, 0.1);
  expect((main.host.pack?.fpv as FpvCamera).captured, "the mouse is held in first person").toBe(true);
  main.router.handle(startButton());
  main.router.handle(startButton(false));
  expect(!(main.host.pack?.fpv as FpvCamera).captured, "Start frees the mouse").toBe(true);
  expect(main.stack.top() instanceof GameMenu, "and opens the menu on the same press").toBe(true);
  main.stack.back();
  main.captureMouse(true);
  tap(main, KEY.ESCAPE);
  expect(!(main.host.pack?.fpv as FpvCamera).captured, "Esc frees the mouse").toBe(true);
  expect(main.stack.top(), "and only that, on the keyboard").toBe(main.hud);
  tap(main, KEY.ESCAPE);
  expect(main.stack.top() instanceof GameMenu, "a second Esc opens the menu").toBe(true);
});

/** Pixel art has no first person: a note says why and offers low-poly, whose button switches to it in first person. */
test("the pixel style declines first person and offers a 3d style", async () => {
  const main = await booted(["--crowd=0", "--style=pixel_art"], ["pixel_art", "lowpoly_tropical"]);
  arrive(main);
  main.toggleFpv();
  expect(!main.host.firstPerson, "no first person in 2D").toBe(true);
  expect(main.hud.notices.length > 0, "a note says why").toBe(true);
  const note = main.hud.notices[main.hud.notices.length - 1];
  expect(note.text.includes("3D styles"), note.text).toBe(true);
  (note.element.querySelector('button[name="Action"]') as HTMLButtonElement).click();
  // The switch is asynchronous in a page (a style's files may be fetched).
  for (let i = 0; i < 20 && !main.host.firstPerson; i++) {
    await new Promise((done) => setTimeout(done, 0));
  }
  frames(main, 0.1);
  expect(main.host.packDir, "its button switches to low-poly").toBe("lowpoly_tropical");
  expect(main.host.firstPerson, "in first person").toBe(true);
}, 120000);

/** Switching to pixel art leaves first person, and says so. */
test("switching to the pixel style leaves first person", async () => {
  const main = await booted(["--crowd=0", "--style=voxel"], ["voxel", "pixel_art"]);
  arrive(main);
  main.toggleFpv();
  frames(main, 0.1);
  expect(main.host.firstPerson, "first person in voxel").toBe(true);
  for (const d of main.styles) {
    if (d === "pixel_art") {
      main.activate(d);
    }
  }
  expect(!main.host.firstPerson, "the 2D style drops it").toBe(true);
  expect(main.hud.notices.length > 0, "and says so").toBe(true);
}, 120000);
