// Follows city/godot/core/station/app.gd.
//
// One app on the station computer's dock: the city-styled counterpart of
// one of the AgentPod console's tabs (spec section 5.2). The computer makes
// an app when the player opens it from the dock, sets it up with the open
// station and its source, and lets it go when the player goes back to the
// desktop or leaves, calling `closing` first so the app can close its
// streams.
//
// This base draws a placeholder that names the app, for the apps not yet
// built. It also holds what every app shares: answering calls through
// `request`, one line for a failure (`showError`), a question before a
// real operation (`askFirst`), long text placed a slice a frame
// (`placeText`), and the monospace face. The Terminal, Logs and the other
// apps subclass it and draw their own bodies.
//
// An app is an element (`root`, a column, as Godot's VBoxContainer): a
// label is a `.label` element, a button a `<button>`, so `text()` reads
// what Godot's reads. Godot's TextEdit, read-only, is a `TextView` here: a
// `<pre>` a reader can select and a screen reader read.

import type { Dict } from "../gd";
import type { Screen } from "../ui/screen";
import { Signal, button, grabFocus, h, shown } from "../ui/screen";
import type { Settings } from "../ui/settings";
import { Color, UiTheme } from "../ui/ui_theme";
import { StationSource } from "./source";

export const OFFLINE = "Station offline";
export const NO_ACCESS = "You don't have access to this station";
export const SIGNED_OUT = "Your AgentPod sign-in has ended";
export const SIGN_IN_AGAIN = "Sign in again";
export const RETRY = "Retry";
/** What a failure says when its message is empty. */
export const SOMETHING_WENT_WRONG = "Something went wrong";

/**
 * How much of a long text is placed in one frame, in characters: Godot's
 * TextEdit shaped every line it was given, about 6 ms for 16 KiB, so a
 * 1 MiB file placed at once held one frame for a third of a second. A page
 * lays text out too; the slices are kept.
 */
export const TEXT_SLICE = 16 * 1024;
/**
 * The longest line shown whole, in characters. A longer line is cut, and
 * says so: a minified file's single 1 MiB line would hold a frame however
 * it was sliced.
 */
export const LONGEST_LINE = 4000;
export const LINE_CUT = "… (line cut)";

/**
 * The engine's monospace, as the browser names it: the faces Godot's
 * SystemFont asks for, in its order, then the page's own monospace.
 */
export const ENGINE_MONO = '"DejaVu Sans Mono", Menlo, Consolas, "Courier New", ui-monospace, monospace';

/** A callback, or none (Godot's empty `Callable()`). */
export type Action = (() => void) | null;

/** An answer to a call: (ok, body, status). */
export type Answer = (ok: boolean, body: any, status: number) => void;

/** A label: a line of text, as Godot's Label (`name` is its node name, which tests find it by). */
export function label(name: string, text = ""): HTMLElement {
  const l = h("div", "label", text);
  l.dataset.name = name;
  return l;
}

/** A row of controls (Godot's HBoxContainer) `gap` pixels apart. */
export function hbox(name: string, gap = 4): HTMLElement {
  const b = h("div", "hbox");
  b.dataset.name = name;
  b.style.gap = `${gap}px`;
  return b;
}

/** A column of controls (Godot's VBoxContainer) `gap` pixels apart. */
export function vbox(name: string, gap = 4): HTMLElement {
  const b = h("div", "vbox");
  b.dataset.name = name;
  b.style.gap = `${gap}px`;
  return b;
}

/** A single-line field (Godot's LineEdit), with `hint` as its placeholder and its name for a reader. */
export function lineEdit(name: string, hint: string): HTMLInputElement {
  const f = document.createElement("input");
  f.type = "text";
  f.name = name;
  f.placeholder = hint;
  f.setAttribute("aria-label", hint);
  f.autocomplete = "off";
  f.spellcheck = false;
  return f;
}

/**
 * A read-only text box (Godot's TextEdit with `editable` off): a `<pre>`
 * the focus may rest on, which scrolls and can be selected. With
 * `colourFor` it colours each line (Godot's SyntaxHighlighter).
 */
export class TextView {
  readonly el: HTMLPreElement;
  /** A line's colour, for a highlighted view; null for plain text. */
  colourFor: ((line: string) => string) | null = null;
  private whole = "";

  constructor(name: string, readerName: string) {
    this.el = h("pre", "text-view");
    this.el.dataset.name = name;
    this.el.tabIndex = 0;
    this.el.setAttribute("role", "textbox");
    this.el.setAttribute("aria-readonly", "true");
    this.el.setAttribute("aria-multiline", "true");
    this.el.setAttribute("aria-label", readerName);
  }

  /** What it shows. */
  get text(): string {
    return this.whole;
  }

  set text(value: string) {
    this.whole = "";
    this.el.textContent = "";
    this.append(value);
  }

