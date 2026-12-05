// @vitest-environment happy-dom
// Follows city/godot/tests/test_map_screen.gd: the map screen's pins,
// labels, legend, list and search, the card with Go, zoom and pan, every
// control by keyboard and by controller, the base picture it asks for,
// what it does when none comes, and the main view it covers.
//
// Godot boots main.gd on its fake pack and sizes the screen; here main.ts
// boots in the test's page on the voxel pack and the screen is given its
// window's width and height. A page here lays nothing out: where Godot
// reads a control's global rectangle, the port reads the place and size
// MapScreen.layout gave it (its `left`, `top`, `width` and `height`), and
// text is measured by map_screen.ts's rule of thumb. The fake pack's
// ground point and flight log are the voxel pack's, read and recorded.
// Not ported: test_the_list_shows_several_rows_and_the_selected_one_whole,
// which needs the page laid out (rows' heights and the list's scroll): it
// was looked at in Chrome (w5-notes.md).

import { afterEach, expect, test, vi } from "vitest";
import * as CityGeometry from "../src/core/city_geometry";
import type { Dict } from "../src/core/gd";
import { Rect2, Vec2 } from "../src/core/gd";
import type { InputEvent } from "../src/core/input_router";
import { AXIS, InputMap, JOY, KEY } from "../src/core/input_router";
import { COLOURS, MapModel, PIN_PX, encloses } from "../src/core/map/map_model";
import { MapScreen, NOTICE_S, ZOOM_MAX, ZOOM_STEP } from "../src/core/map/map_screen";
import { MapTheme } from "../src/core/map/map_theme";
import { StyleHost } from "../src/core/style_host";
import { UiTheme } from "../src/core/ui/ui_theme";
import type { Main } from "../src/main";
import { bootedInPageWithPanels, styleJson } from "./suite";

vi.setConfig({ testTimeout: 120_000 });

afterEach(() => {
  InputMap.reset();
});

/** main.ts booted watching, and a map pushed on its stack at `size`, not yet opened. */
async function screen(size = new Vec2(1920, 1080)): Promise<{ s: MapScreen; main: Main }> {
  const main = await bootedInPageWithPanels(["--crowd=0", "--as=none"]);
  const s = new MapScreen();
  s.model = MapModel.fromLayout(main.manifest);
  s.host = main.host;
  s.glyphs = main.glyphs;
  s.themeMap = MapTheme.fromStyle({});
  s.viewport = main;
  main.map = s;
  main.stack.push(s);
  s.height = size.y;
  s.resized(size.x);
  return { s, main };
}

/** An element of the screen by Godot's node name (its `data-name`). */
function node(s: MapScreen, prefix: string, id: string): HTMLElement | null {
  return s.root.querySelector(`[data-name="${MapScreen.nodeName(prefix, id)}"]`);
}

function named(s: MapScreen, name: string): HTMLElement {
  return s.root.querySelector(`[data-name="${name}"]`) as HTMLElement;
}

/** Where `el` is laid, in the screen's pixels: the places MapScreen.layout gave it and the parts round it. */
function rectOf(s: MapScreen, el: Element): Rect2 {
  let x = 0;
  let y = 0;
  for (let e: Element | null = el; e !== null && e !== s.root; e = e.parentElement) {
    const st = (e as HTMLElement).style;
    x += parseFloat(st?.left || "0") || 0;
    y += parseFloat(st?.top || "0") || 0;
  }
  const st = (el as HTMLElement).style;
  const w = parseFloat(st.width || el.getAttribute("width") || "0") || 0;
  const h = parseFloat(st.height || el.getAttribute("height") || "0") || 0;
  return new Rect2(x, y, w, h);
}

/** Whether `el` shows: neither it nor anything round it hidden (the card by its own mark). */
function shown(el: Element | null): boolean {
  for (let e: Element | null = el; e !== null; e = e.parentElement) {
    if ((e as HTMLElement).hidden) {
      return false;
    }
  }
  return el !== null;
}

function key(code: number): InputEvent {
  return { type: "key", keycode: code, physical: code, pressed: true, echo: false, shift: false };
}

function pad(button: number): InputEvent {
  return { type: "joy_button", device: 0, button, pressed: true };
}

function axis(a: number, value: number): InputEvent {
  return { type: "joy_motion", device: 0, axis: a, value };
}

/** Sends `event` through the client, as a player's press arrives, and lets it go again. */
function send(main: Main, event: InputEvent): void {
  main.dispatch(event);
  if (event.type === "key" || event.type === "joy_button") {
    main.dispatch({ ...event, pressed: false } as InputEvent);
  }
}

const centre = (s: MapScreen, id: string): Vec2 => (s.model.place(id) as { centre: Vec2 }).centre;
const nextFrame = (ms = 0): Promise<void> => new Promise((r) => setTimeout(r, ms));

test("pins for categories and labels for all places", async () => {
  const { s } = await screen();
  s.open();
  for (const id of ["facility:guild-hall", "facility:library", "facility:tram-stop", "facility:park"]) {
    expect(node(s, "Pin_", id) !== null, "pin " + id).toBe(true);
  }
  expect(node(s, "Pin_", "facility:square"), "no pin without a category").toBe(null);
  expect(node(s, "Label_", "facility:square") !== null, "but a label").toBe(true);
});

