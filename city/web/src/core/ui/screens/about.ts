// Follows city/godot/core/ui/screens/about.gd.
//
// The About screen, opened from the title and the game menu: the version,
// the licence (Agentnagar is free software under the GNU AGPL v3, so every
// player is offered its source: GNU AGPL section 13), a link to the
// source, and two long texts in one scrolling view, the third-party
// notices and the licence itself, switched by Q and E (LB and RB) or their
// tabs.
//
// Up and down move from the link to the text and on to Back, wrapping. On
// the text, up and down scroll it a line, and leave it only at its top or
// its end; left and right, and Page Up and Page Down, scroll it a page.
// The texts are read from the site's copies (`licenses/`, as a package
// stages them): the build copies the repository's LICENSE there, and the
// web build's own notices (city/web/THIRD-PARTY-NOTICES.txt, which
// city/scripts/third_party_notices.py --web writes: Three.js, the crates
// in the world's module, the fonts); the dev server serves the same. With
// neither, the view says where the full ones are and, for the notices,
// shows the licence of the library that draws the city (Three.js), which
// this client carries as Godot carries its engine's.
//
// The version is the build's (vite.config.ts takes it as the Godot
// packages do: CITY_VERSION, else `git describe`); the dev server and the
// tests are a development build.

import { KEY, JOY, isActionPressed, isEcho, isPressed } from "../../input_router";
import type { InputEvent } from "../../input_router";
import * as CityPaths from "../../paths";
import { Screen, button, grabFocus, h, uid } from "../screen";
import type { UiTheme } from "../ui_theme";

/** The source repository: AGPL section 13 asks that everyone who uses the program is offered its source. */
export const REPOSITORY = "https://github.com/SuperJackfruitLabs/agentnagar";
export const FREE_SOFTWARE = "Agentnagar is free software under the GNU AGPL v3.";
export const COPYRIGHT = "Copyright © 2026 Super Jackfruit Labs (OPC) Private Limited and contributors.";
export const WARRANTY = "It comes with no warranty. You may share and change it under the licence's terms, shown below. Its source:";
/** The two texts the view shows, in tab order. */
export const VIEWS = ["Third-party notices", "Licence"];
/** The staged name of each view's text. */
export const VIEW_FILES = ["THIRD-PARTY-NOTICES.txt", "LICENSE.txt"];
/** What a view shows when its file is found nowhere. */
export const LICENCE_MISSING = "The GNU Affero General Public License, version 3, is in the LICENSE file beside the game and in its source, and at https://www.gnu.org/licenses/agpl-3.0.html.";
export const NOTICES_MISSING = "The full third-party notices ship beside the game in THIRD-PARTY-NOTICES.txt and are in its source. The engine's own notices follow.\n\n";
/** The panel's width, and the least room the text view keeps. */
export const WIDTH = 880.0;
export const TEXT_MIN_HEIGHT = 64.0;
/** The text's size, before the text-size setting. */
export const TEXT_SIZE = 16;

/** The version this build was made as (set by vite.config.ts's build), or "" for a development build. */
const BUILD_VERSION: string = (import.meta.env?.VITE_CITY_VERSION as string | undefined) ?? "";

/** Three.js's licence, as its package carries it: the engine of this client. */
const THREE_LICENSE = `The MIT License

Copyright © 2010-2026 three.js authors

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in
all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
THE SOFTWARE.
`;

/** Where the site carries each licence text. */
export function licencePaths(staged: string): string[] {
  return [`${CityPaths.base()}licenses/${staged}`];
}

/**
 * A plain text file's text, or "" when it is not there: a server that
 * answers every address with its page (a development server does) has no
 * such file.
 */
async function readText(url: string): Promise<string> {
  try {
    const r = await fetch(url);
    const type = r.headers.get("content-type") ?? "";
    return r.ok && type.startsWith("text/plain") ? await r.text() : "";
  } catch {
    return "";
  }
}

export class AboutScreen extends Screen {
  panel!: HTMLElement;
  title!: HTMLElement;
  versionLabel!: HTMLElement;
  licenceLabel!: HTMLElement;
  copyrightLabel!: HTMLElement;
  warrantyLabel!: HTMLElement;
  /** The repository's address, as text. */
  urlLabel!: HTMLElement;
  /** Opens the repository in a new tab. */
  sourceButton!: HTMLButtonElement;
  tabs!: HTMLElement;
  tabButtons: HTMLButtonElement[] = [];
  /** The current view's text, scrolled by the keys and the d-pad. */
  text!: HTMLElement;
  hint!: HTMLElement;
  backButton!: HTMLButtonElement;
  /** The view shown, 0 the notices and 1 the licence. */
  currentView = 0;