  /** Adds `more` at the end. */
  append(more: string): void {
    if (more === "") {
      return;
    }
    const at = this.whole.length;
    this.whole += more;
    if (this.colourFor === null) {
      this.el.appendChild(document.createTextNode(more));
      return;
    }
    // A highlighted view: a span a line, the line it continues first.
    const lastNewline = this.whole.lastIndexOf("\n", at - 1);
    const from = lastNewline + 1;
    if (from < at && this.el.lastChild !== null) {
      this.el.lastChild.remove();
    }
    const lines = this.whole.slice(from).split("\n");
    lines.forEach((line, i) => {
      const span = h("span", "", line + (i < lines.length - 1 ? "\n" : ""));
      span.style.color = this.colourFor?.(line) ?? "";
      this.el.appendChild(span);
    });
  }

  lineCount(): number {
    return this.whole.split("\n").length;
  }

  line(index: number): string {
    return this.whole.split("\n")[index] ?? "";
  }

  /** Colours every line again (a new skin). */
  recolour(): void {
    const text = this.whole;
    this.text = text;
  }

  get visible(): boolean {
    return !this.el.hidden;
  }

  set visible(on: boolean) {
    this.el.hidden = !on;
  }
}

export class StationApp {
  /** "Sign in again" was pressed; the computer passes it on as its own `sign_in_requested`. */
  readonly sign_in_requested = new Signal();

  static readonly OFFLINE = OFFLINE;
  static readonly NO_ACCESS = NO_ACCESS;
  static readonly SIGNED_OUT = SIGNED_OUT;
  static readonly SIGN_IN_AGAIN = SIGN_IN_AGAIN;
  static readonly RETRY = RETRY;
  static readonly SOMETHING_WENT_WRONG = SOMETHING_WENT_WRONG;
  static readonly TEXT_SLICE = TEXT_SLICE;
  static readonly LONGEST_LINE = LONGEST_LINE;
  static readonly LINE_CUT = LINE_CUT;

  /** The app's element: a column filling the app's window. */
  readonly root: HTMLElement;
  /** The app's name, on the dock and over its window. */
  appName = "";
  /** Godot's node name: the app's name. */
  name = "";
  /**
   * Whether the app takes typing (the terminal and the chat). On a desktop
   * with only a controller, the computer says typing needs a keyboard, and
   * on a touch screen a typing field brings up the system keyboard.
   */
  takesTyping = false;
  /** Where the app's station and its work come from. */
  source!: StationSource;
  /** The open station, a `FleetAgent`. */
  station: Dict = {};
  /** Watch mode: the app shows the station but sends it nothing, and takes no typing. */
  readOnly = false;
  /** The skin, from the computer. */
  ui: UiTheme | null = null;
  /** The player's settings, for an app with something to keep on the device. Null in a test that gives none. */
  settings: Settings | null = null;
  /** Set by `closing`: the app answers nothing and asks nothing after it. */
  closed = false;
  /** The screen the app is shown on, for its controls' own keys and focus moves; null in a test without one. */
  screen: Screen | null = null;

  /**
   * The control that takes the player's keys, or null for an app without
   * typing. The computer asks `StationApp.isTypingTarget` of whatever has
   * the focus, so Esc goes to this control instead of leaving.
   */
  typingTarget: HTMLElement | null = null;
  /** The placeholder's text. */
  placeholder: HTMLElement | null = null;

  /** The failure line: what went wrong, and the one thing to do about it. */
  errorBar: HTMLElement | null = null;
  errorLabel: HTMLElement | null = null;
  errorButton: HTMLButtonElement | null = null;

  /** The question before a real operation (`askFirst`): what it asks, the button that does it, and Cancel. */
  confirmBox: HTMLElement | null = null;
  confirmLabel: HTMLElement | null = null;
  confirmButton: HTMLButtonElement | null = null;
  cancelButton: HTMLButtonElement | null = null;

  /** The calls asked for and not yet answered: call ID to what takes (ok, body, status). */
  private pending = new Map<number, Answer>();
  /**
   * Each request's failure, by the key its app gives it, oldest first:
   * [line, button text, action]. The line shows the newest, so one
   * request's success clears only its own failure and never hides another's.
   */
  private failures = new Map<string, [string, string, Action]>();
  private errorAction: Action = null;
  private confirmAction: Action = null;
  private cancelAction: Action = null;
  /** Long texts still being placed a slice a frame: the view, then [the whole text, how much is placed]. */
  private placing = new Map<TextView, [string, number]>();

  constructor() {
    this.root = h("div", "station-app");
  }

  /** Sets the app up for `station` from `source`, read-only in watch mode, and builds it. */
  setup(source: StationSource, station: Dict, readOnly: boolean): void {
    this.source = source;
    this.station = station;
    this.readOnly = readOnly;
    this.root.dataset.name = this.name;
    if (!source.result.isConnected(this.onResult)) {
      source.result.connect(this.onResult);
    }
    this.build();
  }

