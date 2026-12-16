import type { ArchiveIndex, ArchiveRecord, SceneSelection } from "../shared/contract";
import { pad, roll, persist, stored, announce } from "./settings";
import type { Settings } from "./settings";
import { phoneQuery } from "./scrollbar";

// Phones and tablets keep their 44px tick targets; only desktop landscape compresses ticks to fit.
const fitTicksQuery = matchMedia("(min-width:900px) and (min-height:600px) and (orientation:landscape)");

function readSaved() {
  const values = stored<unknown>("rl-saved", []);
  return new Set<string>(Array.isArray(values) ? values.filter(value => typeof value === "string") : []);
}

export class Archive {
  private loading?: Promise<ArchiveIndex>;
  index?: ArchiveIndex;
  selection: SceneSelection = { column: 0, row: 0 };
  private memory = new Map<number, number>();
  private ticks?: HTMLElement;
  private tickObserver = new ResizeObserver(() => this.layoutTicks());
  private saved = readSaved();
  onSelect = (_selection: SceneSelection) => {};
  constructor(private settings: Settings) {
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
  get current(): ArchiveRecord | undefined { return this.index?.records.find(record => record.column === this.selection.column && record.row === this.selection.row); }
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
    announce(this.saved.has(path) ? "Archive saved" : "Archive removed from saved");
  }
  refreshSaved() {
    document.querySelectorAll<HTMLElement>("[data-rl-saved-count], #rl-saved-count").forEach(node => roll(node, pad(this.saved.size), this.settings.reduced));
    document.querySelectorAll<HTMLButtonElement>('[data-rl-action="save"]').forEach(button => {
      const saved = this.saved.has(button.dataset.rlPath ?? "");
      button.setAttribute("aria-pressed", String(saved));
      button.textContent = saved ? this.settings.config.i18n.unsave ?? "− REMOVE FROM SAVED" : this.settings.config.i18n.save ?? "＋ SAVE ARCHIVE";
    });
  }
  render() {
    const record = this.current;
    if (!record || !this.index) return;
    const column = this.index.columns[record.column];
    const values: Record<string, string> = {
      id: record.id, title: record.title, subtitle: record.subtitle, summary: record.summary,
      date: record.date, reading: `${record.readingTime} MIN READ`, clearance: record.clearance,
      category: column.name, number: pad(record.row + 1), total: pad(column.count),
      columnIndex: pad(record.column + 1), columnTotal: pad(this.index.columns.length), columnName: column.name,
    };
    for (const [name, value] of Object.entries(values)) {
      document.querySelectorAll<HTMLElement>(`[data-rl-field="${name}"]`).forEach(node => roll(node, value, this.settings.reduced));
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
        ticks.addEventListener("scroll", () => this.maskTicks(), { passive: true });
      }
      this.layoutTicks();
    }
    this.refreshSaved();
  }
  private layoutTicks() {
    const ticks = this.ticks;
    if (!ticks || !ticks.clientWidth) return;
    const button = ticks.firstElementChild;
    if (!(button instanceof HTMLElement)) return;
    ticks.style.removeProperty("--rl-tick-fit-width");
    ticks.style.removeProperty("--rl-tick-fit-gap");
    if (fitTicksQuery.matches) {
      const width = button.getBoundingClientRect().width;
      const gap = parseFloat(getComputedStyle(ticks).columnGap) || 0;
      const count = ticks.children.length;
      const natural = count * width + (count - 1) * gap;
      if (ticks.scrollWidth > ticks.clientWidth) {
        const available = ticks.getBoundingClientRect().width;
        const ratio = available / natural;
        const fittedWidth = Math.max(6, width * ratio);
        const fittedGap = Math.max(0, (available - count * fittedWidth) / Math.max(1, count - 1));
        ticks.style.setProperty("--rl-tick-fit-width", `${fittedWidth}px`);
        ticks.style.setProperty("--rl-tick-fit-gap", `${fittedGap}px`);
      }
    }
    const selected = ticks.querySelector<HTMLElement>(".selected");
    if (selected && ticks.scrollWidth > ticks.clientWidth) {
      const bounds = ticks.getBoundingClientRect();
      const selection = selected.getBoundingClientRect();
      if (selection.left < bounds.left || selection.right > bounds.right) {
        ticks.scrollLeft += selection.left - bounds.left - (ticks.clientWidth - selection.width) / 2;
      }
    }
    this.maskTicks();
  }

  private maskTicks() {
    const ticks = this.ticks;
    if (!ticks) return;
    if (phoneQuery.matches) {
      ticks.style.removeProperty("mask-image"); return;
    }
    const left = ticks.scrollLeft > 1;
    const right = ticks.scrollLeft + ticks.clientWidth < ticks.scrollWidth - 1;
    ticks.style.maskImage = left || right ? `linear-gradient(to right,${left ? "transparent,#000 10px" : "#000"},${right ? "#000 calc(100% - 10px),transparent" : "#000"})` : "none";
  }
}