// Map spec success 2: from the street view, by keyboard alone and by
// controller alone, the map opens, the Workshop is selected and Go starts
// there in at most five presses. A spectator standing over the tram stop:
// the first arrow starts from where the view is.
test("the mobile task in five presses", async () => {
  for (const device of ["keys", "pad"]) {
    const main = await bootedInPageWithPanels(["--crowd=0", "--as=none"]);
    const model = MapModel.fromLayout(main.manifest);
    const tram = (model.place("facility:tram-stop") as { centre: Vec2 }).centre;
    const pack = main.host.pack as NonNullable<typeof main.host.pack>;
    vi.spyOn(pack, "cameraGroundPos").mockReturnValue(tram.mul(100.0));
    const flights: Vec2[] = [];
    vi.spyOn(pack, "flyTo").mockImplementation((at: Vec2) => {
      flights.push(at);
    });
    const presses = device === "keys" ? [key(77), key(KEY.UP), key(KEY.LEFT), key(KEY.ENTER)] : [pad(JOY.LS), pad(JOY.UP), pad(JOY.LEFT), pad(JOY.A)];
    expect(presses.length <= 5, "at most five presses").toBe(true);
    for (const e of presses) {
      send(main, e);
    }
    expect(flights.length, device + ": Go was chosen").toBe(1);
    const workshop = (model.place("facility:guild-hall") as { centre: Vec2 }).centre;
    expect(flights[0]?.equals(workshop.mul(100.0)), device + ": to the Workshop").toBe(true);
    expect(main.stack.top(), device + ": the map closed on Go").toBe(main.hud);
  }
});

test("search with no match shows so and enter does nothing", async () => {
  const { s } = await screen();
  s.open();
  s.setTab("list");
  s.setQuery("zzz");
  expect(shown(named(s, "NoMatch")), "No places match").toBe(true);
  const goes: string[] = [];
  s.go.connect((id) => goes.push(id));
  s.pressGo();
  expect(goes, "nothing to go to").toEqual([]);
});

// An unknown place is told on the map itself, over the map; it goes after
// a few seconds.
test("an unknown place opens with a notice", async () => {
  const { s } = await screen();
  s.open("facility:nowhere");
  expect(s.model.selected, "nothing selected").toBe("");
  const chip = named(s, "NoticeChip");
  expect(chip !== null, "a notice on the map").toBe(true);
  expect(shown(chip), "shown").toBe(true);
  expect(named(s, "Notice").textContent?.includes("No place called facility:nowhere"), "saying so").toBe(true);
  expect(encloses(rectOf(s, named(s, "MapArea")), rectOf(s, chip)), "over the map").toBe(true);
  const order = [...s.root.children];
  expect(order.indexOf(chip) > order.indexOf(named(s, "MapArea")) && order.indexOf(chip) > order.indexOf(named(s, "Backdrop")), "drawn over the map and its backdrop").toBe(true);
  s.tick(2.0);
  expect(shown(chip), "still up after two seconds").toBe(true);
  s.tick(NOTICE_S);
  expect(shown(chip), "gone after a few").toBe(false);
});

test("the card counts people inside", async () => {
  const { s } = await screen();
  s.projection = { rooms: [{ id: "room:reading", occupants: [{ id: "a" }, { id: "b" }], waiting: [] }] };
  s.open("facility:library");
  expect(s.cardSummary.includes("2 people inside"), "count shown").toBe(true);
});

test("base size is twice the fit and capped", () => {
  expect(MapScreen.sizePxFor(new Vec2(1920, 1080)).x <= 4096, "capped").toBe(true);
  expect(MapScreen.sizePxFor(new Vec2(800, 600)).x >= 1200, "twice a small window").toBe(true);
});

test("narrow layout keeps labels apart", async () => {
  const { s } = await screen(new Vec2(800, 900));
  s.open();
  const base = rectOf(s, named(s, "Base"));
  const pins = [...s.pins.values()].filter((p) => shown(p.el)).map((p) => rectOf(s, p.el));
  const rects: Rect2[] = [];
  for (const [id, c] of s.labels) {
    if (!shown(c)) {
      continue;
    }
    const r = rectOf(s, c);
    rects.push(r);
    expect(encloses(base.grow(0.5), r), `${id} inside the base`).toBe(true);
    for (const p of pins) {
      expect(r.intersects(p), `${id} clear of a pin`).toBe(false);
    }
  }
  expect(rects.length >= 4, "labels shown").toBe(true);
  for (let i = 0; i < rects.length; i++) {
    for (let j = i + 1; j < rects.length; j++) {
      expect(rects[i].intersects(rects[j]), "labels apart").toBe(false);
    }
  }
});

// ---- Beyond the brief's seven ----

test("the base size keeps its aspect and its cap", () => {
  expect(MapScreen.sizePxFor(new Vec2(1000, 500)), "twice").toEqual(new Vec2(2000, 1000));
  expect(MapScreen.sizePxFor(new Vec2(3000, 1500)), "long side capped, aspect kept").toEqual(new Vec2(4096, 2048));
  expect(MapScreen.sizePxFor(new Vec2(1000, 3000)), "tall too").toEqual(new Vec2(1365, 4096));
});