  /**
   * Builds the app's body. This base shows its name, and for an app that
   * takes typing a stand-in field that keeps every key it is given; the
   * apps replace both.
   */
  build(): void {
    this.placeholder = label("Placeholder", this.appName);
    this.placeholder.classList.add("placeholder");
    this.root.appendChild(this.placeholder);
    if (this.takesTyping) {
      const field = h("div", "typing-stand-in");
      field.dataset.name = "Typing";
      field.dataset.takesTyping = "true";
      field.tabIndex = this.readOnly ? -1 : 0;
      field.setAttribute("aria-label", this.appName);
      field.addEventListener("keydown", (e) => {
        if (e.key !== "Tab" && e.key !== "F10") {
          e.stopPropagation();
        }
      });
      this.root.appendChild(field);
      this.typingTarget = field;
    }
  }

  /** Re-applies `ui`. Virtual: the base sizes the failure line's and the question's words; an app that overrides it calls it too. */
  restyle(): void {
    if (this.ui === null) {
      return;
    }
    this.root.style.setProperty("--app-text", `${this.ui.fontSize(this.textSize())}px`);
    this.root.style.setProperty("--app-text-small", `${this.ui.fontSize(this.textSize() - 2)}px`);
    this.root.style.setProperty("--app-text-smaller", `${this.ui.fontSize(this.textSize() - 4)}px`);
    this.root.style.setProperty("--app-mono-size", `${this.ui.fontSize(Math.max(10, this.textSize() - 4))}px`);
    this.root.style.setProperty("--app-mono", this.monoFont());
    this.root.style.setProperty("--app-well", this.wellColour().css());
    this.root.style.setProperty("--app-ink-accent", StationApp.legible(this.ui.colour("accent"), this.ui.colour("panel").withAlpha(1)).css());
    this.root.style.setProperty("--app-button-height", `${this.ui.buttonHeight()}px`);
  }

  /**
   * Gives a flat button (a row's title, a menu) the panel's ink: the skin's
   * button words are for its filled buttons, and would not read on the
   * panel. The focused or hovered one takes the accent (`.flat`, station.css).
   */
  inkButton(b: HTMLElement): void {
    b.classList.add("flat");
  }

  /**
   * Called just before the computer lets the app go. Virtual: an app closes
   * the streams it opened here, and calls this too, so no answer arrives
   * after it has gone.
   */
  closing(): void {
    this.closed = true;
    this.pending.clear();
    this.placing.clear();
    if (this.source !== undefined && this.source.result.isConnected(this.onResult)) {
      this.source.result.disconnect(this.onResult);
    }
  }

  /** Everything the app says, for tests: the text of every label and button showing, top to bottom. */
  text(): string {
    const parts: string[] = [];
    for (const el of this.root.querySelectorAll<HTMLElement>(".label, button")) {
      const t = el.textContent ?? "";
      if (t !== "" && shown(el)) {
        parts.push(t);
      }
    }
    if (parts.length === 0 && this.placeholder !== null) {
      return this.placeholder.textContent ?? "";
    }
    return parts.join("\n");
  }

  /**
   * Whether `control` takes typing: a text field the player can type into,
   * or an app's own typing control (its `data-takes-typing`), such as the
   * terminal's grid. A read-only text box, such as a file's preview, takes
   * no typing, so Esc still leaves from it.
   */
  static isTypingTarget(control: Element | null): boolean {
    if (control === null) {
      return false;
    }
    if (control instanceof HTMLTextAreaElement) {
      return !control.readOnly && !control.disabled;
    }
    if (control instanceof HTMLInputElement) {
      return control.type === "text" && !control.readOnly && !control.disabled;
    }
    return (control as HTMLElement).dataset?.takesTyping === "true";
  }

  // ---- What every app shares ----

  /** One frame: places what is still waiting, a slice a frame. An app that has its own `process` calls this too. */
  process(_delta: number): void {
    if (this.placing.size > 0) {
      this.fillStep();
    }
  }

  /** The skin's body text size. */
  textSize(): number {
    return this.ui !== null ? Math.trunc(Number(this.ui.spec.text_size ?? 20)) : 20;
  }

  /** The open station's ID, as the routes take it. */
  stationId(): string {
    return String(this.station.stationId ?? "");
  }

  /** A button every device can reach: the d-pad and Tab as well as the pointer. */
  makeButton(nodeName: string, text: string, action: () => void): HTMLButtonElement {
    const b = button(nodeName, text);
    b.addEventListener("click", () => {
      if (!b.disabled) {
        action();
      }
    });
    return b;
  }

  /**
   * The colour of a sunken panel for a tree, a preview or a diff: the
   * skin's panel, a shade off it (Godot's `well_box`; edged in the panel's
   * edge colour by `.well`, station.css).
   */
  wellColour(): Color {
    const panel = (this.ui?.colour("panel") ?? Color.hex("#F7F8FB")).withAlpha(1);
    return luminance(panel) > 0.5 ? panel.darkened(0.04) : panel.lightened(0.06);
  }

  /** The station's name as the computer shows it. */
  stationName(): string {
    return stationTitle(this.station, this.source !== undefined && this.source.LIVE);
  }

