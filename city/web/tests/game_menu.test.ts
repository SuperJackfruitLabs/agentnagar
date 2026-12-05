// @vitest-environment happy-dom
// Follows city/godot/tests/test_game_menu.gd.
//
// Godot boots main.gd on its fake pack; here main.ts boots in the test's
// page on the voxel pack (`bootedMainInPage`). Godot's `find_children` of
// the menu's buttons is the menu's `buttons`, `visible` is an element's
// `hidden`, the focus owner is the document's active element, and an event
// pushed into the viewport goes through main.ts's `dispatch` (or, for a
// stack with no main, the stack's own steps in the same order). A page
// cannot close itself, so the menu's Quit is never shown, as in Godot's
// web build; the map is W5's, so the menu's Map stays hidden for now. The
// skin's colours and the panel's place are ui.css's, which a page here
// does not compute: the port asks what the screen sets and the skin
// carries. What needs a 2D pack drawn is noted where it would stand.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { Vec2 } from "../src/core/gd";
import type { InputEvent } from "../src/core/input_router";
import { InputMap, JOY, KEY } from "../src/core/input_router";
import type { OrbitRig } from "../src/core/orbit_rig";
import { ScreenStack } from "../src/core/ui/screen_stack";
import { GameMenu } from "../src/core/ui/screens/game_menu";
import { RebindScreen } from "../src/core/ui/screens/rebind";
import { SettingsScreen } from "../src/core/ui/screens/settings_screen";
import { StylePicker } from "../src/core/ui/screens/style_picker";
import { UiTheme } from "../src/core/ui/ui_theme";
import type { Main } from "../src/main";
import { Pack3D } from "../src/styles/pack_3d";
import { STYLES, bootedMainInPage } from "./suite";

// A style switch fetches the style's faces; a test's page has no server
// to fetch them from, and the skin falls back to its default faces.
beforeEach(() => {
  vi.stubGlobal("fetch", async () => new Response("", { status: 404 }));
});

afterEach(() => {
  InputMap.reset();
  RebindScreen.forgetDefaults();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  (document.activeElement as HTMLElement | null)?.blur?.();
  document.body.replaceChildren();
});

/** Godot's fake_pack is the voxel pack here; other styles are registered beside it to list. */
function booted(args: string[] = ["--crowd=0", "--style=voxel"], extraStyles: string[] = []): Promise<Main> {
  return bootedMainInPage(args, { extraStyles });
}

function key(code: number, pressed = true): InputEvent {
  return { type: "key", keycode: code, physical: code, pressed, echo: false, shift: false };
}

function esc(pressed = true): InputEvent {
  return key(KEY.ESCAPE, pressed);
}

/** A d-pad press, as a controller sends it. */
function pad(button: number, pressed = true): InputEvent {
  return { type: "joy_button", device: 0, button, pressed };
}

/** Presses `e` and lets it go again, through the client's own path for input. */
function pressAndRelease(main: Main, e: InputEvent): void {
  main.dispatch({ ...e, pressed: true } as InputEvent);
  main.dispatch({ ...e, pressed: false } as InputEvent);
}

/** An event pushed to a stack with no main: its steps, in dispatch's order. */
function push(stack: ScreenStack, e: InputEvent): void {
  if (!stack.input(e) && !stack.guiInput(e)) {
    stack.unhandledInput(e);
  }
}

/** Lets a style switch (asynchronous in a page) land. */
async function settled(): Promise<void> {
  for (let i = 0; i < 5; i++) {
    await new Promise((done) => setTimeout(done, 0));
  }
}

test("esc opens the menu and back resumes", async () => {
  const main = await booted();
  main.router.handle(esc());
  expect(main.stack.top() instanceof GameMenu, "menu open").toBe(true);
  main.stack.back();
  expect(main.stack.top(), "back to play").toBe(main.hud);
  expect(main.router.worldEnabled, "world input back").toBe(true);
});