test("the map is narrow below 900 and the card goes to the bottom", async () => {
  const wide = await screen();
  wide.s.open("facility:library");
  expect(wide.s.cardShown(), "card shown when selected").toBe(true);
  expect(rectOf(wide.s, wide.s.card).x > 1920 / 2.0, "at the right").toBe(true);
  const tall = await screen(new Vec2(800, 900));
  tall.s.open("facility:library");
  const card = rectOf(tall.s, tall.s.card);
  expect(tall.s.narrow, "narrow").toBe(true);
  expect(card.y > 900 / 2.0, "at the bottom").toBe(true);
  expect(encloses(new Rect2(0, 0, 800, 900), card), "inside the window").toBe(true);
  expect(rectOf(tall.s, named(tall.s, "MapArea")).intersects(card), "clear of the map").toBe(false);
});

test("the card is hidden without a selection and names its rooms", async () => {
  const { s } = await screen();
  s.open();
  expect(s.cardShown(), "hidden").toBe(false);
  s.select("facility:guild-hall");
  expect(s.cardShown(), "shown").toBe(true);
  expect(s.cardSummary.includes("Rooms: Workshop, Commons"), "rooms joined: " + s.cardSummary).toBe(true);
  expect(s.cardSummary.includes("Workshop"), "category word").toBe(true);
  expect(s.cardSummary.includes("0 people inside"), "nobody inside").toBe(true);
});

test("pins are pin px at zoom one and sit on their place", async () => {
  const { s } = await screen();
  s.open();
  const pin = node(s, "Pin_", "facility:library") as HTMLElement;
  const r = rectOf(s, pin);
  expect([r.w, r.h], "40 px").toEqual([PIN_PX, PIN_PX]);
  const base = rectOf(s, named(s, "Base"));
  const at = s.model.toMap(centre(s, "facility:library"), base.size);
  expect(r.center().distanceTo(base.position.add(at)) < 1.0, "on the library").toBe(true);
});

test("the legend filters pins and labels", async () => {
  const { s } = await screen();
  s.open();
  expect(
    s.legendButtons.map((b) => b.name),
    "four entries",
  ).toEqual(["workshop", "library", "transit", "park"]);
  const library = s.legendButtons[1];
  library.click();
  expect(s.model.filter, "filtered").toBe("library");
  expect(shown(node(s, "Pin_", "facility:park")), "park pin hidden").toBe(false);
  expect(shown(node(s, "Label_", "facility:park")), "park label hidden").toBe(false);
  expect(shown(node(s, "Pin_", "facility:library")), "library pin shown").toBe(true);
  library.click();
  expect(s.model.filter, "again clears").toBe("");
  expect(shown(node(s, "Pin_", "facility:park")), "park back").toBe(true);
});

test("keys select go filter zoom switch and close", async () => {
  const { s, main } = await screen();
  s.you = centre(s, "facility:tram-stop");
  s.open();
  const goes: string[] = [];
  s.go.connect((id) => goes.push(id));
  send(main, key(KEY.UP));
  send(main, key(KEY.LEFT));
  expect(s.model.selected, "arrows").toBe("facility:guild-hall");
  send(main, key(KEY.ENTER));
  expect(goes, "Enter goes").toEqual(["facility:guild-hall"]);
  send(main, key(51));
  expect(s.model.filter, "3 filters transit").toBe("transit");
  send(main, key(51));
  expect(s.model.filter, "again clears").toBe("");
  for (let i = 0; i < 6; i++) {
    send(main, key(61));
  }
  expect(s.zoom, "zoom clamped at 2").toBe(2.0);
  for (let i = 0; i < 6; i++) {
    send(main, key(45));
  }
  expect(s.zoom, "and at 1").toBe(1.0);
  send(main, key(KEY.TAB));
  expect(s.tab, "Tab to the list").toBe("list");
  send(main, key(KEY.DOWN));
  const shownPlaces = s.model.visiblePlaces();
  const at = shownPlaces.findIndex((p) => p.id === "facility:guild-hall");
  // The list runs a place's displays under it: the next row below the
  // Guild hall is its first display, or the next place.
  const rows = s.model.listRows();
  expect(s.model.selected, "down a row").toBe(rows[rows.findIndex((r) => r.id === "facility:guild-hall") + 1].id);
  expect(at >= 0, "the Guild hall listed").toBe(true);
  send(main, key(KEY.TAB));
  expect(s.tab, "and back").toBe("map");
  send(main, key(77));
  expect(main.stack.top(), "M closes").toBe(main.hud);
});

// Typing goes to the search field (the page's own text field: the keys a
// field keeps never reach the client's input, so its `input` event is
// what a player's typing gives).
test("typing on the list searches", async () => {
  const { s, main } = await screen();
  s.open();
  send(main, key(KEY.TAB));
  expect(document.activeElement, "the search field has the focus").toBe(s.search);
  s.search.value = "lib";
  s.search.dispatchEvent(new Event("input"));
  expect(s.model.query, "typed").toBe("lib");
  const placeRows = [...s.rowEls.entries()].filter(([id]) => !s.model.things.has(id));
  expect(placeRows.length, "one row").toBe(1);
  send(main, key(KEY.DOWN));
  expect(s.model.selected, "down selects it").toBe("facility:library");
  const goes: string[] = [];
  s.go.connect((id) => goes.push(id));
  send(main, key(KEY.ENTER));
  expect(goes, "Enter goes from the list").toEqual(["facility:library"]);
});

