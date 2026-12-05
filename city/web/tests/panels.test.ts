// @vitest-environment happy-dom
// Follows city/godot/tests/test_panels.gd: the overlay for each panel type
// and for inspecting, "Sample" in every view, scrolling and leaving it by
// controller, the surfaces' level of detail far, near and open, the map's
// List tab reading the displays as text, what a name tag says of someone
// using a thing, and the player's reading and inspecting in play with the
// overlay.
//
// Godot's overlay is a ScreenStack in the window; here one in the test's
// page. A page here lays nothing out, so the overlay's scroll has no end
// below to keep to (PanelScreen.scrollBy): "a long panel is taller than
// its window" is not asked. Godot's fixture pack and low-poly are voxel
// here.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test, vi } from "vitest";
import type { CityWorld } from "../src/core/city_world";
import type { Dict } from "../src/core/gd";
import { Vec2, degToRad } from "../src/core/gd";
import type { InputEvent } from "../src/core/input_router";
import { AXIS, InputMap, JOY, KEY } from "../src/core/input_router";
import type { Interact } from "../src/core/interact";
import { MapModel } from "../src/core/map/map_model";
import { MapScreen } from "../src/core/map/map_screen";
import type { NavQuery } from "../src/core/nav_query";
import type { PlayerWorld } from "../src/core/player";
import { NOTHING_TO_READ, PanelScreen, SCROLL_STEP } from "../src/core/ui/panel_screen";
import { ScreenStack } from "../src/core/ui/screen_stack";
import { RebindScreen } from "../src/core/ui/screens/rebind";
import { UiTheme } from "../src/core/ui/ui_theme";
import { OFFER_AFTER_S } from "../src/main";
import type { Main } from "../src/main";
import { Pack3D, SURFACE_LIFT_M } from "../src/styles/pack_3d";
import type { Node2D } from "../src/styles/pixel_art/canvas";
import type { Label2D } from "../src/styles/pixel_art/canvas";
import { StylePack } from "../src/styles/style_pack";
import type { Label3D } from "../src/styles/surfaces";
import * as Surfaces from "../src/styles/surfaces";
import { DISTRICT, bootedInPageWithPanels, bootedMainInPage, cityModule, styleJson } from "./suite";

vi.setConfig({ testTimeout: 180_000 });

const NOTICEBOARD = "placement:square-noticeboard";
const UNBOUND_SHELF = "placement:commons-bookshelf";

const NOTICES: Dict = {
  type: "Notices",
  title: "From the Square",
  sample: true,
  items: [
    { date: "2026-09-20", headline: "v0.0.3 · Trams run", body: "Trams run the boulevard." },
    { date: "2026-09-10", headline: "v0.0.2 · The map", body: "The map opens with M." },
    { date: "2026-09-01", headline: "v0.0.1 · The district", body: "The district opens." },
    { date: "2026-08-20", headline: "v0.0.0 · The plan", body: "The plan is written." },
  ],
};
const SHELF_PANEL: Dict = { type: "Shelf", title: "The vision", sample: true, spines: [{ title: "A maker city", subtitle: "docs/vision/VISION.md" }, { title: "People", subtitle: "" }] };
const PLAQUE_PANEL: Dict = { type: "Plaque", title: "The Guild hall", text: "Where makers work.", sample: true };

function kind(id: string): Dict {
  return StylePack.kinds()[id];
}

/** A stack in the page, skinned by `style`, with an overlay pushed and opened. */
async function overlay(panel: Dict, kindId: string, reading: boolean, style = "lowpoly_tropical", source = ""): Promise<[ScreenStack, PanelScreen]> {
  await cityModule();
  document.body.replaceChildren();
  const stack = new ScreenStack(document.body);
  stack.setTheme(UiTheme.fromStyle(styleJson(style)));
  const screen = new PanelScreen();
  stack.push(screen);
  screen.open("placement:x", panel, kind(kindId), reading, source);
  return [stack, screen];
}

function roles(screen: PanelScreen): string[] {
  return [...screen.content.children].map((l) => String((l as HTMLElement).dataset.role));
}

function texts(screen: PanelScreen, role: string): string[] {
  return [...screen.content.children].filter((l) => (l as HTMLElement).dataset.role === role).map((l) => l.textContent ?? "");
}

function key(code: number, pressed = true): InputEvent {
  return { type: "key", keycode: code, physical: code, pressed, echo: false, shift: false };
}

function pad(button: number, pressed = true): InputEvent {
  return { type: "joy_button", device: 0, button, pressed };
}