  /** Where each view's text is read from, in order; tests point them at files of their own. */
  viewPaths: string[][] = [licencePaths(VIEW_FILES[0]), licencePaths(VIEW_FILES[1])];
  /** Reads a file's text, or "" when there is none; tests give their own. */
  reader: (url: string) => Promise<string> = readText;
  /** Opens a URL; tests record it instead. */
  opener: (url: string) => void = (url) => {
    window.open(url, "_blank", "noopener");
  };
  /** The texts once read, per view. */
  private readonly texts = new Map<number, string>();
  /** Settles once the view shown has its text. */
  loaded: Promise<void> = Promise.resolve();

  override build(): void {
    this.root.classList.add("about-screen");
    const row = h("div", "about-row");
    this.root.appendChild(row);
    this.panel = h("div", "panel about-panel");
    this.panel.dataset.name = "Panel";
    row.appendChild(this.panel);

    this.title = this.label("h1", "Title", "About Agentnagar");
    this.title.classList.add("centred");
    this.dialog(this.title);
    this.versionLabel = this.label("p", "Version", AboutScreen.versionText());
    this.versionLabel.classList.add("centred", "muted");
    this.licenceLabel = this.label("p", "Licence", FREE_SOFTWARE);
    this.copyrightLabel = this.label("p", "Copyright", COPYRIGHT);
    this.warrantyLabel = this.label("p", "Warranty", WARRANTY);
    this.urlLabel = this.label("p", "Repository", AboutScreen.sourceUrl());
    this.urlLabel.classList.add("about-url");

    this.sourceButton = button("Open the source");
    this.sourceButton.addEventListener("click", () => this.openSource());
    this.panel.appendChild(this.sourceButton);

    this.tabs = h("div", "tabs");
    this.tabs.setAttribute("role", "tablist");
    this.tabs.dataset.name = "Views";
    const textId = uid("about-text");
    VIEWS.forEach((v, i) => {
      const t = button(v);
      t.className = "tab";
      t.setAttribute("role", "tab");
      t.setAttribute("aria-controls", textId);
      t.tabIndex = -1;
      t.addEventListener("click", () => this.showView(i));
      this.tabs.appendChild(t);
      this.tabButtons.push(t);
    });
    this.panel.appendChild(this.tabs);

    this.text = h("div", "about-text");
    this.text.id = textId;
    this.text.dataset.name = "Text";
    this.text.tabIndex = 0;
    this.text.setAttribute("role", "tabpanel");
    this.panel.appendChild(this.text);
    this.onGuiInput(this.text, (e) => this.onTextInput(e));

    this.hint = this.label("p", "Hint", "↑ ↓ scroll · ← → a page · Q · E or LB · RB: notices or licence");
    this.hint.classList.add("centred", "muted");

    this.backButton = button("Back");
    this.backButton.addEventListener("click", () => this.close());
    this.panel.appendChild(this.backButton);

    this.linkColumn([this.sourceButton, this.text, this.backButton]);
    this.showView(0);
  }

  private label(tag: "h1" | "p", name: string, value: string): HTMLElement {
    const l = h(tag, "", value);
    l.dataset.name = name;
    this.panel.appendChild(l);
    return l;
  }

  /** "Version 0.0.4", from the build; "Development build" otherwise. */
  static versionText(version: string = BUILD_VERSION): string {
    return version !== "" ? "Version " + version : "Development build";
  }

  /** Opens this build's source in a new tab. */
  openSource(): void {
    this.opener(AboutScreen.sourceUrl());
  }

  /**
   * Where this build's source is: the tag for a released version ("v0.0.4"
   * or "0.0.4"), the commit for a version `git describe` wrote from a clean
   * checkout ("v0.0.3-77-g24a43a1" or "24a43a1"), and the repository itself
   * otherwise.
   */
  static sourceUrl(version: string = BUILD_VERSION): string {
    const release = /^v?(\d+\.\d+\.\d+)$/.exec(version);
    if (release !== null) {
      return REPOSITORY + "/tree/v" + release[1];
    }
    const commit = /^(?:.*-g)?([0-9a-f]{7,40})$/.exec(version);
    if (commit !== null) {
      return REPOSITORY + "/tree/" + commit[1];
    }
    return REPOSITORY;
  }

  // ---- The texts ----

  /** Shows view `index` (0 the notices, 1 the licence) from its top. */
  showView(index: number): void {
    this.currentView = index;
    this.tabButtons.forEach((t, i) => {
      t.setAttribute("aria-selected", String(i === index));
      t.classList.toggle("selected", i === index);
    });
    this.text.setAttribute("aria-label", VIEWS[index]);
    const have = this.texts.get(index);
    if (have !== undefined) {
      this.text.textContent = have;
      this.text.scrollTop = 0;
      this.loaded = Promise.resolve();
      return;
    }
    this.text.textContent = "";
    this.loaded = this.viewText(index).then((t) => {
      if (this.currentView === index) {
        this.text.textContent = t;
        this.text.scrollTop = 0;
      }
    });
  }

