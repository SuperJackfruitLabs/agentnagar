// Follows city/godot/core/map/map_screen.gd.
//
// The map: a full-window screen on the interface's stack with two tabs and
// a card. The Map tab shows the style's own top-down picture of the
// district (asked of the pack through `StyleHost.requestMap`), a pin for
// each place with a category, a label plate for every place, a legend that
// filters, a compass, a scale bar where the style asks for one, and a
// pulsing "you are here", over the tram's route in the Transit colour. The
// List tab shows the same places as rows under a search field, each
// followed by the displays in it to read, as text (the Read overlay opens
// on one with Enter or A). The card names the selected place, its rooms
// and how many people are inside, with Go; a tram stop's card also says
// when the next tram comes each way.
//
// Every control works from the keyboard and from a controller: arrows or
// the d-pad move the selection, Enter or A goes, Tab or Y switches tabs,
// 1-4 or X filter, `+`/`-`, the wheel or the triggers zoom, a drag or the
// left stick pans, and M, Esc or B close. The panels, buttons and fonts
// come from the style's `ui` skin; the pins' shape, the plates and the
// colour round the picture from its `map` block (MapTheme). While the map
// is open it covers the whole window, and the main view draws no 3D.
//
// The page's part: the screen is elements laid out as Godot lays its
// controls out, by `layout`, at the positions it works out. The List tab
// is a list box under its search field, which keeps the focus while the
// arrows move the selection (the field names the selected row as its
// active one), so a reader hears each row as it is reached. Pins, the
// route, the compass and the scale bar are drawn as SVG; the icons are
// the Godot client's own files (core/map/icons/).

import "./map_screen.css";
import type { Dict } from "../gd";
import { Rect2, Vec2, clampf } from "../gd";
import type { InputEvent } from "../input_router";
import { AXIS, JOY, KEY, isActionPressed, isEcho, isPressed } from "../input_router";
import * as CityPaths from "../paths";
import type { StyleHost } from "../style_host";
import type { InputGlyphs } from "../ui/input_glyphs";
import { NOTHING_TO_READ } from "../ui/panel_screen";
import { BANNER } from "../ui/play_hud";
import { Screen, Signal, grabFocus, h, uid } from "../ui/screen";
import type { Color, UiTheme } from "../ui/ui_theme";
import * as Surfaces from "../../styles/surfaces";
import type { MapPicture } from "../../styles/style_pack";
import { CATEGORIES, COLOURS, MapModel, PIN_PX, encloses } from "./map_model";
import type { Place, Row, Thing } from "./map_model";
import { MapTheme } from "./map_theme";

/** The words for the four categories, as the legend, rows and card show them; a place with none is a "Place". */
export const CATEGORY_WORDS: Readonly<Record<string, string>> = { workshop: "Workshop", library: "Library", transit: "Transit", park: "Park" };
export const NO_CATEGORY_WORD = "Place";

/** Room kept round the edges of the window, and between its parts. */
export const MARGIN = 24.0;
export const GAP = 16.0;
/** The card's width beside the map, at least and at most; in the narrow layout it takes the whole width, under the map. */
export const CARD_WIDTH = 360.0;
export const CARD_MAX_WIDTH = 480.0;
/** The List tab's width, centred, outside the narrow layout. */
export const LIST_WIDTH = 720.0;
/** The rows the List tab keeps room for: with fewer under it, the card goes beside the list where the window is wide enough. */
export const LIST_MIN_ROWS = 4;
/** The label plates' text size, before the player's text scale, and the small print's. */
export const PLATE_TEXT_SIZE = 16;
export const SMALL_TEXT_SIZE = 16;
/** The card's name, in the display font. */
export const CARD_NAME_SIZE = 26;
/** The gap between the card's lines. */
export const CARD_SEPARATION = 8;
/** A tram stop's line as long as it gets, held by the hidden line so it keeps its height. */
export const TRAMS_SAMPLE = "East in 00 s · West in 00 s";
/** A List row's category icon, the plate round it, and the room either side of the plate. */
export const ROW_ICON_PX = 24.0;
export const ROW_PLATE_PADDING = 4.0;
export const ROW_PADDING = 12.0;

/** Zoom runs from the fitted picture to twice it. */
export const ZOOM_MIN = 1.0;
export const ZOOM_MAX = 2.0;
/** One `+` or `-` press, and one notch of the wheel. */
export const ZOOM_STEP = 0.25;
export const WHEEL_STEP = 0.1;
/** Zoom a second with a trigger held all the way. */
export const ZOOM_RATE = 1.0;
/** Pixels a second the left stick pans, held all the way. */
export const PAN_SPEED = 900.0;
/** Below these the stick and triggers are at rest. */
export const STICK_DEAD_ZONE = 0.2;
export const TRIGGER_DEAD_ZONE = 0.1;
/** Places kept this far inside the map's edge when the selection moves while zoomed in. */
export const KEEP_IN_VIEW = 60.0;
/** Room kept round the places when the map opens framed on them. */
export const FRAME_MARGIN = 32.0;
/** How much the opening zoom is eased back at a time until every place, pin and label is in view. */
export const FRAME_STEP = 0.05;

/** The base picture is asked for at twice its fitted size, so 2x zoom stays sharp, and never more than this on its long side. */
export const BASE_MAX_PX = 4096;
/** How long to wait for the base before asking once more. */
export const BASE_TIMEOUT_S = 2.0;

/** How long a notice stays up on the map, the last half second fading. */
export const NOTICE_S = 4.0;
export const NOTICE_FADE_S = 0.5;

/** "You are here": its size, and its pulse (1 to PULSE_SCALE over PULSE_S, and back). */
export const YOU_PX = 40.0;
export const PULSE_S = 1.0;
export const PULSE_SCALE = 1.15;
/** The compass, and the scale bar's length in metres. */
export const COMPASS_SIZE = new Vec2(48, 68);
export const SCALE_BAR_M = 50.0;
/** Room left between the picture's edge and the compass or scale bar. */
export const INSET = 12.0;

/** The route's width and its pale casing either side (MapRoute). */
const ROUTE_WIDTH = 6.0;
const ROUTE_CASING = 3.0;
/** The scale bar's room round its bar and label (MapScaleBar.PAD). */
const SCALE_PAD = 8.0;

const SVG = "http://www.w3.org/2000/svg";

/** A canvas to measure text with, made once; null without a page that draws. */
let measurer: CanvasRenderingContext2D | null | undefined;

function measuring(): CanvasRenderingContext2D | null {
  if (measurer === undefined) {
    measurer = null;
    try {
      measurer = typeof document !== "undefined" ? (document.createElement("canvas").getContext?.("2d") ?? null) : null;
    } catch {
      measurer = null;
    }
  }
  return measurer;
}

/**
 * `text`'s size in `family` at `size` pixels: Font.get_string_size, its
 * width and the face's height. Without a page that draws (the tests) it is
 * reckoned at 0.55 of the size a letter and 1.25 a line.
 */
export function textSize(text: string, family: string, size: number, weight = 400): Vec2 {
  const g = measuring();
  if (g === null) {
    return new Vec2(Math.ceil(text.length * size * 0.55), Math.ceil(size * 1.25));
  }
  g.font = `${weight} ${size}px ${family}`;
  const m = g.measureText(text);
  const height = (m.fontBoundingBoxAscent ?? 0) + (m.fontBoundingBoxDescent ?? 0);
  return new Vec2(Math.ceil(m.width), Math.ceil(height > 0 ? height : size * 1.25));
}

/** Godot's `pingpong`. */
function pingpong(value: number, length: number): number {
  if (length === 0) {
    return 0;
  }
  const t = ((value % (length * 2)) + length * 2) % (length * 2);
  return length - Math.abs(t - length);
}

/** An element's size as laid out, or `fallback` where nothing is laid out (a document with no layout: the tests'). */
function laidOut(el: HTMLElement, fallback: Vec2): Vec2 {
  const r = el.getBoundingClientRect?.();
  if (r !== undefined && (r.width > 0 || r.height > 0)) {
    return new Vec2(Math.ceil(r.width), Math.ceil(r.height));
  }
  return fallback;
}

function place(el: HTMLElement | SVGElement, at: Vec2, size: Vec2 | null = null): void {
  el.style.left = `${at.x}px`;
  el.style.top = `${at.y}px`;
  if (size !== null) {
    el.style.width = `${size.x}px`;
    el.style.height = `${size.y}px`;
  }
}

function svg<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number> = {}): SVGElementTagNameMap[K] {
  const e = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) {
    e.setAttribute(k, String(v));
  }
  return e;
}

/** Whether `p` is a place rather than a display. */
function isPlace(r: Row): r is Place {
  return (r as Place).footprint !== undefined;
}

/** A pin's parts, for the tests to read: its shape, colour and whether it shows selected. */
export interface MapPin {
  el: HTMLElement;
  colour: Color;
  shape: string;
  glow: boolean;
  selected: boolean;
  ring: Color;
  /** Where it is laid, in the map area's pixels. */
  position: Vec2;
  size: Vec2;
}

export class MapScreen extends Screen {
  static readonly CATEGORY_WORDS = CATEGORY_WORDS;
  static readonly ZOOM_MIN = ZOOM_MIN;
  static readonly ZOOM_MAX = ZOOM_MAX;
  static readonly ZOOM_STEP = ZOOM_STEP;
  static readonly WHEEL_STEP = WHEEL_STEP;
  static readonly BASE_MAX_PX = BASE_MAX_PX;
  static readonly BASE_TIMEOUT_S = BASE_TIMEOUT_S;
  static readonly YOU_PX = YOU_PX;
  static readonly TRAMS_SAMPLE = TRAMS_SAMPLE;

  /** Go was chosen for this place (a facility ID). The map does not close itself: whoever opened it decides what Go does. */
  readonly go = new Signal<[string]>();
  /** A display's row was chosen on the List tab: read it (its placement ID). */
  readonly read = new Signal<[string]>();

  model: MapModel = new MapModel();
  host: StyleHost | null = null;
  glyphs: InputGlyphs | null = null;
  themeMap: MapTheme | null = null;
  /** The view whose 3D is off while the map is open (main.ts); Godot takes the map's own viewport. */
  viewport: { disable3d: boolean } | null = null;
  private projectionShown: Dict = {};
  /** "You are here", in metres (x east, y south), or null for no one. */
  you: Vec2 | null = null;
  /** Which way you face, in the same axes; zero for no particular way. */
  youFacing = new Vec2(0, 0);
  /** "map" or "list". */
  tab = "map";
  /** From ZOOM_MIN to ZOOM_MAX. */
  zoom = 1.0;
  /** How far the zoomed picture's centre is moved from the fitted picture's, in screen pixels; clamped so the picture always covers its fitted place. */
  pan = new Vec2(0, 0);
  /** The size of the base picture last asked for. */
  baseAsked = new Vec2(0, 0);
  /** The picture shown, or null while none has come. */
  basePicture: MapPicture | null = null;