function axis(a: number, value: number): InputEvent {
  return { type: "joy_motion", device: 0, axis: a, value };
}

/** An event pushed to a stack with no main: its steps, in dispatch's order. */
function send(stack: ScreenStack, e: InputEvent): void {
  if (!stack.input(e) && !stack.guiInput(e)) {
    stack.unhandledInput(e);
  }
}

// ---- The overlay ----

test("the overlay shows each panel type and the inspect card", async () => {
  let [, s] = await overlay(NOTICES, "noticeboard", true);
  expect(texts(s, "name"), "notices: the kind's name").toEqual(["Noticeboard"]);
  expect(texts(s, "title"), "notices: the title").toEqual(["From the Square"]);
  expect(texts(s, "headline"), "notices: every item's date and headline").toEqual(["2026-09-20 · v0.0.3 · Trams run", "2026-09-10 · v0.0.2 · The map", "2026-09-01 · v0.0.1 · The district", "2026-08-20 · v0.0.0 · The plan"]);
  expect(texts(s, "body"), "notices: every item's body").toEqual(["Trams run the boulevard.", "The map opens with M.", "The district opens.", "The plan is written."]);
  [, s] = await overlay(SHELF_PANEL, "bookshelf", true);
  expect(texts(s, "headline"), "shelf: every spine").toEqual(["A maker city", "People"]);
  expect(texts(s, "body"), "shelf: the subtitles it has").toEqual(["docs/vision/VISION.md"]);
  [, s] = await overlay(PLAQUE_PANEL, "plaque", true);
  expect([texts(s, "title"), texts(s, "body")], "plaque: title and text").toEqual([["The Guild hall"], ["Where makers work."]]);
  [, s] = await overlay({}, "kiosk", true);
  expect(texts(s, "empty"), "unbound: nothing to read yet").toEqual([NOTHING_TO_READ]);
  expect(s.text().includes("Sample"), "unbound: no Sample").toBe(false);
  // Inspect: what it is, what it is for, and where its content comes from.
  [, s] = await overlay(NOTICES, "noticeboard", false, "lowpoly_tropical", "sample");
  expect(texts(s, "description"), "inspect: the description").toEqual([String(kind("noticeboard").description)]);
  expect(texts(s, "verbs"), "inspect: its verbs, Inspect last").toEqual(["You can: Read, Inspect"]);
  expect(texts(s, "source"), "inspect: the source when bound").toEqual(["Shows: From the Square, from the sample source"]);
  expect(texts(s, "headline").length === 0 && texts(s, "body").length === 0, "inspect: none of the items").toBe(true);
  [, s] = await overlay({}, "kiosk", false);
  expect(texts(s, "verbs"), "a kiosk is browsed").toEqual(["You can: Browse, Inspect"]);
  expect(texts(s, "source").length, "unbound: no source").toBe(0);
});

test("sample shows in every view", async () => {
  for (const reading of [true, false]) {
    const [, s] = await overlay(NOTICES, "noticeboard", reading);
    const mark = s.line("sample");
    expect(mark !== null && mark.textContent === "Sample" && !mark.hidden, `the overlay says Sample (read ${reading})`).toBe(true);
    expect(roles(s).slice(0, 2), `under the name (read ${reading})`).toEqual(["name", "sample"]);
  }
  const [, live] = await overlay({ ...NOTICES, sample: false }, "noticeboard", true);
  expect(live.line("sample"), "live content is not marked").toBe(null);
  const surface = { id: NOTICEBOARD, name: "Noticeboard", panel: NOTICES };
  expect(Surfaces.text(surface, Surfaces.FAR, 3), "the surface far: its chip, marked").toBe("Noticeboard · Sample");
  expect(Surfaces.text(surface, Surfaces.NEAR, 3).startsWith("Sample\n"), "the surface near: marked").toBe(true);
  const model = new MapModel();
  model.addThings([{ id: NOTICEBOARD, name: "Noticeboard", pos: new Vec2(0, 0), panel: NOTICES }]);
  expect(MapScreen.thingRowText(model.things.get(NOTICEBOARD) as never).includes("Sample"), "the List row: marked").toBe(true);
});

