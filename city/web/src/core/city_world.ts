// The world core in the page: city/crates/city-web's module, behind the
// methods `CityWorld` has in Godot (city/crates/city-godot/src/lib.rs), with
// the same JSON in and out. This is the only file that touches the module's
// memory; it is written from the contract in city/crates/city-web/README.md.
//
// Strings go in as (ptr, len) pairs the caller allocates and frees; every
// string or array comes back as a result block (a little-endian u32 length,
// four zero bytes, then the bytes) that the caller frees. Memory can grow
// during any call, so views are made afresh after each.

interface Exports {
  memory: WebAssembly.Memory;
  city_alloc(len: number): number;
  city_free(ptr: number, len: number): void;
  city_world_new(): number;
  city_world_free(handle: number): number;
  city_world_load(handle: number, mp: number, ml: number, fp: number, fl: number, seed: bigint, crowd: bigint): number;
  city_world_step(handle: number): bigint;
  city_world_tick(handle: number): bigint;
  city_world_set_operator(handle: number, on: number): number;
  city_world_project_json(handle: number, vp: number, vl: number): number;
  city_world_layout_json(handle: number): number;
  city_world_set_fixture_file(handle: number, np: number, nl: number, cp: number, cl: number): number;
  city_world_panel_json(handle: number, tp: number, tl: number): number;
  city_world_catalogue_json(handle: number): number;
  city_world_grid_answers(handle: number): number;
  city_world_join(handle: number, ap: number, al: number, lp: number, ll: number): number;
  city_world_command(handle: number, jp: number, jl: number): number;
  city_world_board(handle: number): number;
  city_world_alight(handle: number): number;
  city_world_take_player_events(handle: number): number;
  city_world_leave(handle: number): number;
  city_world_input_log_jsonl(handle: number): number;
  city_world_viewer(handle: number): number;
  city_world_set_checking(handle: number, on: number): number;
  city_world_violations_json(handle: number): number;
  city_world_replay_json(handle: number): number;
  // The terminal grid (term_grid.ts): `TermGrid`'s methods.
  city_term_new(): number;
  city_term_free(handle: number): number;
  city_term_setup(handle: number, cols: number, rows: number): number;
  city_term_feed(handle: number, bp: number, bl: number): number;
  city_term_resize(handle: number, cols: number, rows: number): number;
  city_term_size(handle: number): number;
  city_term_changed_rows(handle: number): number;
  city_term_row_runs(handle: number, row: number): number;
  city_term_cursor(handle: number): number;
  city_term_cursor_visible(handle: number): number;
  city_term_alternate_screen(handle: number): number;
  city_term_application_cursor(handle: number): number;
  city_term_bracketed_paste(handle: number): number;
  city_term_title(handle: number): number;
  city_term_scrollback(handle: number, lines: number): number;
  city_term_scrollback_offset(handle: number): number;
}

const RESULT_HEADER = 8;

/** The instantiated module: one per page, shared by every world. */
export class CityModule {
  private readonly encoder = new TextEncoder();
  private readonly decoder = new TextDecoder("utf-8", { fatal: true });

  private constructor(readonly wasm: Exports) {}

  /** Instantiates the module from its bytes. It imports nothing. */
  static async fromBytes(bytes: BufferSource): Promise<CityModule> {
    const { instance } = await WebAssembly.instantiate(bytes, {});
    return new CityModule(instance.exports as unknown as Exports);
  }

  /** Instantiates the module as it downloads. */
  static async fromResponse(response: Response | Promise<Response>): Promise<CityModule> {
    const r = await response;
    if (!r.ok) {
      throw new Error(`the world module did not load: ${r.status} ${r.statusText}`);
    }
    if (typeof WebAssembly.instantiateStreaming === "function" && (r.headers.get("content-type") ?? "").includes("application/wasm")) {
      const { instance } = await WebAssembly.instantiateStreaming(r, {});
      return new CityModule(instance.exports as unknown as Exports);
    }
    return CityModule.fromBytes(await r.arrayBuffer());
  }

  /**
   * Calls `fn` with each string of `args` copied into the module's memory as
   * (ptr, len), and frees the copies afterwards. A `Uint8Array` goes in as
   * its bytes, the same way.
   */
  call<T>(fn: (...flat: never[]) => T, ...args: (string | Uint8Array | number | bigint)[]): T {
    const owned: [number, number][] = [];
    const flat: (number | bigint)[] = [];
    try {
      for (const arg of args) {
        if (typeof arg !== "string" && !(arg instanceof Uint8Array)) {
          flat.push(arg);
          continue;
        }
        const bytes = typeof arg === "string" ? this.encoder.encode(arg) : arg;
        const ptr = this.wasm.city_alloc(bytes.length) >>> 0;
        if (ptr === 0) {
          throw new Error("the world module is out of memory");
        }
        owned.push([ptr, bytes.length]);
        new Uint8Array(this.wasm.memory.buffer, ptr, bytes.length).set(bytes);
        flat.push(ptr, bytes.length);
      }
      return (fn as (...flat: (number | bigint)[]) => T)(...flat);
    } finally {
      for (const [ptr, len] of owned) {
        this.wasm.city_free(ptr, len);
      }
    }
  }