test("the menu lists its actions in order", async () => {
  const main = await booted();
  main.router.handle(esc());
  const m = main.stack.top() as GameMenu;
  const names = m.buttons.filter((b) => !b.hidden).map((b) => b.name);
  expect(names.slice(0, 1), "Resume first").toEqual(["Resume"]);
  expect(names.includes("Visual style"), "style picker reachable").toBe(true);
});

test("choosing a style reskins and keeps focus", async () => {
  const main = await booted();
  main.router.handle(esc());
  (main.stack.top() as GameMenu).open_style.emit();
  const picker = main.stack.top() as StylePicker;
  expect(picker instanceof StylePicker, "picker open").toBe(true);
  const before = main.stack.ui;
  picker.chosen.emit(picker.styles[0].dir);
  await settled();
  expect(main.stack.top() === picker, "picker stays open").toBe(true);
  expect(main.stack.ui !== before, "theme rebuilt for the new pack").toBe(true);
});

test("the menu holds every action in order and hides the unbuilt ones", async () => {
  const main = await booted();
  main.router.handle(esc());
  const m = main.stack.top() as GameMenu;
  expect(m.buttons.map((b) => b.name), "all seven, in order").toEqual(["Resume", "Map", "Visual style", "Settings", "About", "Quit to title", "Quit"]);
  // Godot: "the map is there". The map is W5's: hidden until then.
  expect(m.actionButton("Map").hidden, "the map is not in this build").toBe(true);
  expect(!m.actionButton("Settings").hidden, "the settings screen is built").toBe(true);
  expect(!m.actionButton("Quit to title").hidden, "the title screen is built").toBe(true);
  // A page is always "web": Quit is never shown.
  expect(!m.actionButton("Quit").hidden, "Quit only off the web").toBe(false);
  expect(m.actionButton("Visual style").textContent, "text through the skin's case").toBe(main.ui.case("Visual style"));
});

// The scrim is an element of the menu's own that ui.css lays over the
// whole page (`inset: 0`) in the skin's `--ui-scrim`; the port asks that
// the menu has it and the skin carries its colour, and that the panel is
// 420 px wide inside the centring box.
test("the menu dims the world with the scrim and centres its panel", async () => {
  const main = await booted();
  main.router.handle(esc());
  const m = main.stack.top() as GameMenu;
  expect(m.scrim.classList.contains("scrim") && m.scrim.parentElement === m.root, "a scrim over the whole screen").toBe(true);
  expect(main.stack.root.style.getPropertyValue("--ui-scrim"), "the skin's scrim colour").toBe(main.ui.colour("scrim").css());
  expect(m.panel.style.minWidth, "420 px wide").toBe("420px");
  expect(m.panel.parentElement?.classList.contains("centre"), "centred").toBe(true);
});

// The HUD's status is the player's own view, which lands with the first
// projection after joining: the port lets the driver run a frame or two,
// as Godot's boot has by the time its test reads it.
test("the header says who you are", async () => {
  let main = await booted();
  for (let i = 0; i < 4; i++) {
    main.driver.frame(0.05);
    main.process(0.05);
  }
  main.router.handle(esc());
  expect((main.stack.top() as GameMenu).header.textContent, "the player's status").toBe(main.hud.statusText);
  expect(main.hud.statusText.startsWith("Visitor"), "a visitor").toBe(true);
  main = await booted(["--crowd=0", "--style=voxel", "--as=none"]);
  main.router.handle(esc());
  expect((main.stack.top() as GameMenu).header.textContent, "without a player").toBe("Watching");
});

test("resume closes the menu", async () => {
  const main = await booted();
  main.router.handle(esc());
  (main.stack.top() as GameMenu).actionButton("Resume").click();
  expect(main.stack.top(), "back to play").toBe(main.hud);
  expect(main.router.worldEnabled, "world input back").toBe(true);
});