  /**
   * The style's monospace face: its `ui` block's `font_mono`, or the
   * engine's own monospace where the style names none.
   */
  monoFont(): string {
    // No style names a `font_mono` yet; one that does would be loaded as
    // the interface's other faces are (UiTheme.loadFonts).
    return StationApp.engineMonoFont();
  }

  /** The engine's monospace: the system's, by the usual names. */
  static engineMonoFont(): string {
    return ENGINE_MONO;
  }

  /** A size in bytes as people read it: bytes, then KiB, MiB and GiB to one decimal place. */
  static formatBytes(sizeBytes: number): string {
    if (sizeBytes < 1024) {
      return `${Math.trunc(sizeBytes)} B`;
    }
    const units = ["KiB", "MiB", "GiB", "TiB"];
    let value = sizeBytes / 1024.0;
    let unit = 0;
    while (value >= 1024.0 && unit < units.length - 1) {
      value /= 1024.0;
      unit += 1;
    }
    return `${value.toFixed(1)} ${units[unit]}`;
  }

  /**
   * `colour`, darkened on a light `background` or lightened on a dark one
   * until the two reach `least` contrast, so a colour the station or the
   * palette gives still reads.
   */
  static legible(colour: Color, background: Color, least = 3.0): Color {
    let steps = 0;
    const darken = luminance(background) > 0.5;
    while (UiTheme.contrast(colour, background) < least && steps < 12) {
      colour = darken ? colour.darkened(0.2) : colour.lightened(0.2);
      steps += 1;
    }
    return colour;
  }

  /**
   * Shows `text` in `edit`: the first slice now, and the rest a slice a
   * frame, each ending at a line's end, with any line longer than
   * LONGEST_LINE cut. Replaces whatever `edit` was still being given.
   */
  placeText(edit: TextView, text: string): void {
    const [first, at] = StationApp.nextSlice(text, 0);
    edit.text = first;
    if (at < text.length) {
      this.placing.set(edit, [text, at]);
    } else {
      this.placing.delete(edit);
    }
  }

  /** Whether any text is still being placed. */
  filling(): boolean {
    return this.placing.size > 0;
  }

  /** Places the next slice of each text still waiting. */
  fillStep(): void {
    for (const [edit, entry] of [...this.placing]) {
      const [text, from] = entry;
      const [next, at] = StationApp.nextSlice(text, from);
      edit.append(next);
      if (at >= text.length) {
        this.placing.delete(edit);
      } else {
        entry[1] = at;
      }
    }
  }

  /**
   * The slice of `text` from `at` as shown, and where the next begins:
   * whole lines, about TEXT_SLICE characters of them (at least one line),
   * with a line longer than LONGEST_LINE cut to it and LINE_CUT.
   */
  static nextSlice(text: string, at: number): [string, number] {
    const length = text.length;
    const pieces: string[] = [];
    let runStart = at;
    let cursor = at;
    let placed = 0;
    while (cursor < length && placed < TEXT_SLICE) {
      const newline = text.indexOf("\n", cursor);
      const lineEnd = newline === -1 ? length : newline;
      const next = newline === -1 ? length : newline + 1;
      if (lineEnd - cursor > LONGEST_LINE) {
        if (cursor > runStart) {
          pieces.push(text.slice(runStart, cursor));
        }
        pieces.push(text.slice(cursor, cursor + LONGEST_LINE) + LINE_CUT + text.slice(lineEnd, next));
        placed += LONGEST_LINE;
        runStart = next;
      } else if (placed > 0 && placed + next - cursor > TEXT_SLICE) {
        break;
      } else {
        placed += next - cursor;
      }
      cursor = next;
    }
    if (cursor > runStart) {
      pieces.push(text.slice(runStart, cursor));
    }
    return [pieces.join(""), cursor];
  }

  /**
   * Asks `question` before a real operation, with a button saying `verb`
   * that does `action`, and Cancel, which does `onCancel` too. The focus
   * goes to Cancel, so a stray press does nothing. Asking again replaces
   * the question.
   */
  askFirst(question: string, verb: string, action: () => void, onCancel: Action = null): void {
    this.ensureConfirmBox();
    if (this.cancelAction !== null) {
      this.cancelAction();
    }
    this.confirmAction = action;
    this.cancelAction = onCancel;
    (this.confirmLabel as HTMLElement).textContent = question;
    (this.confirmButton as HTMLButtonElement).textContent = verb;
    (this.confirmBox as HTMLElement).hidden = false;
    const cancel = this.cancelButton as HTMLButtonElement;
    if (cancel.isConnected) {
      this.grab(cancel);
    }
  }

  /** Whether a question is showing. */
  asking(): boolean {
    return this.confirmBox !== null && !this.confirmBox.hidden;
  }

  /** Does what the question asked about. */
  confirm(): void {
    if (!this.asking()) {
      return;
    }
    const action = this.confirmAction;
    this.confirmAction = null;
    this.cancelAction = null;
    (this.confirmBox as HTMLElement).hidden = true;
    if (action !== null) {
      action();
    }
  }