  /** A result block's bytes, copied out; the block is freed. */
  take(ptr: number): Uint8Array {
    ptr >>>= 0;
    const n = new DataView(this.wasm.memory.buffer).getUint32(ptr, true);
    const bytes = new Uint8Array(this.wasm.memory.buffer, ptr + RESULT_HEADER, n).slice();
    this.wasm.city_free(ptr, n + RESULT_HEADER);
    return bytes;
  }

  takeString(ptr: number): string {
    return this.decoder.decode(this.take(ptr));
  }
}

/** One world: the session `CityWorld` wraps in Godot. */
export class CityWorld {
  private handle: number;

  constructor(private readonly module: CityModule) {
    this.handle = module.wasm.city_world_new();
  }

  /** Frees the world; its methods must not be called afterwards. */
  free(): void {
    if (this.handle !== 0) {
      this.module.wasm.city_world_free(this.handle);
      this.handle = 0;
    }
  }

  private text(fn: (...flat: never[]) => number, ...args: (string | number | bigint)[]): string {
    return this.module.takeString(this.module.call(fn, this.handle, ...args));
  }

  /** Loads a world: `{"ok": bool, ...}` as JSON. */
  load(manifestJson: string, feedJsonl: string, seed: number, crowd: number): string {
    return this.text(this.module.wasm.city_world_load as never, manifestJson, feedJsonl, BigInt(Math.trunc(seed)), BigInt(Math.trunc(crowd)));
  }

  /** Advances one tick: the new tick, or -1 with nothing loaded. */
  step(): number {
    return Number(this.module.wasm.city_world_step(this.handle));
  }

  tick(): number {
    return Number(this.module.wasm.city_world_tick(this.handle));
  }

  setOperator(on: boolean): void {
    this.module.wasm.city_world_set_operator(this.handle, on ? 1 : 0);
  }

  /** The projection for `viewer`: "public", a person's ID, or "operator". */
  projectJson(viewer: string): string {
    return this.text(this.module.wasm.city_world_project_json as never, viewer);
  }

  /** The projection's bytes as the core wrote them, for hashing. */
  projectBytes(viewer: string): Uint8Array {
    return this.module.take(this.module.call(this.module.wasm.city_world_project_json as never, this.handle, viewer));
  }

  /** The places and the walkable grid, without the people. */
  layoutJson(): string {
    return this.text(this.module.wasm.city_world_layout_json as never);
  }

  /**
   * Stores a fixture file's text under its name relative to the folder the
   * manifest was read from (`panels/square-notices.json`): the browser's
   * stand-in for `CityWorld.set_fixture_dir`, since a page has no folder.
   */
  setFixtureFile(name: string, content: string): string {
    return this.text(this.module.wasm.city_world_set_fixture_file as never, name, content);
  }

  panelJson(target: string): string {
    return this.text(this.module.wasm.city_world_panel_json as never, target);
  }

  catalogueJson(): string {
    return this.text(this.module.wasm.city_world_catalogue_json as never);
  }

  /** The core's answer for every grid cell. */
  gridAnswers(): Int32Array {
    const bytes = this.module.take(this.module.wasm.city_world_grid_answers(this.handle));
    return new Int32Array(bytes.buffer, bytes.byteOffset, bytes.byteLength / 4);
  }

  join(as: string, look: string): string {
    return this.text(this.module.wasm.city_world_join as never, as, look);
  }

  command(json: string): string {
    return this.text(this.module.wasm.city_world_command as never, json);
  }

  board(): string {
    return this.text(this.module.wasm.city_world_board as never);
  }

  alight(): string {
    return this.text(this.module.wasm.city_world_alight as never);
  }

  takePlayerEvents(): string {
    return this.text(this.module.wasm.city_world_take_player_events as never);
  }

  leave(): string {
    return this.text(this.module.wasm.city_world_leave as never);
  }

  inputLogJsonl(): string {
    return this.text(this.module.wasm.city_world_input_log_jsonl as never);
  }

  /** `public`, or the player's own ID once it joins. */
  viewer(): string {
    return this.text(this.module.wasm.city_world_viewer as never);
  }

  setChecking(on: boolean): void {
    this.module.wasm.city_world_set_checking(this.handle, on ? 1 : 0);
  }

  violationsJson(): string {
    return this.text(this.module.wasm.city_world_violations_json as never);
  }

  replayJson(): string {
    return this.text(this.module.wasm.city_world_replay_json as never);
  }
}