// With the map hidden (W5), down from Resume is Visual style.
test("the menu is driven by the d pad", async () => {
  const main = await booted();
  main.router.handle(esc());
  const m = main.stack.top() as GameMenu;
  expect(document.activeElement, "Resume focused").toBe(m.actionButton("Resume"));
  main.dispatch(pad(JOY.DOWN));
  expect(document.activeElement, "down to the next action shown (the map is not in this build)").toBe(m.actionButton("Visual style"));
  main.dispatch(pad(JOY.UP));
  expect(document.activeElement, "and back up").toBe(m.actionButton("Resume"));
});

// Godot's fixture styles are fake_pack and broken_pack; here the voxel
// pack and two styles registered beside it. The test's page is 1024 wide
// (happy-dom's window): the full layout. A pack with no preview shows its
// name on a slot in its place once the image fails to load; a page here
// loads no image, so the port fails it as the browser would. The slot's
// accent colour is ui.css's (`.card-slot`), not asked here.
test("the picker shows a card per style in three columns", async () => {
  const main = await booted(["--crowd=0", "--style=voxel"], ["pixel_art", "anime_cel"]);
  main.router.handle(esc());
  (main.stack.top() as GameMenu).open_style.emit();
  const picker = main.stack.top() as StylePicker;
  expect(picker.styles.map((s) => s.dir), "every style, in order").toEqual(main.styles);
  expect(picker.styles[0].name, "with its name").toBe("Pixel art");
  expect(picker.current, "shows the current style").toBe(main.host.packDir);
  expect(picker.columns, "three columns").toBe(3);
  const card = picker.grid.querySelector<HTMLButtonElement>("button[name='voxel']");
  expect(card !== null, "a card named after the directory").toBe(true);
  expect(card?.getAttribute("aria-pressed"), "the current style's card is marked").toBe("true");
  card?.querySelector("[data-name='Preview']")?.dispatchEvent(new Event("error"));
  const slot = card?.querySelector<HTMLElement>("[data-name='NoPreview']") ?? null;
  expect(slot !== null && !slot.hidden, "a placeholder in place of the preview").toBe(true);
  expect(slot?.textContent, "the style's name on it").toBe("Voxel");
  expect(document.activeElement, "the current card is focused").toBe(card);
});

/** The width and height of the PNG at `path`, from its header. */
function pngSize(path: string): [number, number] {
  const b = readFileSync(path);
  return [b.readUInt32BE(16), b.readUInt32BE(20)];
}

// The preview is an image the page loads from the style's folder; its
// size is read from the file itself.
test("a card shows its preview at 320 by 180", () => {
  const picker = new StylePicker();
  picker.styles = [{ dir: "anime_cel", name: "Cel-shaded anime" }];
  picker.stylesUrl = "styles";
  const stack = new ScreenStack(document.body);
  stack.setTheme(UiTheme.fromStyle({}));
  stack.resized(1280);
  stack.push(picker);
  const shown = picker.grid.querySelector("button[name='anime_cel']")?.querySelector<HTMLImageElement>("[data-name='Preview']") ?? null;
  expect(shown !== null && shown.getAttribute("src") === "styles/anime_cel/assets/preview.png", "the pack's preview.png").toBe(true);
  expect(pngSize(join(STYLES, "anime_cel", "assets", "preview.png")), "480 x 270").toEqual([480, 270]);
  expect([shown?.style.width, shown?.style.height], "shown at 320 x 180").toEqual(["320px", "180px"]);
});