  /** Puts the question away without doing it. */
  cancelConfirm(): void {
    if (!this.asking()) {
      return;
    }
    const onCancel = this.cancelAction;
    this.confirmAction = null;
    this.cancelAction = null;
    (this.confirmBox as HTMLElement).hidden = true;
    if (onCancel !== null) {
      onCancel();
    }
  }

  /**
   * The question, built the first time an app asks one: at the top of the
   * app, under the failure line, where it shows whatever the app scrolled to.
   */
  private ensureConfirmBox(): void {
    if (this.confirmBox !== null) {
      return;
    }
    this.confirmBox = vbox("Confirm");
    this.confirmBox.classList.add("confirm");
    this.confirmBox.setAttribute("role", "alertdialog");
    this.confirmBox.hidden = true;
    this.confirmLabel = label("Question");
    this.confirmLabel.classList.add("wrap");
    this.confirmLabel.id = `question-${Math.random().toString(36).slice(2)}`;
    this.confirmBox.setAttribute("aria-labelledby", this.confirmLabel.id);
    this.confirmBox.appendChild(this.confirmLabel);
    const answers = hbox("Answers", 12);
    this.confirmButton = this.makeButton("Yes", "", () => this.confirm());
    this.cancelButton = this.makeButton("Cancel", "Cancel", () => this.cancelConfirm());
    answers.append(this.confirmButton, this.cancelButton);
    this.confirmBox.appendChild(answers);
    const after = this.errorBar !== null ? this.errorBar.nextSibling : this.root.firstChild;
    this.root.insertBefore(this.confirmBox, after);
    this.restyle();
  }

  /** Waits for call `callId`'s answer, which `onAnswer` takes as (ok, body, status). An answer after `closing` goes nowhere. */
  request(callId: number, onAnswer: Answer): void {
    this.pending.set(callId, onAnswer);
  }

  /** Kept as one function, so the source's signal can be told it again. */
  private readonly onResult = (callId: number, ok: boolean, body: any, status: number): void => {
    if (this.closed || !this.pending.has(callId)) {
      return;
    }
    const onAnswer = this.pending.get(callId) as Answer;
    this.pending.delete(callId);
    onAnswer(ok, body, status);
  };

  /** The failure line, built the first time an app needs it: at the top of the app, above its body. */
  private ensureErrorBar(): void {
    if (this.errorBar !== null) {
      return;
    }
    this.errorBar = hbox("ErrorBar", 12);
    this.errorBar.classList.add("error-bar");
    this.errorLabel = label("Error");
    this.errorLabel.classList.add("clip", "expand");
    this.errorLabel.setAttribute("role", "alert");
    this.errorBar.appendChild(this.errorLabel);
    this.errorButton = button("ErrorAction", "");
    this.errorButton.addEventListener("click", () => {
      if (this.errorAction !== null) {
        this.errorAction();
      }
    });
    this.errorBar.appendChild(this.errorButton);
    this.errorBar.hidden = true;
    this.root.insertBefore(this.errorBar, this.root.firstChild);
    this.restyle();
  }

  /**
   * Shows a failure as the player reads it, whatever the app: offline with
   * Retry, no access, signed out with "Sign in again", or the error's own
   * one line (never a response body) with Retry. `retry` is what Retry does;
   * `key` names the request that failed, whose success clears it.
   */
  showError(error: Dict, retry: Action, key = ""): void {
    switch (String(error.kind ?? "failed")) {
      case "offline":
        this.showLine(OFFLINE, RETRY, retry, key);
        break;
      case "no_access":
        this.showLine(NO_ACCESS, "", null, key);
        break;
      case "signed_out":
        this.showLine(SIGNED_OUT, SIGN_IN_AGAIN, () => this.sign_in_requested.emit(), key);
        break;
      default: {
        const message = firstLine(String(error.message ?? ""));
        this.showLine(message !== "" ? message : SOMETHING_WENT_WRONG, RETRY, retry, key);
      }
    }
  }

  /**
   * Shows `line` on the failure line for request `key`, with a button saying
   * `buttonText` that does `action`, or no button when `buttonText` is empty.
   */
  showLine(line: string, buttonText: string, action: Action, key = ""): void {
    this.failures.delete(key);
    this.failures.set(key, [line, buttonText, action]);
    this.showFailure();
  }

  /** Clears request `key`'s failure; the line then shows the newest failure still standing, or goes. */
  clearError(key = ""): void {
    this.failures.delete(key);
    this.showFailure();
  }

  private showFailure(): void {
    if (this.failures.size === 0) {
      if (this.errorBar !== null) {
        this.errorBar.hidden = true;
      }
      this.errorAction = null;
      return;
    }
    this.ensureErrorBar();
    const failure = [...this.failures.values()][this.failures.size - 1];
    (this.errorLabel as HTMLElement).textContent = failure[0];
    const b = this.errorButton as HTMLButtonElement;
    b.textContent = failure[1];
    b.hidden = failure[1] === "";
    this.errorAction = failure[2];
    (this.errorBar as HTMLElement).hidden = false;
  }