test("the overlay scrolls and closes by controller", async () => {
  const long: Dict = { ...NOTICES, items: [...NOTICES.items] };
  for (let i = 0; i < 40; i++) {
    long.items.push({ date: `2026-01-${String((i % 28) + 1).padStart(2, "0")}`, headline: `Notice ${i}`, body: "A body long enough to wrap onto a second line in the overlay's width." });
  }
  for (const close of [pad(JOY.B), key(KEY.ESCAPE)]) {
    const [stack, s] = await overlay(long, "noticeboard", true);
    expect(s.scrolled(), "it opens at the top").toBe(0);
    expect(document.activeElement, "Close holds the focus").toBe(s.closeButton);
    send(stack, pad(JOY.DOWN));
    send(stack, pad(JOY.DOWN));
    expect(s.scrolled(), "the d-pad scrolls down").toBe(SCROLL_STEP * 2);
    send(stack, key(KEY.UP));
    expect(s.scrolled(), "the arrows scroll up").toBe(SCROLL_STEP);
    send(stack, axis(AXIS.RIGHT_Y, 1.0));
    s.process(0.1);
    expect(s.scrolled() > SCROLL_STEP, "a stick held down scrolls on").toBe(true);
    send(stack, axis(AXIS.RIGHT_Y, 0.0));
    const at = s.scrolled();
    s.process(0.1);
    expect(s.scrolled(), "and stops when let go").toBe(at);
    expect(stack.top(), "still open").toBe(s);
    send(stack, close);
    expect(stack.screens.length, "it leaves").toBe(0);
  }
});

// ---- In play (a camera standing where the player would) ----

/** What a surface's node draws: a 3D pack's Label3D, or pixel art's label on its plate. */
function textDrawn(node: unknown): string {
  return (node as Label3D).isMesh === true ? (node as Label3D).text : ((node as Node2D).getNode("Text") as Label2D).text;
}

test("a surface is a chip far headlines near and everything open", async () => {
  for (const style of ["lowpoly_tropical", "pixel_art"]) {
    const main = await bootedInPageWithPanels(["--crowd=0", "--as=none"], style);
    const pack = main.host.pack as StylePack;
    const s = pack.surfaces.get(NOTICEBOARD) as Dict;
    const t = degToRad(Number(s.facing));
    const normal = new Vec2(Math.sin(t), -Math.cos(t));
    const panel: Dict = s.panel;
    expect(panel.type, "the board's panel").toBe("Notices");
    const headlines = Surfaces.headlines(panel);
    // 20 m out in front: the chip.
    main.host.updateSurfaces((s.pos as Vec2).add(normal.mul(2000.0)), "");
    expect(s.level, style + ": 20 m is far").toBe(Surfaces.FAR);
    expect(pack.surfaceText(NOTICEBOARD), style + ": the chip").toBe("Noticeboard · Sample");
    // 6 m: the headlines, the first three, and nothing more.
    main.host.updateSurfaces((s.pos as Vec2).add(normal.mul(600.0)), "");
    expect(s.level, style + ": 6 m is near").toBe(Surfaces.NEAR);
    const near = pack.surfaceText(NOTICEBOARD);
    expect(near.split("\n"), style + ": the headlines").toEqual(["Sample", String(panel.title), ...headlines.slice(0, 3)]);
    for (const item of panel.items) {
      expect(near.includes(String(item.body)), style + ": no body near").toBe(false);
    }
    const drawn = textDrawn(s.node);
    if (style === "lowpoly_tropical") {
      expect(drawn, style + ": drawn").toBe(near);
    } else {
      expect(drawn, style + ": drawn near, not the focus: the chip").toBe("Noticeboard · Sample");
      main.host.updateSurfaces((s.pos as Vec2).add(normal.mul(600.0)), "", NOTICEBOARD);
      expect(textDrawn(s.node), style + ": drawn as the focus: Sample and the title").toBe("Sample\n" + String(panel.title));
    }
    // Open: the overlay, with everything.
    const placement = main.manifest.city.districts.flatMap((d: Dict) => d.placements).find((p: Dict) => p.id === NOTICEBOARD);
    main.interaction.openPanel({ type: "placement", target: NOTICEBOARD, kind: placement.kind }, true);
    main.process(0.05);
    expect(s.level, style + ": open while its overlay is").toBe(Surfaces.OPEN);
    const overlayShown = main.stack.top() as PanelScreen;
    for (const item of panel.items) {
      expect(overlayShown.text().includes(String(item.body)), style + ": the overlay has every body").toBe(true);
    }
    for (const line of near.split("\n")) {
      expect(overlayShown.text().includes(line), style + ": the surface says nothing the overlay lacks: " + line).toBe(true);
    }
    main.stack.back();
    if (style === "lowpoly_tropical") {
      const label = s.node as Label3D;
      label.updateMatrixWorld(true);
      const out = label.getWorldDirection(new (label.position.constructor as new () => typeof label.position)());
      expect(new Vec2(out.x, out.z).normalized().dot(normal) > 0.99, "3D: the text faces out of the board").toBe(true);
      const face = (pack as Pack3D).displayFace(NOTICEBOARD);
      expect(face !== null, "3D: the kit's noticeboard draws its face").toBe(true);
      const e = (face as NonNullable<typeof face>).elements;
      const mount = new Vec2(e[12], e[14]).add(normal.mul(SURFACE_LIFT_M));
      expect(new Vec2(label.position.x, label.position.z).distanceTo(mount) < 0.01, "3D: on its drawn face").toBe(true);
      expect(mount.distanceTo((s.pos as Vec2).div(100.0)) < 0.1, "3D: by its display anchor").toBe(true);
    } else {
      const text = (s.node as Node2D).getNode("Text") as Label2D;
      const ui: Dict = styleJson(style).ui;
      expect(text.fontSize % Math.trunc(Number(ui.pixel_base)), "pixel art: a whole-number scale of the grid").toBe(0);
      expect(text.font, "pixel art: the pixel font").toBe(UiTheme.fromStyle(styleJson(style)).displayFont);
    }
  }
});