test("the d pad reaches every card", () => {
  const picker = new StylePicker();
  picker.styles = [];
  for (let i = 0; i < 6; i++) {
    picker.styles.push({ dir: `nowhere/style_${i}`, name: `Style ${i}` });
  }
  const stack = new ScreenStack(document.body);
  stack.setTheme(UiTheme.fromStyle({}));
  stack.resized(1280);
  stack.push(picker);
  const reached = new Set<string>();
  // Right along the rows, wrapping from the end of one to the next.
  for (let i = 0; i < 6; i++) {
    reached.add((document.activeElement as HTMLButtonElement).name);
    push(stack, pad(JOY.RIGHT));
  }
  expect(reached.size, "right alone reaches all six").toBe(6);
  const first = picker.grid.querySelector<HTMLButtonElement>("button[name='style_0']") as HTMLButtonElement;
  first.focus();
  push(stack, pad(JOY.DOWN));
  expect((document.activeElement as HTMLButtonElement).name, "down a row").toBe("style_3");
  push(stack, pad(JOY.UP));
  expect((document.activeElement as HTMLButtonElement).name, "and up again").toBe("style_0");
  push(stack, pad(JOY.LEFT));
  expect((document.activeElement as HTMLButtonElement).name, "left wraps to the last card").toBe("style_5");
});

// Godot puts a probe node under the pack that records the unhandled input
// reaching it. Here the world hears what main.ts's `dispatch` leaves to
// the router (the pack's own keys follow the router's gate): the port asks
// that a screen took the key and the router never heard it.
test("a style switch keeps the picker open focused and in charge of input", async () => {
  const main = await booted();
  main.router.handle(esc());
  (main.stack.top() as GameMenu).open_style.emit();
  const picker = main.stack.top() as StylePicker;
  const card = picker.grid.querySelector<HTMLButtonElement>("button[name='voxel']") as HTMLButtonElement;
  card.focus();
  card.click();
  await settled();
  expect(main.stack.top() === picker, "picker stays open").toBe(true);
  expect(document.activeElement, "focus stays on the chosen card").toBe(card);
  expect(picker.lastFocus, "and is remembered").toBe(card);
  expect(!main.router.worldEnabled, "the world still takes no input").toBe(true);
  expect(main.settings.getValue("interface", "style"), "the choice is saved").toBe("voxel");
  // The new pack's camera must not take keys meant for the menu.
  const heard = vi.spyOn(main.router, "handle");
  expect(main.dispatch(key(79)), "a screen takes O").toBe(true);
  expect(heard, "no key reaches the pack under the picker").not.toHaveBeenCalled();
  main.stack.back();
  expect(main.stack.top() instanceof GameMenu, "Back returns to the menu").toBe(true);
});

test("open menu opens the game menu after boot", async () => {
  const main = await booted(["--crowd=0", "--style=voxel", "--open-menu"]);
  expect(main.stack.top() instanceof GameMenu, "the menu is open").toBe(true);
  expect((main.stack.top() as GameMenu).header.textContent, "with its header").toBe(main.hud.statusText);
});

test("the menu panel steps aside under another screen", async () => {
  // A see-through skin (neon's glass) would show the menu's buttons
  // through the settings panel.
  const main = await booted();
  main.router.handle(esc());
  const m = main.stack.top() as GameMenu;
  m.open_settings.emit();
  expect(m.panel.hidden, "hidden under the settings").toBe(true);
  main.stack.back();
  expect(main.stack.top() === m && !m.panel.hidden, "back on top, shown again").toBe(true);
});

test("the settings panel steps aside under rebinding", async () => {
  // Neon's glass showed the settings' page names through the rebinding
  // screen's panel in the captures.
  const main = await booted();
  main.router.handle(esc());
  (main.stack.top() as GameMenu).open_settings.emit();
  const settings = main.stack.top() as SettingsScreen;
  settings.openRebind();
  expect(main.stack.top() instanceof RebindScreen, "rebinding is open").toBe(true);
  expect(settings.panel !== undefined && settings.panel.hidden, "the settings panel is hidden under it").toBe(true);
  main.stack.back();
  expect(main.stack.top() === settings && !settings.panel.hidden, "back on top, shown again").toBe(true);
});

// ---- The final review's fixes ----

