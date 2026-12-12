// @vitest-environment happy-dom
// Follows city/godot/tests/test_about.gd.
//
// The About screen (GNU AGPL section 13): reached from the game menu and
// the title, it shows the version, the licence line, the source's address
// with a button that opens it, and the third-party notices and the licence
// in a scrolling view, all driven by keys and the d-pad.
//
// Asked differently here: the version is the build's (`versionText` and
// `sourceUrl` take it as an argument where Godot reads a project setting);
// the texts are read by the screen's `reader`, which a test gives files of
// its own as Godot's test writes them under user://; `loaded` settles once
// the view shown has its text, where Godot waits for its threaded text
// view. A page here has no layout, so the text view is given a height and
// a length (its `clientHeight` and `scrollHeight`) for the scrolling to
// work on. An event pushed into the viewport goes through the stack's
// steps in main.ts's `dispatch` order. The engine whose notices stand in
// for the missing file is Three.js, not Godot.

import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { InputEvent } from "../src/core/input_router";
import { InputMap, JOY, KEY } from "../src/core/input_router";
import { ScreenStack } from "../src/core/ui/screen_stack";
import { AboutScreen, LICENCE_MISSING, NOTICES_MISSING, licencePaths } from "../src/core/ui/screens/about";
import { GameMenu } from "../src/core/ui/screens/game_menu";
import { RebindScreen } from "../src/core/ui/screens/rebind";
import { TitleScreen } from "../src/core/ui/screens/title";
import { MemoryStore } from "../src/core/ui/settings";
import { UiTheme } from "../src/core/ui/ui_theme";
import type { Main } from "../src/main";
import { bootedMainInPage, styleJson } from "./suite";

const REPO = "https://github.com/SuperJackfruitLabs/agentnagar";

// The screen reads its texts from the site; a test's page has no server,
// and a test that wants texts gives its own reader.
beforeEach(() => {
  vi.stubGlobal("fetch", async () => new Response("", { status: 404 }));
});

afterEach(() => {
  InputMap.reset();
  RebindScreen.forgetDefaults();
  vi.unstubAllGlobals();
  (document.activeElement as HTMLElement | null)?.blur?.();
  document.body.replaceChildren();
});

function booted(args: string[] = ["--crowd=0", "--style=voxel"]): Promise<Main> {
  return bootedMainInPage(args);
}

function key(code: number): InputEvent {
  return { type: "key", keycode: code, physical: code, pressed: true, echo: false, shift: false };
}

function esc(): InputEvent {
  return key(KEY.ESCAPE);
}

function pad(button: number): InputEvent {
  return { type: "joy_button", device: 0, button, pressed: true };
}

/** A window-sized stack in the page (1280 wide: the full layout). */
function stage(): ScreenStack {
  const stack = new ScreenStack(document.body);
  stack.setTheme(UiTheme.fromStyle({}));
  stack.resized(1280);
  return stack;
}

/** An event pushed into the page: the stack's steps, in main.ts's `dispatch` order. */
function push(stack: ScreenStack, e: InputEvent): void {
  if (!stack.input(e) && !stack.guiInput(e)) {
    stack.unhandledInput(e);
  }
}

/** An About screen reading `notices` and `licence` from files of its own. */
function aboutWith(notices: string, licence: string): AboutScreen {
  const files = new Map([
    ["files/notices.txt", notices],
    ["files/licence.txt", licence],
  ]);
  const about = new AboutScreen();
  about.viewPaths = [["files/none.txt", "files/notices.txt"], ["files/licence.txt"]];
  about.reader = async (url) => files.get(url) ?? "";
  return about;
}

/** A screen whose texts are found nowhere. */
function bare(): AboutScreen {
  const about = new AboutScreen();
  about.reader = async () => "";
  return about;
}

/**
 * Gives the text view the height and the length a laid-out page would:
 * `height` pixels shown, of 20 px lines, `lines` of them (happy-dom lays
 * nothing out).
 */
function laidOut(about: AboutScreen, height = 300): void {
  const text = about.text;
  Object.defineProperty(text, "clientHeight", { configurable: true, get: () => height });
  Object.defineProperty(text, "scrollHeight", {
    configurable: true,
    get: () => Math.max(height, (text.textContent ?? "").split("\n").length * 20),
  });
  text.style.lineHeight = "20px";
}

test("the game menu opens about", async () => {
  const main = await booted();
  main.router.handle(esc());
  const menu = main.stack.top() as GameMenu;
  const b = menu.actionButton("About");
  expect(!b.hidden, "About is on the menu").toBe(true);
  b.click();
  expect(main.stack.top() instanceof AboutScreen, "About opens").toBe(true);
  expect(menu.panel.hidden, "the menu steps aside under it").toBe(true);
  main.stack.back();
  expect(main.stack.top(), "Back returns to the menu").toBe(menu);
  expect(!menu.panel.hidden, "shown again").toBe(true);
});

