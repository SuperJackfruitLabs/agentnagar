// Follows city/godot/core/ui/screens/style_picker.gd.
//
// The style picker, opened from the game menu: a grid of cards, one per
// visual style, each with its preview image and its name, three to a row
// (two, smaller, in the narrow layout). Choosing a card emits `chosen` and
// leaves the picker open; main switches the style live, the stack reskins
// every screen, and focus stays on the chosen card. It draws no scrim of
// its own: it opens over the game menu, whose scrim already dims the
// world. The styles are whatever packs the build registers (StyleHost),
// never a list of its own. A card is a toggle button: the style shown now
// is the pressed one.

import { Screen, Signal, button, h } from "../screen";
import type { UiTheme } from "../ui_theme";

export const COLUMNS = 3;
/** Previews are made at 480 x 270 and shown at two thirds of that. */
export const PREVIEW_SIZE = { x: 320, y: 180 };
/** In the narrow layout the cards stack two to a row, their previews at half size. */
export const NARROW_COLUMNS = 2;
export const NARROW_PREVIEW_SIZE = { x: 240, y: 135 };
/** Space between a card's edge and what it shows. */
export const CARD_PADDING = 8;
/** How far outside a card its focus ring sits; less than half the grid's 16 px gaps. */
export const FOCUS_GAP = 6;

export class StylePicker extends Screen {
  /** Fired when a card is chosen, with that style's directory. */
  readonly chosen = new Signal<[string]>();
  /** `[{dir, name}]`, in the styles' `order`. Set before the picker is pushed. */
  styles: { dir: string; name: string }[] = [];
  /** Where each style's preview is served, by its directory (the styles folder). */
  stylesUrl = "styles";
  grid!: HTMLElement;
  cards: HTMLButtonElement[] = [];
  title!: HTMLElement;
  backButton!: HTMLButtonElement;
  /** The columns the grid has now. */
  columns = COLUMNS;
  private currentDir = "";

  /** The directory of the style shown now; its card is marked, and focused when the picker opens. */
  get current(): string {
    return this.currentDir;
  }

  set current(value: string) {
    this.currentDir = value;
    this.markCurrent();
  }

  override build(): void {
    this.root.classList.add("style-picker");
    const centre = h("div", "centre");
    this.root.appendChild(centre);
    const panel = h("div", "panel picker-panel");
    centre.appendChild(panel);

    this.title = h("h1", "centred", "Visual style");
    this.title.dataset.name = "Title";
    panel.appendChild(this.title);
    this.dialog(this.title);

    this.grid = h("div", "picker-grid");
    this.grid.setAttribute("role", "group");
    this.grid.setAttribute("aria-labelledby", this.title.id);
    panel.appendChild(this.grid);
    for (const style of this.styles) {
      const card = this.card(style);
      this.grid.appendChild(card);
      this.cards.push(card);
    }

    this.backButton = button("Back");
    this.backButton.addEventListener("click", () => this.close());
    panel.appendChild(this.backButton);

    this.linkFocus();
    this.markCurrent();
    for (const card of this.cards) {
      if (card.getAttribute("aria-pressed") === "true") {
        this.lastFocus = card;
      }
    }
  }

  /** A card: the style's preview, or its name on the accent colour when the pack has none, and its name below. */
  private card(style: { dir: string; name: string }): HTMLButtonElement {
    const dir = style.dir;
    const card = button(dir.split("/").pop() ?? dir, "");
    card.className = "style-card";
    card.setAttribute("aria-pressed", "false");
    card.addEventListener("click", () => this.choose(card, dir));

    const content = h("span", "card-content");
    content.dataset.name = "Content";
    card.appendChild(content);
    const preview = h("img", "card-preview");
    preview.dataset.name = "Preview";
    preview.alt = "";
    preview.src = `${this.stylesUrl}/${dir}/assets/preview.png`;
    // A pack with no preview shows its name on the accent colour instead.
    preview.addEventListener("error", () => {
      const slot = h("span", "card-slot");
      slot.dataset.name = "NoPreview";
      const nameOnSlot = h("span", "", style.name);
      nameOnSlot.dataset.name = "SlotName";
      nameOnSlot.setAttribute("aria-hidden", "true");
      slot.appendChild(nameOnSlot);
      preview.replaceWith(slot);
      this.fitColumns();
    });
    content.appendChild(preview);

    const caption = h("span", "card-caption", style.name);
    caption.dataset.name = "Caption";
    content.appendChild(caption);
    return card;
  }

  /** Remembers the card, so the reskin that follows puts focus back on it, and asks for its style. */
  private choose(card: HTMLButtonElement, dir: string): void {
    this.lastFocus = card;
    this.chosen.emit(dir);
  }

  /** Closes the picker from its own Back button. */
  private close(): void {
    if (this.stack !== null && this.stack.top() === this) {
      this.stack.pop();
    }
  }

  /** Marks the current style's card, without firing its press: it is filled with the accent colour. */
  private markCurrent(): void {
    this.cards.forEach((card, i) => {
      card.setAttribute("aria-pressed", String(this.styles[i].dir === this.currentDir));
    });
  }

  /**
   * The d-pad reaches every card. Left and right run along the rows and
   * wrap from the end of one row to the start of the next (and from the
   * last card to the first). Up and down move a row, stopping at the top;
   * down from the bottom row, or from a card with nothing under it, goes to
   * the card below it if any, else to Back. Up from Back returns to the
   * first card of the bottom row.
   */
  private linkFocus(): void {
    const n = this.cards.length;
    if (n === 0) {
      return;
    }
    const columns = this.columns;
    const lastRow = Math.floor((n - 1) / columns);
    this.cards.forEach((card, i) => {
      const row = Math.floor(i / columns);
      const left = this.cards[(i - 1 + n) % n];
      const right = this.cards[(i + 1) % n];
      let below: HTMLElement = this.backButton;
      if (i + columns < n) {
        below = this.cards[i + columns];
      } else if (row < lastRow) {
        below = this.cards[n - 1];
      }
      this.link(card, { left, right, previous: left, next: right, top: row > 0 ? this.cards[i - columns] : card, bottom: below });
    });
    const b = this.backButton;
    this.link(b, { top: this.cards[lastRow * columns], bottom: b, left: b, right: b, previous: this.cards[lastRow * columns], next: this.cards[0] });
  }

  override restyle(): void {
    const ui = this.ui as UiTheme;
    this.fitColumns();
    this.title.textContent = ui.case("Visual style");
    this.title.style.fontSize = `${ui.displaySize(28)}px`;
    this.backButton.textContent = ui.case("Back");
    this.markCurrent();
  }

  /** Three columns, or two with smaller previews in the narrow layout; the d-pad's links follow the grid. */
  private fitColumns(): void {
    const columns = this.narrow ? NARROW_COLUMNS : COLUMNS;
    const size = this.narrow ? NARROW_PREVIEW_SIZE : PREVIEW_SIZE;
    for (const card of this.cards) {
      const shownPart = card.querySelector<HTMLElement>("[data-name='Preview'], [data-name='NoPreview']");
      if (shownPart !== null) {
        shownPart.style.width = `${size.x}px`;
        shownPart.style.height = `${size.y}px`;
      }
    }
    this.grid.style.gridTemplateColumns = `repeat(${columns}, auto)`;
    if (this.columns !== columns) {
      this.columns = columns;
      this.linkFocus();
    }
  }
}
