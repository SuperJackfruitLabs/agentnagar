// Follows city/godot/core/ui/screens/game_menu.gd.
//
// The game menu, opened over play by Esc or Start. The world keeps running
// behind it (in a shared city one visitor cannot stop time), dimmed by the
// skin's scrim colour. A header says who you are; below it are the
// actions, in a centred panel, which steps aside while a screen opened from
// it is on top (a see-through skin would show it through that screen).
// Back closes it, as Resume does.

import { Screen, Signal, button, h } from "../screen";
import type { UiTheme } from "../ui_theme";

/** The panel's width, in pixels. */
export const WIDTH = 420.0;
/** The buttons, top to bottom. Each is named with its text before the skin's case is applied. */
export const ACTIONS = ["Resume", "Map", "Visual style", "Settings", "About", "Quit to title", "Quit"];

export class GameMenu extends Screen {
  readonly resume = new Signal();
  readonly open_map = new Signal();
  readonly open_style = new Signal();
  readonly open_settings = new Signal();
  /** About: the version, the licence, the source and the notices. */
  readonly open_about = new Signal();
  readonly quit_to_title = new Signal();
  readonly quit_game = new Signal();

  /** Whether the map can be opened; its button is hidden when it cannot. */
  mapAvailable = true;
  /** Whether the settings screen exists yet; its button is hidden until it does. */
  settingsAvailable = false;
  /** Whether the title screen exists yet; "Quit to title" is hidden until it does. */
  titleAvailable = false;

  /** Who you are: "Visitor · walking", or "Watching" without a player. Set by main after the menu is pushed. */
  header!: HTMLElement;
  /** The centred panel that holds the header and the buttons. */
  panel!: HTMLElement;
  scrim!: HTMLElement;
  buttons: HTMLButtonElement[] = [];
  private readonly onStack = (top: Screen | null): void => {
    this.panel.hidden = top !== this;
  };

  override build(): void {
    this.root.classList.add("game-menu");
    this.scrim = h("div", "scrim");
    this.scrim.dataset.name = "Scrim";
    this.root.appendChild(this.scrim);

    const centre = h("div", "centre");
    this.root.appendChild(centre);
    this.panel = h("div", "panel menu-panel");
    this.panel.style.minWidth = `${WIDTH}px`;
    centre.appendChild(this.panel);

    this.header = h("h2", "menu-header");
    this.header.dataset.name = "Header";
    this.panel.appendChild(this.header);
    this.dialog(this.header);

    const signals = [this.resume, this.open_map, this.open_style, this.open_settings, this.open_about, this.quit_to_title, this.quit_game];
    ACTIONS.forEach((action, i) => {
      const b = button(action);
      b.addEventListener("click", () => signals[i].emit());
      this.panel.appendChild(b);
      this.buttons.push(b);
    });
    this.stack?.changed.connect(this.onStack);
    this.showAvailable();
  }

  override freed(): void {
    this.stack?.changed.disconnect(this.onStack);
  }

  /** Hides the actions whose screens are not available, and Quit, which a page cannot do. */
  showAvailable(): void {
    if (this.buttons.length === 0) {
      return;
    }
    this.actionButton("Map").hidden = !this.mapAvailable;
    this.actionButton("Settings").hidden = !this.settingsAvailable;
    this.actionButton("Quit to title").hidden = !this.titleAvailable;
    this.actionButton("Quit").hidden = true;
    this.linkColumn(this.buttons.filter((b) => !b.hidden));
  }

  /** The button for one of `ACTIONS`, by its name. */
  actionButton(action: string): HTMLButtonElement {
    return this.buttons[ACTIONS.indexOf(action)];
  }

  override restyle(): void {
    const ui = this.ui as UiTheme;
    this.header.style.fontSize = `${ui.displaySize(24)}px`;
    for (const b of this.buttons) {
      b.textContent = ui.case(b.name);
    }
  }
}