test("a controller does it all", async () => {
  const { s, main } = await screen();
  s.you = centre(s, "facility:tram-stop");
  s.open();
  const goes: string[] = [];
  s.go.connect((id) => goes.push(id));
  send(main, pad(JOY.UP));
  send(main, pad(JOY.LEFT));
  expect(s.model.selected, "d-pad").toBe("facility:guild-hall");
  send(main, pad(JOY.A));
  expect(goes, "A goes").toEqual(["facility:guild-hall"]);
  send(main, pad(JOY.X));
  expect(s.model.filter, "X cycles").toBe("workshop");
  send(main, pad(JOY.X));
  expect(s.model.filter, "and on").toBe("library");
  for (let i = 0; i < 3; i++) {
    send(main, pad(JOY.X));
  }
  expect(s.model.filter, "round to all").toBe("");
  send(main, axis(AXIS.TRIGGER_RIGHT, 1.0));
  s.tick(5.0);
  send(main, axis(AXIS.TRIGGER_RIGHT, 0.0));
  expect(s.zoom, "RT zooms in, to 2").toBe(2.0);
  send(main, axis(AXIS.LEFT_X, 1.0));
  s.tick(10.0);
  send(main, axis(AXIS.LEFT_X, 0.0));
  const base = rectOf(s, named(s, "Base"));
  expect(s.pan.x < 0.0, "the stick pans east").toBe(true);
  expect(Math.abs(s.pan.x) <= ((base.w / 2.0) * (s.zoom - 1.0)) / s.zoom + 0.01, "clamped to the base").toBe(true);
  send(main, axis(AXIS.TRIGGER_LEFT, 1.0));
  s.tick(5.0);
  send(main, axis(AXIS.TRIGGER_LEFT, 0.0));
  expect(s.zoom, "LT zooms out, to 1").toBe(1.0);
  expect(s.pan.isZero(), "no pan at fit").toBe(true);
  send(main, pad(JOY.Y));
  expect(s.tab, "Y to the list").toBe("list");
  send(main, pad(JOY.DOWN));
  send(main, pad(JOY.Y));
  expect(s.tab, "and back").toBe("map");
  send(main, pad(JOY.B));
  expect(main.stack.top(), "B closes").toBe(main.hud);
});

test("the wheel zooms and a drag pans", async () => {
  const { s } = await screen();
  s.open();
  const area = named(s, "MapArea");
  const base = (): Rect2 => rectOf(s, named(s, "Base"));
  for (let i = 0; i < 20; i++) {
    area.dispatchEvent(new WheelEvent("wheel", { deltaY: -100, deltaMode: 0, clientX: 400, clientY: 300, cancelable: true }));
  }
  expect(s.zoom, "wheel in, clamped").toBe(2.0);
  area.dispatchEvent(new PointerEvent("pointerdown", { button: 0, pointerId: 1, clientX: 400, clientY: 300 }));
  area.dispatchEvent(new PointerEvent("pointermove", { button: 0, pointerId: 1, clientX: 5400, clientY: 300 }));
  area.dispatchEvent(new PointerEvent("pointerup", { button: 0, pointerId: 1, clientX: 5400, clientY: 300 }));
  expect(s.pan.x > 0.0, "dragged east").toBe(true);
  expect(s.pan.x <= ((base().w / 2.0) * (s.zoom - 1.0)) / s.zoom + 0.01, "clamped").toBe(true);
});

test("the overlay covers the view and 3d stops while open", async () => {
  let { s, main } = await screen();
  main.disable3d = false;
  s.open();
  const backdrop = named(s, "Backdrop");
  expect(shown(backdrop) && backdrop.classList.contains("map-backdrop"), "the whole screen, opaque (map-backdrop: inset 0)").toBe(true);
  expect(backdrop.style.backgroundColor !== "" && (s.themeMap as MapTheme).letterbox.a === 1.0, "in the letterbox colour").toBe(true);
  expect(main.disable3d, "no 3D drawn under the map").toBe(true);
  main.stack.back();
  expect(main.disable3d, "restored on close").toBe(false);
  // A view that had 3D off keeps it off.
  ({ s, main } = await screen());
  main.disable3d = true;
  s.open();
  main.stack.back();
  expect(main.disable3d, "restored exactly").toBe(true);
});

test("the base arrives from the pack", async () => {
  const { s } = await screen();
  s.open();
  await nextFrame(50);
  expect(s.basePicture !== null, "a picture").toBe(true);
  expect(new Vec2(s.basePicture?.width ?? 0, s.basePicture?.height ?? 0), "of the size asked").toEqual(s.baseAsked);
  expect(s.baseAsked, "twice the fit").toEqual(MapScreen.sizePxFor(rectOf(s, named(s, "Base")).size.div(s.zoom)));
});

/** A host whose pack never answers: it counts the pictures asked for. */
class SilentHost extends StyleHost {
  asked = 0;
  override requestMap(_extentM: Rect2, _sizePx: Vec2): void {
    this.asked += 1;
  }
}

test("an unanswered base is asked again once", async () => {
  const { s, main } = await screen();
  const silent = new SilentHost();
  silent.packDir = main.host.packDir;
  s.host = silent;
  s.open();
  expect(silent.asked, "asked").toBe(1);
  s.tick(1.0);
  expect(silent.asked, "waits").toBe(1);
  s.tick(1.5);
  expect(silent.asked, "asked again after 2 s").toBe(2);
  s.tick(10.0);
  expect(silent.asked, "but only once").toBe(2);
  expect(s.basePicture, "the letterbox shows meanwhile").toBe(null);
  silent.packDir = "elsewhere";
  s.applyTheme(s.ui as UiTheme);
  expect(silent.asked, "a style change asks again").toBe(3);
});