test("the name tag says what someone is using", () => {
  const pack = new StylePack();
  pack.views.set("o:1", { id: "o:1", display_name: "Asha", using: { target: NOTICEBOARD, capability: "read", anchor: 0 } });
  pack.views.set("o:2", { id: "o:2", display_name: "Ravi", using: { target: "placement:square-fountain", capability: "sit", anchor: 1 } });
  pack.views.set("o:3", { id: "o:3", display_name: "Mira" });
  pack.views.set("o:4", { id: "o:4", display_name: "Kai", using: { target: "seat:w1", capability: "use", anchor: 1 } });
  pack.views.set("o:5", { id: "o:5", display_name: "Lyra", using: { target: "seat:w2", capability: "sit", anchor: 0 } });
  expect(pack.labelText("o:1"), "reading").toBe("Asha · reading");
  expect(pack.labelText("o:2"), "sitting").toBe("Ravi · sitting");
  expect(pack.labelText("o:3"), "nothing used").toBe("Mira");
  // Nothing more of a workstation than that it is in use.
  expect(pack.labelText("o:4"), "using a workstation").toBe("Kai · at a workstation");
  expect(pack.labelText("o:5"), "sitting at one").toBe("Lyra · sitting");
});

// ---- In play ----

async function booted(): Promise<Main> {
  InputMap.reset();
  RebindScreen.forgetDefaults();
  const main = await bootedMainInPage(["--crowd=0", "--style=voxel"], { forTool: true });
  expect(!main.hud.errorShown(), "booted").toBe(true);
  // The district's sample panels, read beside its manifest as the page's
  // boot reads them (Godot's set_fixture_dir).
  for (const name of ["panels/guild-hall.json", "panels/library-shelves.json", "panels/square-notices.json"]) {
    (main.driver.world as CityWorld).setFixtureFile(name, readFileSync(join(DISTRICT, name), "utf8"));
  }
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
 * Steps until the player has ridden in and stands on the Square's
 * platform, then until the trams have left the Square; with `settle`, it
 * then stands there long enough for the platform to offer the tram.
 */
function arrive(main: Main, settle = false): void {
  for (let i = 0; i < 80; i++) {
    tick(main);
    if (main.player.present && !(main.player.view.moving ?? false)) {
      break;
    }
  }
  for (let i = 0; i < 40; i++) {
    if (!tramByTheSquare(main.driver.world as CityWorld)) {
      break;
    }
    tick(main);
  }
  expect(main.player.present, "arrived").toBe(true);
  if (settle) {
    frames(main, OFFER_AFTER_S + 0.2);
  }
}

function tick(main: Main): void {
  main.driver.stepOnce();
  for (let f = 0; f < 3; f++) {
    main.process(1.0 / 60.0);
  }
}

function frames(main: Main, seconds: number): void {
  for (let f = 0; f < Math.round(seconds * 60.0); f++) {
    main.process(1.0 / 60.0);
    main.driver.advance(1.0 / 60.0);
  }
}

function until(main: Main, done: () => boolean, most = 120): boolean {
  for (let i = 0; i < most; i++) {
    if (done()) {
      return true;
    }
    tick(main);
  }
  return done();
}

function walkTo(main: Main, pos: Vec2): void {
  main.player.goPoint(pos);
  for (let i = 0; i < 80; i++) {
    tick(main);
    if (!(main.player.view.moving ?? false) && !main.player.following) {
      break;
    }
  }
}

function thing(main: Main, id: string): Dict {
  for (const t of (main.interact as Interact).things) {
    if (t.target === id) {
      return t;
    }
  }
  return {};
}

function standOf(main: Main, id: string): Vec2 {
  return thing(main, id).anchors.filter((a: Dict) => a.type === "stand")[0].pos;
}

function prompt(main: Main): string {
  return main.hud.prompt.hidden ? "" : (main.hud.promptLabel.textContent ?? "");
}

/** Sends `event` through the page's path (main.ts's dispatch), as a player's press arrives, and lets it go again. */
function press(main: Main, event: InputEvent): void {
  main.dispatch(event);
  if (event.type === "key" || event.type === "joy_button") {
    main.dispatch({ ...event, pressed: false } as InputEvent);
  }
}

/**
 * Passes a world's calls through, noting each command sent; with
 * `unknown`, a Use names a target no one knows, so the core refuses it.
 */
class Recorder implements PlayerWorld {
  unknown = false;

  constructor(
    readonly world: PlayerWorld,
    readonly sent: Dict[],
  ) {}

  join(as: string, look: string): string {
    return this.world.join(as, look);
  }

  command(json: string): string {
    const c = JSON.parse(json);
    if (this.unknown && c.type === "Use") {
      json = json.replace(JSON.stringify(c.target), '"placement:nowhere"');
      c.target = "placement:nowhere";
    }
    this.sent.push(c);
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

/**
 * Review Focus 4: the noticeboard's overlay is open over the Square's
 * platform while a tram arrives. B or Esc leaves it: the world takes input
 * again, the prompt is the tram's, and A boards.
 */
test("leaving the overlay while a tram arrives gives the world back", async () => {
  const main = await booted();
  arrive(main, true);
  expect(prompt(main), "on the platform").toBe("Wait for the tram");
  const it = main.interact as Interact;
  const board: Dict = it.candidateOf(thing(main, NOTICEBOARD), 0);
  expect(it.verbs(board), "the noticeboard's verbs").toEqual(["Read", "Inspect"]);
  main.interaction.act(board, 1);
  const open = main.stack.top();
  expect(open instanceof PanelScreen, "its overlay is open").toBe(true);
  const card = open instanceof PanelScreen ? open.text() : "";
  expect(card.includes("Noticeboard") && card.includes("from the sample source") && !card.includes("v0.0.3"), "inspected: what it is and its source, not its notices: " + card).toBe(true);
  expect(!main.router.worldEnabled, "the world takes no input").toBe(true);
  const at = main.trams.platform((main.nav as NavQuery).roomAt(main.player.cell));
  expect(at !== null, "a platform").toBe(true);
  const arrived = (): boolean => at !== null && Object.keys(main.trams.standingOpen(at.line, at.stop, at.direction)).length > 0;
  expect(until(main, arrived, 200), "a tram arrives with its doors open").toBe(true);
  expect(main.stack.top() instanceof PanelScreen, "behind the overlay").toBe(true);
  const closers: [string, InputEvent][] = [
    ["Escape", key(KEY.ESCAPE)],
    ["B", { type: "joy_button", device: 0, button: JOY.B, pressed: true }],
  ];
  for (const [name, close] of closers) {
    if (!(main.stack.top() instanceof PanelScreen)) {
      main.interaction.act(board, 1);
    }
    press(main, close);
    frames(main, 0.05);
    expect(main.stack.top(), `${name}: back in play`).toBe(main.hud);
    expect(main.router.worldEnabled, `${name}: the world takes input`).toBe(true);
    expect(prompt(main), `${name}: the tram's prompt`).toBe("Board");
    expect(main.menu === null || !main.stack.screens.includes(main.menu), `${name}: and no game menu opened`).toBe(true);
  }
  press(main, key(KEY.SPACE));
  expect(until(main, () => main.player.aboard, 10), "A boards").toBe(true);
});

/**
 * Read sends the Use; the overlay opens only once the core has the player
 * reading. A read refused never opens it, and it closes when the reading
 * ends.
 */
test("the overlay opens once the core has the player reading", async () => {
  const main = await booted();
  arrive(main);
  const it = main.interact as Interact;
  walkTo(main, standOf(main, NOTICEBOARD));
  const sent: Dict[] = [];
  const recorder = new Recorder(main.player.world as PlayerWorld, sent);
  main.player.world = recorder;
  const board: Dict = it.candidateOf(thing(main, NOTICEBOARD), 0);
  main.interaction.act(board, 0);
  expect(sent.map((c) => c.type), "at the board: the Use alone").toEqual(["Use"]);
  expect(main.stack.top(), "no overlay before the core says so").toBe(main.hud);
  expect(until(main, () => main.stack.top() instanceof PanelScreen, 5), "the overlay opens once reading").toBe(true);
  expect((main.player.view.using ?? {}).capability, "and the core has it reading").toBe("read");
  const s = main.stack.top() as PanelScreen;
  expect(s.reading && s.text().includes("v0.0.3"), "the notices, read: " + s.text()).toBe(true);
  // The reading ends (here by StopUsing, as stepping away would): the
  // overlay goes with it.
  main.player.stopUsing();
  expect(until(main, () => main.stack.top() === main.hud, 5), "the overlay closes when the reading ends").toBe(true);
  // Refused: nothing opens.
  recorder.unknown = true;
  main.interaction.act(it.candidateOf(thing(main, NOTICEBOARD), 0), 0);
  for (let i = 0; i < 5; i++) {
    tick(main);
  }
  expect(sent[sent.length - 1].type, "the Use was sent").toBe("Use");
  expect(main.stack.top(), "a refused read opens nothing").toBe(main.hud);
  expect(main.interaction.awaitingRead(), "and waits for nothing").toBe("");
  // Read again while reading: the overlay opens with nothing sent.
  recorder.unknown = false;
  main.interaction.act(it.candidateOf(thing(main, NOTICEBOARD), 0), 0);
  expect(until(main, () => main.stack.top() instanceof PanelScreen, 5), "reading again").toBe(true);
  main.stack.back();
  frames(main, 0.05);
  sent.length = 0;
  const reading: Dict = main.interaction.currentTarget();
  expect(it.verbs(reading), "reading, B left the overlay, not the reading").toEqual(["Stop reading", "Read", "Inspect"]);
  main.interaction.act(reading, 1);
  expect(sent, "Read reopens the overlay with nothing sent").toEqual([]);
  expect(main.stack.top() instanceof PanelScreen, "and it opens at once").toBe(true);
});

// ---- The text layer ----

// The List tab lists each place's displays under it, as text; choosing one
// reads it over the map, and B goes back to the map. (Godot boots its fake
// pack; here the voxel pack.)
test("the map list reads the displays as text", async () => {
  const main: Main = await bootedInPageWithPanels(["--crowd=0", "--as=none"]);
  main.openMap();
  const map = main.map as MapScreen;
  map.setTab("list");
  expect(map.rowEls.has(NOTICEBOARD), "the noticeboard has a row").toBe(true);
  expect(map.rowTextOf(NOTICEBOARD), "its row: name, title, Sample").toBe(`Noticeboard   ·   ${main.interaction.panelOf(NOTICEBOARD).title}   ·   Sample`);
  const unbound = map.rowTextOf(UNBOUND_SHELF);
  expect(unbound.includes(NOTHING_TO_READ) && !unbound.includes("Sample"), "an unbound shelf says so").toBe(true);
  const rows = map.model.listRows();
  const index = rows.findIndex((r) => r.id === NOTICEBOARD);
  const place = map.model.place(NOTICEBOARD) as NonNullable<ReturnType<MapModel["place"]>>;
  expect(index > 0 && rows.slice(0, index).some((r) => r.id === place.id), "listed under its place, " + place.name).toBe(true);
  // Down the list to it, and A reads it.
  map.select(place.id);
  const from = rows.findIndex((r) => r.id === place.id);
  for (let i = 0; i < index - from; i++) {
    main.dispatch(pad(JOY.DOWN));
    main.dispatch(pad(JOY.DOWN, false));
  }
  expect(map.model.selected, "the d-pad reaches its row").toBe(NOTICEBOARD);
  main.dispatch(pad(JOY.A));
  main.dispatch(pad(JOY.A, false));
  expect(main.stack.top() instanceof PanelScreen, "A reads it").toBe(true);
  const s = main.stack.top() as PanelScreen;
  expect(s.reading && s.text().includes("v0.0.3") && s.text().includes("Sample"), "its notices: " + s.text()).toBe(true);
  main.dispatch(pad(JOY.B));
  expect(main.stack.top(), "B goes back to the map").toBe(map);
});