  backdrop!: HTMLElement;
  tabs!: HTMLElement;
  tabButtons: HTMLButtonElement[] = [];
  legend!: HTMLElement;
  legendButtons: HTMLButtonElement[] = [];
  /** The Map tab: its picture and what is drawn on it, clipped to the area. */
  mapArea!: HTMLElement;
  base!: HTMLElement;
  /** The transit lines' routes, over the picture and under the labels and pins. */
  routeLayer!: SVGSVGElement;
  /** Each route's points on the picture, as last drawn (MapRoute.lines). */
  routeLines: Vec2[][] = [];
  labelsLayer!: HTMLElement;
  pinsLayer!: HTMLElement;
  youMarker!: HTMLImageElement;
  compass!: SVGSVGElement;
  scaleBar!: HTMLElement;
  /** The List tab. */
  listPanel!: HTMLElement;
  search!: HTMLInputElement;
  rowsScroll!: HTMLElement;
  rows!: HTMLElement;
  noMatch!: HTMLElement;
  /** The card and its lines. */
  card!: HTMLElement;
  cardName!: HTMLElement;
  cardIcon!: HTMLElement;
  cardWord!: HTMLElement;
  cardRooms!: HTMLElement;
  cardInside!: HTMLElement;
  /** When the next tram comes each way; shown on a tram stop's card only. */
  cardTrams!: HTMLElement;
  cardFixture!: HTMLElement;
  goButton!: HTMLButtonElement;
  hintsChip!: HTMLElement;
  hints!: HTMLElement;
  /** A short notice over the map (an unknown `place`), shown on the map itself. */
  noticeChip!: HTMLElement;
  noticeLabel!: HTMLElement;
  /** The card's summary, a line each (Godot keeps it as the card's meta). */
  cardSummary = "";

  /** The picture's place at zoom 1, in the map area's coordinates: the district's extent fitted to the area, centred. */
  fit = new Rect2();
  /** The map area's size, as laid out. */
  areaSize = new Vec2(0, 0);
  /** The card's width beside the map, for this skin. */
  private cardWidth = CARD_WIDTH;
  /** Facility ID -> its pin, its label plate, its row. */
  readonly pins = new Map<string, MapPin>();
  readonly labels = new Map<string, HTMLElement>();
  readonly rowEls = new Map<string, HTMLElement>();
  /** The label rectangles last laid out, and the picture size they were for. */
  labelRects = new Map<string, Rect2>();
  private labelsFor = new Vec2(-1, -1);
  /** Whether open() has run. */
  opened = false;
  /** The pack folder the waiting or shown picture was asked of. */
  private askedDir = "";
  /** Waiting for a picture, how long so far, and whether it was asked again. */
  waiting = false;
  private waited = 0.0;
  private retried = false;
  /** Whether 3D is held off, and how the view had it. */
  private held = false;
  private held3d = false;
  /** The left stick and the two triggers, as held now. */
  private stick = new Vec2(0, 0);
  private triggerIn = 0.0;
  private triggerOut = 0.0;
  /** Time for the pulse. */
  private pulseT = 0.0;
  /** The selection the pins, rows and card last showed. */
  private shownSelected = "\n";
  /** The hints for this tab and device, joined on one or two lines to fit. */
  private hintParts: string[] = [];
  /** Seconds the notice has left up. */
  private noticeLeft = 0.0;
  /** Whether the rows no longer match the filter and search: built again when the List tab next shows, never while it is hidden. */
  private rowsStale = true;
  /** Whether the view is still as the map opened it, framed on the places: a new window size frames them again, until the player zooms or pans. */
  private keepFraming = false;
  /** The page's height, as the stack lays its screens out by the width alone. */
  height = 0;
  /** A drag under way: the pointer and where it was last. */
  private dragging: { id: number; at: Vec2 } | null = null;
  private readonly onMapReady = (picture: MapPicture, dir: string): void => this.mapReady(picture, dir);
  private readonly onDevice = (): void => this.updateHints();
  private readonly onWindow = (): void => {
    if (this.built && this.ui !== null) {
      this.layout();
    }
  };

  constructor() {
    super();
    this.root.tabIndex = -1;
  }

  /** The viewer's latest projection, for the counts of people inside: the rows' and the card's counts change in place. */
  get projection(): Dict {
    return this.projectionShown;
  }

  set projection(value: Dict) {
    this.projectionShown = value;
    this.model.trams.observe(value);
    if (this.built) {
      this.refreshCounts();
      this.refreshCard();
    }
  }