test("a style change rereads the map theme", async () => {
  const { s } = await screen();
  s.open();
  const style = (s.host?.pack as NonNullable<StyleHost["pack"]>).style;
  const was = style.map;
  style.map = { letterbox: "#101820", pin: "square", scale_bar: true };
  s.applyTheme(s.ui as UiTheme);
  expect(s.themeMap?.pin, "re-read").toBe("square");
  expect((s.themeMap as MapTheme).letterbox.css(), "letterbox").toBe(MapTheme.fromStyle({ map: { letterbox: "#101820" } }).letterbox.css());
  expect(named(s, "Backdrop").style.backgroundColor !== "", "the backdrop painted").toBe(true);
  expect(shown(named(s, "ScaleBar")), "the style asks for a scale bar").toBe(true);
  style.map = was;
});

test("you are here follows and turns", async () => {
  const { s } = await screen();
  s.you = centre(s, "facility:park");
  s.youFacing = new Vec2(1, 0);
  s.open();
  s.tick(0.0);
  const marker = named(s, "You");
  const base = rectOf(s, named(s, "Base"));
  const at = rectOf(s, named(s, "MapArea")).position.add(s.topLeft()).add(s.model.toMap(s.you, base.size));
  expect(shown(marker), "shown").toBe(true);
  const shownAt = s.youShown as NonNullable<MapScreen["youShown"]>;
  expect(rectOf(s, named(s, "MapArea")).position.add(shownAt.position).add(new Vec2(20, 20)).distanceTo(at) < 1.0, "at you, turning about its middle").toBe(true);
  expect(Math.abs(shownAt.rotation - Math.PI / 2.0) < 1e-6, "facing east").toBe(true);
  s.tick(0.5);
  expect((s.youShown?.scale ?? 0) > 1.0 && (s.youShown?.scale ?? 2) <= 1.15, "pulses").toBe(true);
  s.you = null;
  s.tick(0.0);
  expect(shown(marker), "no one to show").toBe(false);
});

test("the compass and no scale bar by default", async () => {
  const { s } = await screen();
  s.open();
  const compass = rectOf(s, named(s, "Compass"));
  const base = rectOf(s, named(s, "Base"));
  expect(shown(named(s, "Compass")), "compass").toBe(true);
  expect(compass.center().x > base.center().x, "on the right").toBe(true);
  expect(compass.center().y < base.center().y, "at the top").toBe(true);
  expect(shown(named(s, "ScaleBar")), "no scale bar").toBe(false);
});

test("map theme defaults and overrides", () => {
  const d = MapTheme.fromStyle({});
  expect([d.minutes, d.letterbox.css(), d.pin, d.scaleBar, d.glow, d.exposure], "defaults").toEqual([720, MapTheme.fromStyle({ map: { letterbox: "#F4F1EA" } }).letterbox.css(), "badge", false, false, 1.0]);
  expect([d.plateFill.css(), d.plateInk.css(), d.plateCase, d.plateRadius], "plate").toEqual(["rgb(255 255 255 / 1)", "rgb(43 43 51 / 1)", "upper", 4]);
  const n = MapTheme.fromStyle({ map: { minutes: 1260, pin: "drop", plate: { fill: "#0E1A2E" }, glow: true } });
  expect([n.minutes, n.pin, n.plateFill.css(), n.plateInk.css(), n.glow], "merged").toEqual([1260, "drop", "rgb(14 26 46 / 1)", "rgb(43 43 51 / 1)", true]);
  expect(MapTheme.fromStyle({ map: { pin: "star" } }).pin, "an unknown pin is a badge").toBe("badge");
  expect(d.plateText("Tree square"), "upper").toBe("TREE SQUARE");
  expect(MapTheme.fromStyle({ map: { plate: { case: "title" } } }).plateText("tree square"), "title").toBe("Tree Square");
});

test("a selected row keeps its category colour", async () => {
  const { s } = await screen();
  s.open();
  s.setTab("list");
  s.select("facility:library");
  for (const id of ["facility:library", "facility:park"]) {
    const row = node(s, "Row_", id) as HTMLElement;
    const mark = row.querySelector(".map-icon") as HTMLElement;
    const category = (s.model.place(id) as { category: string }).category;
    expect(mark !== null && mark.style.getPropertyValue("--icon") !== "", id + ": an icon").toBe(true);
    expect(mark.style.backgroundColor, id + ": in its category's colour").toBe(COLOURS[category].css());
    // On its plate of the panel colour, whatever the row's (map_screen.css:
    // .map-row-plate is var(--ui-panel) in every state).
    expect(mark.parentElement?.classList.contains("map-row-plate"), id + ": on its plate").toBe(true);
  }
  expect((node(s, "Row_", "facility:library") as HTMLElement).classList.contains("pressed"), "the library's row is marked").toBe(true);
  expect(((node(s, "Row_", "facility:library") as HTMLElement).querySelector(".map-icon") as HTMLElement).style.backgroundColor, "its icon is still the library's colour").toBe(COLOURS.library.css());
});

