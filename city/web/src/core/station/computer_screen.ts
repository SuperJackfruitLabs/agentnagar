// Follows city/godot/core/station/computer_screen.gd.
//
// The station computer (interactions spec sections 4 and 5): what using a
// workstation opens. A full-screen screen framed as the style's monitor
// bezel, holding a small desktop for one station and a dock of its apps.
//
// - Which station: a hot desk lists the stations the source can see and
//   opens the one chosen; a bound desk opens its own station, or says
//   "You don't have access to this station". With Sample station, every
//   desk opens it (a hot desk through the chooser, where it is the one
//   choice).
// - The bezel: the style's frame (its `ui.bezel` block), the "Sample" or
//   "Live" badge, "Watching" in watch mode, the station's name and
//   "Stand up".
// - Focus: while it is open the input router is in computer mode, so no
//   game action fires. F10, "Stand up" and B held for half a second
//   always leave; Esc leaves too, except while a terminal or text field
//   has the focus, where the key is the field's.
// - Watch mode: the same computer over someone's shoulder, with input off.
//
// It never talks to the network itself: everything comes through its
// `StationSource`. On the web, "Connect your AgentPod" says sign-in needs
// the desktop app (`DESKTOP_ONLY_NOTE`), as the Godot client's own web
// package does; the live footer (the console, Superpipeline, Disconnect)
// is kept for a live source and never shows with the sample.
//
// In the page: the dock is a tab list and the open app its panel; the
// fixture notice sits on the bezel's top edge, since the computer covers
// the HUD that shows it elsewhere.

import "./station.css";
import type { Dict } from "../gd";
import type { InputEvent } from "../input_router";
import { JOY, KEY, isActionPressed } from "../input_router";
import type { InputGlyphs } from "../ui/input_glyphs";
import type { Links } from "../ui/screen";
import { Screen, Signal, button, focusable, grabFocus, h, shown } from "../ui/screen";
import type { Settings } from "../ui/settings";
import { DEFAULTS } from "../ui/settings";
import { Color, DEFAULT as THEME_DEFAULT } from "../ui/ui_theme";
import { PopupMenu, StationApp, hbox, label, luminance, stationTitle, vbox } from "./app";
import { ChangesApp } from "./apps/changes_app";
import { ChatApp } from "./apps/chat_app";
import { StationLinks } from "./apps/work/station_links";
import { FilesApp } from "./apps/files_app";
import { HealthApp } from "./apps/health_app";
import { LogsApp } from "./apps/logs_app";
import { TerminalApp } from "./apps/terminal_app";
import { WorkApp } from "./apps/work_app";
import type { CityModule } from "../city_world";
import { DESKTOP_ONLY_NOTE as SOURCE_DESKTOP_ONLY_NOTE } from "./source";
import type { StationSource } from "./source";

/** How long B must be held to leave, in seconds. */
export const LEAVE_HOLD_S = 0.5;
/** How far in from the window's edges the bezel sits, in pixels, so the world shows round it. */
export const BEZEL_INSET = 12.0;
/**
 * While an app is open: the height of the bezel's, the dock's and the app
 * bar's buttons, and how much smaller their words are than the skin's.
 */
export const COMPACT_HEIGHT = 32.0;
export const COMPACT_TEXT_STEP = 6;

/**
 * The dock, left to right: each app, the station capability it needs
 * ("" for none: Work is Superpipeline's), whether it takes typing, and
 * what the dock says when the station lacks that capability.
 */
export const APPS: readonly { id: string; name: string; capability: string; typing: boolean; missing: string }[] = [
  { id: "terminal", name: "Terminal", capability: "terminal", typing: true, missing: "This station offers no terminal" },
  { id: "chat", name: "Chat", capability: "acp", typing: true, missing: "This station's agent offers no chat (acp)" },
  { id: "files", name: "Files", capability: "fs.read", typing: false, missing: "This station does not share its files (fs.read)" },
  { id: "logs", name: "Logs", capability: "logs", typing: false, missing: "This station does not share its logs" },
  { id: "health", name: "Health", capability: "health", typing: false, missing: "This station does not report its health" },
  { id: "changes", name: "Changes", capability: "changeset", typing: false, missing: "This station does not track its changes (changeset)" },
  { id: "work", name: "Work", capability: "", typing: false, missing: "" },
];
export const APP_IDS = ["terminal", "chat", "files", "logs", "health", "changes", "work"];

export const SAMPLE_NAME = "Sample station";
export const NO_ACCESS = "You don't have access to this station";
export const OFFLINE = "Station offline";
export const NO_STATIONS = "There are no stations to open yet";
export const SIGNED_OUT = "Your AgentPod sign-in has ended";
export const SIGN_IN_AGAIN = "Sign in again";
export const RETRY = "Retry";
export const CONNECT = "Connect your AgentPod";
export const OPEN_CONSOLE = "Open in the AgentPod console";
export const OPEN_SUPERPIPELINE = "Open in Superpipeline";
export const DISCONNECT = "Disconnect";
export const OPEN_CONSOLE_HINT = "Open the AgentPod console";
export const LIVE_OFF_NOTE = "Live mode connects this computer to your own AgentPod, and it is off. Turn it on in Settings, under Station computer.";
export const DESKTOP_ONLY_NOTE = SOURCE_DESKTOP_ONLY_NOTE;
export const NOT_CONFIGURED = "Set its address in Settings, under Station computer.";
export const TYPING_NEEDS_KEYBOARD = "Typing needs a keyboard";
/** The settings page the station's settings are on. */
export const SETTINGS_PAGE = "Station computer";
export const STATUS_WORDS: Record<string, string> = { running: "Running", stopped: "Stopped", error: "Error", unknown: "Unknown" };
/** The fixture notice every screen keeps (play_hud.gd's BANNER). */
export const FIXTURE_NOTICE = "Fixture data — not real agent state";

/** A desk: {target, kind, binding}, where `binding` is {} for a hot desk or {source: "agentpod", ref: <station ID>} for a station's own. */
export type Desk = Dict;