  /** The id a place's pin, label or row is given (Godot's node name, a colon taken out). */
  static nodeName(prefix: string, id: string): string {
    return (prefix + id).replace(/[.:@/"%]/g, "_");
  }

  /**
   * The size of the base picture to ask for when it is shown at `fitted`:
   * twice that, so 2x zoom stays sharp, scaled down to BASE_MAX_PX on its
   * long side, keeping its aspect.
   */
  static sizePxFor(fitted: Vec2): Vec2 {
    let want = fitted.mul(2.0);
    const long = Math.max(want.x, want.y);
    if (long > BASE_MAX_PX) {
      want = want.mul(BASE_MAX_PX / long);
    }
    return new Vec2(Math.max(1, Math.round(want.x)), Math.max(1, Math.round(want.y)));
  }

  /** The address of a category's icon (or "you"), or "" for none. */
  static icon(category: string): string {
    if (category === "" || !(category === "you" || CATEGORIES.includes(category))) {
      return "";
    }
    const path = `${CityPaths.base()}map/${category}.svg`;
    // Whole, so a CSS url() through a custom property (the icons' masks)
    // reads it from the page, not from the style sheet's folder.
    return typeof document !== "undefined" && typeof document.baseURI === "string" ? new URL(path, document.baseURI).href : path;
  }

  static categoryWord(category: string): string {
    return CATEGORY_WORDS[category] ?? NO_CATEGORY_WORD;
  }

  /** An icon, white on nothing, painted `colour` (Godot's modulate), `px` square. */
  private static iconMark(category: string, colour: Color | null, px: number): HTMLElement {
    const mark = h("span", "map-icon");
    mark.setAttribute("aria-hidden", "true");
    const url = MapScreen.icon(category);
    if (url !== "") {
      mark.style.setProperty("--icon", `url("${url}")`);
    } else {
      mark.hidden = true;
    }
    mark.style.width = `${px}px`;
    mark.style.height = `${px}px`;
    if (colour !== null) {
      mark.style.backgroundColor = colour.css();
    }
    return mark;
  }

  // ---- Building ----

  override build(): void {
    if (this.themeMap === null) {
      this.themeMap = MapTheme.fromStyle({});
    }
    this.root.classList.add("map-screen");
    const heading = h("h2", "map-heading", "Map");
    this.root.appendChild(heading);
    this.dialog(heading);
    this.backdrop = h("div", "map-backdrop");
    this.backdrop.dataset.name = "Backdrop";
    this.root.appendChild(this.backdrop);
    this.buildMapArea();
    this.buildTop();
    this.buildList();
    this.buildCard();
    this.buildHints();
    this.buildNotice();
    for (const p of this.model.places) {
      this.buildPlace(p);
    }
    if (this.model.places.length > 0) {
      this.fillCard(this.model.places[0]);
    }
    this.setCardShown(false);
    this.glyphs?.device_changed.connect(this.onDevice);
    if (typeof window !== "undefined") {
      window.addEventListener("resize", this.onWindow);
    }
    this.showTab();
  }

  private buildMapArea(): void {
    this.mapArea = h("div", "map-area");
    this.mapArea.dataset.name = "MapArea";
    this.root.appendChild(this.mapArea);
    this.mapArea.addEventListener("wheel", (e) => this.onWheel(e), { passive: false });
    this.mapArea.addEventListener("dblclick", (e) => {
      this.setZoom(ZOOM_MAX, this.areaPoint(e));
      e.preventDefault();
    });
    this.mapArea.addEventListener("pointerdown", (e) => this.onPointer(e, "down"));
    this.mapArea.addEventListener("pointermove", (e) => this.onPointer(e, "move"));
    this.mapArea.addEventListener("pointerup", (e) => this.onPointer(e, "up"));
    this.mapArea.addEventListener("pointercancel", (e) => this.onPointer(e, "up"));
    this.base = h("div", "map-base");
    this.base.dataset.name = "Base";
    this.mapArea.appendChild(this.base);
    this.routeLayer = svg("svg", { class: "map-route", "aria-hidden": "true" });
    this.routeLayer.dataset.name = "Route";
    this.mapArea.appendChild(this.routeLayer);
    this.labelsLayer = this.layer("Labels");
    this.pinsLayer = this.layer("Pins");
    this.youMarker = h("img", "map-you");
    this.youMarker.dataset.name = "You";
    this.youMarker.alt = "You are here";
    this.youMarker.src = MapScreen.icon("you");
    this.youMarker.style.width = `${YOU_PX}px`;
    this.youMarker.style.height = `${YOU_PX}px`;
    this.youMarker.hidden = true;
    this.mapArea.appendChild(this.youMarker);
    this.compass = svg("svg", { class: "map-compass", width: COMPASS_SIZE.x, height: COMPASS_SIZE.y, viewBox: `0 0 ${COMPASS_SIZE.x} ${COMPASS_SIZE.y}`, role: "img", "aria-label": "North is up" });
    this.compass.dataset.name = "Compass";
    this.mapArea.appendChild(this.compass);
    this.scaleBar = h("div", "map-scale-bar");
    this.scaleBar.dataset.name = "ScaleBar";
    this.scaleBar.setAttribute("aria-hidden", "true");
    this.mapArea.appendChild(this.scaleBar);
  }

  /** A see-through layer over the whole map area, for pins or labels. */
  private layer(name: string): HTMLElement {
    const layer = h("div", "map-layer");
    layer.dataset.name = name;
    this.mapArea.appendChild(layer);
    return layer;
  }

  /** Neither the tabs, the legend, the rows nor Go take the focus (Godot's FOCUS_NONE): a click leaves it where it was. */
  private static noFocus(el: HTMLElement): void {
    el.tabIndex = -1;
    el.addEventListener("mousedown", (e) => e.preventDefault());
  }

  /** The Map and List tabs, and the legend's four categories. */
  private buildTop(): void {
    this.tabs = h("div", "tabs map-tabs");
    this.tabs.setAttribute("role", "tablist");
    this.tabs.dataset.name = "Tabs";
    this.root.appendChild(this.tabs);
    ["Map", "List"].forEach((name, i) => {
      const t = h("button", "tab", name);
      t.type = "button";
      t.name = name;
      t.setAttribute("role", "tab");
      MapScreen.noFocus(t);
      t.addEventListener("click", () => this.setTab(i === 0 ? "map" : "list"));
      this.tabs.appendChild(t);
      this.tabButtons.push(t);
    });
    this.legend = h("div", "map-legend");
    this.legend.dataset.name = "Legend";
    this.legend.setAttribute("role", "group");
    this.legend.setAttribute("aria-label", "Filter");
    this.root.appendChild(this.legend);
    for (const category of CATEGORIES) {
      const b = h("button", "map-legend-button");
      b.type = "button";
      b.name = category;
      b.appendChild(MapScreen.iconMark(category, COLOURS[category], 24));
      b.appendChild(h("span", "map-legend-word", MapScreen.categoryWord(category)));
      MapScreen.noFocus(b);
      b.addEventListener("click", () => this.toggleFilter(category));
      this.legend.appendChild(b);
      this.legendButtons.push(b);
    }
  }

  private buildList(): void {
    this.listPanel = h("div", "panel map-list");
    this.listPanel.dataset.name = "ListPanel";
    this.root.appendChild(this.listPanel);
    this.search = h("input", "map-search");
    this.search.type = "text";
    this.search.name = "Search";
    this.search.placeholder = "Search places";
    this.search.autocomplete = "off";
    this.search.spellcheck = false;
    this.search.setAttribute("aria-label", "Search places");
    this.search.setAttribute("role", "combobox");
    this.search.setAttribute("aria-expanded", "true");
    this.search.setAttribute("aria-autocomplete", "list");
    this.search.addEventListener("input", () => this.setQuery(this.search.value));
    this.listPanel.appendChild(this.search);
    this.noMatch = h("p", "map-no-match", "No places match");
    this.noMatch.dataset.name = "NoMatch";
    this.noMatch.setAttribute("role", "status");
    this.noMatch.hidden = true;
    this.listPanel.appendChild(this.noMatch);
    this.rowsScroll = h("div", "map-rows-scroll");
    this.rowsScroll.dataset.name = "RowsScroll";
    this.listPanel.appendChild(this.rowsScroll);
    this.rows = h("div", "map-rows");
    this.rows.id = uid("map-rows");
    this.rows.dataset.name = "Rows";
    this.rows.setAttribute("role", "listbox");
    this.rows.setAttribute("aria-label", "Places");
    this.rowsScroll.appendChild(this.rows);
    this.search.setAttribute("aria-controls", this.rows.id);
  }

  private buildCard(): void {
    this.card = h("div", "panel map-card");
    this.card.dataset.name = "Card";
    this.card.setAttribute("role", "region");
    this.card.setAttribute("aria-live", "polite");
    this.root.appendChild(this.card);
    this.cardName = this.cardLine(this.card, "Name", "h3");
    this.card.setAttribute("aria-labelledby", (this.cardName.id = uid("map-card")));
    const kind = h("div", "map-card-kind");
    kind.dataset.name = "Kind";
    this.card.appendChild(kind);
    this.cardIcon = MapScreen.iconMark("", null, 24);
    this.cardIcon.dataset.name = "Icon";
    kind.appendChild(this.cardIcon);
    this.cardWord = this.cardLine(kind, "Word");
    this.cardRooms = this.cardLine(this.card, "Rooms");
    this.cardInside = this.cardLine(this.card, "Inside");
    this.cardTrams = this.cardLine(this.card, "Trams");
    this.cardTrams.textContent = TRAMS_SAMPLE;
    this.cardTrams.hidden = true;
    this.cardFixture = this.cardLine(this.card, "Fixture");
    this.cardFixture.textContent = BANNER;
    this.goButton = h("button", "map-go", "Go");
    this.goButton.type = "button";
    this.goButton.name = "Go";
    MapScreen.noFocus(this.goButton);
    this.goButton.addEventListener("click", () => this.pressGo());
    this.card.appendChild(this.goButton);
  }

  /** One line of the card: a single line, cut short with an ellipsis rather than widening the card. */
  private cardLine(parent: HTMLElement, name: string, tag: "p" | "h3" = "p"): HTMLElement {
    const l = h(tag, "map-card-line");
    l.dataset.name = name;
    parent.appendChild(l);
    return l;
  }

  private buildHints(): void {
    this.hintsChip = h("div", "panel map-hints-chip");
    this.hintsChip.dataset.name = "HintsChip";
    this.root.appendChild(this.hintsChip);
    this.hints = h("p", "map-hints");
    this.hints.dataset.name = "Hints";
    this.hintsChip.appendChild(this.hints);
  }

  /** The notice chip, over the map (added after it, so drawn over it). */
  private buildNotice(): void {
    this.noticeChip = h("div", "panel map-notice-chip");
    this.noticeChip.dataset.name = "NoticeChip";
    this.noticeChip.hidden = true;
    this.noticeChip.setAttribute("role", "status");
    this.root.appendChild(this.noticeChip);
    this.noticeLabel = h("p", "map-notice");
    this.noticeLabel.dataset.name = "Notice";
    this.noticeChip.appendChild(this.noticeLabel);
  }

  /** A place's label plate, and its pin when it has a category. A press on either selects the place; the rest of it (a drag, the wheel) goes on to the map under them. */
  private buildPlace(p: Place): void {
    const id = p.id;
    const plate = h("div", "map-plate");
    plate.dataset.name = MapScreen.nodeName("Label_", id);
    plate.dataset.placeName = p.name;
    plate.setAttribute("aria-hidden", "true");
    plate.addEventListener("pointerdown", (e) => {
      if (e.button === 0) {
        this.select(id);
      }
    });
    const text = h("span", "map-plate-text");
    text.dataset.name = "Text";
    plate.appendChild(text);
    this.labelsLayer.appendChild(plate);
    this.labels.set(id, plate);
    if (p.category === "") {
      return;
    }
    const el = h("div", "map-pin");
    el.dataset.name = MapScreen.nodeName("Pin_", id);
    el.setAttribute("aria-hidden", "true");
    el.style.width = `${PIN_PX}px`;
    el.style.height = `${PIN_PX}px`;
    el.addEventListener("pointerdown", (e) => {
      if (e.button === 0) {
        this.select(id);
      }
    });
    this.pinsLayer.appendChild(el);
    const ui = COLOURS[p.category];
    this.pins.set(id, { el, colour: ui, shape: "badge", glow: false, selected: false, ring: ui, position: new Vec2(0, 0), size: new Vec2(PIN_PX, PIN_PX) });
    this.drawPin(this.pins.get(id) as MapPin, p.category);
  }

  // ---- Opening, and the base picture ----

  /**
   * Starts the map: "you are here" (or, watching with no one to be, the
   * point the view is over) becomes where arrows start from, the base
   * picture is asked for, the main view stops drawing 3D, and the Map tab
   * opens framed on the places. `placeId` (a facility or one of its rooms)
   * is selected and centred when known; an unknown ID leaves nothing
   * selected and says so on the map. Push the map on the stack first.
   */
  open(placeId = ""): void {
    this.model.origin = this.you !== null ? this.you : this.viewGround();
    this.hold3d();
    if (this.host !== null && !this.host.mapReady.isConnected(this.onMapReady)) {
      this.host.mapReady.connect(this.onMapReady);
    }
    this.layout();
    this.opened = true;
    this.requestBase();
    if (placeId !== "") {
      if (this.model.place(placeId) === null) {
        this.showNotice("No place called " + placeId);
      } else {
        this.model.select(placeId);
      }
    }
    this.framePlaces();
    this.onSelectionChanged();
  }

  /** The point the main view is over, in metres, for a spectator's first arrow; the district's middle for a view with none (a 2D pack's). */
  private viewGround(): Vec2 {
    const at = this.host?.pack?.cameraGroundPos() ?? null;
    return at !== null ? at.div(100.0) : this.model.extent.center();
  }

  /** Shows `text` on the map for NOTICE_S seconds, fading at the end. */
  showNotice(text: string): void {
    this.noticeLabel.textContent = text;
    this.noticeChip.hidden = false;
    this.noticeChip.style.opacity = "1";
    this.noticeLeft = NOTICE_S;
    this.layout();
  }

  /** Counts the notice's time down, fading it over its last NOTICE_FADE_S. */
  private tickNotice(delta: number): void {
    if (this.noticeLeft <= 0.0) {
      return;
    }
    this.noticeLeft -= delta;
    this.noticeChip.style.opacity = String(clampf(this.noticeLeft / NOTICE_FADE_S, 0.0, 1.0));
    if (this.noticeLeft <= 0.0) {
      this.noticeChip.hidden = true;
    }
  }

  /** Asks the pack shown for the base picture at twice its fitted size; the letterbox colour shows until it comes. */
  private requestBase(): void {
    if (this.host === null || this.fit.w <= 0.0 || this.fit.h <= 0.0) {
      return;
    }
    this.baseAsked = MapScreen.sizePxFor(this.fit.size);
    this.askedDir = this.host.packDir;
    this.waiting = true;
    this.waited = 0.0;
    this.retried = false;
    this.host.requestMap(this.model.extent, this.baseAsked);
  }

  /** A picture from the host: shown if it is the current style's. */
  private mapReady(picture: MapPicture, packDir: string): void {
    if (this.host === null || packDir !== this.host.packDir) {
      return;
    }
    this.showBase(picture);
    this.waiting = false;
  }

  /** Shows `picture` as the base, or nothing (the letterbox) for null. */
  private showBase(picture: MapPicture | null): void {
    this.basePicture = picture;
    this.base.replaceChildren();
    this.base.style.backgroundColor = "";
    if (picture === null) {
      return;
    }
    if (picture.canvas !== null) {
      picture.canvas.className = "map-base-picture";
      this.base.appendChild(picture.canvas);
    } else {
      this.base.style.backgroundColor = picture.colour;
    }
  }

  /** Waiting too long for a picture (the pack left, or never answers), asks once more; after that the letterbox stays until the style changes. */
  private tickBase(delta: number): void {
    if (!this.waiting) {
      return;
    }
    this.waited += delta;
    if (this.waited < BASE_TIMEOUT_S) {
      return;
    }
    if (this.retried || this.host === null) {
      this.waiting = false;
      return;
    }
    this.retried = true;
    this.waited = 0.0;
    this.host.requestMap(this.model.extent, this.baseAsked);
  }

  /** The window grew past the picture asked for: a sharper one is asked for. */
  private regrowBase(): void {
    if (!this.opened) {
      return;
    }
    const want = MapScreen.sizePxFor(this.fit.size);
    if (want.x > this.baseAsked.x || want.y > this.baseAsked.y) {
      this.requestBase();
    }
  }

  /** The main view draws no 3D while the map covers it (spec section 4). */
  private hold3d(): void {
    if (this.held || this.viewport === null) {
      return;
    }
    this.held = true;
    this.held3d = this.viewport.disable3d;
    this.viewport.disable3d = true;
  }

  /** Puts the main view's 3D back exactly as the map found it. */
  private release3d(): void {
    if (this.held && this.viewport !== null) {
      this.viewport.disable3d = this.held3d;
    }
    this.held = false;
  }

  override freed(): void {
    this.release3d();
    this.host?.mapReady.disconnect(this.onMapReady);
    this.glyphs?.device_changed.disconnect(this.onDevice);
    if (typeof window !== "undefined") {
      window.removeEventListener("resize", this.onWindow);
    }
  }

  override resized(width: number): void {
    super.resized(width);
    if (this.built && this.ui !== null) {
      this.layout();
    }
  }

  /** The style's `map` block is read again on every reskin (a style switch among them), and a switch asks the new style for its picture. */
  override applyTheme(t: UiTheme): void {
    if (this.host?.pack !== null && this.host?.pack !== undefined) {
      this.themeMap = MapTheme.fromStyle(this.host.pack.style);
    } else if (this.themeMap === null) {
      this.themeMap = MapTheme.fromStyle({});
    }
    super.applyTheme(t);
    if (this.opened && this.host !== null && this.host.packDir !== this.askedDir) {
      this.showBase(null);
      this.requestBase();
    }
  }

  // ---- Tabs, filter, search, selection and Go ----

  /** Shows the Map tab ("map") or the List tab ("list"). */
  setTab(t: string): void {
    if ((t !== "map" && t !== "list") || t === this.tab) {
      return;
    }
    this.tab = t;
    this.showTab();
    this.focusFirst();
  }

  private showTab(): void {
    const index = this.tab === "map" ? 0 : 1;
    this.tabButtons.forEach((b, i) => {
      b.classList.toggle("selected", i === index);
      b.setAttribute("aria-selected", String(i === index));
    });
    this.mapArea.hidden = this.tab !== "map";
    this.listPanel.hidden = this.tab !== "list";
    if (this.tab === "list" && this.rowsStale) {
      this.rebuildRows();
    }
    this.layout();
    this.updateHints();
    if (this.tab === "list") {
      this.followSelectedRow();
    }
  }

  /** The Map tab's keys go to the screen itself; the List tab's to its search field, which passes the map's own keys on (see input). */
  override focusFirst(): void {
    if (this.stack === null) {
      return;
    }
    if (this.tab === "list" && !this.listPanel.hidden) {
      grabFocus(this.search);
    } else {
      this.root.focus({ preventScroll: true });
    }
  }

  /** Shows only `category`'s places, or every place when it is already the filter. */
  toggleFilter(category: string): void {
    this.model.filter = this.model.filter === category ? "" : category;
    this.onPlacesChanged();
  }

  /** The next filter in turn: each category, then every place again. */
  cycleFilter(): void {
    const order = ["", ...CATEGORIES];
    this.model.filter = order[(order.indexOf(this.model.filter) + 1) % order.length];
    this.onPlacesChanged();
  }

  /** Searches the places' names, as typing in the search field does. */
  setQuery(text: string): void {
    if (this.search.value !== text) {
      this.search.value = text;
      this.search.setSelectionRange?.(text.length, text.length);
    }
    this.model.query = text;
    this.onPlacesChanged();
  }

  /** Selects a place by its ID or a room's. */
  select(id: string): void {
    this.model.select(id);
    this.onSelectionChanged();
  }

  /**
   * Go, as Enter, A and the card's button do: sent for the selected place
   * while the tab shown shows it; nothing happens with nothing to go to. A
   * display selected on the List tab is read instead.
   */
  pressGo(): void {
    const id = this.model.selected;
    if (id === "" || !this.isShown(id)) {
      return;
    }
    if (this.model.things.has(id)) {
      this.read.emit(id);
    } else {
      this.go.emit(id);
    }
  }

  /** Whether the tab shown shows the place: the Map tab by the filter, the List tab by the filter and the search. */
  private isShown(id: string): boolean {
    const thing = this.model.things.get(id);
    if (thing !== undefined) {
      return this.tab === "list" && this.isShown(thing.place);
    }
    return (this.tab === "map" ? this.model.mapPlaces() : this.model.visiblePlaces()).some((p) => p.id === id);
  }

  /** The filter or search changed: a selection they hide is let go, and the pins, labels and legend follow; the rows now, on the List tab, or when it next shows. */
  private onPlacesChanged(): void {
    if (this.model.selected !== "" && !this.isShown(this.model.selected)) {
      this.model.selected = "";
    }
    this.labelsFor = new Vec2(-1, -1);
    if (this.ui !== null) {
      this.styleLegend();
    }
    this.rowsStale = true;
    if (this.tab === "list") {
      this.rebuildRows();
    }
    this.placeOverlay();
    this.onSelectionChanged();
  }

  private onSelectionChanged(): void {
    this.shownSelected = this.model.selected;
    for (const [id, pin] of this.pins) {
      pin.selected = id === this.model.selected;
      this.drawPin(pin, this.model.place(id)?.category ?? "");
    }
    if (this.ui !== null) {
      for (const id of this.labels.keys()) {
        this.stylePlate(id);
      }
    }
    for (const [id, row] of this.rowEls) {
      const on = id === this.model.selected;
      row.classList.toggle("pressed", on);
      row.setAttribute("aria-selected", String(on));
    }
    const selectedRow = this.rowEls.get(this.model.selected);
    if (selectedRow !== undefined) {
      this.search.setAttribute("aria-activedescendant", selectedRow.id);
    } else {
      this.search.removeAttribute("aria-activedescendant");
    }
    this.followSelectedRow();
    this.keepInView(this.model.selected);
    this.refreshCard();
  }

  /** Scrolls the list to the selected row, once its rows are laid out. */
  private followSelectedRow(): void {
    const row = this.rowEls.get(this.model.selected);
    if (row !== undefined && !this.listPanel.hidden) {
      row.scrollIntoView?.({ block: "nearest" });
    }
  }

  // ---- Input ----

  /**
   * Every key and controller input, from the screen or from its search
   * field (Godot's `_gui_input`, `_unhandled_input` and the search field's
   * own, which reach the same `handleKey`): the map takes its keys before
   * the focus could move. On the List tab the search field keeps what is
   * typed; the arrows, Enter, Tab and Esc come here.
   */
  override input(event: InputEvent): boolean {
    if (this.stack === null || this.stack.top() !== this) {
      return false;
    }
    if (this.tab === "list" && event.type === "key" && !([KEY.UP, KEY.DOWN, KEY.ENTER, KEY.KP_ENTER, KEY.TAB] as number[]).includes(event.keycode)) {
      return false;
    }
    return this.handleKey(event);
  }

  /** The path every key and controller input takes; true when the map used it. */
  handleKey(event: InputEvent): boolean {
    if (event.type === "joy_motion") {
      return this.heldAxis(event.axis, event.value);
    }
    if (!(event.type === "key" || event.type === "joy_button") || !isPressed(event)) {
      return false;
    }
    const dir = MapScreen.direction(event);
    if (!dir.isZero()) {
      if (this.tab === "map") {
        this.model.step(dir);
      } else if (dir.y !== 0.0) {
        this.model.stepRow(dir.y > 0.0 ? 1 : -1);
      }
      this.onSelectionChanged();
      return true;
    }
    // A held key repeats only for moving the selection.
    if (isEcho(event)) {
      return MapScreen.isKey(event, [KEY.ENTER, KEY.KP_ENTER, KEY.TAB]);
    }
    const digit = MapScreen.digit(event);
    if (isActionPressed(event, "map") || MapScreen.isButton(event, JOY.B)) {
      this.close();
    } else if (MapScreen.isKey(event, [KEY.ENTER, KEY.KP_ENTER]) || MapScreen.isButton(event, JOY.A)) {
      this.pressGo();
    } else if (MapScreen.isKey(event, [KEY.TAB]) || MapScreen.isButton(event, JOY.Y)) {
      this.setTab(this.tab === "map" ? "list" : "map");
    } else if (MapScreen.isButton(event, JOY.X)) {
      this.cycleFilter();
    } else if (digit >= 1) {
      this.toggleFilter(CATEGORIES[digit - 1]);
    } else if (isActionPressed(event, "zoom_in") || MapScreen.isKey(event, [43, 61, KEY.KP_ADD])) {
      // Zoom in and out are the triggers by default, held axes taken above;
      // a key or button a player binds to them in the settings comes here.
      this.setZoom(this.zoom + ZOOM_STEP);
    } else if (isActionPressed(event, "zoom_out") || MapScreen.isKey(event, [45, KEY.KP_SUBTRACT])) {
      this.setZoom(this.zoom - ZOOM_STEP);
    } else {
      return false;
    }
    return true;
  }

  /** Closes the map, as Back does, from within its own input. */
  close(): void {
    if (this.stack === null || this.stack.top() !== this || this.onBack()) {
      return;
    }
    this.stack.remove(this);
  }

  /** The arrows and the d-pad, as a screen direction (+y south). */
  private static direction(event: InputEvent): Vec2 {
    const pairs: [number, number, Vec2][] = [
      [KEY.UP, JOY.UP, new Vec2(0, -1)],
      [KEY.DOWN, JOY.DOWN, new Vec2(0, 1)],
      [KEY.LEFT, JOY.LEFT, new Vec2(-1, 0)],
      [KEY.RIGHT, JOY.RIGHT, new Vec2(1, 0)],
    ];
    for (const [k, b, d] of pairs) {
      if (MapScreen.isKey(event, [k]) || MapScreen.isButton(event, b)) {
        return d;
      }
    }
    return new Vec2(0, 0);
  }

  /** 1 to 4 on the keyboard's top row or keypad; 0 for anything else. */
  private static digit(event: InputEvent): number {
    for (let i = 0; i < 4; i++) {
      if (MapScreen.isKey(event, [49 + i, KEY.KP_0 + 1 + i])) {
        return i + 1;
      }
    }
    return 0;
  }

  private static isKey(event: InputEvent, codes: readonly number[]): boolean {
    return event.type === "key" && (codes.includes(event.keycode) || codes.includes(event.physical));
  }

  private static isButton(event: InputEvent, button: number): boolean {
    return event.type === "joy_button" && event.button === button;
  }

  /** The left stick and the triggers are held, not pressed: they are kept, and `tick` pans and zooms by them. */
  private heldAxis(axis: number, v: number): boolean {
    switch (axis) {
      case AXIS.LEFT_X:
        this.stick = new Vec2(Math.abs(v) > STICK_DEAD_ZONE ? v : 0.0, this.stick.y);
        break;
      case AXIS.LEFT_Y:
        this.stick = new Vec2(this.stick.x, Math.abs(v) > STICK_DEAD_ZONE ? v : 0.0);
        break;
      case AXIS.TRIGGER_RIGHT:
        this.triggerIn = v > TRIGGER_DEAD_ZONE ? v : 0.0;
        break;
      case AXIS.TRIGGER_LEFT:
        this.triggerOut = v > TRIGGER_DEAD_ZONE ? v : 0.0;
        break;
      default:
        return false;
    }
    return true;
  }

  /** A point of a pointer event in the map area's own pixels; null for an event that has none. */
  private areaPoint(e: MouseEvent): Vec2 | null {
    const r = this.mapArea.getBoundingClientRect();
    const x = e.clientX - r.left;
    const y = e.clientY - r.top;
    return Number.isFinite(x) && Number.isFinite(y) ? new Vec2(x, y) : null;
  }

  /** The wheel zooms about the pointer: a notch at a time (a trackpad's many small steps add up to notches). */
  private wheelRest = 0;

  private onWheel(e: WheelEvent): void {
    e.preventDefault();
    this.wheelRest += e.deltaMode === WheelEvent.DOM_DELTA_PIXEL ? e.deltaY : e.deltaY * 33;
    while (Math.abs(this.wheelRest) >= 100) {
      this.setZoom(this.zoom + (this.wheelRest < 0 ? WHEEL_STEP : -WHEEL_STEP), this.areaPoint(e));
      this.wheelRest -= Math.sign(this.wheelRest) * 100;
    }
  }

  /** A drag pans, by mouse, pen or finger. */
  private onPointer(e: PointerEvent, phase: "down" | "move" | "up"): void {
    if (phase === "down") {
      if (e.button !== 0) {
        return;
      }
      this.dragging = { id: e.pointerId, at: new Vec2(e.clientX, e.clientY) };
      this.mapArea.setPointerCapture?.(e.pointerId);
      return;
    }
    if (this.dragging === null || this.dragging.id !== e.pointerId) {
      return;
    }
    const at = new Vec2(e.clientX, e.clientY);
    if (phase === "move") {
      const relative = at.sub(this.dragging.at);
      this.dragging.at = at;
      if (!relative.isZero()) {
        this.keepFraming = false;
        this.setPan(this.pan.add(relative));
      }
      return;
    }
    this.dragging = null;
  }

  // ---- Zoom and pan ----

  /** Zooms to `z` (clamped to 1-2), keeping the point `about` (in the map area's coordinates) where it is, or else the middle of the view. */
  setZoom(z: number, about: Vec2 | null = null): void {
    this.keepFraming = false;
    z = clampf(z, ZOOM_MIN, ZOOM_MAX);
    if (Math.abs(z - this.zoom) < 1e-5) {
      this.zoom = z;
      return;
    }
    const fixed = about !== null ? about : this.fit.center();
    const shown = this.fit.size.mul(this.zoom);
    const topLeft = this.topLeft();
    const along = shown.x > 0.0 && shown.y > 0.0 ? new Vec2((fixed.x - topLeft.x) / shown.x, (fixed.y - topLeft.y) / shown.y) : new Vec2(0.5, 0.5);
    this.zoom = z;
    const newTopLeft = new Vec2(fixed.x - along.x * this.fit.w * this.zoom, fixed.y - along.y * this.fit.h * this.zoom);
    this.setPan(newTopLeft.add(this.fit.size.mul(this.zoom / 2.0)).sub(this.fit.center()));
  }

  /** Moves the picture by `p` (screen pixels from the fitted centre), no further than keeps it covering its fitted place. */
  setPan(p: Vec2): void {
    const reach = this.fit.size.mul((this.zoom - 1.0) / 2.0);
    this.pan = new Vec2(clampf(p.x, -reach.x, reach.x), clampf(p.y, -reach.y, reach.y));
    this.placeOverlay();
  }

  /** The zoomed picture's top-left corner, in the map area's coordinates. */
  topLeft(): Vec2 {
    return this.fit.center().add(this.pan).sub(this.fit.size.mul(this.zoom / 2.0));
  }

  /** Zoomed in, a newly selected place off the view is brought into it. */
  private keepInView(id: string): void {
    const p = this.model.place(id);
    if (p === null || this.zoom <= ZOOM_MIN || this.fit.w <= 0.0) {
      return;
    }
    const at = this.topLeft().add(this.model.toMap(p.centre, this.fit.size.mul(this.zoom)));
    const view = new Rect2(0, 0, this.areaSize.x, this.areaSize.y).grow(-KEEP_IN_VIEW);
    if (!view.hasPoint(at)) {
      this.setPan(this.pan.add(view.center()).sub(at));
    }
  }

  /**
   * Frames the view on the places, as the map opens: the zoom (within
   * 1-2x) and pan that fit every place's footprint, pin and label, with a
   * margin, into the map, clear of the compass and the scale bar. With a
   * place selected, the view moves toward it, as far as keeps every place
   * in view. The framing holds, a new window size framing again, until the
   * player zooms or pans.
   */
  private framePlaces(): void {
    if (this.model.places.length === 0 || this.fit.w <= 0.0 || this.areaSize.x <= 0.0) {
      return;
    }
    const view = new Rect2(0, 0, this.areaSize.x, this.areaSize.y);
    const room = view.grow(-FRAME_MARGIN);
    // Labels keep their size as the picture grows, so the fit is found in
    // a few passes, each laying the labels out at the zoom it tries.
    let z = ZOOM_MIN;
    for (let i = 0; i < 3; i++) {
      const box = MapScreen.boxOf(this.placeParts(z));
      if (box.w <= 0.0 || box.h <= 0.0) {
        break;
      }
      z = clampf(z * Math.min(room.w / box.w, room.h / box.h), ZOOM_MIN, ZOOM_MAX);
    }
    // Eased back until the pan's clamp, the labels, the compass and the
    // scale bar leave every place in view.
    for (;;) {
      this.zoom = z;
      this.pan = new Vec2(0, 0);
      this.panToward(MapScreen.boxOf(this.placeParts(z)).center());
      if (z <= ZOOM_MIN || this.framedClear(view)) {
        break;
      }
      z = Math.max(ZOOM_MIN, z - FRAME_STEP);
    }
    const p = this.model.place(this.model.selected);
    if (p !== null && this.framedClear(view)) {
      const before = this.pan;
      this.panToward(this.model.toMap(p.centre, this.fit.size.mul(z)), view);
      if (!this.framedClear(view)) {
        this.setPan(before);
      }
    }
    this.keepFraming = true;
  }

  /** The compass's rectangle in the map area. */
  private compassRect(): Rect2 {
    return new Rect2(this.fit.endX - COMPASS_SIZE.x - INSET, this.fit.y + INSET, COMPASS_SIZE.x, COMPASS_SIZE.y);
  }

  /** The scale bar's rectangle in the map area (as laid out by placeOverlay). */
  private scaleBarRect(): Rect2 {
    const size = this.scaleBarSize(this.fit.w * this.zoom);
    return new Rect2(this.fit.x + INSET, this.fit.endY - size.y - INSET, size.x, size.y);
  }

  /** Whether every place's footprint, pin and label is inside `view` and clear of the compass and the scale bar, as the view is now. */
  private framedClear(view: Rect2): boolean {
    const overlays = [this.compassRect()];
    if (this.themeMap?.scaleBar === true) {
      overlays.push(this.scaleBarRect());
    }
    for (const r of this.placeParts(this.zoom, this.topLeft())) {
      if (!encloses(view, r)) {
        return false;
      }
      for (const o of overlays) {
        if (r.intersects(o)) {
          return false;
        }
      }
    }
    return true;
  }

  /** Pans the point `target` of the zoomed picture toward the middle of the map: with `keep`, no further than keeps the places' box inside it (when it is already); always no further than the pan's own clamp allows. */
  private panToward(target: Vec2, keep: Rect2 = new Rect2()): void {
    const tl = this.topLeft();
    const shift = new Vec2(this.areaSize.x / 2.0 - (tl.x + target.x), this.areaSize.y / 2.0 - (tl.y + target.y));
    const box = MapScreen.boxOf(this.placeParts(this.zoom, tl));
    let sx = shift.x;
    let sy = shift.y;
    if (keep.hasArea() && encloses(keep, box)) {
      sx = clampf(sx, keep.x - box.x, keep.endX - box.endX);
      sy = clampf(sy, keep.y - box.y, keep.endY - box.endY);
    }
    this.setPan(this.pan.add(new Vec2(sx, sy)));
  }

  /** Every place on the map's footprint, pin and label at zoom `z`, in the zoomed picture's pixels, moved by `offset`. */
  private placeParts(z: number, offset: Vec2 = new Vec2(0, 0)): Rect2[] {
    const shown = this.fit.size.mul(z);
    if (!this.labelsFor.equals(shown)) {
      this.labelRects = this.model.layoutLabels(shown, (text) => this.measurePlate(text));
      this.labelsFor = shown;
    }
    const parts: Rect2[] = [];
    const pinShape = this.themeMap?.pin ?? "badge";
    for (const p of this.model.mapPlaces()) {
      const fp = p.footprint;
      const tl = this.model.toMap(fp.position, shown);
      const br = this.model.toMap(fp.end, shown);
      parts.push(new Rect2(tl.x + offset.x, tl.y + offset.y, br.x - tl.x, br.y - tl.y));
      if (p.category !== "") {
        const pin = MapModel.pinRect(this.model.toMap(p.centre, shown), pinShape);
        parts.push(new Rect2(pin.x + offset.x, pin.y + offset.y, pin.w, pin.h));
      }
      const label = this.labelRects.get(p.id);
      if (label !== undefined) {
        parts.push(new Rect2(label.x + offset.x, label.y + offset.y, label.w, label.h));
      }
    }
    return parts;
  }

  /** The box round `rects`. */
  private static boxOf(rects: readonly Rect2[]): Rect2 {
    let box = new Rect2();
    rects.forEach((r, i) => {
      box = i === 0 ? r : box.merge(r);
    });
    return box;
  }

  // ---- Every frame ----

  override process(delta: number): void {
    this.tick(delta);
  }

  /** Advances the map by `delta` seconds: the wait for a picture, the held stick and triggers, the pulse, and "you are here". */
  tick(delta: number): void {
    if (!this.built) {
      return;
    }
    this.tickBase(delta);
    this.tickNotice(delta);
    const zooming = this.triggerIn - this.triggerOut;
    if (zooming !== 0.0) {
      this.setZoom(this.zoom + zooming * ZOOM_RATE * delta);
    }
    if (!this.stick.isZero()) {
      this.keepFraming = false;
      this.setPan(this.pan.sub(this.stick.mul(PAN_SPEED * delta)));
    }
    this.pulseT += delta;
    this.placeYou();
    if (this.model.selected !== this.shownSelected) {
      this.onSelectionChanged();
    }
  }

  /** Where "you are here" is drawn, its turn and its pulse's scale, as last placed (for the tests). */
  youShown: { position: Vec2; rotation: number; scale: number } | null = null;

  private placeYou(): void {
    if (this.you === null || this.fit.w <= 0.0) {
      this.youMarker.hidden = true;
      this.youShown = null;
      return;
    }
    this.youMarker.hidden = false;
    const at = this.topLeft().add(this.model.toMap(this.you, this.fit.size.mul(this.zoom)));
    const f = this.youFacing;
    const rotation = f.isZero() ? 0.0 : Math.atan2(f.x, -f.y);
    const calm = this.host !== null && this.host.calm;
    const pulse = calm ? 0.0 : pingpong(this.pulseT, PULSE_S) / PULSE_S;
    const scale = 1.0 + (PULSE_SCALE - 1.0) * pulse;
    const position = at.sub(new Vec2(YOU_PX / 2.0, YOU_PX / 2.0));
    place(this.youMarker, position);
    this.youMarker.style.transform = `rotate(${rotation}rad) scale(${scale})`;
    this.youShown = { position, rotation, scale };
  }

  // ---- Layout ----

  /** The window's size: the stack's width, and the page's height (720 without a page). */
  private windowSize(): Vec2 {
    const w = this.width > 0 ? this.width : typeof window !== "undefined" ? window.innerWidth : 1280;
    const hgt = this.height > 0 ? this.height : typeof window !== "undefined" && window.innerHeight > 0 ? window.innerHeight : 720;
    return new Vec2(w, hgt);
  }

  /** A text's size in the skin's body face at `base` pixels before the text scale. */
  private bodyText(text: string, base: number): Vec2 {
    const ui = this.ui as UiTheme;
    return textSize(text, ui.bodyFont, ui.fontSize(base), ui.bodyWeight);
  }

  /**
   * Lays the window out: the tabs and legend along the top (the legend on
   * a row of its own when narrow), the hints along the bottom, and between
   * them the map with the card at its right, or, when narrow, under it; on
   * the List tab, the list with the card under it. The card's place is kept
   * whether or not it shows, so nothing moves when a place is selected.
   */
  layout(): void {
    const size = this.windowSize();
    if (!this.built || this.ui === null || size.x <= 0.0 || size.y <= 0.0) {
      return;
    }
    const ui = this.ui;
    const width = size.x;
    const textBase = Math.trunc(Number(ui.spec.text_size ?? 20));
    const buttonH = ui.buttonHeight();
    const tabsSize = laidOut(this.tabs, new Vec2(this.bodyText("Map", textBase).x + this.bodyText("List", textBase).x + 56, this.bodyText("Map", textBase).y + 15));
    const legendSize = laidOut(this.legend, new Vec2(CATEGORIES.reduce((s, c) => s + this.bodyText(MapScreen.categoryWord(c), textBase).x + 24 + 4 + 24, 0) + 8 * 3, buttonH));
    const top = MARGIN;
    let bottomOfTop: number;
    if (this.narrow) {
      place(this.tabs, new Vec2(MARGIN, top));
      place(this.legend, new Vec2(MARGIN, top + tabsSize.y + 8.0));
      bottomOfTop = top + tabsSize.y + 8.0 + legendSize.y;
    } else {
      const bar = Math.max(tabsSize.y, legendSize.y);
      place(this.tabs, new Vec2(MARGIN, top + (bar - tabsSize.y) / 2.0));
      place(this.legend, new Vec2(width - MARGIN - legendSize.x, top + (bar - legendSize.y) / 2.0));
      bottomOfTop = top + bar;
    }

    this.fitHints(width - 2.0 * MARGIN - this.chipPadding());
    const lines = this.hints.textContent?.split("\n").length ?? 1;
    const hintText = this.bodyText("Hg", 16);
    const hintsSize = laidOut(this.hintsChip, new Vec2(Math.max(...(this.hints.textContent ?? "").split("\n").map((l) => this.bodyText(l, 16).x)) + this.chipPadding(), hintText.y * lines + 12));
    place(this.hintsChip, new Vec2((width - hintsSize.x) / 2.0, size.y - MARGIN - hintsSize.y));
    const hintsTop = size.y - MARGIN - hintsSize.y;

    const content = new Rect2(MARGIN, bottomOfTop + GAP, width - 2.0 * MARGIN, hintsTop - GAP - (bottomOfTop + GAP));
    let cardHeight = this.cardHeight();
    if (this.cardTrams.hidden && this.tab === "map") {
      // On the map, room is kept for a tram stop's line, so the map never
      // moves when one is selected. The list keeps its rows instead, and
      // makes room when a stop's card needs it (see fillCard).
      cardHeight += this.bodyText(TRAMS_SAMPLE, textBase).y + CARD_SEPARATION;
    }
    let area = content.clone();
    if (this.tab === "map") {
      if (this.narrow) {
        area = new Rect2(area.x, area.y, area.w, area.h - (cardHeight + GAP));
        place(this.card, new Vec2(content.x, area.endY + GAP), new Vec2(content.w, cardHeight));
      } else {
        area = new Rect2(area.x, area.y, area.w - (this.cardWidth + GAP), area.h);
        place(this.card, new Vec2(area.endX + GAP, content.y), new Vec2(this.cardWidth, cardHeight));
      }
      place(this.mapArea, area.position, area.size);
      this.areaSize = area.size;
      if (this.fitBase(area.size) && this.keepFraming) {
        this.framePlaces();
      }
    } else {
      let listWidth = this.narrow ? content.w : Math.min(LIST_WIDTH, content.w);
      let list = new Rect2(content.x + (content.w - listWidth) / 2.0, content.y, listWidth, content.h - cardHeight - GAP);
      if (this.narrow || this.rowsRoom(list.h) >= LIST_MIN_ROWS) {
        place(this.card, new Vec2(list.x, list.endY + GAP), new Vec2(listWidth, cardHeight));
      } else {
        // Too short for the card under the list (a large skin at 720 px):
        // the card goes beside it, both centred, and the list takes the
        // whole height.
        listWidth = Math.min(LIST_WIDTH, content.w - this.cardWidth - GAP);
        const left = content.x + (content.w - listWidth - GAP - this.cardWidth) / 2.0;
        list = new Rect2(left, content.y, listWidth, content.h);
        place(this.card, new Vec2(list.endX + GAP, content.y), new Vec2(this.cardWidth, cardHeight));
      }
      place(this.listPanel, list.position, list.size);
      area = list;
    }
    // The notice at the top of the map, or of the list.
    if (!this.noticeChip.hidden) {
      const text = this.bodyText(this.noticeLabel.textContent ?? "", 18);
      const chip = new Vec2(Math.min(text.x + 32 + 2 * this.panelEdge(), area.w - 2.0 * INSET), text.y + 16 + 2 * this.panelEdge());
      place(this.noticeChip, new Vec2(area.x + (area.w - chip.x) / 2.0, area.y + INSET), chip);
    }
    this.placeOverlay();
    this.regrowBase();
  }

  /** The panel's own edge, in pixels: its border, or the frame's margin where the skin's panel is a frame. */
  private panelEdge(): number {
    const ui = this.ui as UiTheme;
    return ui.isNine(ui.spec.panel) ? ui.frameMargin() : Math.trunc(Number(ui.spec.panel?.border ?? 0));
  }

  /** The card's height at its width, as it stands now. */
  private cardHeight(): number {
    const ui = this.ui as UiTheme;
    const textBase = Math.trunc(Number(ui.spec.text_size ?? 20));
    const line = this.bodyText("Hg", textBase).y;
    const name = textSize("Hg", ui.displayFont, ui.displaySize(CARD_NAME_SIZE), ui.displayWeight).y;
    const small = this.bodyText("Hg", SMALL_TEXT_SIZE).y;
    let lines = name + Math.max(line, 24) + line * 2 + small + ui.buttonHeight();
    let count = 6;
    if (!this.cardTrams.hidden) {
      lines += line;
      count += 1;
    }
    const estimate = lines + CARD_SEPARATION * (count - 1) + 32 + 2 * this.panelEdge();
    // Laid out, the card says its own height at the width it is given.
    const r = this.card.getBoundingClientRect?.();
    if (r !== undefined && r.height > 0) {
      this.card.style.height = "auto";
      const h = Math.ceil(this.card.getBoundingClientRect().height);
      return h;
    }
    return Math.ceil(estimate);
  }

  /** How many rows a list panel `height` pixels tall shows whole. */
  private rowsRoom(height: number): number {
    const separation = 6;
    let rowHeight = 44.0;
    const first = this.rows.firstElementChild as HTMLElement | null;
    if (first !== null) {
      rowHeight = laidOut(first, new Vec2(0, 44)).y;
    }
    const panelOwn = 2 * 16 + this.uiButtonHeight() + 12 + 2 * this.panelEdge();
    const room = height - panelOwn;
    return Math.floor((room + separation) / (rowHeight + separation));
  }

  private uiButtonHeight(): number {
    return this.ui?.buttonHeight() ?? 48;
  }

  /** The hints on one line when they fit in `room` pixels, else on two. */
  private fitHints(room: number): void {
    const one = this.hintParts.join("  ·  ");
    if (this.bodyText(one, 16).x <= room) {
      this.hints.textContent = one;
      return;
    }
    const half = Math.ceil(this.hintParts.length / 2.0);
    this.hints.textContent = this.hintParts.slice(0, half).join("  ·  ") + "\n" + this.hintParts.slice(half).join("  ·  ");
  }

  /** What the hints chip adds round its text, left and right: its panel's edges and its own margins. */
  private chipPadding(): number {
    return 2 * this.panelEdge() + 28.0;
  }

  /** Fits the district's extent into the map area, centred, keeping its aspect: the picture's place at zoom 1. True when that place's size changed. */
  private fitBase(area: Vec2): boolean {
    const ext = this.model.extent;
    if (ext.w <= 0.0 || ext.h <= 0.0) {
      this.fit = new Rect2(0, 0, area.x, area.y);
      return false;
    }
    const k = Math.min(area.x / ext.w, area.y / ext.h);
    const fitted = ext.size.mul(Math.max(k, 0.0));
    const old = this.fit.size;
    this.fit = new Rect2((area.x - fitted.x) / 2.0, (area.y - fitted.y) / 2.0, fitted.x, fitted.y);
    if (!old.equals(this.fit.size)) {
      this.labelsFor = new Vec2(-1, -1);
      this.setPan(this.pan);
      return true;
    }
    return false;
  }

  /** Places the picture, the pins, the labels, "you are here", the compass and the scale bar for the zoom and pan now. */
  placeOverlay(): void {
    if (!this.built || this.fit.w <= 0.0) {
      return;
    }
    const shown = this.fit.size.mul(this.zoom);
    const topLeft = this.topLeft();
    place(this.base, topLeft, shown);
    place(this.routeLayer, topLeft, shown);
    this.routeLines = this.model.routes.map((r) => r.points.map((p) => this.model.toMap(p, shown)));
    this.drawRoutes(shown);
    const visibleIds = new Set(this.model.mapPlaces().map((p) => p.id));
    const pinShape = this.themeMap?.pin ?? "badge";
    for (const [id, pin] of this.pins) {
      const at = MapModel.pinRect(this.model.toMap((this.model.place(id) as Place).centre, shown), pinShape);
      pin.position = topLeft.add(at.position);
      place(pin.el, pin.position);
      pin.el.hidden = !visibleIds.has(id);
    }
    if (!this.labelsFor.equals(shown)) {
      this.labelRects = this.model.layoutLabels(shown, (text) => this.measurePlate(text));
      this.labelsFor = shown;
    }
    for (const [id, plate] of this.labels) {
      const r = this.labelRects.get(id);
      plate.hidden = r === undefined || !visibleIds.has(id);
      if (r !== undefined && !plate.hidden) {
        place(plate, topLeft.add(r.position), r.size);
      }
    }
    this.placeYou();
    const c = this.compassRect();
    place(this.compass, c.position);
    this.scaleBar.hidden = this.themeMap?.scaleBar !== true;
    if (!this.scaleBar.hidden) {
      const lengthPx = (SCALE_BAR_M * shown.x) / this.model.extent.w;
      const size = this.scaleBarSize(shown.x);
      this.scaleBar.style.setProperty("--length", `${lengthPx}px`);
      place(this.scaleBar, new Vec2(this.fit.x + INSET, this.fit.endY - size.y - INSET), size);
    }
  }

  /** The scale bar's size when the picture is `shownW` wide: its bar and label on a plate (MapScaleBar's minimum size). */
  private scaleBarSize(shownW: number): Vec2 {
    const lengthPx = this.model.extent.w > 0 ? (SCALE_BAR_M * shownW) / this.model.extent.w : 100;
    const textH = this.ui !== null ? this.bodyText("Hg", SMALL_TEXT_SIZE).y : 16.0;
    return new Vec2(lengthPx + 2.0 * SCALE_PAD, textH + 2.0 * SCALE_PAD + 8.0);
  }

  /** A label plate's size for a place's name: its text in the plates' face and case, and the plate's room round it. */
  measurePlate(text: string): Vec2 {
    if (this.ui === null || this.themeMap === null) {
      return new Vec2(0, 0);
    }
    const t = this.bodyText(this.themeMap.plateText(text), PLATE_TEXT_SIZE);
    return new Vec2(t.x + 16, t.y + 6);
  }

  /** The routes, drawn in the Transit colour on a pale casing so they read over any style's picture. */
  private drawRoutes(shown: Vec2): void {
    this.routeLayer.setAttribute("viewBox", `0 0 ${shown.x} ${shown.y}`);
    this.routeLayer.replaceChildren();
    for (const line of this.routeLines) {
      if (line.length < 2) {
        continue;
      }
      const points = line.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(" ");
      this.routeLayer.appendChild(svg("polyline", { points, fill: "none", stroke: "rgb(255 255 255 / 0.85)", "stroke-width": ROUTE_WIDTH + 2.0 * ROUTE_CASING, "stroke-linejoin": "round" }));
      this.routeLayer.appendChild(svg("polyline", { points, fill: "none", stroke: COLOURS.transit.css(), "stroke-width": ROUTE_WIDTH, "stroke-linejoin": "round" }));
    }
  }

  // ---- The card, the list and the hints ----

  private refreshCard(): void {
    if (!this.built) {
      return;
    }
    const p = this.model.place(this.model.selected);
    this.setCardShown(p !== null);
    if (p === null) {
      this.cardSummary = "";
      return;
    }
    this.fillCard(p);
    // A display selected is read, not gone to.
    if (this.ui !== null) {
      this.goButton.textContent = this.ui.case(this.model.things.has(this.model.selected) ? "Read" : "Go");
    }
  }

  /** Fills the card's lines for `p`; also run once at build, so the card's height (which the layout keeps room for) is known from the start. */
  private fillCard(p: Place): void {
    const category = p.category;
    this.cardName.textContent = p.name;
    const url = MapScreen.icon(category);
    this.cardIcon.hidden = category === "";
    if (url !== "") {
      this.cardIcon.style.setProperty("--icon", `url("${url}")`);
    }
    this.cardIcon.style.backgroundColor = (COLOURS[category] ?? null)?.css() ?? "#FFFFFF";
    this.cardWord.textContent = MapScreen.categoryWord(category);
    this.cardRooms.textContent = "Rooms: " + p.rooms.map((r) => r.name).join(", ");
    this.cardInside.textContent = MapScreen.insideText(MapModel.occupancy(this.projectionShown, p));
    const trams = this.model.nextTrams(p);
    const wasShown = !this.cardTrams.hidden;
    this.cardTrams.hidden = trams === "";
    this.cardTrams.textContent = trams !== "" ? trams : TRAMS_SAMPLE;
    const lines = [this.cardName.textContent, this.cardWord.textContent, this.cardRooms.textContent, this.cardInside.textContent];
    if (trams !== "") {
      lines.push(trams);
    }
    this.cardSummary = lines.join("\n");
    if (this.opened && this.tab === "list" && wasShown !== !this.cardTrams.hidden) {
      this.layout();
    }
  }

  /**
   * Shows or hides the card. Hidden, it keeps its place and its size (it
   * is laid out, unseen and unread), as Godot's layout keeps room for it.
   */
  private setCardShown(on: boolean): void {
    this.card.dataset.shown = String(on);
    this.card.setAttribute("aria-hidden", String(!on));
    this.card.inert = !on;
  }

  /** Whether the card shows (Godot's `card.visible`). */
  cardShown(): boolean {
    return this.card.dataset.shown === "true";
  }

  /** Wide enough for every place's name and rooms in the skin's fonts, within CARD_WIDTH and CARD_MAX_WIDTH. */
  private fitCardWidth(): number {
    const ui = this.ui as UiTheme;
    let widest = 0.0;
    const textBase = Math.trunc(Number(ui.spec.text_size ?? 20));
    for (const p of this.model.places) {
      const rooms = "Rooms: " + p.rooms.map((r) => r.name).join(", ");
      widest = Math.max(widest, this.bodyText(rooms, textBase).x);
      widest = Math.max(widest, textSize(p.name, ui.displayFont, ui.displaySize(CARD_NAME_SIZE), ui.displayWeight).x);
    }
    const padding = 32.0 + 2 * this.panelEdge();
    return clampf(Math.ceil(widest + padding), CARD_WIDTH, CARD_MAX_WIDTH);
  }

  /** "2 people inside", or "1 person inside". */
  static insideText(n: number): string {
    return `${n} ${n === 1 ? "person" : "people"} inside`;
  }

  /**
   * The List tab's rows, one per place shown (by filter and search), in
   * the model's order: icon, name, category and how many are inside; under
   * each, a row per display in it to read. With none, "No places match".
   * Built again only when the filter or search changed, while the List tab
   * shows (a projection changes the counts in place).
   */
  private rebuildRows(): void {
    if (!this.built) {
      return;
    }
    this.rowsStale = false;
    this.rows.replaceChildren();
    this.rowEls.clear();
    const shown = this.model.visiblePlaces();
    this.noMatch.hidden = shown.length > 0;
    this.rowsScroll.hidden = shown.length === 0;
    for (const p of this.model.listRows()) {
      const id = p.id;
      const thing = !isPlace(p);
      const row = h("div", "map-row");
      row.id = uid("map-row");
      row.dataset.name = MapScreen.nodeName("Row_", id);
      row.setAttribute("role", "option");
      const text = h("span", "map-row-text", thing ? MapScreen.thingRowText(p) : this.rowText(p));
      row.appendChild(this.rowMark(thing ? "" : p.category, thing));
      row.appendChild(text);
      if (thing) {
        row.dataset.thing = "true";
      }
      const on = id === this.model.selected;
      row.classList.toggle("pressed", on);
      row.setAttribute("aria-selected", String(on));
      row.addEventListener("mousedown", (e) => e.preventDefault());
      row.addEventListener("click", () => this.onRowPressed(id));
      this.rows.appendChild(row);
      this.rowEls.set(id, row);
    }
    if (this.ui !== null) {
      this.styleRows();
    }
  }

  /** The words a row shows, for the tests: a place's or a display's. */
  rowTextOf(id: string): string {
    return this.rowEls.get(id)?.querySelector(".map-row-text")?.textContent ?? "";
  }

  /** A click on a row selects its place or display; a click on a display's row already selected reads it. */
  private onRowPressed(id: string): void {
    if (this.model.things.has(id) && this.model.selected === id) {
      this.onSelectionChanged();
      this.pressGo();
      return;
    }
    this.select(id);
  }

  /** A display's row, the text layer of what it shows: its kind's name, its panel's title (or that it shows nothing yet), and "Sample" for sample content. */
  static thingRowText(t: Thing): string {
    const shows = t.title !== "" ? t.title : NOTHING_TO_READ;
    return `${t.name}   ·   ${shows}${t.sample ? "   ·   " + Surfaces.SAMPLE : ""}`;
  }

  /** A row's text: its name, category and how many are inside. */
  rowText(p: Place): string {
    return `${p.name}   ·   ${MapScreen.categoryWord(p.category)}   ·   ${MapModel.occupancy(this.projectionShown, p)} inside`;
  }

  /** The rows' counts, from the latest projection, on the rows there are. */
  private refreshCounts(): void {
    for (const [id, row] of this.rowEls) {
      if (!this.model.things.has(id)) {
        const text = row.querySelector(".map-row-text");
        const p = this.model.place(id);
        if (text !== null && p !== null) {
          text.textContent = this.rowText(p);
        }
      }
    }
  }

  /** A row's category mark: its icon in the category's colour on a small plate of the panel's colour at the row's left; a place with no category, and a display, have an empty plate. */
  private rowMark(category: string, thing: boolean): HTMLElement {
    const plate = h("span", "map-row-plate");
    plate.dataset.name = "IconPlate";
    plate.setAttribute("aria-hidden", "true");
    const mark = MapScreen.iconMark(category, COLOURS[category] ?? null, ROW_ICON_PX);
    // A place with no category keeps an empty plate, keeping the names in line.
    mark.hidden = false;
    mark.style.visibility = category === "" ? "hidden" : "";
    plate.appendChild(mark);
    if (thing) {
      plate.hidden = true;
    }
    return plate;
  }

  /** The keys and buttons for this tab, in the device's glyphs. */
  private updateHints(): void {
    if (this.hints === undefined) {
      return;
    }
    const pad = this.glyphs !== null && this.glyphs.device === "pad";
    const label = this.glyphs?.label("map") ?? "";
    const close = label !== "" ? label : pad ? "LS" : "M";
    let parts: string[];
    if (pad) {
      parts = ["D-pad Select", "A Go", "Y " + (this.tab === "map" ? "List" : "Map"), "X Filter"];
      if (this.tab === "map") {
        parts.push("LT RT Zoom", "Left stick Pan");
      }
      parts.push(close + " Close", "B Back");
    } else if (this.tab === "map") {
      parts = ["Arrows Select", "Enter Go", "Tab List", "1–4 Filter", "+ − Zoom", "Drag Pan", close + " Close", "Esc Back"];
    } else {
      parts = ["↑ ↓ Select", "Enter Go", "Tab Map", "Type to search", "Esc Back"];
    }
    this.hintParts = parts;
    this.hints.textContent = parts.join("  ·  ");
    if (this.built && this.ui !== null) {
      this.layout();
    }
  }

  // ---- The skin ----

  override restyle(): void {
    const ui = this.ui as UiTheme;
    const theme = this.themeMap as MapTheme;
    this.backdrop.style.backgroundColor = theme.letterbox.css();
    this.model.pin = theme.pin;
    // Pixel art's base is a plan of whole pixels, kept sharp; the others'
    // are renders, smoothed as they scale.
    this.base.dataset.pixel = String(ui.spec.pixel_font === true);
    const height = ui.buttonHeight();
    this.tabButtons[0].textContent = ui.case("Map");
    this.tabButtons[1].textContent = ui.case("List");
    this.styleLegend();
    for (const [id, plate] of this.labels) {
      const text = plate.firstElementChild as HTMLElement;
      text.textContent = theme.plateText(plate.dataset.placeName ?? "");
      text.style.fontFamily = ui.bodyFont;
      text.style.fontWeight = String(ui.bodyWeight);
      text.style.fontSize = `${ui.fontSize(PLATE_TEXT_SIZE)}px`;
      text.style.color = theme.plateInk.css();
      this.stylePlate(id);
    }
    this.labelsFor = new Vec2(-1, -1);
    for (const [id, pin] of this.pins) {
      pin.shape = theme.pin;
      pin.glow = theme.glow;
      pin.ring = ui.colour("focus");
      this.drawPin(pin, this.model.place(id)?.category ?? "");
    }
    this.drawCompass(theme.plateFill, theme.plateInk, ui.bodyFont, ui.fontSize(SMALL_TEXT_SIZE));
    this.scaleBar.style.backgroundColor = theme.plateFill.withAlpha(0.9).css();
    this.scaleBar.style.color = theme.plateInk.css();
    this.scaleBar.style.fontFamily = ui.bodyFont;
    this.scaleBar.style.fontSize = `${ui.fontSize(SMALL_TEXT_SIZE)}px`;
    this.scaleBar.textContent = `${Math.trunc(SCALE_BAR_M)} m`;
    this.cardName.style.fontFamily = ui.displayFont;
    this.cardName.style.fontWeight = String(ui.displayWeight);
    this.cardName.style.fontSize = `${ui.displaySize(CARD_NAME_SIZE)}px`;
    this.cardFixture.style.color = ui.colour("ink_muted").css();
    this.cardFixture.style.fontSize = `${ui.fontSize(SMALL_TEXT_SIZE)}px`;
    this.cardWidth = this.fitCardWidth();
    this.goButton.textContent = ui.case("Go");
    this.goButton.style.minWidth = "160px";
    this.goButton.style.minHeight = `${height}px`;
    this.search.placeholder = "Search places";
    this.search.style.minHeight = `${height}px`;
    this.noMatch.style.color = ui.colour("ink_muted").css();
    this.hints.style.color = ui.colour("ink_muted").css();
    this.hints.style.fontSize = `${ui.fontSize(16)}px`;
    this.noticeLabel.style.color = ui.colour("ink").css();
    this.noticeLabel.style.fontSize = `${ui.fontSize(18)}px`;
    this.styleRows();
    this.updateHints();
    this.layout();
    this.onSelectionChanged();
  }

  /** A legend entry: the category's icon in its colour on a panel-coloured button; the entry filtered to is tinted with its colour and edged in it. */
  private styleLegend(): void {
    const ui = this.ui as UiTheme;
    const radius = ui.buttonRadius();
    for (const b of this.legendButtons) {
      const category = b.name;
      const colour = COLOURS[category];
      const on = this.model.filter === category;
      const fill = on ? ui.colour("panel").lerp(colour, 0.25) : ui.colour("panel");
      b.style.setProperty("--fill", fill.css());
      b.style.setProperty("--fill-hover", fill.lerp(colour, 0.12).css());
      // Godot's flat boxes, whatever the skin's button: set on the element,
      // over a frame skin's own button rule.
      b.style.background = "var(--fill)";
      b.style.borderStyle = "solid";
      b.style.padding = "0 12px";
      b.style.borderColor = (on ? colour : ui.colour("panel_edge")).css();
      b.style.borderWidth = `${on ? 3 : 1}px`;
      b.style.borderRadius = `${radius}px`;
      b.style.color = ui.colour("ink").css();
      b.style.minHeight = `${ui.buttonHeight()}px`;
      b.setAttribute("aria-pressed", String(on));
      const word = b.querySelector(".map-legend-word");
      if (word !== null) {
        word.textContent = ui.case(MapScreen.categoryWord(category));
      }
    }
  }

  /** The rows: on the panel, marked with the accent and edged in the focus colour when selected; a category mark keeps its colour either way. */
  private styleRows(): void {
    const ui = this.ui as UiTheme;
    const radius = ui.buttonRadius();
    this.rows.style.setProperty("--row-radius", `${radius}px`);
    this.rows.style.setProperty("--row-plate-radius", `${Math.min(radius, ROW_PLATE_PADDING + 2)}px`);
    this.rows.style.setProperty("--row-hover", ui.colour("panel").darkened(0.05).css());
    const textLeft = ROW_PADDING + ROW_ICON_PX + 2.0 * ROW_PLATE_PADDING + ROW_PADDING;
    for (const row of this.rowEls.values()) {
      // A display's row is set in under its place's name.
      row.style.paddingLeft = `${textLeft + (row.dataset.thing === "true" ? ROW_ICON_PX : 0)}px`;
    }
  }

  /** A place's label plate in the style's plate colours, edged in the focus colour when its place is selected, with a halo when the style glows. */
  private stylePlate(id: string): void {
    const plate = this.labels.get(id) as HTMLElement;
    const ui = this.ui as UiTheme;
    const theme = this.themeMap as MapTheme;
    const selected = id === this.model.selected;
    plate.style.backgroundColor = theme.plateFill.css();
    plate.style.borderRadius = `${theme.plateRadius}px`;
    // The edge is drawn inside the plate, which keeps its size.
    plate.style.boxShadow = [selected ? `inset 0 0 0 2px ${ui.colour("focus").css()}` : "", theme.glow ? `0 0 8px 4px ${theme.plateInk.withAlpha(0.35).css()}` : ""].filter((s) => s !== "").join(", ");
    plate.classList.toggle("selected", selected);
  }

  // ---- What is drawn on the map ----

  /**
   * A place's pin: its category's badge, in the category's fixed colour
   * with its white icon, on the shape the style chooses: a round `badge`,
   * a teardrop `drop` whose tip is at the foot of the pin, or a pixel-grid
   * `square`. The selected place's pin is ringed in the skin's focus
   * colour.
   */
  private drawPin(pin: MapPin, category: string): void {
    const size = PIN_PX;
    const art = svg("svg", { width: size, height: size, viewBox: `0 0 ${size} ${size}`, overflow: "visible" });
    const centre = new Vec2(size / 2, size / 2);
    const radius = size / 2;
    const colour = pin.colour.css();
    const alpha = (c: Color, a: number): string => c.withAlpha(a).css();
    let iconAt = centre;
    let iconSide = radius * 1.1;
    switch (pin.shape) {
      case "drop": {
        const headRadius = radius * 0.7;
        const head = new Vec2(size / 2, headRadius + 1);
        const tip = new Vec2(size / 2, size);
        if (pin.glow) {
          for (let i = 0; i < 4; i++) {
            art.appendChild(svg("circle", { cx: head.x, cy: head.y, r: headRadius + 3 + i * 3, fill: alpha(pin.colour, 0.12) }));
          }
        }
        if (pin.selected) {
          art.appendChild(svg("polygon", { points: MapScreen.dropPoints(head, tip, headRadius + 5), fill: pin.ring.css() }));
        }
        art.appendChild(svg("polygon", { points: MapScreen.dropPoints(head, tip, headRadius + 2.5), fill: "#FFFFFF" }));
        art.appendChild(svg("polygon", { points: MapScreen.dropPoints(head, new Vec2(tip.x, tip.y - 3), headRadius), fill: colour }));
        iconAt = head;
        iconSide = headRadius * 1.3;
        break;
      }
      case "square": {
        const w = size;
        const hgt = size;
        const edge = "rgb(13 15 31)";
        if (pin.glow || pin.selected) {
          const halo = pin.selected ? pin.ring.css() : alpha(pin.colour, 0.3);
          art.appendChild(svg("rect", { x: -4, y: -2, width: w + 8, height: hgt + 4, fill: halo }));
          art.appendChild(svg("rect", { x: -2, y: -4, width: w + 4, height: hgt + 8, fill: halo }));
        }
        art.appendChild(svg("rect", { x: 2, y: 0, width: w - 4, height: hgt, fill: edge }));
        art.appendChild(svg("rect", { x: 0, y: 2, width: w, height: hgt - 4, fill: edge }));
        art.appendChild(svg("rect", { x: 4, y: 2, width: w - 8, height: hgt - 4, fill: colour }));
        art.appendChild(svg("rect", { x: 2, y: 4, width: w - 4, height: hgt - 8, fill: colour }));
        art.appendChild(svg("rect", { x: 4, y: 2, width: w - 8, height: 2, fill: pin.colour.lightened(0.3).css() }));
        art.setAttribute("shape-rendering", "crispEdges");
        iconSide = w * 0.55;
        break;
      }
      default:
        if (pin.glow) {
          for (let i = 0; i < 4; i++) {
            art.appendChild(svg("circle", { cx: centre.x, cy: centre.y, r: radius + 2 + i * 3, fill: alpha(pin.colour, 0.12) }));
          }
        }
        if (pin.selected) {
          art.appendChild(svg("circle", { cx: centre.x, cy: centre.y, r: radius + 5, fill: pin.ring.css() }));
        }
        art.appendChild(svg("circle", { cx: centre.x, cy: centre.y, r: radius, fill: "#FFFFFF" }));
        art.appendChild(svg("circle", { cx: centre.x, cy: centre.y, r: radius - 3, fill: colour }));
        break;
    }
    const url = MapScreen.icon(category);
    if (url !== "") {
      art.appendChild(svg("image", { href: url, x: iconAt.x - iconSide / 2, y: iconAt.y - iconSide / 2, width: iconSide, height: iconSide }));
    }
    pin.el.replaceChildren(art);
    pin.el.dataset.selected = String(pin.selected);
    pin.el.dataset.shape = pin.shape;
  }

  /** A teardrop's outline: its point at `tip`, and an arc round `head` of radius `r`. */
  private static dropPoints(head: Vec2, tip: Vec2, r: number): string {
    const d = head.distanceTo(tip);
    const spread = Math.acos(clampf(r / d, -1.0, 1.0));
    const points: Vec2[] = [tip];
    const start = Math.PI / 2.0 - spread;
    const finish = Math.PI / 2.0 + spread - Math.PI * 2;
    for (let i = 0; i < 25; i++) {
      const a = start + (finish - start) * (i / 24.0);
      points.push(new Vec2(head.x + Math.cos(a) * r, head.y + Math.sin(a) * r));
    }
    return points.map((p) => `${p.x.toFixed(2)},${p.y.toFixed(2)}`).join(" ");
  }

  /** North, as the sheets draw it: an N over a round plate whose arrow points up the map. */
  private drawCompass(fill: Color, ink: Color, font: string, fontSize: number): void {
    const w = COMPASS_SIZE.x;
    const centre = new Vec2(w / 2, COMPASS_SIZE.y - w / 2);
    const radius = w / 2 - 1;
    const half = radius * 0.4;
    const c = this.compass;
    c.replaceChildren();
    c.appendChild(svg("circle", { cx: centre.x, cy: centre.y, r: radius, fill: fill.css() }));
    c.appendChild(svg("circle", { cx: centre.x, cy: centre.y, r: radius, fill: "none", stroke: ink.withAlpha(0.35).css(), "stroke-width": 1.5 }));
    const pts = (list: Vec2[]): string => list.map((p) => `${p.x},${p.y}`).join(" ");
    c.appendChild(svg("polygon", { points: pts([new Vec2(centre.x, centre.y - radius + 4), new Vec2(centre.x + half, centre.y), new Vec2(centre.x - half, centre.y)]), fill: ink.css() }));
    c.appendChild(svg("polygon", { points: pts([new Vec2(centre.x, centre.y + radius - 4), new Vec2(centre.x - half, centre.y), new Vec2(centre.x + half, centre.y)]), fill: ink.withAlpha(0.3).css() }));
    const t = textSize("N", font, fontSize);
    c.appendChild(svg("rect", { x: (w - t.x) / 2 - 4, y: 0, width: t.x + 8, height: t.y, fill: fill.css() }));
    const n = svg("text", { x: w / 2, y: t.y * 0.8, "text-anchor": "middle", fill: ink.css(), "font-size": fontSize });
    n.style.fontFamily = font;
    n.textContent = "N";
    c.appendChild(n);
  }
}