test("a rebound zoom key zooms the map", async () => {
  const { s, main } = await screen();
  const z = { type: "key" as const, keycode: 90 };
  const x = { type: "key" as const, keycode: 88 };
  InputMap.actionAddEvent("zoom_in", z);
  InputMap.actionAddEvent("zoom_out", x);
  s.open();
  s.setZoom(1.0);
  send(main, key(90));
  expect(s.zoom, "a rebound zoom-in key zooms in").toBe(1.0 + ZOOM_STEP);
  send(main, key(88));
  expect(s.zoom, "and the zoom-out key out").toBe(1.0);
});

// ---- The styles' own map blocks, and what the captures showed ----

const STYLES = ["anime_cel", "solarpunk", "neon_noir", "pixel_art", "lowpoly_tropical", "voxel"];

test("every style has its map block", () => {
  const want: Record<string, [number, string, string, string, string, string, boolean, boolean]> = {
    anime_cel: [720, "#F4F6FA", "badge", "#FFFFFF", "#1E2A44", "title", false, false],
    solarpunk: [720, "#EFE8D6", "drop", "#FFFFFF", "#123C3A", "upper", false, false],
    neon_noir: [1260, "#0B1220", "drop", "#0E1A2E", "#E6F1FF", "upper", true, true],
    pixel_art: [720, "#141B33", "square", "#141B33", "#E8ECFF", "upper", false, false],
    lowpoly_tropical: [720, "#F6EBD2", "badge", "#FFF8EA", "#2E2A24", "upper", false, false],
    voxel: [720, "#DDE8F2", "badge", "#FFFFFF", "#1F2433", "upper", false, false],
  };
  const hex = (c: string): string => MapTheme.fromStyle({ map: { letterbox: c } }).letterbox.css();
  for (const style of STYLES) {
    const json = styleJson(style);
    expect("map" in json, style + " has a map block").toBe(true);
    const t = MapTheme.fromStyle(json);
    const w = want[style];
    expect([t.minutes, t.letterbox.css(), t.pin, t.plateFill.css(), t.plateInk.css(), t.plateCase, t.scaleBar, t.glow], style).toEqual([w[0], hex(w[1]), w[2], hex(w[3]), hex(w[4]), w[5], w[6], w[7]]);
    // Neon's lit night is drawn brighter than its world.
    expect(t.exposure, style + ": exposure").toBe(style === "neon_noir" ? 2.2 : 1.0);
  }
});

test("every style s plates are readable", () => {
  for (const style of STYLES) {
    const t = MapTheme.fromStyle(styleJson(style));
    const ratio = UiTheme.contrast(t.plateInk, t.plateFill);
    expect(ratio >= 4.5, `${style}: plate ink on plate fill ${ratio.toFixed(2)}:1, at least 4.5:1`).toBe(true);
  }
});

// A drop pin marks its place with its point, and the labels keep clear of
// the pin above it.
test("a drop pin s point is on its place", async () => {
  const { s } = await screen();
  const style = (s.host?.pack as NonNullable<StyleHost["pack"]>).style;
  const was = style.map;
  style.map = { pin: "drop" };
  s.applyTheme(s.ui as UiTheme);
  s.open();
  const base = rectOf(s, named(s, "Base"));
  const pins: Rect2[] = [];
  for (const id of ["facility:library", "facility:park", "facility:guild-hall", "facility:tram-stop"]) {
    const r = rectOf(s, node(s, "Pin_", id) as HTMLElement);
    const at = base.position.add(s.model.toMap(centre(s, id), base.size));
    const tip = new Vec2(r.x + r.w / 2.0, r.y + r.h);
    expect(tip.distanceTo(at) < 1.0, `${id}: the tip on the place`).toBe(true);
    pins.push(r);
  }
  for (const [id, c] of s.labels) {
    if (shown(c)) {
      for (const r of pins) {
        expect(rectOf(s, c).intersects(r), `${id} clear of a pin`).toBe(false);
      }
    }
  }
  style.map = was;
});

test("a pixel skin shows its base unsmoothed", async () => {
  const { s, main } = await screen();
  s.open();
  main.stack.setTheme(UiTheme.fromStyle(styleJson("pixel_art")));
  expect(named(s, "Base").dataset.pixel, "pixel art: nearest").toBe("true");
  main.stack.setTheme(UiTheme.fromStyle(styleJson("anime_cel")));
  expect(named(s, "Base").dataset.pixel, "anime: smoothed").toBe("false");
});

// ---- The final review's fixes ----

// A projection lands every tick while the map is open: one between the
// press and the release of a click on a row must not take the row away.
test("a click on a row survives a projection", async () => {
  const { s } = await screen();
  s.open();
  s.setTab("list");
  const row = node(s, "Row_", "facility:library") as HTMLElement;
  row.dispatchEvent(new MouseEvent("mousedown", { button: 0, cancelable: true }));
  s.projection = { rooms: [{ id: "room:reading", occupants: [{ id: "a" }, { id: "b" }], waiting: [] }] };
  row.click();
  expect(s.model.selected, "the click selected the library").toBe("facility:library");
  expect(node(s, "Row_", "facility:library"), "the same row").toBe(row);
  expect(s.rowTextOf("facility:library").includes("2 inside"), "its count followed the projection").toBe(true);
  expect(s.cardSummary.includes("2 people inside"), "and the card's").toBe(true);
});

test("a projection on the map tab rebuilds no rows", async () => {
  const { s } = await screen();
  s.open();
  s.setTab("list");
  s.setTab("map");
  const row = node(s, "Row_", "facility:park");
  s.projection = { rooms: [] };
  expect(row !== null && node(s, "Row_", "facility:park") === row, "the rows kept").toBe(true);
});