export class ComputerScreen extends Screen {
  /** The player chose to leave: F10, "Stand up", B held, or Esc. The screen removes itself after this; whoever opened it sends StopUsing. */
  readonly left = new Signal();
  /** "Connect your AgentPod" with live mode on, or "Sign in again". */
  readonly sign_in_requested = new Signal();
  /** "Disconnect", live: the sign-in code revokes the device and forgets it. */
  readonly disconnect_requested = new Signal();
  /** "Connect your AgentPod" with live mode off: Settings, at `page`. */
  readonly settings_requested = new Signal<[string]>();
  /**
   * The open station's console session changed status (`starting`,
   * `idle`, `working`, `waiting` or `ended`), as the Chat app last saw it:
   * the monitor's activity pulse follows it.
   */
  readonly chat_status_changed = new Signal<[string]>();
  /** The screen left the stack, however it left (Godot's `tree_exiting`). */
  readonly closed = new Signal();

  static readonly LEAVE_HOLD_S = LEAVE_HOLD_S;
  static readonly APPS = APPS;
  static readonly APP_IDS = APP_IDS;
  static readonly SAMPLE_NAME = SAMPLE_NAME;
  static readonly NO_ACCESS = NO_ACCESS;
  static readonly OFFLINE = OFFLINE;
  static readonly NO_STATIONS = NO_STATIONS;
  static readonly SIGNED_OUT = SIGNED_OUT;
  static readonly CONNECT = CONNECT;
  static readonly LIVE_OFF_NOTE = LIVE_OFF_NOTE;
  static readonly DESKTOP_ONLY_NOTE = DESKTOP_ONLY_NOTE;
  static readonly TYPING_NEEDS_KEYBOARD = TYPING_NEEDS_KEYBOARD;
  static readonly SETTINGS_PAGE = SETTINGS_PAGE;

  /** The desk: see `Desk`. */
  desk: Desk = {};
  source: StationSource | null = null;
  /** Watch mode: looking over a shoulder, with input off. */
  watch = false;
  /** The player's settings, for live mode and the configured addresses. */
  settings: Settings | null = null;
  /** Which device the player last used, for the controller's keyboard note. */
  glyphs: InputGlyphs | null = null;
  /** Where the Work app keeps which agent works at each station (see StationLinks); a test run keeps its own. */
  linksPath: string = StationLinks.PATH;
  /** The world's module, which the Terminal app's grid runs in. */
  module: CityModule | null = null;

  /**
   * Seams for what differs by device, which tests set: the platform
   * ("desktop", "web" or "mobile"), whether the screen is a touch screen,
   * how a URL opens, and how the system keyboard is brought up.
   */
  platform = ComputerScreen.currentPlatform();
  touch = typeof navigator !== "undefined" && (navigator.maxTouchPoints ?? 0) > 0;
  openUrl: (url: string) => void = (url) => {
    window.open(url, "_blank", "noopener");
  };
  /** A page brings up the system keyboard itself when a text field takes the focus. */
  showKeyboard: () => void = () => {};

  /** What the screen shows: "loading", "chooser", "message", "desktop" or "app". */
  state = "";
  /** The open station, a `FleetAgent`; {} before one opens. */
  station: Dict = {};
  /** The open app, or null on the desktop. */
  app: StationApp | null = null;
  /** The bezel's shape as last skinned, for tests. */
  bezelShape = "";
  /** The open station's console session status, as the Chat app last saw it, or "" before it has been seen; see `chat_status_changed`. */
  chatStatus = "";

  scrim!: HTMLElement;
  bezel!: HTMLElement;
  badge!: HTMLElement;
  watchingLabel!: HTMLElement;
  stationLabel!: HTMLElement;
  fixtureLabel!: HTMLElement;
  standUpButton!: HTMLButtonElement;
  screenPanel!: HTMLElement;
  loadingLabel!: HTMLElement;
  chooser!: HTMLElement;
  chooserList!: HTMLElement;
  message!: HTMLElement;
  messageLabel!: HTMLElement;
  messageButton!: HTMLButtonElement;
  desktop!: HTMLElement;
  deskName!: HTMLElement;
  deskPurpose!: HTMLElement;
  deskNode!: HTMLElement;
  statusChip!: HTMLElement;
  clock!: HTMLElement;
  appWindow!: HTMLElement;
  appTitle!: HTMLElement;
  /** While an app is open, the desktop's details in one line over it: the station, its status and the time. */
  appHeader!: HTMLElement;
  typingNote!: HTMLElement;
  desktopButton!: HTMLButtonElement;
  appHost!: HTMLElement;
  dockArea!: HTMLElement;
  dock!: HTMLElement;
  /** The focused dock app's reason for being greyed out, if it is. */
  dockHint!: HTMLElement;
  notice!: HTMLElement;
  connectButton!: HTMLButtonElement;
  consoleButton!: HTMLButtonElement;
  disconnectButton!: HTMLButtonElement;
  /** Offered with a note about a device not revoked: the console is where the player can revoke it. */
  consoleHintButton!: HTMLButtonElement;
  superpipelineButton!: HTMLButtonElement;
  footer!: HTMLElement;

  /** The stations the last list gave, in order. */
  private stations: Dict[] = [];
  /** The station list asked for and not yet answered, else 0. */
  private listCall = 0;
  /** Whether B is down, and for how long, for the half-second hold. */
  private bDown = false;
  private bHeld = 0.0;
  /** Set once the screen has begun leaving, so it leaves once. */
  private leaving = false;
  /** The message button's action: "sign_in" or "retry". */
  private messageAction = "";
  /** The controls whose neighbours the screen set itself (the dock's left and right), which the spatial ones leave alone. */
  private readonly fixedLinks = new Map<HTMLElement, Links>();
  private entered = false;

