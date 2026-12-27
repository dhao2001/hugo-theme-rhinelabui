import type { ArchiveIndex, ArchiveRecord, SceneSelection } from "../shared/contract";
import { animateRoll, pad, roll, persist, stored, announce } from "./settings";
import type { Settings } from "./settings";

function readSaved() {
  const values = stored<unknown>("rl-saved", []);
  return new Set<string>(Array.isArray(values) ? values.filter(value => typeof value === "string") : []);
}

export class Archive {
  private loading?: Promise<ArchiveIndex>;
  index?: ArchiveIndex;
  selection: SceneSelection = { column: 0, row: 0 };
  private memory = new Map<number, number>();
  private rendered = new WeakMap<HTMLElement, SceneSelection>();
  private ticks?: HTMLElement;
  private tickObserver = new ResizeObserver(() => this.layoutTicks());
  private maskFrame = 0;
  private saved = readSaved();
  private hoverMedia = matchMedia("screen and (hover:hover) and (pointer:fine) and (orientation:landscape) and (min-width:1200px) and (min-height:700px)");
  private hoverTimer?: number;
  private hoverLayout = new ResizeObserver(() => this.fitHover());
  onSelect = (_selection: SceneSelection) => {};
  constructor(private settings: Settings) {
    this.hoverMedia.addEventListener("change", () => this.resetHover());
    // Also covers overlays opened by extensions.
    new MutationObserver(() => {
      if (document.documentElement.classList.contains("rl-modal-open")) this.resetHover();
    }).observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
    addEventListener("storage", event => {
      if (event.key === "rl-saved") {
        this.saved = readSaved(); this.migrateSaved(); this.refreshSaved();
      }
    });
    this.refreshSaved();
  }
  load() {
    return this.loading ??= fetch(this.settings.config.archiveURL).then(async response => {
      if (!response.ok) throw new Error("Archive unavailable");
      this.index = await response.json() as ArchiveIndex;
      this.migrateSaved();
      this.syncArticle();
      this.render(); return this.index;
    }).catch(error => {
      this.loading = undefined;
      throw error;
    });
  }
  private recordAt({ column, row }: SceneSelection) {
    return this.index?.records.find(record => record.column === column && record.row === row);
  }
  get current(): ArchiveRecord | undefined { return this.recordAt(this.selection); }

  hover(selection: SceneSelection | null) {
    if (!this.hoverMedia.matches || document.hidden || !document.documentElement.matches(
      ".rl-live[data-rl-kind=home]:not(.rl-lite,.rl-listview,[data-rl-view-change],.rl-swapping,.rl-booting,.rl-boot-pending,.rl-modal-open)"
    )) return this.resetHover();

    const label = document.querySelector<HTMLElement>(".rl-hover-label");
    if (!label) return;
    const reduced = this.settings.reduced;
    if (!selection) {
      if (reduced || label.hidden) return this.resetHover();
      label.classList.remove("is-visible");
      if (this.hoverTimer === undefined) {
        this.hoverTimer = window.setTimeout(() => this.resetHover(), 140);
      }
      return;
    }

    clearTimeout(this.hoverTimer);
    this.hoverTimer = undefined;
    const key = `${selection.column}:${selection.row}`;
    const previous = label.dataset.key;
    if (previous !== key) {
      const record = this.recordAt(selection);
      if (!record) return this.resetHover();
      label.dataset.key = key;
      label.querySelector(".rl-hover-id")!.textContent = record.id;
      label.querySelector(".rl-hover-title")!.textContent = record.title;
      if (previous) animateRoll(label.querySelector<HTMLElement>(".rl-hover-row")!, reduced, 220);
      else {
        for (const element of document.querySelectorAll("#rl-hud-top,.rl-archive-counter,.rl-archive-hud")) {
          this.hoverLayout.observe(element, { box: "border-box" });
        }
        this.fitHover();
      }
    }
    label.classList.add("is-visible");
  }
  private fitHover() {
    const label = document.querySelector<HTMLElement>(".rl-hover-label[data-key]");
    if (!label) return;
    // Use the fixed HUD's layout coordinates, independent of the counter's entrance animation.
    const headerHeight = document.querySelector<HTMLElement>("#rl-hud-top")?.offsetHeight ?? 0;
    label.hidden = label.parentElement!.offsetTop < headerHeight + 16 + 20;
  }
  resetHover() {
    clearTimeout(this.hoverTimer);
    this.hoverTimer = undefined;
    this.hoverLayout.disconnect();
    const label = document.querySelector<HTMLElement>(".rl-hover-label[data-key]");
    if (!label) return;
    animateRoll(label.querySelector<HTMLElement>(".rl-hover-row")!, true);
    label.hidden = true;
    label.classList.remove("is-visible");
    delete label.dataset.key;
  }