test("a search on the list leaves the map whole", async () => {
  const { s } = await screen();
  s.open();
  s.setTab("list");
  s.setQuery("lib");
  expect([...s.rowEls.keys()].filter((id) => !s.model.things.has(id)).length, "the list searched").toBe(1);
  s.setTab("map");
  for (const id of ["facility:park", "facility:guild-hall", "facility:tram-stop"]) {
    expect(shown(node(s, "Pin_", id)), id + ": pin shown").toBe(true);
    expect(shown(node(s, "Label_", id)), id + ": label shown").toBe(true);
  }
  s.select("facility:park");
  expect(s.model.selected, "selectable").toBe("facility:park");
  const goes: string[] = [];
  s.go.connect((id) => goes.push(id));
  s.pressGo();
  expect(goes, "and Go goes").toEqual(["facility:park"]);
});

test("a filter lays the labels out again for the places shown", async () => {
  const { s, main } = await screen(new Vec2(800, 900));
  main.stack.setTheme(UiTheme.fromStyle(styleJson("pixel_art")));
  const style = (s.host?.pack as NonNullable<StyleHost["pack"]>).style;
  const was = style.map;
  style.map = styleJson("pixel_art").map;
  s.applyTheme(s.ui as UiTheme);
  s.open();
  s.setZoom(1.0);
  s.toggleFilter("transit");
  expect(shown(node(s, "Label_", "facility:tram-stop")), "the tram stop is named").toBe(true);
  style.map = was;
});

test("a spectator s first arrow starts from the view", async () => {
  let { s } = await screen();
  vi.spyOn(s.host?.pack as NonNullable<StyleHost["pack"]>, "cameraGroundPos").mockReturnValue(null);
  s.open();
  expect(s.model.origin.equals(s.model.extent.center()), "no view point: the middle").toBe(true);
  ({ s } = await screen());
  const park = centre(s, "facility:park");
  vi.spyOn(s.host?.pack as NonNullable<StyleHost["pack"]>, "cameraGroundPos").mockReturnValue(park.mul(100.0));
  s.open();
  expect(s.model.origin.distanceTo(park) < 1e-9, "the view's ground point, in metres").toBe(true);
});

test("the map opens framed on its places", async () => {
  for (const size of [new Vec2(1920, 1080), new Vec2(800, 900)]) {
    const { s } = await screen(size);
    s.open();
    const view = rectOf(s, named(s, "MapArea")).grow(0.5);
    expect(s.zoom > 1.0, `${size.x}: opened zoomed in (${s.zoom.toFixed(2)})`).toBe(true);
    const base = rectOf(s, named(s, "Base"));
    const compass = rectOf(s, named(s, "Compass"));
    let covered = new Rect2();
    for (const p of s.model.places) {
      const r = new Rect2(base.x + s.model.toMap(p.footprint.position, base.size).x, base.y + s.model.toMap(p.footprint.position, base.size).y, (p.footprint.w * base.w) / s.model.extent.w, (p.footprint.h * base.w) / s.model.extent.w);
      expect(encloses(view, r), `${size.x}: ${p.id} inside the view`).toBe(true);
      covered = covered.w === 0 && covered.h === 0 ? r : covered.merge(r);
      const label = node(s, "Label_", p.id) as HTMLElement;
      if (shown(label)) {
        expect(encloses(view, rectOf(s, label)), `${size.x}: ${p.id}'s label inside the view`).toBe(true);
        expect(rectOf(s, label).intersects(compass), `${size.x}: ${p.id}'s label clear of the compass`).toBe(false);
        covered = covered.merge(rectOf(s, label));
      }
      const pin = node(s, "Pin_", p.id);
      if (pin !== null) {
        expect(encloses(view, rectOf(s, pin)), `${size.x}: ${p.id}'s pin inside the view`).toBe(true);
      }
    }
    const fill = Math.max(covered.w / view.w, covered.h / view.h);
    expect(fill > 0.5 || Math.abs(s.zoom - ZOOM_MAX) < 1e-6, `${size.x}: the places fill most of the view (${fill.toFixed(2)})`).toBe(true);
    s.setZoom(1.0);
    expect(encloses(view, rectOf(s, named(s, "Base"))), `${size.x}: at 1x the whole district shows`).toBe(true);
  }
  // With a place asked for, the same zoom, moved toward it as far as keeps
  // every place in view.
  const framed = await screen();
  framed.s.open();
  const zoom = framed.s.zoom;
  let base = rectOf(framed.s, named(framed.s, "Base"));
  const middle = rectOf(framed.s, named(framed.s, "MapArea")).center();
  const library = centre(framed.s, "facility:library");
  const was = base.position.add(framed.s.model.toMap(library, base.size)).distanceTo(middle);
  const { s } = await screen();
  s.open("facility:library");
  base = rectOf(s, named(s, "Base"));
  const view = rectOf(s, named(s, "MapArea")).grow(0.5);
  const now = base.position.add(s.model.toMap(library, base.size)).distanceTo(middle);
  expect(s.zoom, "the same zoom").toBe(zoom);
  expect(now < was, `the library nearer the middle: ${now.toFixed(1)} px from it, ${was.toFixed(1)} unselected`).toBe(true);
  for (const p of s.model.places) {
    const label = node(s, "Label_", p.id) as HTMLElement;
    expect(!shown(label) || encloses(view, rectOf(s, label)), p.id + ": every place still in view").toBe(true);
  }
});