  /** "desktop", "web" or "mobile", from what the page runs on. */
  static currentPlatform(): string {
    if (typeof navigator !== "undefined" && /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent ?? "")) {
      return "mobile";
    }
    return "web";
  }

  /**
   * Whether "Look at screen" may open at `desk` from `source`: with the
   * sample, where an agent sits (`agentSits`); live, at a desk bound to a
   * station the source may see.
   */
  static mayWatch(desk: Desk, source: StationSource | null, agentSits: boolean): boolean {
    if (source === null || !source.LIVE) {
      return agentSits;
    }
    const ref = ComputerScreen.refOf(desk);
    return ref !== "" && source.maySee(ref);
  }

  /** A station's name as the computer shows it: Sample station's own, or the station's display name from its row. */
  static stationTitle(row: Dict, live: boolean): string {
    return stationTitle(row, live);
  }

  /** What the station is for, as far as its row says: its agent (where the title does not already name it), its harness and its workspace. */
  static stationPurpose(row: Dict, live: boolean): string {
    const parts: string[] = [];
    const agent = row.agentName !== null && row.agentName !== undefined ? String(row.agentName) : "";
    if (agent !== "" && agent !== ComputerScreen.stationTitle(row, live)) {
      parts.push(agent);
    }
    if (String(row.harness ?? "") !== "") {
      parts.push(`${row.harness} harness`);
    }
    if (row.workspacePath !== null && row.workspacePath !== undefined && String(row.workspacePath) !== "") {
      parts.push(String(row.workspacePath));
    }
    return parts.join(" · ");
  }

  /** The station's status chip: "Offline" when its node is, else its status. */
  static statusWord(row: Dict): string {
    if (String(row.nodeStatus ?? "online") === "offline") {
      return "Offline";
    }
    return STATUS_WORDS[String(row.status ?? "unknown")] ?? "Unknown";
  }

  /** The station a desk is bound to, or "" for a hot desk. */
  static refOf(desk: Desk): string {
    const binding = desk.binding;
    if (binding !== null && typeof binding === "object" && String(binding.source ?? "") === "agentpod") {
      return String(binding.ref ?? "");
    }
    return "";
  }

  /** The app `id` opens, as its own class; an unknown one is a placeholder that names itself. */
  static makeApp(id: string, module: CityModule | null = null): StationApp {
    const spec = ComputerScreen.appSpec(id);
    let made: StationApp;
    switch (id) {
      case "terminal":
        made = new TerminalApp(module);
        break;
      case "chat":
        made = new ChatApp();
        break;
      case "work":
        made = new WorkApp();
        break;
      case "files":
        made = new FilesApp();
        break;
      case "logs":
        made = new LogsApp();
        break;
      case "health":
        made = new HealthApp();
        break;
      case "changes":
        made = new ChangesApp();
        break;
      default:
        made = new StationApp();
    }
    made.name = String(spec?.name ?? "");
    made.appName = String(spec?.name ?? "");
    made.takesTyping = spec?.typing === true;
    return made;
  }

  private static appSpec(id: string): (typeof APPS)[number] | null {
    return APPS.find((s) => s.id === id) ?? null;
  }

  /**
   * Opens the computer at `desk` onto `source`, watching when `watch`.
   * Call after pushing. Called again with another source, it starts over
   * on that one.
   */
  open(desk: Desk, source: StationSource, watch = false): void {
    if (this.source !== null && this.source !== source && this.source.result.isConnected(this.onResult)) {
      this.source.result.disconnect(this.onResult);
    }
    this.desk = desk;
    this.source = source;
    this.watch = watch;
    if (this.standUpButton !== undefined) {
      this.start();
    }
  }

  // ---- Building ----

  override build(): void {
    this.root.classList.add("computer");
    this.scrim = h("div", "scrim");
    this.scrim.dataset.name = "Scrim";
    this.root.appendChild(this.scrim);
    this.bezel = h("div", "bezel");
    this.bezel.dataset.name = "Bezel";
    this.bezel.style.inset = `${BEZEL_INSET}px`;
    this.root.appendChild(this.bezel);
    this.bezel.appendChild(this.buildTopEdge());
    this.screenPanel = h("div", "computer-screen");
    this.screenPanel.dataset.name = "Screen";
    this.bezel.appendChild(this.screenPanel);
    const content = vbox("Content", 0);
    content.classList.add("computer-content");
    this.loadingLabel = label("Loading", "Starting…");
    this.loadingLabel.setAttribute("role", "status");
    content.append(this.loadingLabel, this.buildChooser(), this.buildMessage(), this.buildDesktop(), this.buildAppWindow());
    this.screenPanel.append(content, this.buildDock(), this.buildFooter());
    this.dialog(this.stationLabel);
    this.root.addEventListener("focusin", (e) => this.onFocusMoved(e.target instanceof HTMLElement ? e.target : null));
    this.enterTree();
    if (this.source !== null) {
      this.start();
    } else {
      // The source is still coming (the recording's first fetch): "Starting…".
      this.refreshBezel();
      this.refreshFooter();
      this.showView("loading");
    }
  }

  /** The bezel's top edge: the badge, "Watching", the station's name, the fixture notice and Stand up. */
  private buildTopEdge(): HTMLElement {
    const top = hbox("TopEdge", 12);
    top.classList.add("top-edge");
    this.badge = label("Badge", "Sample");
    this.watchingLabel = label("Watching", "Watching");
    this.watchingLabel.hidden = true;
    this.stationLabel = label("StationName", "");
    this.stationLabel.classList.add("expand", "clip");
    this.fixtureLabel = label("Fixture", FIXTURE_NOTICE);
    this.fixtureLabel.classList.add("fixture");
    this.standUpButton = this.makeButton("StandUp", "Stand up", () => this.leave());
    top.append(this.badge, this.watchingLabel, this.stationLabel, this.fixtureLabel, this.standUpButton);
    return top;
  }

  private buildChooser(): HTMLElement {
    this.chooser = vbox("Chooser", 12);
    const heading = label("Heading", "Choose a station");
    heading.setAttribute("role", "heading");
    heading.setAttribute("aria-level", "2");
    this.chooserList = h("ul", "vbox plain-list");
    this.chooserList.dataset.name = "Stations";
    this.chooserList.style.gap = "8px";
    this.chooserList.setAttribute("aria-label", "Choose a station");
    this.chooser.append(heading, this.chooserList);
    return this.chooser;
  }

  private buildMessage(): HTMLElement {
    this.message = vbox("Message", 12);
    this.messageLabel = label("Text", "");
    this.messageLabel.classList.add("wrap");
    this.messageLabel.setAttribute("role", "status");
    this.messageButton = this.makeButton("Action", RETRY, () => this.onMessageButton());
    this.messageButton.classList.add("shrink");
    this.message.append(this.messageLabel, this.messageButton);
    return this.message;
  }

  private buildDesktop(): HTMLElement {
    this.desktop = vbox("Desktop", 8);
    this.deskName = label("Name", "");
    this.deskName.setAttribute("role", "heading");
    this.deskName.setAttribute("aria-level", "2");
    this.deskPurpose = label("Purpose", "");
    this.deskPurpose.classList.add("wrap");
    this.deskNode = label("Node", "");
    const chips = hbox("Chips", 16);
    this.statusChip = label("Status", "");
    this.clock = label("Clock", ComputerScreen.clockText());
    chips.append(this.statusChip, this.clock);
    this.desktop.append(this.deskName, this.deskPurpose, this.deskNode, chips);
    return this.desktop;
  }

  /** An open app's window: its name, the keyboard note, the way back to the desktop, and the app. */
  private buildAppWindow(): HTMLElement {
    this.appWindow = vbox("AppWindow", 8);
    this.appWindow.classList.add("app-window");
    this.appWindow.setAttribute("role", "tabpanel");
    const bar = hbox("Bar", 12);
    bar.classList.add("app-bar");
    this.appTitle = label("Title", "");
    this.appTitle.classList.add("expand");
    this.appTitle.id = `app-title-${Math.random().toString(36).slice(2)}`;
    this.appWindow.setAttribute("aria-labelledby", this.appTitle.id);
    this.appHeader = label("Header", "");
    this.typingNote = label("TypingNote", TYPING_NEEDS_KEYBOARD);
    this.typingNote.hidden = true;
    this.desktopButton = this.makeButton("Desktop", "Desktop", () => this.showDesktop());
    bar.append(this.appTitle, this.appHeader, this.typingNote, this.desktopButton);
    this.appHost = vbox("App", 0);
    this.appHost.classList.add("app-host");
    this.appWindow.append(bar, this.appHost);
    return this.appWindow;
  }

  /** The dock: one button per app, and under it why the focused one is greyed out. A flow, so a narrow window wraps it. */
  private buildDock(): HTMLElement {
    this.dockArea = vbox("DockArea", 4);
    this.dockArea.classList.add("dock-area");
    this.dock = h("div", "dock");
    this.dock.dataset.name = "Dock";
    this.dock.setAttribute("role", "tablist");
    this.dock.setAttribute("aria-label", "Apps");
    for (const spec of APPS) {
      const b = this.makeButton(spec.name, spec.name, () => this.openApp(spec.id));
      b.dataset.appId = spec.id;
      b.setAttribute("role", "tab");
      b.setAttribute("aria-selected", "false");
      this.dock.appendChild(b);
    }
    // Left and right walk the dock, round from either end, however the
    // flow has wrapped it.
    const items = [...this.dock.children] as HTMLElement[];
    items.forEach((b, i) => {
      const links = { left: items[(i - 1 + items.length) % items.length], right: items[(i + 1) % items.length] };
      this.fixedLinks.set(b, links);
      this.link(b, links);
    });
    this.dockHint = label("DockHint", "");
    this.dockHint.setAttribute("aria-live", "polite");
    this.dockArea.append(this.dock, this.dockHint);
    return this.dockArea;
  }

  /** The footer: a notice, and "Connect your AgentPod" (the sample) or the products' own apps (live). */
  private buildFooter(): HTMLElement {
    this.footer = hbox("Footer", 12);
    this.footer.classList.add("footer");
    this.notice = label("Notice", "");
    this.notice.classList.add("expand", "wrap");
    this.notice.setAttribute("role", "status");
    this.connectButton = this.makeButton("Connect", CONNECT, () => this.onConnect());
    this.consoleButton = this.makeButton("Console", OPEN_CONSOLE, () => this.openConsole());
    this.superpipelineButton = this.makeButton("Superpipeline", OPEN_SUPERPIPELINE, () => this.openSuperpipeline());
    this.disconnectButton = this.makeButton("Disconnect", DISCONNECT, () => this.disconnect_requested.emit());
    this.consoleHintButton = this.makeButton("ConsoleHint", OPEN_CONSOLE_HINT, () => this.openConsoleHome());
    this.consoleHintButton.hidden = true;
    this.footer.append(this.notice, this.connectButton, this.consoleButton, this.superpipelineButton, this.disconnectButton, this.consoleHintButton);
    return this.footer;
  }

  /** A button every device can reach: the d-pad and Tab as well as the pointer. A greyed-out one keeps its place in the focus order, as Godot's does. */
  private makeButton(nodeName: string, text: string, action: () => void): HTMLButtonElement {
    const b = button(nodeName, text);
    b.addEventListener("click", () => {
      if (!ComputerScreen.isDisabled(b)) {
        action();
      }
    });
    return b;
  }

  /** Whether `b` is greyed out: a dock button is greyed out by `aria-disabled`, so the focus can still rest on it and say why. */
  static isDisabled(b: HTMLElement): boolean {
    return (b as HTMLButtonElement).disabled === true || b.getAttribute("aria-disabled") === "true";
  }

  // ---- Opening a station ----

  /** Asks the source for the stations, to choose from or to find the desk's. */
  private start(): void {
    const source = this.source as StationSource;
    this.leaving = false;
    this.closeApp();
    if (!source.result.isConnected(this.onResult)) {
      source.result.connect(this.onResult);
    }
    this.station = {};
    this.refreshBezel();
    this.refreshFooter();
    this.showView("loading");
    this.listCall = source.listStations();
  }

  private readonly onResult = (callId: number, ok: boolean, body: any, _status: number): void => {
    if (callId !== this.listCall) {
      return;
    }
    this.listCall = 0;
    if (!ok) {
      this.showError(body !== null && typeof body === "object" ? body : {});
      return;
    }
    this.stations = body !== null && typeof body === "object" && Array.isArray(body.agents) ? body.agents : [];
    const ref = ComputerScreen.refOf(this.desk);
    const live = this.source?.LIVE === true;
    if (!live && (ref !== "" || this.watch)) {
      // With the sample, every desk opens Sample station.
      if (this.stations.length === 0) {
        this.showMessage(NO_STATIONS, "retry");
      } else {
        this.openStation(this.stations[0]);
      }
    } else if (ref !== "") {
      for (const row of this.stations) {
        if (String(row.stationId ?? "") === ref) {
          this.openStation(row);
          return;
        }
      }
      this.showMessage(NO_ACCESS, "");
    } else if (this.watch) {
      // Live watch mode needs a bound desk; a hot desk has no station.
      this.showMessage(NO_ACCESS, "");
    } else {
      this.showChooser();
    }
  };

  /** A failure as the player reads it: signed out, no access, offline, or the error's one line; never a response body. */
  private showError(error: Dict): void {
    switch (String(error.kind ?? "failed")) {
      case "signed_out":
        this.showMessage(SIGNED_OUT, "sign_in");
        break;
      case "no_access":
        this.showMessage(NO_ACCESS, "");
        break;
      case "offline":
        this.showMessage(OFFLINE, "retry");
        break;
      default:
        this.showMessage(String(error.message ?? "Something went wrong"), "retry");
    }
  }

  private showMessage(text: string, action: string): void {
    this.messageLabel.textContent = text;
    this.messageAction = action;
    this.messageButton.hidden = action === "";
    this.messageButton.textContent = action === "sign_in" ? SIGN_IN_AGAIN : RETRY;
    this.showView("message");
    grabFocus(this.messageButton.hidden ? this.standUpButton : this.messageButton);
  }

  private onMessageButton(): void {
    if (this.messageAction === "sign_in") {
      this.sign_in_requested.emit();
    } else if (this.messageAction === "retry" && this.source !== null) {
      this.start();
    }
  }

  private showChooser(): void {
    this.chooserList.textContent = "";
    if (this.stations.length === 0) {
      this.showMessage(NO_STATIONS, "retry");
      return;
    }
    this.stations.forEach((row, i) => {
      const item = h("li");
      item.appendChild(this.makeButton(`Station${i}`, ComputerScreen.stationTitle(row, this.source?.LIVE === true), () => this.choose(i)));
      this.chooserList.appendChild(item);
    });
    this.showView("chooser");
    this.restyleButtons(this.chooserList);
    grabFocus(this.chooserButton(0));
  }

  /** What the message says ("You don't have access to this station", say). */
  messageText(): string {
    return this.messageLabel.textContent ?? "";
  }

  /** The chooser's station names, top to bottom. */
  chooserNames(): string[] {
    return [...this.chooserList.querySelectorAll("button")].map((b) => b.textContent ?? "");
  }

  chooserButton(index: number): HTMLButtonElement | null {
    return this.chooserList.querySelectorAll("button")[index] ?? null;
  }

  /** Opens the chooser's station `index`. */
  choose(index: number): void {
    if (this.state === "chooser" && index >= 0 && index < this.stations.length) {
      this.openStation(this.stations[index]);
    }
  }

  /** Opens `row`'s desktop. */
  openStation(row: Dict): void {
    if (String(row.stationId ?? "") !== String(this.station.stationId ?? "")) {
      // Another station's session: unknown until its chat says.
      this.onChatStatus("");
    }
    this.station = row;
    const live = this.source?.LIVE === true;
    this.deskName.textContent = ComputerScreen.stationTitle(row, live);
    this.deskPurpose.textContent = ComputerScreen.stationPurpose(row, live);
    this.deskNode.textContent = `Node: ${String(row.nodeName ?? "")} (${String(row.nodeStatus ?? "unknown")})`;
    this.statusChip.textContent = ComputerScreen.statusWord(row);
    this.refreshDock();
    this.refreshBezel();
    this.refreshFooter();
    this.showDesktop();
  }

  // ---- The desktop, the dock and the apps ----

  /** Back to the desktop, closing the open app. */
  showDesktop(): void {
    if (Object.keys(this.station).length === 0) {
      return;
    }
    this.closeApp();
    this.showView("desktop");
    for (const b of this.dockButtons()) {
      if (!ComputerScreen.isDisabled(b)) {
        grabFocus(b);
        break;
      }
    }
  }

  private dockButtons(): HTMLButtonElement[] {
    return [...this.dock.children] as HTMLButtonElement[];
  }

  /** Greys out each app whose station capability is missing, with why. */
  private refreshDock(): void {
    const capabilities: unknown[] = Array.isArray(this.station.capabilities) ? this.station.capabilities : [];
    for (const spec of APPS) {
      const b = this.dockButton(spec.id) as HTMLButtonElement;
      const missing = spec.capability !== "" && !capabilities.includes(spec.capability);
      b.setAttribute("aria-disabled", String(missing));
      b.title = missing ? spec.missing : "";
      b.dataset.reason = b.title;
    }
  }

  dockButton(id: string): HTMLButtonElement | null {
    return this.dockButtons().find((b) => b.dataset.appId === id) ?? null;
  }

  /** Why app `id` is greyed out, or "" when it is not. */
  dockReason(id: string): string {
    return this.dockButton(id)?.dataset.reason ?? "";
  }

  /** The dock's app names, left to right. */
  dockNames(): string[] {
    return this.dockButtons().map((b) => b.textContent ?? "");
  }

  /** Opens app `id` in the window, when the station has what it needs. */
  openApp(id: string): void {
    const b = this.dockButton(id);
    if (b === null || ComputerScreen.isDisabled(b) || !["desktop", "app"].includes(this.state)) {
      return;
    }
    this.closeApp();
    const app = ComputerScreen.makeApp(id, this.module);
    this.app = app;
    app.ui = this.ui;
    app.settings = this.settings;
    app.screen = this;
    app.sign_in_requested.connect(() => this.sign_in_requested.emit());
    if (app instanceof ChatApp) {
      app.status_changed.connect((status) => this.onChatStatus(status));
    } else if (app instanceof WorkApp) {
      app.linksPath = this.linksPath;
    }
    this.appHost.appendChild(app.root);
    app.setup(this.source as StationSource, this.station, this.watch);
    for (const [control, handler] of app.ownInputs) {
      this.onGuiInput(control, handler);
    }
    app.restyle();
    this.appTitle.textContent = app.appName;
    for (const d of this.dockButtons()) {
      d.setAttribute("aria-selected", String(d === b));
    }
    this.fillAppHeader();
    this.showView("app");
    this.refreshTypingNote();
    const target = app.typingTarget;
    if (target !== null && target.tabIndex >= 0 && focusable(target)) {
      grabFocus(target);
    } else {
      grabFocus(b);
    }
  }

  private onChatStatus(status: string): void {
    if (status === this.chatStatus) {
      return;
    }
    this.chatStatus = status;
    this.chat_status_changed.emit(status);
  }

  private closeApp(): void {
    const app = this.app;
    if (app === null) {
      return;
    }
    app.closing();
    for (const control of app.ownInputs.keys()) {
      this.guiInputs.delete(control);
    }
    app.root.remove();
    this.app = null;
    this.typingNote.hidden = true;
    for (const d of this.dockButtons()) {
      d.setAttribute("aria-selected", "false");
    }
  }

  private showView(view: string): void {
    this.state = view;
    this.loadingLabel.hidden = view !== "loading";
    this.chooser.hidden = view !== "chooser";
    this.message.hidden = view !== "message";
    this.desktop.hidden = view !== "desktop";
    this.appWindow.hidden = view !== "app";
    this.dockArea.hidden = !["desktop", "app"].includes(view);
    this.root.dataset.state = view;
    this.applyCompact();
  }

  // ---- The bezel and the footer ----

  private refreshBezel(): void {
    this.badge.textContent = this.source !== null ? this.source.label() : "Sample";
    this.watchingLabel.hidden = !this.watch;
    this.stationLabel.textContent = Object.keys(this.station).length > 0 ? ComputerScreen.stationTitle(this.station, this.source?.LIVE === true) : "Station computer";
    this.standUpButton.textContent = this.watch ? "Stop watching" : "Stand up";
  }

  /**
   * The sample always offers "Connect your AgentPod"; live, the footer
   * opens the station in the AgentPod console and Superpipeline instead,
   * and offers "Disconnect".
   */
  private refreshFooter(): void {
    const live = this.source !== null && this.source.LIVE;
    const open = Object.keys(this.station).length > 0;
    this.connectButton.hidden = live;
    this.consoleButton.hidden = !(live && open);
    this.superpipelineButton.hidden = !(live && open);
    this.disconnectButton.hidden = !(live && !this.watch);
    this.consoleButton.disabled = this.setting("console_url") === "";
    this.superpipelineButton.disabled = this.setting("superpipeline_url") === "";
    this.consoleButton.title = this.consoleButton.disabled ? NOT_CONFIGURED : "";
    this.superpipelineButton.title = this.superpipelineButton.disabled ? NOT_CONFIGURED : "";
  }

  private setting(key: string): any {
    if (this.settings === null) {
      return DEFAULTS.station[key];
    }
    return this.settings.getValue("station", key);
  }

  /**
   * "Connect your AgentPod": on a desktop build with live mode on, signing
   * in starts; with it off, the notice says what live mode is and Settings
   * opens at its page; on the web and phones, sign-in waits for a desktop.
   */
  private onConnect(): void {
    if (this.platform !== "desktop") {
      this.notice.textContent = DESKTOP_ONLY_NOTE;
      return;
    }
    if (this.setting("live") === true) {
      this.notice.textContent = "";
      this.sign_in_requested.emit();
      return;
    }
    this.notice.textContent = LIVE_OFF_NOTE;
    this.settings_requested.emit(SETTINGS_PAGE);
  }

  /** Shows the sign-in's news in the footer's notice, with the console offered where the player can revoke a device (`consoleHint`). */
  showStationNote(message: string, consoleHint = false): void {
    this.notice.textContent = message;
    this.consoleHintButton.hidden = !consoleHint;
    this.consoleHintButton.disabled = this.setting("console_url") === "";
    this.consoleHintButton.title = this.consoleHintButton.disabled ? NOT_CONFIGURED : "";
  }

  private openConsoleHome(): void {
    const base = String(this.setting("console_url") ?? "").replace(/\/+$/, "");
    if (base !== "") {
      this.openUrl(base);
    }
  }

  private openConsole(): void {
    const base = String(this.setting("console_url") ?? "").replace(/\/+$/, "");
    if (base === "" || Object.keys(this.station).length === 0) {
      return;
    }
    this.openUrl(`${base}/nodes/${encodeURIComponent(String(this.station.nodeId ?? ""))}/stations/${encodeURIComponent(String(this.station.stationId ?? ""))}`);
  }

  private openSuperpipeline(): void {
    const url = String(this.setting("superpipeline_url") ?? "");
    if (url !== "") {
      this.openUrl(url);
    }
  }

  // ---- Focus, typing and leaving ----

  /** Whether the player's input reaches the station: off in watch mode. */
  inputEnabled(): boolean {
    return !this.watch;
  }

  /** Whether the player has only a controller on a desktop, where typing into the terminal or chat needs a keyboard. */
  typingNeedsKeyboard(): boolean {
    return this.platform === "desktop" && !this.touch && this.glyphs !== null && this.glyphs.device === "pad";
  }

  private refreshTypingNote(): void {
    this.typingNote.hidden = !(this.app !== null && this.app.takesTyping && !this.watch && this.typingNeedsKeyboard());
  }

  /** Leaves: says so, once, and takes the screen off the stack. */
  leave(): void {
    if (this.leaving) {
      return;
    }
    this.leaving = true;
    this.bDown = false;
    this.left.emit();
    const stack = this.stack;
    if (stack !== null && stack.screens.includes(this)) {
      // The screens the computer opened over itself go with it.
      while (stack.top() !== this) {
        stack.remove(stack.top() as Screen);
      }
      stack.remove(this);
    }
  }

  /** The computer decides leaving itself (see `input`): what reaches the stack's Back here is Start, or an Esc a typing field let pass, and neither leaves. */
  override onBack(): boolean {
    return true;
  }

  /**
   * F10, B and Esc are read before any control sees them, so the rules
   * hold wherever the focus is: F10 leaves; B held LEAVE_HOLD_S leaves, and
   * a shorter press goes back to the desktop; Esc leaves unless a typing
   * field has the focus, which then gets it.
   */
  override input(event: InputEvent): boolean {
    const stack = this.stack;
    if (stack === null || !stack.screens.includes(this) || this.leaving) {
      return false;
    }
    const covered = stack.top() !== this;
    // B closes a list an app opened, before anything else.
    if (event.type === "joy_button" && event.button === JOY.B && PopupMenu.openMenu !== null && !covered && !this.bDown) {
      if (event.pressed) {
        PopupMenu.openMenu.close();
      }
      return true;
    }
    if (event.type === "joy_button" && event.button === JOY.B) {
      if (event.pressed && !this.bDown) {
        this.bDown = true;
        this.bHeld = 0.0;
      } else if (!event.pressed && this.bDown) {
        this.bDown = false;
        if (this.bHeld < LEAVE_HOLD_S && this.app !== null && !covered) {
          this.showDesktop();
        }
      }
      return !covered;
    }
    // The focus's neighbours are worked out where the controls stand now,
    // just before a move: an app opened or rows drawn since it arrived
    // have moved them.
    if (!covered && ["ui_up", "ui_down", "ui_left", "ui_right"].some((a) => isActionPressed(event, a, true))) {
      const focused = this.focusOwner();
      if (focused !== null) {
        this.linkWhereItStands(focused);
      }
    }
    if (event.type !== "key" || !event.pressed || event.echo) {
      return false;
    }
    const code = event.physical !== KEY.NONE ? event.physical : event.keycode;
    if (code === KEY.F1 + 9) {
      this.leave();
      return true;
    }
    if (code === KEY.ESCAPE && !covered && !StationApp.isTypingTarget(this.root.ownerDocument.activeElement)) {
      this.leave();
      return true;
    }
    return false;
  }

  override process(delta: number): void {
    if (this.bDown && !this.leaving) {
      this.bHeld += delta;
      if (this.bHeld >= LEAVE_HOLD_S) {
        this.leave();
      }
    }
    if (this.clock !== undefined && (!this.desktop.hidden || !this.appWindow.hidden)) {
      const now = ComputerScreen.clockText();
      if (this.clock.textContent !== now) {
        this.clock.textContent = now;
        this.fillAppHeader();
      }
    }
    this.app?.process(delta);
  }

  /** The time of day, hours and minutes, as the system tells it. */
  static clockText(): string {
    const d = new Date();
    return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
  }

  /** Computer mode for the router while the screen is on the stack, and the device watched for the keyboard (Godot's enter-tree notification). */
  private enterTree(): void {
    if (this.entered) {
      return;
    }
    this.entered = true;
    if (this.stack !== null && this.stack.router !== null) {
      this.stack.router.computerFocus = true;
    }
    this.stack?.changed.connect(this.onStackChanged);
    this.glyphs?.device_changed.connect(this.onDeviceChanged);
  }

  /** Off the stack (Godot's exit-tree notification): the router back in play mode, the streams closed. */
  override freed(): void {
    const stack = this.stack;
    if (stack !== null && stack.router !== null) {
      stack.router.computerFocus = false;
      // Back in play mode, the world takes input again if nothing else is open.
      const t = stack.top();
      stack.router.worldEnabled = t === null || t === this || t.wantsWorldInput();
    }
    stack?.changed.disconnect(this.onStackChanged);
    this.glyphs?.device_changed.disconnect(this.onDeviceChanged);
    if (this.source !== null && this.source.result.isConnected(this.onResult)) {
      this.source.result.disconnect(this.onResult);
    }
    if (this.app !== null) {
      this.app.closing();
    }
    this.entered = false;
    this.closed.emit();
  }

  /**
   * Covered, a B hold begun on the computer stops counting (its release may
   * never reach it); uncovered again, the footer takes whatever the screen
   * over it changed, such as the addresses set in Settings.
   */
  private readonly onStackChanged = (top: Screen | null): void => {
    if (top !== this) {
      this.bDown = false;
      this.bHeld = 0.0;
    } else if (this.built) {
      this.refreshFooter();
    }
  };

  /**
   * On a touch screen, a typing field brings up the system keyboard; on the
   * dock, the focused app's reason for being greyed out shows under it. The
   * focus's neighbours are worked out where they stand, as Godot's are.
   */
  private onFocusMoved(control: HTMLElement | null): void {
    if (control === null || !this.root.contains(control)) {
      return;
    }
    if (this.touch && !this.watch && StationApp.isTypingTarget(control)) {
      this.showKeyboard();
    }
    if (control.dataset.appId !== undefined) {
      this.dockHint.textContent = control.dataset.reason ?? "";
      this.applyCompact();
    }
    this.linkWhereItStands(control);
  }

  private readonly onDeviceChanged = (): void => {
    this.refreshTypingNote();
  };

  /**
   * Godot finds a control's neighbour by where the controls stand: the
   * nearest one that way. A page finds it by order, so the computer sets
   * the focused control's neighbours from the layout as the focus arrives
   * (`Screen.link`); the dock keeps its own left and right. Without a
   * layout (a test's document), the stack's order stands in.
   */
  private linkWhereItStands(control: HTMLElement): void {
    const from = control.getBoundingClientRect();
    if (from.width === 0 && from.height === 0) {
      return;
    }
    const all = this.focusables().filter((c) => c !== control);
    const rects = all.map((c) => c.getBoundingClientRect());
    const fixed = this.fixedLinks.get(control) ?? {};
    const best = (side: "top" | "bottom" | "left" | "right"): HTMLElement | undefined => {
      let found: HTMLElement | undefined;
      let least = Infinity;
      all.forEach((c, i) => {
        const r = rects[i];
        if (r.width === 0 && r.height === 0) {
          return;
        }
        let ahead: number;
        let across: number;
        if (side === "top" || side === "bottom") {
          ahead = side === "top" ? from.top - r.bottom : r.top - from.bottom;
          across = Math.max(0, Math.max(r.left, from.left) - Math.min(r.right, from.right));
        } else {
          ahead = side === "left" ? from.left - r.right : r.left - from.right;
          across = Math.max(0, Math.max(r.top, from.top) - Math.min(r.bottom, from.bottom));
        }
        // Wholly that way (a hair's overlap allowed), nearest first, and
        // the one most in line with the control among equals.
        if (ahead < -2) {
          return;
        }
        const score = Math.max(0, ahead) + 3 * across;
        if (score < least) {
          least = score;
          found = c;
        }
      });
      return found;
    };
    const links: Links = {};
    for (const side of ["top", "bottom", "left", "right"] as const) {
      links[side] = fixed[side] ?? best(side) ?? control;
    }
    this.links.set(control, links);
  }

  // ---- The skin ----

  /**
   * The bezel, from the style's `ui.bezel`, as CSS: a frame in its colour,
   * corner radius and margin, drawn as its `shape` says (its `edge`, where
   * it has one, the colour of its border):
   * - `crt`, a deep darker lip and a shadow, as a tube's plastic case;
   * - `glass`, see-through with a bright edge;
   * - `wood`, a broad frame of darker grain;
   * - `chunky`, a thick square frame with a hard blocky shadow;
   * - `inked`, a dark ink line round a light frame;
   * - `flat` and `plain` (or a shape a style names for itself), the colour
   *   alone, clean.
   * Godot's content margin is measured from the frame's outer edge; CSS's
   * padding from inside its border, so the border is taken off it.
   */
  static bezelBox(spec: Dict): { background: string; border: number; borderColour: string; radius: number; padding: number; shadow: string } {
    const colour = Color.hex(String(spec.colour ?? THEME_DEFAULT.bezel.colour));
    const edge = spec.edge !== undefined && spec.edge !== null ? Color.hex(String(spec.edge)) : null;
    let background = colour;
    let border = 0;
    let borderColour = colour;
    let radius = Math.trunc(Number(spec.radius ?? 0));
    let shadow = "none";
    switch (String(spec.shape ?? "plain")) {
      case "crt":
        border = 6;
        borderColour = edge ?? colour.darkened(0.35);
        shadow = "0 0 12px 0 rgb(0 0 0 / 0.45)";
        break;
      case "glass":
        background = colour.withAlpha(colour.a * 0.6);
        border = 2;
        borderColour = edge ?? colour.lightened(0.45);
        break;
      case "wood":
        border = 8;
        borderColour = edge ?? colour.darkened(0.3);
        shadow = "0 0 6px 0 rgb(0 0 0 / 0.3)";
        break;
      case "chunky":
        border = 10;
        radius = 0;
        borderColour = edge ?? colour.darkened(0.35);
        // A hard shadow a block down and across, not a soft one.
        shadow = "8px 8px 1px 0 rgb(0 0 0 / 0.35)";
        break;
      case "inked":
        border = 4;
        borderColour = edge ?? Color.hex("#1E2A44");
        break;
      default:
        break;
    }
    const margin = Number(spec.margin ?? 0);
    return { background: background.css(), border, borderColour: borderColour.css(), radius, padding: Math.max(0, margin - border), shadow };
  }

  override restyle(): void {
    const ui = this.ui;
    if (ui === null) {
      return;
    }
    const spec = ui.bezel();
    this.bezelShape = String(spec.shape ?? "plain");
    const box = ComputerScreen.bezelBox(spec);
    const s = this.bezel.style;
    s.background = box.background;
    s.border = box.border > 0 ? `${box.border}px solid ${box.borderColour}` : "0";
    s.borderRadius = `${box.radius}px`;
    s.padding = `${box.padding}px`;
    s.boxShadow = box.shadow;
    this.bezel.dataset.shape = this.bezelShape;
    const textSize = Math.trunc(Number(ui.spec.text_size ?? 20));
    // The bezel's words sit on its frame, not on the panel: light on a dark
    // frame, dark on a light one, whatever colour the style gives it.
    const onFrame = luminance(Color.hex(String(spec.colour ?? "#000000"))) < 0.5 ? "#FFFFFF" : "#1F2433";
    this.bezel.style.setProperty("--on-frame", onFrame);
    this.heading(this.deskName, textSize + 8);
    this.root.style.setProperty("--computer-compact-text", `${ui.fontSize(textSize - COMPACT_TEXT_STEP)}px`);
    this.root.style.setProperty("--computer-text", `${ui.fontSize(textSize)}px`);
    this.restyleButtons(this.root);
    this.applyCompact();
    if (this.app !== null) {
      this.app.ui = ui;
      this.app.restyle();
    }
  }

  /**
   * While an app is open it takes the bezel, so the terminal's 80 x 24
   * reads at 1280 x 720: the desktop gives way to one line of its details
   * over the app, the dock and the bezel's edge turn slim, and the
   * desktop's footer steps aside. Back on the desktop, everything is full
   * size again.
   */
  private applyCompact(): void {
    const ui = this.ui;
    if (ui === null || this.dock === undefined) {
      return;
    }
    const compact = this.state === "app";
    const textSize = Math.trunc(Number(ui.spec.text_size ?? 20));
    this.root.dataset.compact = String(compact);
    const height = compact ? COMPACT_HEIGHT : ui.buttonHeight();
    for (const b of [...this.dockButtons(), this.standUpButton, this.desktopButton]) {
      b.style.minHeight = `${height}px`;
      b.style.height = compact ? `${height}px` : "";
      b.style.fontSize = compact ? `${ui.fontSize(textSize - COMPACT_TEXT_STEP)}px` : "";
    }
    for (const l of [this.badge, this.watchingLabel, this.stationLabel]) {
      this.heading(l, compact ? textSize - COMPACT_TEXT_STEP : textSize);
    }
    for (const l of [this.appTitle, this.appHeader, this.typingNote]) {
      l.style.fontSize = `${ui.fontSize(textSize - COMPACT_TEXT_STEP)}px`;
    }
    this.dockHint.hidden = !(!compact || (this.dockHint.textContent ?? "") !== "");
    this.footer.hidden = compact;
  }

  /** `l` in the display face at `size`, or the body face where a pixel face would be too small (UiTheme.headingFont). */
  private heading(l: HTMLElement, size: number): void {
    const ui = this.ui;
    if (ui === null) {
      return;
    }
    l.style.fontFamily = ui.headingFont(size);
    l.style.fontSize = `${ui.headingSize(size)}px`;
    l.style.fontWeight = ui.headingFont(size) === ui.displayFont ? "var(--ui-weight-display, 700)" : "";
  }

  private fillAppHeader(): void {
    if (this.appHeader !== undefined && Object.keys(this.station).length > 0) {
      this.appHeader.textContent = `${this.deskName.textContent} · ${this.statusChip.textContent} · ${this.clock.textContent}`;
    }
  }

  /** Every button under `node` at the skin's button height. */
  restyleButtons(node: HTMLElement): void {
    if (this.ui === null) {
      return;
    }
    const height = this.ui.buttonHeight();
    for (const b of node.querySelectorAll<HTMLButtonElement>("button")) {
      b.style.minHeight = `${height}px`;
    }
  }

  /** Whether the screen shows `el` (for tests: Godot's `is_visible_in_tree`). */
  static shown(el: Element | null): boolean {
    return shown(el);
  }
}
