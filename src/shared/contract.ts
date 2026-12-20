// Shared interfaces between the shell (PJAX/HUD), scene (Three.js) and boot bundles.
// Changing anything here is a cross-slice change: update docs/CONTRACT.md in the same commit.

/** One column of the archive array (a Hugo section or category). Generated in /archive.json. */
export interface ArchiveColumn {
  key: string;
  name: string;
  url: string;
  count: number;
}

/** One archive card (a regular page). Records are sorted by column order, then date desc. */
export interface ArchiveRecord {
  /** Hugo page path used for saved archives, independent of deployment URL. */
  path: string;
  /** Display file number, e.g. "X-001" (assigned by date ascending, or front matter `fileNumber`). */
  id: string;
  /** Index into ArchiveIndex.columns. */
  column: number;
  /** Position inside the column (0-based, date desc). */
  row: number;
  title: string;
  subtitle: string;
  summary: string;
  date: string;
  dateISO: string;
  readingTime: number;
  tags: string[];
  clearance: string;
  url: string;
}

/** Shape of /archive.json (Hugo output format `ArchiveIndex`). */
export interface ArchiveIndex {
  site: { title: string; baseURL: string };
  columns: ArchiveColumn[];
  records: ArchiveRecord[];
}

/** Value of `data-rl-kind` on #rl-swap. */
export type PageKind = "home" | "post" | "page" | "list" | "taxonomy" | "404";

export type ReadingLayoutMode = "reading" | "profile";

/** Viewport CSS pixels, measured at the document's initial scroll position. */
export interface SceneRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface SceneLayoutInput {
  kind: PageKind;
  readingLayout?: ReadingLayoutMode;
  showcase?: SceneRect | null;
  safeInsets?: { top: number; right: number; bottom: number; left: number };
}

/** Scene presentation mode. */
export type SceneMode =
  /** Interactive array (home). */
  | "archive"
  /** Selected card extracted to the detail composition (post pages). */
  | "detail"
  /** Dimmed, non-interactive drifting array (lists, pages). */
  | "ambient";

export type QualityLevel = "high" | "medium" | "low";
export type QualityPreference = "auto" | QualityLevel;
export type FrameRateCap = "60" | "max";
export type TransmissionPreference = "auto" | "full" | "half";
export type AntialiasPreference = "auto" | "4x" | "2x" | "smaa" | "off";
export interface SceneQualityState {
  level: QualityLevel;
  scale: number;
  capture: 1 | .75 | .5;
  fps: number;
  auto: boolean;
}

export interface SceneSelection {
  column: number;
  row: number;
}

/** Authored boot nodes at which hidden synchronous scene work may begin. */
export type BootPreparePhase = "context" | "warm" | "settle";

export type VisitAssets<T> = { lighting: T; stock: T; hero: T; rotors?: T };

export interface SceneOptions {
  rotorData?: Promise<ArrayBuffer | undefined>;
  visitData?: Promise<VisitAssets<ArrayBuffer> | undefined>;
  /** Absolute or root-relative URL of archive-cassette.glb. */
  modelUrl: string;
  /** Optional model bytes fetched during boot's network-only opening; parsed after context release. */
  modelData?: ArrayBuffer;
  /** Initial boot preparation nodes; absent outside a full opening. */
  preparation?: (phase: BootPreparePhase) => Promise<void>;
  /** Text printed on the card label plate (original: "RHINE LAB, LLC."). */
  labelBrand: string;
  index: ArchiveIndex;
  dark: boolean;
  quality: QualityPreference;
  fps: FrameRateCap;
  transmission: TransmissionPreference;
  antialias: AntialiasPreference;
  reducedMotion: boolean;
  initialMode: SceneMode;
  initialLayout?: SceneLayoutInput | null;
  initialSelection: SceneSelection;
  /** True when boot will call playIntro(); preparation still runs for every mount. */
  awaitIntro: boolean;
}

export interface SceneEvents {
  /** User changed selection via pointer/drag/wheel inside the canvas. */
  select: (selection: SceneSelection) => void;
  /** User clicked the already-selected card (shell treats it as ACCESS FILE). */
  activate: (selection: SceneSelection) => void;
  /** Pointer hover over a card (null when leaving). */
  hover: (selection: SceneSelection | null) => void;
  /** Effective measured quality, including automatic resolution and pacing. */
  quality: (state: SceneQualityState) => void;
}

