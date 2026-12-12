// Follows city/godot/tests/station_stubs.gd.
//
// What the station computer's app tests share: a stub source whose every
// answer the test scripts, the streams it hands out (each recording what
// the app sends), station rows of the protocol's shape, and helpers that
// open an app as the computer would. `station_apps.test.ts`,
// `chat_app.test.ts` and `work_app.test.ts` use it; it is not a test.
//
// Godot's tests wait a frame with `await runner.process_frame`, which runs
// every node's `_process` and the scene tree's timers. Here a frame
// (`settle`) runs each app's and computer's `process` and the sample's
// `ManualClock`, a 60th of a second each: nothing waits in real time.

import type { Dict } from "../src/core/gd";
import type { CityModule } from "../src/core/city_world";
import { StationApp } from "../src/core/station/app";
import { ComputerScreen } from "../src/core/station/computer_screen";
import { LogsApp } from "../src/core/station/apps/logs_app";
import { TerminalApp } from "../src/core/station/apps/terminal_app";
import { WorkApp } from "../src/core/station/apps/work_app";
import { ManualClock, SampleSource } from "../src/core/station/sample_source";
import { StationSource } from "../src/core/station/source";
import { BoardStream, ChatStream, LogsStream, TerminalStream } from "../src/core/station/stream";
import { MemoryStore, Settings } from "../src/core/ui/settings";
import { UiTheme } from "../src/core/ui/ui_theme";
import type { Dict as StyleDict } from "../src/core/gd";
import { cityModule, sampleFiles } from "./suite";

export const ESC = "\u001b";
export const EVERY_CAPABILITY = ["health", "logs", "fs.read", "terminal", "lifecycle", "acp", "changeset"];

/** One call the stub was asked: its method, its arguments and its ID. */
export interface StubCall {
  method: string;
  args: unknown[];
  id: number;
}

/** A source whose calls wait for the test to answer them, and whose streams the test drives. It records every call. */
export class StubSource extends StationSource {
  live = false;
  /** Every call, in order. */
  calls: StubCall[] = [];
  terminals: StubTerminal[] = [];
  logStreams: StubLogs[] = [];
  chats: StubChat[] = [];
  boardStreams: StubBoard[] = [];
  /** The agent a station's Work app finds already linked, by station ID. */
  builtInLinks: Record<string, string> = {};

  protected override isLive(): boolean {
    return this.live;
  }

  private record(method: string, args: unknown[]): number {
    const id = this.newCallId();
    this.calls.push({ method, args, id });
    return id;
  }

  /** The calls to `method`, in order. */
  callsTo(method: string): StubCall[] {
    return this.calls.filter((c) => c.method === method);
  }

  last(method: string): StubCall | null {
    const made = this.callsTo(method);
    return made.length > 0 ? made[made.length - 1] : null;
  }

  /** Answers the last call to `method`. */
  reply(method: string, body: unknown): void {
    this.result.emit((this.last(method) as StubCall).id, true, body, 200);
  }

  /** Fails the last call to `method` with an error of `kind`. */
  refuse(method: string, kind: string, message = "refused", status = 502): void {
    this.result.emit((this.last(method) as StubCall).id, false, StationSource.makeError(kind, message), status);
  }

  override builtInAgentLink(stationId: string): string {
    return this.builtInLinks[stationId] ?? "";
  }