  /** What the failure line says, or "" when none shows. */
  errorText(): string {
    return this.errorBar !== null && !this.errorBar.hidden ? (this.errorLabel?.textContent ?? "") : "";
  }

  /** Presses the failure line's button, as the player would. */
  pressErrorButton(): void {
    if (this.errorBar !== null && !this.errorBar.hidden && this.errorButton !== null && !this.errorButton.hidden) {
      this.errorButton.click();
    }
  }

  /** Moves the focus to `el`, through the screen when the app is on one (its ring shows as a key's would). */
  grab(el: HTMLElement): void {
    grabFocus(el);
  }

  /** Gives `control` its own keys and d-pad (Godot's `gui_input`): true when it took the event. */
  ownInput(control: HTMLElement, handler: Parameters<Screen["onGuiInput"]>[1]): void {
    this.ownInputs.set(control, handler);
    this.screen?.onGuiInput(control, handler);
  }

  /** What `ownInput` gave, for the screen the app is put on after it was built. */
  readonly ownInputs = new Map<HTMLElement, Parameters<Screen["onGuiInput"]>[1]>();

  /** Whether the app's element is shown (Godot's `is_visible_in_tree`). */
  isVisibleInTree(): boolean {
    return shown(this.root);
  }
}

/** A colour's luminance as Godot's `get_luminance` gives it. */
export function luminance(c: Color): number {
  return 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
}

/** The first line of `text`, trimmed (GDScript's `strip_edges().get_slice("\n", 0)`). */
export function firstLine(text: string): string {
  return text.trim().split("\n")[0];
}

/** A station's name as the computer shows it: Sample station's own, or the station's display name from its row. */
export function stationTitle(row: Dict, live: boolean): string {
  if (!live) {
    return "Sample station";
  }
  const name: unknown = row.agentName;
  return name !== null && name !== undefined && String(name) !== "" ? String(name) : String(row.stationId ?? "");
}

/** Godot's `String.capitalize`: words split at underscores and case changes, each with one capital. */
export function capitalize(text: string): string {
  return text
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/[_-]+/g, " ")
    .trim()
    .split(/\s+/)
    .filter((w) => w !== "")
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())
    .join(" ");
}

/** Whether `StationSource` names the error kind (kept so a source's kinds are the apps' kinds). */
export const ERROR_KINDS = StationSource.ERROR_KINDS;

/**
 * One row of a `TreeView` (Godot's TreeItem): its text, what it keeps
 * (`meta`), its children, and whether they are folded away.
 */
export class TreeItem {
  readonly el: HTMLElement;
  readonly row: HTMLElement;
  readonly box: HTMLElement;
  readonly meta = new Map<string, unknown>();
  readonly children: TreeItem[] = [];
  selectable = true;
  private folded = false;
  private readonly mark: HTMLElement;
  private readonly words: HTMLElement;

  constructor(
    readonly tree: TreeView,
    readonly parent: TreeItem | null,
    readonly depth: number,
  ) {
    this.el = h("div", "tree-node");
    this.el.setAttribute("role", depth === 0 ? "none" : "treeitem");
    this.el.id = `tree-${Math.random().toString(36).slice(2)}`;
    this.row = h("div", "tree-row");
    this.row.style.paddingLeft = `${Math.max(0, depth - 1) * 18 + 4}px`;
    this.mark = h("span", "tree-mark");
    this.mark.setAttribute("aria-hidden", "true");
    this.words = h("span", "tree-text");
    this.row.append(this.mark, this.words);
    this.box = h("div", "tree-children");
    this.box.setAttribute("role", "group");
    if (depth > 0) {
      this.el.setAttribute("aria-level", String(depth));
      this.el.appendChild(this.row);
      this.row.addEventListener("mousedown", (e) => e.preventDefault());
      this.row.addEventListener("click", (e) => {
        if (e.target === this.mark && this.children.length > 0) {
          this.collapsed = !this.collapsed;
        } else {
          this.tree.select(this);
        }
        this.tree.root.focus();
      });
      this.row.addEventListener("dblclick", () => this.tree.activate());
    }
    this.el.appendChild(this.box);
    this.refreshMark();
  }

  getText(): string {
    return this.words.textContent ?? "";
  }

  setText(text: string): void {
    this.words.textContent = text;
  }

  get collapsed(): boolean {
    return this.folded;
  }

  /** Folds or unfolds the children, saying so (`item_collapsed`) as Godot's Tree does. */
  set collapsed(value: boolean) {
    if (value === this.folded) {
      return;
    }
    this.folded = value;
    this.refreshMark();
    this.tree.item_collapsed.emit(this);
  }

  getMeta(key: string, otherwise: unknown = null): unknown {
    return this.meta.has(key) ? this.meta.get(key) : otherwise;
  }

  setMeta(key: string, value: unknown): void {
    this.meta.set(key, value);
  }

  hasMeta(key: string): boolean {
    return this.meta.has(key);
  }