export interface SceneController {
  /** Full asynchronous preparation, including optional measurement and a second compiled/warmed tier. */
  readonly ready: Promise<void>;
  /** Requires a compiled/warmed baseline; optional remaining preparation may hold this final gate up to 2000 ms. */
  waitUntilReady(): Promise<void>;
  /** Programmatic selection (keyboard, HUD buttons). Animated unless immediate. */
  select(selection: SceneSelection, immediate?: boolean): void;
  /** Apply route mode and selection together. True on settlement, false if superseded or disposed. */
  setMode(mode: SceneMode, immediate?: boolean, selection?: SceneSelection): Promise<boolean>;
  setLayout(layout: SceneLayoutInput | null): void;
  setTheme(dark: boolean, immediate?: boolean): void;
  setQuality(level: QualityPreference): void;
  setFrameRateCap(cap: FrameRateCap): void;
  setTransmission(preference: TransmissionPreference): void;
  setAntialias(preference: AntialiasPreference): void;
  getQuality(): SceneQualityState;
  setReducedMotion(reduced: boolean): void;
  /** Stops the RAF loop; the last frame stays on the canvas. resume() restarts it. */
  pause(): void;
  resume(): void;
  /** Hold F673. Release the HUD once at the seek tail (animate) or on interruption (immediate). */
  holdIntro(onReveal?: (animate: boolean) => void): void;
  /** Starts the array reveal; requests received during preparation are queued behind the readiness gate. */
  playIntro(): void;
  /** Release the intro hold and stop any running reveal when boot is cancelled. */
  cancelIntro(): void;
  /** Temporary lift of the selected archive sleeve during a profile handoff. */
  setProfileLift(active: boolean): void;
  /** Viewport-space rect (CSS px) of the selected card, or null. Used to place callouts. */
  selectedCardRect(): DOMRect | null;
  on<K extends keyof SceneEvents>(event: K, handler: SceneEvents[K]): () => void;
  dispose(): void;
}

/** Returns after model load/build, before ready. Rejects when WebGL2 is unavailable or the model fails. */
export type MountScene = (host: HTMLElement, options: SceneOptions) => Promise<SceneController>;

export interface BootOptions {
  host: HTMLElement;
  brand: { name: string; tagline: string; system: string; systemMark: string };
  /** Identity shown in the authorization phase (params.rhine.operator). */
  operator: string;
  /** Use the pre-outlined RHINE LAB lettering art (only valid for the default brand). */
  useLetteringArt: boolean;
  reducedMotion: boolean;
  /** Lite effects: play only the logo draw, then call onArrayEntry; onPrepare is never called. */
  logoOnly?: boolean;
  /** Releases context/name completion, warm/processing completion, settle/slow scan; immediate on skip/reduced motion. */
  onPrepare?: (phase: BootPreparePhase) => void;
  /** Final array-entry/skip gate. Boot holds its current visuals until this settles, then fades. */
  onSkip?: () => void;
  onArrayEntry: () => void | Promise<void>;
}

export interface BootHandle {
  /** Resolves when the sequence finished or was skipped; host is emptied. */
  done: Promise<void>;
  skip(): void;
  /** Immediately tears down an abandoned opening without revealing or waiting on the entry gate. */
  cancel(): void;
}

/** Default export signature of boot.js. */
export type RunBoot = (options: BootOptions) => BootHandle;

/** Custom events dispatched on `document` by the shell. */
export interface ShellEventMap {
  "rl:themechange": CustomEvent<{ theme: "dark" | "light" }>;
  /** After #rl-swap was replaced (also fired once on first load). */
  "rl:navigate": CustomEvent<{ url: string; kind: PageKind }>;
  /** Before #rl-swap is replaced; listeners should release page-scoped resources. */
  "rl:beforeswap": CustomEvent<{ url: string }>;
}

export type PosterPair = Record<"dark" | "light", { src: string; srcset: string }>;
export interface PosterURLs {
  dark: string;
  light: string;
  home: PosterPair;
  post: Record<"landscape" | "portrait", PosterPair>;
}