  listStations(): number {
    return this.record("list_stations", []);
  }
  health(stationId: string): number {
    return this.record("health", [stationId]);
  }
  files(stationId: string, path: string): number {
    return this.record("files", [stationId, path]);
  }
  file(stationId: string, path: string, maxBytes: number): number {
    return this.record("file", [stationId, path, maxBytes]);
  }
  lifecycle(stationId: string, action: string): number {
    return this.record("lifecycle", [stationId, action]);
  }
  changesetStatus(stationId: string, base: string): number {
    return this.record("changeset_status", [stationId, base]);
  }
  changesetDiff(stationId: string, side: string, path: string): number {
    return this.record("changeset_diff", [stationId, side, path]);
  }
  openLogs(_stationId: string): LogsStream {
    const stream = new StubLogs();
    this.logStreams.push(stream);
    return stream;
  }
  openTerminal(_stationId: string): TerminalStream {
    const stream = new StubTerminal();
    this.terminals.push(stream);
    return stream;
  }
  openChat(stationId: string, mode: string, newSession = false): ChatStream {
    this.record("open_chat", [stationId, mode, newSession]);
    const stream = new StubChat();
    this.chats.push(stream);
    return stream;
  }
  watchChat(stationId: string): ChatStream {
    this.record("watch_chat", [stationId]);
    const stream = new StubChat();
    this.chats.push(stream);
    return stream;
  }
  endChat(sessionId: string): number {
    return this.record("end_chat", [sessionId]);
  }
  boards(): number {
    return this.record("boards", []);
  }
  board(boardId: string): BoardStream {
    this.record("board", [boardId]);
    const stream = new StubBoard();
    stream.boardId = boardId;
    this.boardStreams.push(stream);
    return stream;
  }
  agents(): number {
    return this.record("agents", []);
  }
  cardActivities(boardId: string, cardId: string): number {
    return this.record("card_activities", [boardId, cardId]);
  }
  moveCard(boardId: string, cardId: string, toStage: string): number {
    return this.record("move_card", [boardId, cardId, toStage]);
  }
  resolveGate(boardId: string, gateId: string, decision: string, comment: string): number {
    return this.record("resolve_gate", [boardId, gateId, decision, comment]);
  }
  answer(boardId: string, elicitationId: string, option: string, text: string): number {
    return this.record("answer", [boardId, elicitationId, option, text]);
  }
}

/** A terminal the test drives: it records what the app sends. */
export class StubTerminal extends TerminalStream {
  inputs: string[] = [];
  resizes: [number, number][] = [];
  /** Raw keystrokes sent as bytes (a NUL). */
  bytesSent: number[] = [];

  sendInput(text: string): void {
    this.inputs.push(text);
  }
  sendBytes(bytes: Uint8Array): boolean {
    this.bytesSent.push(...bytes);
    return true;
  }
  sendResize(cols: number, rows: number): void {
    this.resizes.push([cols, rows]);
  }
  close(): void {
    this.setState("closed");
  }
  open(): void {
    this.setState("open");
  }
  /** Everything sent, joined. */
  sent(): string {
    return this.inputs.join("");
  }
  /** Sets a state, as a connection would. */
  to(state: "connecting" | "open" | "offline" | "closed"): void {
    this.setState(state);
  }
}

export class StubLogs extends LogsStream {
  close(): void {
    this.setState("closed");
  }
  open(): void {
    this.setState("open");
  }
  to(state: "connecting" | "open" | "offline" | "closed"): void {
    this.setState(state);
  }
}

/** A console session the test drives: it records what the app sends, and plays the hub's side. */
export class StubChat extends ChatStream {
  prompts: string[] = [];
  cancels = 0;
  /** Each permission answer, [request_seq, option_id]. */
  answers: [number, string][] = [];
  modes: string[] = [];

  prompt(text: string): void {
    this.prompts.push(text);
  }
  cancel(): void {
    this.cancels += 1;
  }
  answer(requestSeq: number, optionId: string): void {
    this.answers.push([requestSeq, optionId]);
  }
  setMode(mode: string): void {
    this.modes.push(mode);
  }
  close(): void {
    this.setState("closed");
  }
  open(): void {
    this.setState("open");
  }
  to(state: "connecting" | "open" | "offline" | "closed"): void {
    this.setState(state);
  }
  /** Opens and replays `events` after the session row, as the hub does. */
  replay(row: Dict, events: Dict[]): void {
    this.open();
    this.session.emit(row);
    let last = 0;
    for (const e of events) {
      this.event.emit(e);
      last = Math.max(last, Math.trunc(Number(e.seq)));
    }
    this.replayDone.emit(last);
  }
}

/** A board channel the test drives. */
export class StubBoard extends BoardStream {
  boardId = "";
  close(): void {
    this.setState("closed");
  }
  open(): void {
    this.setState("open");
  }
  to(state: "connecting" | "open" | "offline" | "closed"): void {
    this.setState(state);
  }
  /** Opens with `state` as its snapshot, as a (re)connection does. */
  sendSnapshot(state: Dict): void {
    this.open();
    this.snapshot.emit(state);
  }
}

/** A source whose terminal is already open when handed over, as a live one reusing its connection could be. */
export class OpenTerminalSource extends StubSource {
  override openTerminal(stationId: string): TerminalStream {
    const stream = super.openTerminal(stationId) as StubTerminal;
    stream.open();
    return stream;
  }
}

