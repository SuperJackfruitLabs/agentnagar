// @vitest-environment happy-dom
// Follows city/godot/tests/test_panels.gd: what a name tag says of someone
// using a thing, and the player's reading and inspecting in play with the
// overlay (PanelScreen). Godot's fixture pack and low-poly are voxel here.
// The rest of that file (the overlay's panel types, the surfaces at three
// distances, the map's list) is the displays' phase's (W5).

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "vitest";
import type { CityWorld } from "../src/core/city_world";
import type { Dict } from "../src/core/gd";
import type { Vec2 } from "../src/core/gd";
import type { InputEvent } from "../src/core/input_router";
import { InputMap, JOY, KEY } from "../src/core/input_router";
import type { Interact } from "../src/core/interact";
import type { NavQuery } from "../src/core/nav_query";
import type { PlayerWorld } from "../src/core/player";
import { PanelScreen } from "../src/core/ui/panel_screen";
import { RebindScreen } from "../src/core/ui/screens/rebind";
import { StylePack } from "../src/styles/style_pack";
import { OFFER_AFTER_S } from "../src/main";
import type { Main } from "../src/main";
import { DISTRICT, bootedMainInPage } from "./suite";

const NOTICEBOARD = "placement:square-noticeboard";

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

function key(code: number, pressed = true): InputEvent {
  return { type: "key", keycode: code, physical: code, pressed, echo: false, shift: false };
}

/** Sends `event` through the page's path (main.ts's dispatch), as a player's press arrives, and lets it go again. */
function send(main: Main, event: InputEvent): void {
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
    send(main, close);
    frames(main, 0.05);
    expect(main.stack.top(), `${name}: back in play`).toBe(main.hud);
    expect(main.router.worldEnabled, `${name}: the world takes input`).toBe(true);
    expect(prompt(main), `${name}: the tram's prompt`).toBe("Board");
    expect(main.menu === null || !main.stack.screens.includes(main.menu), `${name}: and no game menu opened`).toBe(true);
  }
  send(main, key(KEY.SPACE));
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
