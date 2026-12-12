// Follows city/godot/core/ui/screens/title.gd.
//
// The title screen. The game opens on it: the city runs behind, seen by a
// slowly drifting camera, and a card at the left carries the name and the
// menu. Explore goes into play (asking how to enter on a first launch);
// Map & read opens the map over the title, without joining; Settings;
// About (the version, the licence, the source and the notices); and Quit,
// which a page has no use for and so never shows here (a page cannot
// close itself, as Godot's own web build says). Back does nothing here:
// there is nowhere to go back to. The fixture notice stays at the bottom
// left, as in play.

import { BANNER } from "../play_hud";
import { Screen, Signal, button, h } from "../screen";
import type { UiTheme } from "../ui_theme";

/** The buttons, top to bottom. Each is named with its text before the skin's case is applied. */
export const ACTIONS = ["Explore", "Map & read", "Settings", "About", "Quit"];
/** The name on the card. */
export const NAME = "AGENTNAGAR";
/** How far the card sits from the left edge of the screen. */
export const INSET = 64;
/** The buttons' width. */
export const BUTTON_WIDTH = 300.0;
/** The name's size, and its size in the narrow layout. */
export const NAME_SIZE = 72;
export const NARROW_NAME_SIZE = 48;
/**
 * The fixture notice's size. A pixel face snaps it to its grid, and a
 * 10 px pixel face cannot be read at half size, so a pixel face takes the
 * next whole step up instead.
 */
export const NOTICE_SIZE = 14;

export class TitleScreen extends Screen {
  readonly explore = new Signal();
  readonly map_and_read = new Signal();
  readonly open_settings = new Signal();
  readonly open_about = new Signal();
  readonly quit_game = new Signal();

  /** Whether the map can be opened; "Map & read" is hidden when it cannot. */
  mapAvailable = true;
  /** The name, large, in the style's display face. */
  nameLabel!: HTMLElement;
  panel!: HTMLElement;
  buttons: HTMLButtonElement[] = [];
  /** "Fixture data — not real agent state", small, at the bottom left. */
  fixture!: HTMLElement;
  private fixtureChip!: HTMLElement;
  private readonly onStack = (top: Screen | null): void => this.onStackChanged(top);

  override build(): void {
    this.root.classList.add("title-screen");
    this.panel = h("div", "panel title-card");
    this.panel.dataset.name = "Card";
    this.root.appendChild(this.panel);

    this.nameLabel = h("h1", "title-name", NAME);
    this.panel.appendChild(this.nameLabel);
    this.dialog(this.nameLabel);

    const signals = [this.explore, this.map_and_read, this.open_settings, this.open_about, this.quit_game];
    const list = h("div", "title-actions");
    ACTIONS.forEach((action, i) => {
      const b = button(action);
      b.style.minWidth = `${BUTTON_WIDTH}px`;
      b.addEventListener("click", () => signals[i].emit());
      list.appendChild(b);
      this.buttons.push(b);
    });
    this.panel.appendChild(list);

    // The card steps aside while a screen opened from it (the Join screen,
    // the settings) is over it; the city and the fixture line stay.
    this.stack?.changed.connect(this.onStack);

    this.fixtureChip = h("div", "hud-chip title-fixture");
    this.fixture = h("p", "", BANNER);
    this.fixture.dataset.name = "Fixture";
    this.fixtureChip.appendChild(this.fixture);
    this.root.appendChild(this.fixtureChip);
    this.showAvailable();
  }

  override freed(): void {
    this.stack?.changed.disconnect(this.onStack);
  }

  private onStackChanged(top: Screen | null): void {
    this.panel.hidden = top !== this;
  }

  /** Back does nothing on the title. */
  override onBack(): boolean {
    return true;
  }

  /** Hides Map & read when the map cannot open, and Quit, which a page cannot do. */
  showAvailable(): void {
    if (this.buttons.length === 0) {
      return;
    }
    this.actionButton("Map & read").hidden = !this.mapAvailable;
    this.actionButton("Quit").hidden = true;
    this.linkFocus();
  }

  /** The button for one of `ACTIONS`, by its name. */
  actionButton(action: string): HTMLButtonElement {
    return this.buttons[ACTIONS.indexOf(action)];
  }

  /** Up and down move between the shown buttons, wrapping at either end. */
  private linkFocus(): void {
    this.linkColumn(this.buttons.filter((b) => !b.hidden));
  }

  override restyle(): void {
    const ui = this.ui as UiTheme;
    this.nameLabel.style.fontSize = `${ui.displaySize(this.narrow ? NARROW_NAME_SIZE : NAME_SIZE)}px`;
    for (const b of this.buttons) {
      b.textContent = ui.case(b.name);
    }
    this.fixture.style.fontSize = `${TitleScreen.noticeSize(ui)}px`;
  }

  /** NOTICE_SIZE in `t`'s body face: a pixel face that snaps it below NOTICE_SIZE takes one more step of its grid. */
  static noticeSize(t: UiTheme): number {
    let shown = t.fontSize(NOTICE_SIZE);
    if (t.spec.pixel_font === true && shown < NOTICE_SIZE) {
      shown += Math.trunc(Number(t.spec.pixel_base_body ?? t.spec.pixel_base ?? 10));
    }
    return shown;
  }
}