/** A `FleetAgent` of the protocol's shape. */
export function stationRow(capabilities: string[] = EVERY_CAPABILITY, nodeStatus = "online"): Dict {
  return {
    stationId: "stn_a", nodeId: "node_1", nodeName: "node-one", agentName: "Build box",
    harness: "claude-code", kind: "leaf", nodeStatus, agentVersion: "1.0.0",
    latestVersion: "1.0.0", updateAvailable: false, capabilities: [...capabilities],
    workspacePath: "/work/repo", status: "running", cpuPct: 1.0, memBytes: 1000, uptimeSec: 60,
  };
}

/** Sample station's own row, as its list gives it. */
export function sampleRow(): Dict {
  const fleet = JSON.parse(new TextDecoder().decode(sampleFiles().read("sample_station/station.json") as Uint8Array));
  return fleet.agents[0];
}

/** What a test steps a frame at a time: each sample's clock, each app and computer shown. */
export const stepped = { clocks: [] as ManualClock[], apps: [] as StationApp[], computers: [] as ComputerScreen[], fits: [] as TerminalApp[] };

/** A source that plays the recording quickly: a recorded second passes in a millisecond. */
export function sample(): SampleSource {
  const clock = new ManualClock();
  stepped.clocks.push(clock);
  const source = new SampleSource(sampleFiles(), clock);
  source.speed = 1000.0;
  return source;
}

/** The player's settings, empty, kept in memory. */
export function freshSettings(): Settings {
  const s = new Settings(new MemoryStore());
  s.loadFile();
  return s;
}

let module: CityModule | null = null;

/** The world's module, which the Terminal app's grid runs in. */
export async function stationModule(): Promise<CityModule> {
  module ??= await cityModule();
  return module;
}

/** The links store a Work app keeps its station's agent in, during a test. */
export function linkStore(): MemoryStore {
  return new MemoryStore();
}

/** Makes app `id` as the computer would, in a window of `size`. */
export async function open(
  id: string,
  source: StationSource,
  row: Dict,
  readOnly = false,
  settings: Settings | null = null,
  size = { x: 1200, y: 640 },
  style: StyleDict = {},
  links: MemoryStore | null = null,
): Promise<StationApp> {
  const app = ComputerScreen.makeApp(id, await stationModule());
  app.ui = UiTheme.fromStyle(style);
  app.settings = settings;
  if (app instanceof TerminalApp) {
    // Godot lays the app out at its size a frame after it is shown, and
    // the terminal fits itself then (its view's `resized`).
    app.sizeOf = () => ({ x: 0, y: 0 });
  } else if (app instanceof LogsApp) {
    app.heightOf = () => size.y - 60;
  } else if (app instanceof WorkApp) {
    app.linksPath = "test_station_links";
    app.linkStorage = links ?? linkStore();
  }
  document.body.appendChild(app.root);
  app.setup(source, row, readOnly);
  app.restyle();
  stepped.apps.push(app);
  if (app instanceof TerminalApp) {
    app.sizeOf = () => size;
    stepped.fits.push(app);
  }
  return app;
}

/** Lets the app go as the computer does; its stream closes. */
export function close(app: StationApp): void {
  const streams: { state: string }[] = [];
  if (app instanceof TerminalApp || app instanceof LogsApp) {
    if (app.stream !== null) {
      streams.push(app.stream);
    }
  }
  app.closing();
  app.root.remove();
  stepped.apps = stepped.apps.filter((a) => a !== app);
  for (const stream of streams) {
    if (stream.state !== "closed") {
      throw new Error("closing the app closes its stream");
    }
  }
}

/** One frame (Godot's `process_frame`): every clock, app and computer stepped a 60th of a second. */
export function frame(): void {
  for (const t of stepped.fits.splice(0)) {
    if (!t.closed) {
      t.fit();
    }
  }
  for (const c of stepped.clocks) {
    c.frame(1 / 60);
  }
  for (const c of stepped.computers) {
    if (c.stack !== null) {
      c.process(1 / 60);
    }
  }
  for (const a of stepped.apps) {
    if (!a.closed) {
      a.process(1 / 60);
    }
  }
}

export function settle(n = 3): void {
  for (let f = 0; f < n; f++) {
    frame();
  }
}

/** Steps frame by frame until `condition` holds, for at most `frames`. */
export function until(condition: () => boolean, frames = 3000): boolean {
  for (let i = 0; i < frames; i++) {
    if (condition()) {
      return true;
    }
    frame();
  }
  return condition();
}

/** Forgets what earlier tests left to step. */
export function resetStepped(): void {
  stepped.clocks = [];
  stepped.apps = [];
  stepped.computers = [];
  stepped.fits = [];
  document.body.replaceChildren();
}