  select(selection: SceneSelection, mirror = true) {
    if (!this.index) return;
    const column = Math.max(0, Math.min(this.index.columns.length - 1, selection.column));
    const count = this.index.columns[column]?.count ?? 0;
    this.selection = { column, row: Math.max(0, Math.min(count - 1, selection.row)) };
    this.memory.set(column, this.selection.row);
    this.render();
    if (mirror) this.onSelect(this.selection);
  }
  stepFile(delta: number) {
    const count = this.index?.columns[this.selection.column]?.count ?? 0;
    if (count) this.select({ column: this.selection.column, row: (this.selection.row + delta + count) % count });
  }
  stepColumn(delta: number) {
    const count = this.index?.columns.length ?? 0;
    if (!count) return;
    const column = (this.selection.column + delta + count) % count;
    this.select({ column, row: this.memory.get(column) ?? 0 });
  }
  syncArticle() {
    const article = document.querySelector<HTMLElement>("article[data-rl-column][data-rl-row]");
    if (article) this.select({ column: Number(article.dataset.rlColumn), row: Number(article.dataset.rlRow) }, false);
  }
  private migrateSaved() {
    if (!this.index) return;
    let changed = false;
    for (const value of this.saved) {
      if (value.startsWith("/")) continue;
      const path = this.index.records.find(record => record.id === value)?.path;
      if (path) {
        this.saved.delete(value);
        this.saved.add(path);
        changed = true;
      }
    }
    if (changed) persist("rl-saved", [...this.saved]);
  }
  get savedRecords() {
    const remaining = new Set(this.saved);
    return this.index?.records.filter(record => remaining.delete(record.path)) ?? [];
  }
  toggleSaved(path: string) {
    if (this.saved.has(path)) this.saved.delete(path); else this.saved.add(path);
    persist("rl-saved", [...this.saved]); this.refreshSaved();
    announce(this.settings.config.i18n[this.saved.has(path) ? "archiveSaved" : "archiveRemoved"]);
  }
  refreshSaved() {
    document.querySelectorAll<HTMLElement>("[data-rl-saved-count]").forEach(node => roll(node, pad(this.saved.size), this.settings.reduced));
    document.querySelectorAll<HTMLButtonElement>('[data-rl-action="save"]').forEach(button => {
      const saved = this.saved.has(button.dataset.rlPath ?? "");
      button.setAttribute("aria-pressed", String(saved));
      const label = button.querySelector("[data-save-label]");
      const subtitle = button.querySelector("[data-save-subtitle]");
      if (label) label.textContent = saved ? "ARCHIVED" : "SAVE ARCHIVE";
      if (subtitle) subtitle.textContent = saved ? subtitle.getAttribute("data-archived") : this.settings.config.i18n.save;
    });
  }
  render() {
    const record = this.current;
    if (!record || !this.index) return;
    const hud = document.querySelector<HTMLElement>(".rl-archive-hud");
    if (!hud) { this.refreshSaved(); return; }
    const previous = this.rendered.get(hud);
    const columnChanged = !!previous && previous.column !== record.column;
    const recordChanged = columnChanged || (!!previous && previous.row !== record.row);
    const reduced = this.settings.reduced;
    const column = this.index.columns[record.column];
    const values: Record<string, string> = {
      id: record.id, title: record.title, subtitle: record.subtitle, summary: record.summary,
      date: record.date, reading: `${record.readingTime} MIN READ`, clearance: record.clearance,
      category: column.name, number: pad(record.row + 1), total: pad(column.count),
      columnIndex: pad(record.column + 1), columnTotal: pad(this.index.columns.length), columnName: column.name,
    };
    for (const [name, value] of Object.entries(values)) {
      document.querySelectorAll<HTMLElement>(`[data-rl-field="${name}"]`).forEach(node =>
        roll(node, value, reduced, 300, name === "reading" && recordChanged));
    }
    document.querySelectorAll<HTMLAnchorElement>('[data-rl-action="open"]').forEach(link => { link.href = record.url; });
    const ticks = document.querySelector<HTMLElement>(".rl-file-ticks");
    if (ticks) {
      if (ticks.children.length !== column.count) {
        ticks.replaceChildren(...Array.from({ length: column.count }, (_, row) => {
          const button = document.createElement("button"); button.type = "button";
          button.dataset.rlRow = String(row); button.setAttribute("aria-label", `Select archive ${row + 1}`); return button;
        }));
      }
      [...ticks.children].forEach((node, row) => { node.classList.toggle("selected", row === record.row); node.setAttribute("aria-pressed", String(row === record.row)); });
      if (this.ticks !== ticks) {
        this.tickObserver.disconnect();
        this.ticks = ticks;
        this.tickObserver.observe(ticks);
        ticks.addEventListener("scroll", () => {
          if (this.maskFrame) return;
          this.maskFrame = requestAnimationFrame(() => { this.maskFrame = 0; this.maskTicks(); });
        }, { passive: true });
      }
      this.layoutTicks(columnChanged || reduced);
      if (columnChanged || reduced) animateRoll(ticks, reduced);
    }
    this.rendered.set(hud, { column: record.column, row: record.row });
    this.refreshSaved();
  }
  private layoutTicks(instant = this.settings.reduced) {
    const ticks = this.ticks;
    if (!ticks || !ticks.clientWidth) return;
    const selected = ticks.querySelector<HTMLElement>(".selected");
    if (selected && ticks.scrollWidth > ticks.clientWidth) {
      const bounds = ticks.getBoundingClientRect();
      const selection = selected.getBoundingClientRect();
      ticks.scrollTo({
        left: ticks.scrollLeft + selection.left - bounds.left - (bounds.width - selection.width) / 2,
        behavior: instant ? "instant" : "smooth",
      });
    } else if (instant) {
      ticks.scrollTo({ left: 0, behavior: "instant" });
    }
    this.maskTicks();
  }

  private maskTicks() {
    const ticks = this.ticks;
    if (!ticks) return;
    const left = ticks.scrollLeft > 1;
    const right = ticks.scrollLeft + ticks.clientWidth < ticks.scrollWidth - 1;
    ticks.style.maskImage = left || right ? `linear-gradient(to right,${left ? "transparent,#000 10px" : "#000"},${right ? "#000 calc(100% - 10px),transparent" : "#000"})` : "none";
  }
}