test("the title opens about", async () => {
  const main = await bootedMainInPage(["--crowd=0", "--title"], { store: new MemoryStore() });
  const title = main.stack.top() as TitleScreen;
  expect(!title.actionButton("About").hidden, "About is on the title").toBe(true);
  title.actionButton("About").click();
  expect(main.stack.top() instanceof AboutScreen, "About opens over the title").toBe(true);
  main.stack.back();
  expect(main.stack.top(), "Back returns to the title").toBe(title);
});

test("it shows the version the licence and the source", () => {
  const stack = stage();
  const about = bare();
  stack.push(about);
  expect(about.licenceLabel.textContent, "the licence line").toBe("Agentnagar is free software under the GNU AGPL v3.");
  expect((about.copyrightLabel.textContent ?? "").includes("Super Jackfruit Labs (OPC) Private Limited"), "the copyright holder").toBe(true);
  expect((about.warrantyLabel.textContent ?? "").includes("no warranty"), "no warranty").toBe(true);
  expect(about.urlLabel.textContent, "the source's address, as text").toBe(AboutScreen.sourceUrl());
  expect((about.urlLabel.textContent ?? "").startsWith(REPO), "the repository").toBe(true);
  expect(about.versionLabel.textContent, "the version").toBe(AboutScreen.versionText());
});

// Godot sets application/config/version; the page's version is the build's
// (VITE_CITY_VERSION), which `versionText` takes as its argument.
test("the version comes from the project setting", () => {
  expect(AboutScreen.versionText("9.9.9"), "a package's version").toBe("Version 9.9.9");
  expect(AboutScreen.versionText(""), "none set").toBe("Development build");
});

test("the link points at the source of this version", () => {
  expect(AboutScreen.sourceUrl("v0.0.4"), "a release: its tag").toBe(REPO + "/tree/v0.0.4");
  expect(AboutScreen.sourceUrl("0.0.4"), "a release without the v: its tag").toBe(REPO + "/tree/v0.0.4");
  expect(AboutScreen.sourceUrl("v0.0.3-77-g24a43a1"), "git describe: its commit").toBe(REPO + "/tree/24a43a1");
  expect(AboutScreen.sourceUrl("24a43a1"), "a bare commit").toBe(REPO + "/tree/24a43a1");
  expect(AboutScreen.sourceUrl("v0.0.3-77-g24a43a1-dirty"), "uncommitted changes: the repository").toBe(REPO);
  expect(AboutScreen.sourceUrl(""), "a development build: the repository").toBe(REPO);
  expect(AboutScreen.sourceUrl("v1.2.3"), "the project's version").toBe(REPO + "/tree/v1.2.3");
});

test("the source button opens the repository", () => {
  const stack = stage();
  const about = bare();
  const opened: string[] = [];
  about.opener = (url) => opened.push(url);
  stack.push(about);
  expect(document.activeElement, "the link has the focus first").toBe(about.sourceButton);
  about.sourceButton.click();
  expect(opened, "it opens this build's source").toEqual([AboutScreen.sourceUrl()]);
});

test("the texts come from their files", async () => {
  const stack = stage();
  const about = aboutWith("NOTICES: Godot Engine, godot-rust, the fonts", "GNU AFFERO GENERAL PUBLIC LICENSE");
  stack.push(about);
  await about.loaded;
  expect(about.currentView, "the notices first").toBe(0);
  expect((about.text.textContent ?? "").startsWith("NOTICES:"), "from the first file found").toBe(true);
  about.viewStep(1);
  await about.loaded;
  expect(about.currentView, "then the licence").toBe(1);
  expect(about.text.textContent, "from its file").toBe("GNU AFFERO GENERAL PUBLIC LICENSE");
  about.viewStep(1);
  expect(about.currentView, "wrapping round").toBe(0);
});

// Godot shows its engine's licence and its components' (FreeType among
// them); this client's engine is Three.js, whose licence is one text with
// no components of its own: that part is not asked.
test("without the files it shows the engines notices", async () => {
  const stack = stage();
  const about = bare();
  about.viewPaths = [["files/none.txt"], ["files/none.txt"]];
  stack.push(about);
  await about.loaded;
  const text = about.text.textContent ?? "";
  expect(text.startsWith(NOTICES_MISSING), "says where the full notices are").toBe(true);
  expect(text.includes("Three.js") && text.includes(AboutScreen.engineNotices()), "the engine's licence").toBe(true);
  about.viewStep(1);
  await about.loaded;
  expect(about.text.textContent, "the licence's place").toBe(LICENCE_MISSING);
});