// Godot's focus mode none is a button the focus never rests on
// (`tabIndex` -1); its mouse filter, that a click still presses it, is
// asked last, with a click.
test("resuming gives a hud notice button no focus and the act key to the world", async () => {
  // First person, Esc, Esc, Visual style, pixel art: the "Switch to
  // low-poly" notice is up when the menu closes again.
  const main = await booted();
  let switched = 0;
  main.hud.notify("First-person view is available in the 3D styles.", "Switch to low-poly", () => (switched += 1));
  const button = main.hud.notices[main.hud.notices.length - 1].element.querySelector<HTMLButtonElement>("button[name='Action']") as HTMLButtonElement;
  main.router.handle(esc());
  expect(main.stack.top() instanceof GameMenu, "the menu is open").toBe(true);
  main.stack.back();
  const onHud = (): boolean => document.activeElement instanceof HTMLElement && main.hud.root.contains(document.activeElement);
  expect(onHud(), "nothing on the HUD holds the focus").toBe(false);
  expect(button.tabIndex, "a notice's button never takes it").toBe(-1);
  let acted = 0;
  main.router.interact.connect(() => (acted += 1));
  pressAndRelease(main, key(KEY.SPACE));
  expect(switched, "Space does not press the notice's button").toBe(0);
  expect(acted, "it acts in the world").toBe(1);
  main.hud.focusFirst();
  expect(onHud(), "the HUD never takes the focus").toBe(false);
  button.click();
  expect(switched, "though the mouse still presses it").toBe(1);
});

test("start closes the menu and steps back from a deeper screen", async () => {
  const main = await booted();
  pressAndRelease(main, pad(JOY.START));
  const menu = main.stack.top() as GameMenu;
  expect(menu instanceof GameMenu, "Start opens the menu").toBe(true);
  menu.open_settings.emit();
  expect(main.stack.top() instanceof SettingsScreen, "the settings over it").toBe(true);
  pressAndRelease(main, pad(JOY.START));
  expect(main.stack.top(), "Start steps back one level, as B does").toBe(menu);
  pressAndRelease(main, pad(JOY.START));
  expect(main.stack.top(), "Start on the menu closes it").toBe(main.hud);
  expect(main.router.worldEnabled, "back in play").toBe(true);
  pressAndRelease(main, esc());
  expect(main.stack.top() instanceof GameMenu, "Esc opens it").toBe(true);
  pressAndRelease(main, esc());
  expect(main.stack.top(), "and Esc closes it, once").toBe(main.hud);
});

// Godot runs it for lowpoly_tropical and pixel_art; the voxel pack is this
// build's 3D pack, and no 2D pack is drawn. The page's own listeners
// (main.ts's `listen`) hand the canvas's right button and the mouse's
// moves to the pack, which a test has no canvas for: the port does what
// they do, the press through `dispatch` and then to the pack, a move to
// the pack only while the world takes input.
test("a drag held as a screen opens ends with it", async () => {
  const main = await booted(["--crowd=0", "--style=voxel", "--as=none"]);
  const pack = main.host.pack as Pack3D;
  const rig = pack.rig as OrbitRig;
  main.dispatch({ type: "mouse_button", button: 2, pressed: true, position: new Vec2(32, 32) });
  pack.pointerPress(true);
  expect(rig.dragging, "voxel: the right button drags").toBe(true);
  main.router.handle(esc());
  expect(main.stack.top() instanceof GameMenu, "voxel: the menu opens mid-drag").toBe(true);
  expect(!rig.dragging, "voxel: the drag ends as the menu opens").toBe(true);
  // The release lands on the menu, which keeps it from the world.
  expect(main.dispatch({ type: "mouse_button", button: 2, pressed: false, position: new Vec2(32, 32) }), "voxel: the menu takes the release").toBe(true);
  main.stack.back();
  const before = [rig.yaw, rig.pitch];
  if (main.router.worldEnabled) {
    pack.pointerDrag(new Vec2(40, 0));
  }
  expect([rig.yaw, rig.pitch], "voxel: moving the mouse after the menu turns nothing").toEqual(before);
});