  /** Takes `child` away. */
  removeChild(child: TreeItem): void {
    const i = this.children.indexOf(child);
    if (i >= 0) {
      this.children.splice(i, 1);
      child.el.remove();
      if (this.tree.selected === child) {
        this.tree.selected = null;
      }
      this.refreshMark();
    }
  }

  refreshMark(): void {
    const parent = this.children.length > 0;
    this.mark.textContent = parent ? (this.folded ? "▸" : "▾") : "";
    this.box.hidden = this.folded;
    if (this.depth > 0) {
      if (parent) {
        this.el.setAttribute("aria-expanded", String(!this.folded));
      } else {
        this.el.removeAttribute("aria-expanded");
      }
    }
  }

  /** Whether every fold above it is open. */
  shown(): boolean {
    for (let p = this.parent; p !== null; p = p.parent) {
      if (p.collapsed && p.depth > 0) {
        return false;
      }
    }
    return true;
  }
}

/**
 * A tree of rows (Godot's Tree, its root hidden): the focus rests on the
 * tree, whose selected row a screen reader is told of
 * (`aria-activedescendant`); up and down move the selection (a key or the
 * d-pad), left and right fold and unfold, Accept activates.
 */
export class TreeView {
  readonly root: HTMLElement;
  readonly item_selected = new Signal();
  readonly item_collapsed = new Signal<[TreeItem]>();
  readonly item_activated = new Signal();
  selected: TreeItem | null = null;
  private top: TreeItem | null = null;

  constructor(name: string, readerName: string) {
    this.root = h("div", "tree well");
    this.root.dataset.name = name;
    this.root.tabIndex = 0;
    this.root.setAttribute("role", "tree");
    this.root.setAttribute("aria-label", readerName);
  }

  /** A new row under `parent` (the hidden root when there is none yet). */
  createItem(parent: TreeItem | null = null): TreeItem {
    if (parent === null) {
      this.clear();
      this.top = new TreeItem(this, null, 0);
      this.root.appendChild(this.top.el);
      return this.top;
    }
    const item = new TreeItem(this, parent, parent.depth + 1);
    parent.children.push(item);
    parent.box.appendChild(item.el);
    parent.refreshMark();
    return item;
  }

  getRoot(): TreeItem | null {
    return this.top;
  }

  clear(): void {
    this.root.textContent = "";
    this.top = null;
    this.selected = null;
    this.root.removeAttribute("aria-activedescendant");
  }

  getSelected(): TreeItem | null {
    return this.selected;
  }

  /** Selects `item`, saying so (`item_selected`). */
  select(item: TreeItem): void {
    if (!item.selectable) {
      return;
    }
    this.selected?.row.classList.remove("selected");
    this.selected?.el.setAttribute("aria-selected", "false");
    this.selected = item;
    item.row.classList.add("selected");
    item.el.setAttribute("aria-selected", "true");
    this.root.setAttribute("aria-activedescendant", item.el.id);
    item.row.scrollIntoView?.({ block: "nearest" });
    this.item_selected.emit();
  }

  /** Enter or A on the selected row. */
  activate(): void {
    if (this.selected !== null) {
      this.item_activated.emit();
    }
  }

  /** The rows shown, top to bottom. */
  private visibleItems(): TreeItem[] {
    const out: TreeItem[] = [];
    const walk = (item: TreeItem): void => {
      for (const child of item.children) {
        out.push(child);
        if (!child.collapsed) {
          walk(child);
        }
      }
    };
    if (this.top !== null) {
      walk(this.top);
    }
    return out;
  }

  /** The tree's own keys and d-pad (Godot's Tree `gui_input`): true when it took the event. */
  handle(isPressed: (action: string) => boolean): boolean {
    const items = this.visibleItems().filter((i) => i.selectable || i.children.length > 0);
    const at = this.selected !== null ? items.indexOf(this.selected) : -1;
    const step = (d: number): void => {
      for (let i = at + d; i >= 0 && i < items.length; i += d) {
        if (items[i].selectable) {
          this.select(items[i]);
          return;
        }
      }
    };
    if (isPressed("ui_down")) {
      step(1);
      return true;
    }
    if (isPressed("ui_up")) {
      step(-1);
      return true;
    }
    const sel = this.selected;
    if (isPressed("ui_right")) {
      if (sel !== null && sel.children.length > 0 && sel.collapsed) {
        sel.collapsed = false;
      }
      return true;
    }
    if (isPressed("ui_left")) {
      if (sel !== null && sel.children.length > 0 && !sel.collapsed) {
        sel.collapsed = true;
      } else if (sel?.parent !== null && sel?.parent !== undefined && sel.parent.depth > 0) {
        this.select(sel.parent);
      }
      return true;
    }
    if (isPressed("ui_accept")) {
      this.activate();
      return true;
    }
    return false;
  }
}