// ---- The tram (tram spec section 5) ----

test("the tram route is drawn in the transit colour under the pins", async () => {
  const { s, main } = await screen();
  s.open();
  expect(s.model.routes.length, "one route, the boulevard").toBe(1);
  const route = s.model.routes[0];
  expect(route.id, "the line").toBe("line:boulevard");
  const line: Dict = CityGeometry.lineOf(main.manifest, "line:boulevard");
  expect(route.points.length, "its centreline's points").toBe(line.points.length);
  const layer = named(s, "Route");
  expect(layer !== null, "a route layer").toBe(true);
  const strokes = [...layer.querySelectorAll("polyline")].map((p) => p.getAttribute("stroke"));
  expect(strokes.includes(COLOURS.transit.css()), "in the Transit colour").toBe(true);
  const order = [...named(s, "MapArea").children];
  const at = (n: string): number => order.indexOf(named(s, n));
  expect(at("Route") > at("Base") && at("Route") < at("Pins") && at("Route") < at("Labels"), "over the picture, under the pins and labels").toBe(true);
  const base = rectOf(s, named(s, "Base"));
  expect(rectOf(s, layer).position.equals(base.position), "laid over the picture").toBe(true);
  expect(rectOf(s, layer).size.equals(base.size), "the picture's size").toBe(true);
  const drawn = s.routeLines[0];
  for (let i = 0; i < drawn.length; i++) {
    const want = s.model.toMap(CityGeometry.ptM(line.points[i]), base.size);
    expect(drawn[i].distanceTo(want) < 0.01, `point ${i} where the line runs`).toBe(true);
  }
  s.setZoom(2.0);
  expect(rectOf(s, layer).size.equals(rectOf(s, named(s, "Base")).size), "zoomed with the picture").toBe(true);
});

test("both tram stops are transit places with pins", async () => {
  const { s } = await screen();
  s.open();
  for (const id of ["facility:tram-stop", "facility:avenue-stop"]) {
    expect(s.model.place(id)?.category, id + " is a Transit place").toBe("transit");
    expect(node(s, "Pin_", id) !== null, id + " has a pin").toBe(true);
  }
});

test("a stops card shows the next tram each way and no other card does", async () => {
  const { s } = await screen();
  s.projection = { tick: 3, rooms: [], vehicles: [{ id: "vehicle:boulevard:east:1", line: "line:boulevard", direction: "east", along: 725, status: "running", doors_open: false }] };
  s.open("facility:tram-stop");
  const trams = named(s, "Trams");
  expect(trams !== null && shown(trams), "the next-tram line shows").toBe(true);
  expect(/^East in \d+ s · West in \d+ s$/.test(trams.textContent ?? ""), "each way: " + trams.textContent).toBe(true);
  expect(trams.textContent, "from the timetable and the trams seen").toBe(s.model.trams.cardLine("line:boulevard", "stop:square"));
  expect(trams.textContent?.startsWith("East in 3 s"), "the tram on its way, 2100 cm off: " + trams.textContent).toBe(true);
  expect(s.cardSummary.includes(trams.textContent ?? "?"), "in the card's summary").toBe(true);
  const height = rectOf(s, s.card).h;
  s.select("facility:avenue-stop");
  expect(shown(trams) && trams.textContent === s.model.trams.cardLine("line:boulevard", "stop:avenue"), "the Avenue's too: " + trams.textContent).toBe(true);
  s.select("facility:library");
  expect(shown(trams), "not on a library").toBe(false);
  expect(s.cardSummary.includes("East in"), "nor in its summary").toBe(false);
  expect(rectOf(s, s.card).h, "the card keeps its size").toBe(height);
  s.select("facility:tram-stop");
  s.projection = { tick: 4, rooms: [], vehicles: [{ id: "vehicle:boulevard:east:1", line: "line:boulevard", direction: "east", along: 1425, status: "running", doors_open: false }] };
  expect(trams.textContent?.startsWith("East in 2 s"), "a tick later: " + trams.textContent).toBe(true);
});

// The icons' address: the build copies them to map/ beside the page
// (tools/pack_files.ts), the dev server serves the same folder there, and
// the map asks for each as a whole address read against the page, so a
// CSS url() through a custom property (the masks), which a browser reads
// against the style sheet's folder (assets/), still finds it at any path.
test("the map asks for its icons where the build puts them", async () => {
  const { MAP_ICONS, ROOTS, siteFiles } = await import("../tools/pack_files.ts");
  const copied = new Set(siteFiles().map(([at]) => at));
  for (const name of ["workshop", "library", "transit", "park", "you"]) {
    const url = MapScreen.icon(name);
    expect(/^[a-z]+:/.test(url), `${name}: a whole address, not one a style sheet reads against its own folder (${url})`).toBe(true);
    const path = new URL(url).pathname;
    expect(path.endsWith(`/map/${name}.svg`), `${name}: under map/ beside the page (${path})`).toBe(true);
    expect(copied.has(`map/${name}.svg`), `${name}: the build copies it there`).toBe(true);
    expect(MAP_ICONS.includes(`${name}.svg`), `${name}: the dev server serves it there too`).toBe(true);
  }
  expect("map" in ROOTS, "the dev server's map/ folder").toBe(true);
});