// A page reads the copies the site carries beside it (`licenses/`, as a
// package stages them). Not ported: the repository's own copies, which
// Godot falls back to from a checkout; a page reads only what its site
// serves.
test("the texts are looked for in the package then the repository", () => {
  const notices = licencePaths("THIRD-PARTY-NOTICES.txt");
  expect(notices[0], "the package's copy first").toBe("/licenses/THIRD-PARTY-NOTICES.txt");
  expect(notices.length, "the site's copy only").toBe(1);
  expect(licencePaths("LICENSE.txt")[0], "the licence beside it").toBe("/licenses/LICENSE.txt");
});

test("back and its button close it", () => {
  const stack = stage();
  const below = bare();
  stack.push(below);
  const about = bare();
  stack.push(about);
  push(stack, esc());
  expect(stack.top(), "Esc closes it").toBe(below);
  below.backButton.click();
  expect(stack.top(), "and so does its Back button").toBe(null);
});

test("the d pad reaches the link the text and back and scrolls the text", async () => {
  const stack = stage();
  let long = "";
  for (let i = 0; i < 400; i++) {
    long += `Line ${i} of the notices\n`;
  }
  const about = aboutWith(long, "licence");
  stack.push(about);
  await about.loaded;
  laidOut(about);
  const text = about.text;
  expect(document.activeElement, "the link first").toBe(about.sourceButton);
  push(stack, pad(JOY.DOWN));
  expect(document.activeElement, "down to the text").toBe(text);
  expect(about.atTop(), "at its top").toBe(true);
  push(stack, pad(JOY.DOWN));
  expect(document.activeElement, "down again stays on the text").toBe(text);
  expect(!about.atTop(), "and scrolls it").toBe(true);
  const line = text.scrollTop;
  push(stack, pad(JOY.RIGHT));
  expect(text.scrollTop > line + text.clientHeight * 0.5, "right scrolls a page").toBe(true);
  push(stack, key(KEY.PAGEDOWN));
  const paged = text.scrollTop;
  expect(paged > line + text.clientHeight, "Page Down too").toBe(true);
  push(stack, pad(JOY.LEFT));
  expect(text.scrollTop < paged, "left scrolls back").toBe(true);
  // Down runs to the end and then on to Back.
  for (let i = 0; i < 2000; i++) {
    if (document.activeElement !== text) {
      break;
    }
    push(stack, !about.atEnd() ? pad(JOY.RIGHT) : pad(JOY.DOWN));
  }
  expect(document.activeElement, "down at the end reaches Back").toBe(about.backButton);
  push(stack, pad(JOY.DOWN));
  expect(document.activeElement, "and wraps to the link").toBe(about.sourceButton);
  push(stack, pad(JOY.UP));
  expect(document.activeElement, "up wraps to Back").toBe(about.backButton);
});

test("up at the top of the text returns to the link", async () => {
  const stack = stage();
  const about = aboutWith("short", "licence");
  stack.push(about);
  await about.loaded;
  laidOut(about);
  about.text.focus();
  push(stack, pad(JOY.UP));
  expect(document.activeElement, "up at the top").toBe(about.sourceButton);
});

test("q e and the shoulders switch the view", async () => {
  const stack = stage();
  const about = aboutWith("notices", "licence");
  stack.push(about);
  await about.loaded;
  push(stack, key(KEY.E));
  await about.loaded;
  expect(about.text.textContent, "E: the licence").toBe("licence");
  push(stack, key(KEY.Q));
  await about.loaded;
  expect(about.text.textContent, "Q: the notices").toBe("notices");
  push(stack, pad(JOY.RB));
  expect(about.currentView, "RB").toBe(1);
  push(stack, pad(JOY.LB));
  expect(about.currentView, "LB").toBe(0);
});

// The text's colour is the skin's ink by ui.css (`.about-text` takes
// `--ui-ink`), which a page here does not compute: the port asks that the
// skin carries its ink, that the ink reads on the panel, and which face
// the text takes (a pixel skin's legal text takes the system's own face,
// the `plain-face` class, where Godot takes its fallback font).
test("the text is legible in every skin", () => {
  for (const style of ["anime_cel", "pixel_art", "neon_noir"]) {
    const stack = stage();
    stack.setTheme(UiTheme.fromStyle(styleJson(style)));
    const about = aboutWith("notices", "licence");
    stack.push(about);
    const ui = stack.ui as UiTheme;
    const ink = ui.colour("ink");
    expect(stack.root.style.getPropertyValue("--ui-ink"), style + ": the skin's ink").toBe(ink.css());
    expect(UiTheme.contrast(ink, ui.colour("panel")) >= 4.5, style + ": readable on the panel").toBe(true);
    expect(about.text.classList.contains("plain-face"), style + ": the face").toBe(style === "pixel_art");
    document.body.replaceChildren();
  }
});