/**
 * A button that opens a list to pick from (Godot's MenuButton, and its
 * OptionButton with `showsChoice`): Accept, a click or a tap opens the
 * list over the app, up and down walk it, Accept picks, and Esc, B or a
 * click elsewhere closes it, the focus back on the button. A page's own
 * list (`<select>`) cannot be walked with a controller, nor its menu read
 * by keys the page sends, so the list is the computer's own.
 */
export class PopupMenu {
  /** The menu open now, if any: B closes it before anything else. */
  static openMenu: PopupMenu | null = null;

  readonly button: HTMLButtonElement;
  readonly list: HTMLElement;
  /** Each item's id and words, in order. */
  items: { id: string; text: string }[] = [];
  /** The chosen item's id, for a list that shows its choice ("" for none). */
  value = "";
  /** What a pick does, given the item's id. */
  onPick: (id: string) => void = () => {};

  constructor(
    name: string,
    readonly title: string,
    readonly showsChoice = false,
    private readonly app: StationApp | null = null,
  ) {
    this.button = button(name, title);
    this.button.classList.add("menu-button");
    this.button.setAttribute("aria-haspopup", "menu");
    this.button.setAttribute("aria-expanded", "false");
    this.button.addEventListener("click", () => {
      if (!this.button.disabled) {
        this.open();
      }
    });
    this.list = h("div", "popup-menu");
    this.list.setAttribute("role", "menu");
    this.list.setAttribute("aria-label", title);
    this.list.hidden = true;
    this.list.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        e.preventDefault();
        this.close();
      }
    });
    this.list.addEventListener("focusout", (e) => {
      const to = e.relatedTarget;
      if (!(to instanceof Node) || !this.list.contains(to)) {
        this.close(false);
      }
    });
  }

  /** The button and its list, to put where the button stands. */
  element(): HTMLElement {
    const wrap = h("span", "menu-wrap");
    wrap.append(this.button, this.list);
    return wrap;
  }

  /** Sets the items, and the button's words for a list that shows its choice. */
  setItems(items: { id: string; text: string }[]): void {
    this.items = items;
    this.show(this.value);
  }

  /** Shows `id` as chosen (a list that shows its choice). */
  show(id: string): void {
    this.value = id;
    if (this.showsChoice) {
      const item = this.items.find((i) => i.id === id);
      this.button.textContent = item !== undefined ? item.text : this.title;
      this.button.setAttribute("aria-label", `${this.title}: ${this.button.textContent}`);
    }
  }

  get disabled(): boolean {
    return this.button.disabled;
  }

  set disabled(on: boolean) {
    this.button.disabled = on;
  }

  get hidden(): boolean {
    return this.button.hidden === true;
  }

  set hidden(on: boolean) {
    this.button.hidden = on;
    if (on) {
      this.close(false);
    }
  }

  /** Whether the list shows. */
  isOpen(): boolean {
    return !this.list.hidden;
  }

  /** Picks item `index`, as the player would. */
  pick(index: number): void {
    const item = this.items[index];
    this.close();
    if (item !== undefined) {
      this.onPick(item.id);
    }
  }

  /** Opens the list over the app, under the button, its chosen item (or its first) focused. */
  open(): void {
    if (this.items.length === 0) {
      return;
    }
    PopupMenu.openMenu?.close(false);
    this.list.textContent = "";
    const entries = this.items.map((item, i) => {
      const b = button(`Item${i}`, item.text);
      b.setAttribute("role", this.showsChoice ? "menuitemradio" : "menuitem");
      if (this.showsChoice) {
        b.setAttribute("aria-checked", String(item.id === this.value));
      }
      b.addEventListener("click", () => this.pick(i));
      this.list.appendChild(b);
      return b;
    });
    const r = this.button.getBoundingClientRect();
    this.list.style.minWidth = `${r.width}px`;
    this.list.style.left = `${r.left}px`;
    this.list.style.top = `${r.bottom}px`;
    this.list.hidden = false;
    // Kept in the window: shifted left from its right edge, and opened
    // upwards where it would run off the bottom.
    const view = this.list.ownerDocument.defaultView;
    if (view !== null) {
      const own = this.list.getBoundingClientRect();
      if (own.right > view.innerWidth - 8) {
        this.list.style.left = `${Math.max(8, view.innerWidth - 8 - own.width)}px`;
      }
      if (own.bottom > view.innerHeight - 8 && r.top - own.height > 8) {
        this.list.style.top = `${r.top - own.height}px`;
      }
    }
    this.button.setAttribute("aria-expanded", "true");
    PopupMenu.openMenu = this;
    this.app?.screen?.linkColumn(entries);
    const at = Math.max(0, this.items.findIndex((i) => i.id === this.value));
    grabFocus(entries[at]);
  }

  /** Closes the list, the focus back on its button (`refocus`). */
  close(refocus = true): void {
    if (this.list.hidden) {
      return;
    }
    this.list.hidden = true;
    this.button.setAttribute("aria-expanded", "false");
    if (PopupMenu.openMenu === this) {
      PopupMenu.openMenu = null;
    }
    if (refocus && this.button.isConnected && !this.button.hidden) {
      grabFocus(this.button);
    }
  }
}
