// Follows city/godot/core/station/apps/health_app.gd.
//
// The Health app: whether the station's agent is running, its cpu, memory,
// disk and uptime, and whether its node is online (the console's health
// tab), read every 5 s while the app shows.
//
// Start, Stop and Restart each ask first, naming the station; live, each
// also says that it is real. After a refusal that asking again cannot mend
// (signed out, no access), it stops reading. The answer is the health after
// the action, which shows at once. Watching offers none of them.
//
// In the page the readings are a description list: each reading's name,
// then its value.

import type { Dict } from "../../gd";
import { h } from "../../ui/screen";
import { StationApp, capitalize, hbox, label } from "../app";

/** How often the reading refreshes while the app shows, in seconds. */
export const REFRESH_SECONDS = 5.0;
/** Each reading's key and its name, top to bottom. */
export const FIELDS: [string, string][] = [
  ["status", "Agent"],
  ["cpu", "CPU"],
  ["memory", "Memory"],
  ["disk", "Disk"],
  ["uptime", "Uptime"],
  ["node", "Node"],
];
export const NONE = "—";
/** The failure line's keys for the reading and the lifecycle actions. */
export const READING = "reading";
export const LIFECYCLE = "lifecycle";
/** From this width, in pixels, the readings go two a row. */
export const WIDE = 1000.0;
export const NO_LIFECYCLE = "This station does not let its agent be started or stopped (lifecycle)";
export const VERBS: Record<string, string> = { start: "Start", stop: "Stop", restart: "Restart" };
/** What live Stop and Restart add to their question. */
export const REAL: Record<string, string> = {
  start: "This is real: the agent on it starts.",
  stop: "This is real: the agent on it stops.",
  restart: "This is real: the agent on it restarts.",
};

export class HealthApp extends StationApp {
  static readonly REFRESH_SECONDS = REFRESH_SECONDS;
  static readonly FIELDS = FIELDS;
  static readonly NONE = NONE;
  static readonly NO_LIFECYCLE = NO_LIFECYCLE;
  static readonly VERBS = VERBS;
  static readonly REAL = REAL;

  /** The last reading, a `StationHealth`. */
  health: Dict = {};
  /** Whether it reads every REFRESH_SECONDS: off after a refusal that asking again cannot mend, on again after any reading that works. */
  polling = true;
  startButton!: HTMLButtonElement;
  stopButton!: HTMLButtonElement;
  restartButton!: HTMLButtonElement;
  /** The station's note, when its reading carries one. */
  noteLabel!: HTMLElement;
  readings!: HTMLElement;

  /** Each reading's value label, by key. */
  private values = new Map<string, HTMLElement>();
  private names: HTMLElement[] = [];
  /** Seconds since the last refresh. */
  private since = 0.0;
  /** The reading asked for and not yet answered, else 0. */
  private healthCall = 0;
  /** The action asked for and not yet answered, else "". */
  private acting = "";

  override build(): void {
    this.root.classList.add("health-app");
    this.readings = h("dl", "readings");
    this.readings.dataset.name = "Readings";
    this.readings.dataset.columns = "2";
    for (const [key, name] of FIELDS) {
      const nameLabel = h("dt", "label", name);
      this.readings.appendChild(nameLabel);
      this.names.push(nameLabel);
      const valueLabel = h("dd", "label", NONE);
      valueLabel.dataset.name = capitalize(key);
      this.readings.appendChild(valueLabel);
      this.values.set(key, valueLabel);
    }
    this.root.appendChild(this.readings);
    // Two readings a row where the app is wide, so it stays short enough for
    // a short window; one a row where it is narrow.
    if (typeof ResizeObserver !== "undefined") {
      new ResizeObserver(() => {
        this.readings.dataset.columns = this.root.clientWidth >= WIDE ? "4" : "2";
      }).observe(this.root);
    }
    this.noteLabel = label("Note");
    this.noteLabel.hidden = true;
    this.noteLabel.classList.add("wrap");
    this.root.appendChild(this.noteLabel);
    const actions = hbox("Actions", 12);
    this.startButton = this.makeButton("Start", VERBS.start, () => this.ask("start"));
    this.stopButton = this.makeButton("Stop", VERBS.stop, () => this.ask("stop"));
    this.restartButton = this.makeButton("Restart", VERBS.restart, () => this.ask("restart"));
    actions.append(this.startButton, this.stopButton, this.restartButton);
    actions.hidden = this.readOnly;
    this.root.appendChild(actions);
    this.source.stations.connect(this.onStations);
    this.showNode(this.station);
    // Until the first reading, the station's row says whether it runs.
    this.health = { running: String(this.station.status ?? "") === "running" };
    this.refreshButtons();
    this.refresh();
  }

  override restyle(): void {
    super.restyle();
    const ui = this.ui;
    if (ui === null) {
      return;
    }
    for (const l of this.values.values()) {
      l.style.fontFamily = ui.headingFont(this.textSize());
      l.style.fontSize = `${ui.headingSize(this.textSize())}px`;
      l.style.fontWeight = ui.headingFont(this.textSize()) === ui.displayFont ? "var(--ui-weight-display, 700)" : "";
    }
  }

  override closing(): void {
    if (this.source !== undefined && this.source.stations.isConnected(this.onStations)) {
      this.source.stations.disconnect(this.onStations);
    }
    super.closing();
  }

  /** What reading `key` shows ("status", "cpu", "memory", "disk", "uptime" or "node"). */
  value(key: string): string {
    return this.values.get(key)?.textContent ?? "";
  }