  /** Steps to the other view, wrapping round. */
  viewStep(direction: number): void {
    this.showView((((this.currentView + direction) % VIEWS.length) + VIEWS.length) % VIEWS.length);
  }

  /** View `index`'s text, read once: the first of its files found, or what stands in for it. */
  async viewText(index: number): Promise<string> {
    const have = this.texts.get(index);
    if (have !== undefined) {
      return have;
    }
    let found = "";
    for (const path of this.viewPaths[index] ?? []) {
      found = await this.reader(path);
      if (found !== "") {
        break;
      }
    }
    if (found === "") {
      found = index === 0 ? AboutScreen.engineNotices(NOTICES_MISSING) : LICENCE_MISSING;
    }
    this.texts.set(index, found);
    return found;
  }

  /** The engine's licence, after `lead`: here, Three.js's. */
  static engineNotices(lead = ""): string {
    return lead + "Three.js\n\n" + THREE_LICENSE;
  }

  // ---- Input ----

  /** Whether the text is scrolled to its top. */
  atTop(): boolean {
    return this.text.scrollTop <= 0.5;
  }

  /** Whether the text is scrolled to its end. */
  atEnd(): boolean {
    return this.text.scrollTop >= this.text.scrollHeight - this.text.clientHeight - 0.5;
  }

  /** Scrolls the text by `pages` of its own height. */
  scrollPages(pages: number): void {
    this.scrollBy(pages * this.text.clientHeight * 0.9);
  }

  /** Scrolls the text by `lines` of its face's height. */
  scrollLines(lines: number): void {
    const style = typeof getComputedStyle === "function" ? getComputedStyle(this.text) : null;
    const line = style !== null ? parseFloat(style.lineHeight) || parseFloat(style.fontSize) * 1.25 || 20 : 20;
    this.scrollBy(lines * line);
  }

  scrollBy(pixels: number): void {
    const most = Math.max(0, this.text.scrollHeight - this.text.clientHeight);
    this.text.scrollTop = Math.min(Math.max(this.text.scrollTop + pixels, 0), most);
  }

  /**
   * On the text, up and down scroll it a line, except that up at its top
   * and down at its end move on as they do elsewhere; left and right, and
   * Page Up and Page Down, scroll a page.
   */
  private onTextInput(event: InputEvent): boolean {
    if (isActionPressed(event, "ui_up", true)) {
      if (this.atTop()) {
        grabFocus(this.sourceButton);
      } else {
        this.scrollLines(-1.0);
      }
    } else if (isActionPressed(event, "ui_down", true)) {
      if (this.atEnd()) {
        grabFocus(this.backButton);
      } else {
        this.scrollLines(1.0);
      }
    } else if (isActionPressed(event, "ui_left", true) || isActionPressed(event, "ui_page_up", true)) {
      this.scrollPages(-1.0);
    } else if (isActionPressed(event, "ui_right", true) || isActionPressed(event, "ui_page_down", true)) {
      this.scrollPages(1.0);
    } else {
      return false;
    }
    return true;
  }

  /** Q and E, or LB and RB, switch views while this screen is on top. */
  override unhandledInput(event: InputEvent): boolean {
    if ((this.stack !== null && this.stack.top() !== this) || !isPressed(event) || isEcho(event)) {
      return false;
    }
    let direction = 0;
    if (event.type === "key") {
      const code = event.physical !== 0 ? event.physical : event.keycode;
      direction = code === KEY.Q ? -1 : code === KEY.E ? 1 : 0;
    } else if (event.type === "joy_button") {
      direction = event.button === JOY.LB ? -1 : event.button === JOY.RB ? 1 : 0;
    }
    if (direction !== 0) {
      this.viewStep(direction);
      return true;
    }
    return false;
  }

  /** Closes the screen from its own Back button. */
  private close(): void {
    if (this.stack !== null && this.stack.top() === this) {
      this.stack.remove(this);
    }
  }

  override restyle(): void {
    const ui = this.ui as UiTheme;
    this.panel.style.width = this.narrow ? `${Math.min(WIDTH, Math.max(this.width - 32.0, 0.0))}px` : `${WIDTH}px`;
    this.title.textContent = ui.case("About Agentnagar");
    this.title.style.fontSize = `${ui.displaySize(28)}px`;
    for (const b of [this.sourceButton, this.backButton]) {
      b.textContent = ui.case(b.name);
    }
    // Legal text reads best in a plain face: a pixel skin's face would make
    // thousands of lines hard going, so it takes the system's own.
    const pixel = ui.spec.pixel_font === true;
    this.text.classList.toggle("plain-face", pixel);
    this.text.style.fontSize = `${pixel ? Math.round(TEXT_SIZE * ui.textScale) : ui.fontSize(TEXT_SIZE)}px`;
  }
}