  // ---- Reading ----

  /** Asks for a reading, unless one is already on its way. */
  refresh(): void {
    if (this.healthCall !== 0) {
      return;
    }
    this.since = 0.0;
    this.healthCall = this.source.health(this.stationId());
    this.request(this.healthCall, (ok, body, status) => this.onHealth(ok, body, status));
  }

  private onHealth(ok: boolean, body: any, _status: number): void {
    this.healthCall = 0;
    if (!ok) {
      this.showError(body !== null && typeof body === "object" ? body : {}, () => this.refresh(), READING);
      // Signed out or refused, asking every 5 s only asks to be refused.
      if (["signed_out", "no_access"].includes(String(body !== null && typeof body === "object" ? (body.kind ?? "") : ""))) {
        this.polling = false;
      }
      return;
    }
    this.polling = true;
    this.clearError(READING);
    this.showHealth(body);
  }

  /** Every REFRESH_SECONDS while the app shows, until it closes or a refusal stops it. */
  override process(delta: number): void {
    super.process(delta);
    if (this.closed || !this.polling || !this.isVisibleInTree()) {
      return;
    }
    this.since += delta;
    if (this.since >= REFRESH_SECONDS) {
      this.since = 0.0;
      this.refresh();
    }
  }

  /** Shows reading `reading`, a `StationHealth`. */
  showHealth(reading: unknown): void {
    if (reading === null || typeof reading !== "object" || Array.isArray(reading)) {
      return;
    }
    this.health = reading as Dict;
    const health = this.health;
    this.valueLabel("status").textContent = health.running === true ? "Running" : "Stopped";
    const cpu: unknown = health.cpuPct;
    this.valueLabel("cpu").textContent = cpu === null || cpu === undefined ? NONE : `${Number(cpu).toFixed(1)}%`;
    this.valueLabel("memory").textContent = HealthApp.sizeOrNone(health.memBytes);
    this.valueLabel("disk").textContent = HealthApp.sizeOrNone(health.diskBytes);
    this.valueLabel("uptime").textContent = HealthApp.formatUptime(health.uptimeSec);
    const note: unknown = health.note;
    this.noteLabel.hidden = note === null || note === undefined || String(note) === "";
    this.noteLabel.textContent = !this.noteLabel.hidden ? String(note) : "";
    this.refreshButtons();
  }

  valueLabel(key: string): HTMLElement {
    return this.values.get(key) as HTMLElement;
  }

  private static sizeOrNone(sizeBytes: unknown): string {
    return sizeBytes === null || sizeBytes === undefined ? NONE : StationApp.formatBytes(Math.trunc(Number(sizeBytes)));
  }

  /** Uptime as people read it: seconds, minutes, hours and minutes, or days and hours. */
  static formatUptime(seconds: unknown): string {
    if (seconds === null || seconds === undefined) {
      return NONE;
    }
    const s = Math.trunc(Number(seconds));
    if (s < 60) {
      return `${s} s`;
    }
    if (s < 3600) {
      return `${Math.trunc(s / 60)} min`;
    }
    if (s < 86400) {
      return `${Math.trunc(s / 3600)} h ${Math.trunc((s % 3600) / 60)} min`;
    }
    return `${Math.trunc(s / 86400)} d ${Math.trunc((s % 86400) / 3600)} h`;
  }

  /** The node's state, from the station list. */
  private showNode(row: Dict): void {
    this.valueLabel("node").textContent = String(row.nodeStatus ?? "online") === "offline" ? "Offline" : "Online";
  }

  private readonly onStations = (rows: Dict[]): void => {
    for (const row of rows) {
      if (row !== null && typeof row === "object" && String(row.stationId ?? "") === this.stationId()) {
        this.showNode(row);
      }
    }
  };

  // ---- Start, Stop and Restart ----

  /** Start only while stopped, Stop only while running, and none of them while one is under way, or where the station does not offer lifecycle. */
  private refreshButtons(): void {
    const offered = Array.isArray(this.station.capabilities) && this.station.capabilities.includes("lifecycle");
    const running = this.health.running === true;
    const busy = this.acting !== "";
    this.startButton.disabled = !offered || busy || running;
    this.stopButton.disabled = !offered || busy || !running;
    this.restartButton.disabled = !offered || busy;
    for (const b of [this.startButton, this.stopButton, this.restartButton]) {
      b.title = !offered ? NO_LIFECYCLE : "";
    }
  }

  /** Asks before `action` ("start", "stop" or "restart"), naming the station; live, each says it is real. */
  ask(action: string): void {
    if (this.readOnly || VERBS[action] === undefined) {
      return;
    }
    let question = `${VERBS[action]} ${this.stationName()}?`;
    if (this.source.LIVE && REAL[action] !== undefined) {
      question += " " + REAL[action];
    }
    this.askFirst(question, VERBS[action], () => this.act(action));
  }

  /** Does the action asked about. */
  private act(action: string): void {
    this.acting = action;
    this.refreshButtons();
    this.request(this.source.lifecycle(this.stationId(), action), (ok, body, status) => this.onLifecycle(ok, body, status, action));
  }

  /** The answer is the health after the action. */
  private onLifecycle(ok: boolean, body: any, _status: number, action: string): void {
    this.acting = "";
    if (!ok) {
      this.refreshButtons();
      this.showError(body !== null && typeof body === "object" ? body : {}, () => this.ask(action), LIFECYCLE);
      return;
    }
    this.clearError(LIFECYCLE);
    this.showHealth(body);
  }
}
