import type { SearchEntry } from "../shared/contract";
import type { Archive } from "./archive";
import type { SceneManager } from "./scene";
import type { Settings, Preferences } from "./settings";
import { kind } from "./settings";
import { BOOT_SESSION_KEY } from "../shared/boot-policy";

export class Modals {
  private root = document.querySelector<HTMLElement>("#rl-modal-root")!;
  private previous?: HTMLElement;
  private type?: "search" | "saved" | "settings";
  private search?: Promise<SearchEntry[]>;
  private revision = 0;
  private active = 0;
  private isolated: HTMLElement[] = [];
  private closing = false;
  private closeFinished?: Promise<void>;
  private openRevision = 0;
  onReplay = () => {};
  constructor(private settings: Settings, private archive: Archive, private scene: SceneManager) {
    this.root.addEventListener("click", event => {
      const element = event.target as HTMLElement;
      if (element.classList.contains("rl-modal-backdrop") || element.closest('[data-rl-action="close-modal"]')) void this.close();
      if (element.closest("a[href]")) void this.close(false);
      if (element.closest('[data-rl-action="replay"]')) void this.close().then(() => this.onReplay());
    });
    this.root.addEventListener("change", event => {
      const field = event.target as HTMLInputElement | HTMLSelectElement;
      const key = field.name as keyof Preferences;
      if (!["theme", "fullEffects", "quality", "fps", "transmission", "antialias", "motion", "listView"].includes(key)) return;
      this.settings.update({ [key]: field instanceof HTMLInputElement ? field.checked : field.value });
      if (key === "fullEffects") {
        try { sessionStorage.removeItem(BOOT_SESSION_KEY); } catch { /* Private storage is optional. */ }
        location.reload();
      }
    });
    this.root.addEventListener("keydown", event => this.keydown(event));
  }
  get opened() { return !!this.type; }
  async open(type: "search" | "saved" | "settings") {
    const opening = ++this.openRevision;
    if (this.type) await this.close(false);
    if (opening !== this.openRevision) return;
    const revision = ++this.revision;
    this.type = type; this.closing = false; this.previous = document.activeElement as HTMLElement;
    this.isolated = [...document.body.children].filter((node): node is HTMLElement => node instanceof HTMLElement && node !== this.root && !node.inert && !["SCRIPT", "STYLE"].includes(node.tagName));
    this.isolated.forEach(node => { node.inert = true; });
    document.documentElement.classList.add("rl-modal-open");
    const backdrop = document.createElement("div"); backdrop.className = "rl-modal-backdrop";
    const panel = document.createElement("section"); panel.className = "rl-terminal-modal";
    panel.setAttribute("role", "dialog"); panel.setAttribute("aria-modal", "true"); panel.setAttribute("aria-labelledby", "rl-modal-title");
    const header = document.createElement("div"); header.className = "rl-modal-top";
    const brand = document.createElement("span"); brand.textContent = `${this.settings.config.brand.name} / ${type === "settings" ? "SYSTEM PREFERENCES" : "ARCHIVE DIRECTORY"}`;
    const close = document.createElement("button"); close.type = "button"; close.dataset.rlAction = "close-modal";
    close.textContent = `${this.settings.config.i18n.close ?? "CLOSE"} ×`;
    header.append(brand, close);
    const title = document.createElement("h2"); title.id = "rl-modal-title";
    title.textContent = type === "search" ? "ARCHIVE INDEX" : type === "saved" ? "SAVED ARCHIVES" : "SYSTEM SETTINGS";
    panel.append(header, title); backdrop.append(panel); this.root.replaceChildren(backdrop);
    if (!this.settings.reduced) {
      backdrop.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 300, easing: "ease-out" });
      panel.animate([{ transform: "translateY(12px)" }, { transform: "translateY(0)" }], { duration: 300, easing: "cubic-bezier(.22,1,.36,1)" });
    }
    if (type === "settings") { this.renderSettings(panel); close.focus(); return; }
    let input: HTMLInputElement | undefined;
    if (type === "search") {
      const label = document.createElement("label"); label.className = "rl-search-field";
      input = document.createElement("input"); input.type = "search";
      input.placeholder = this.settings.config.i18n.searchPlaceholder ?? "Search id, title, tags or full text";
      input.setAttribute("aria-label", input.placeholder); input.setAttribute("aria-controls", "rl-search-results");
      label.append(input); panel.append(label);
    }
    const status = document.createElement("p"); status.className = "rl-result-status"; status.setAttribute("role", "status");
    status.textContent = this.settings.config.i18n.loading ?? "CONNECTING TO ARCHIVE…";
    const results = document.createElement("div"); results.id = "rl-search-results"; results.className = "rl-search-results";
    panel.append(status, results); (input ?? close).focus();
    try {
      let entries: SearchEntry[];
      if (type === "search") {
        this.search ??= fetch(this.settings.config.searchURL).then(async response => {
          if (!response.ok) throw new Error("Search unavailable"); return response.json() as Promise<SearchEntry[]>;
        });
        entries = await this.search;
      } else {
        const index = await this.archive.load();
        entries = index.records.filter(record => this.archive.saved.has(record.id)).map(record => ({ ...record, column: index.columns[record.column].name, text: record.summary }));
      }
      if (revision !== this.revision) return;
      const render = () => {
        const query = input?.value.trim().toLocaleLowerCase() ?? "";
        const terms = query.split(/\s+/).filter(Boolean);
        const matches = entries.filter(entry => terms.every(term => `${entry.id} ${entry.title} ${entry.subtitle} ${entry.tags.join(" ")} ${entry.column} ${entry.text}`.toLocaleLowerCase().includes(term)));
        this.active = 0;
        results.replaceChildren(...matches.map(entry => {
          const link = document.createElement("a"); link.href = entry.url; link.className = "rl-search-result";
          const id = document.createElement("small"); id.textContent = `${entry.id} / ${entry.column} / ${entry.date}`;
          const heading = document.createElement("strong"); this.highlight(heading, entry.title, terms);
          const subtitle = document.createElement("span"); this.highlight(subtitle, entry.subtitle, terms);
          const summary = document.createElement("p");
          let excerpt = entry.summary;
          if (terms.length && !terms.some(term => excerpt.toLocaleLowerCase().includes(term))) {
            const firstMatch = entry.text.toLocaleLowerCase().indexOf(terms[0]);
            if (firstMatch >= 0) excerpt = `${firstMatch > 40 ? "…" : ""}${entry.text.slice(Math.max(0, firstMatch - 40), firstMatch + 160)}…`;
          }
          this.highlight(summary, excerpt, terms); link.append(id, heading, subtitle, summary); return link;
        }));
        status.textContent = matches.length ? `${String(matches.length).padStart(2, "0")} RECORDS FOUND` : this.settings.config.i18n.noResults ?? "NO MATCHING RECORDS";
        this.markActive();
      };
      input?.addEventListener("input", render); render();
    } catch {
      if (revision === this.revision) status.textContent = this.settings.config.i18n.searchError ?? "ARCHIVE CONNECTION FAILED. Use the archive list to browse.";
    }
  }
  private highlight(node: HTMLElement, text: string, terms: string[]) {
    if (!terms.length) { node.textContent = text; return; }
    const expression = new RegExp(terms.map(term => term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|"), "gi");
    let start = 0;
    for (const match of text.matchAll(expression)) {
      node.append(text.slice(start, match.index));
      const mark = document.createElement("mark"); mark.textContent = match[0]; node.append(mark); start = match.index! + match[0].length;
    }
    node.append(text.slice(start));
  }
  private renderSettings(panel: HTMLElement) {
    const form = document.createElement("div"); form.className = "rl-settings";
    const strings = this.settings.config.i18n;
    const choices: { name: "theme" | "fullEffects" | "quality" | "fps" | "transmission" | "antialias" | "motion"; title: string; values: string[]; value: string }[] = [
      { name: "theme", title: "INTERFACE THEME", values: ["auto", "dark", "light"], value: this.settings.values.theme ?? this.settings.config.theme },
      { name: "fullEffects", title: (strings.fullEffects ?? "FULL EFFECTS").toUpperCase(), values: ["auto", "on", "off"], value: this.settings.values.fullEffects ?? this.settings.config.fullEffects },
      { name: "quality", title: (strings.quality ?? "RENDER QUALITY").toUpperCase(), values: ["auto", "high", "medium", "low"], value: this.settings.quality },
      { name: "fps", title: (strings.frameRate ?? "FRAME RATE").toUpperCase(), values: ["60", "max"], value: this.settings.fps },
      { name: "transmission", title: (strings.transmission ?? "GLASS TRANSMISSION").toUpperCase(), values: ["auto", "full", "half"], value: this.settings.transmission },
      { name: "antialias", title: (strings.antialias ?? "ANTIALIASING").toUpperCase(), values: ["auto", "4x", "2x", "off"], value: this.settings.antialias },
      { name: "motion", title: (strings.motion ?? "MOTION").toUpperCase(), values: ["auto", "reduced", "full"], value: this.settings.values.motion ?? "auto" },
    ];
    for (const choice of choices) {
      const label = document.createElement("label"); label.textContent = choice.title;
      const select = document.createElement("select"); select.name = choice.name;
      choice.values.forEach(value => {
        const option = document.createElement("option"); option.value = value;
        const key = choice.name === "antialias" && (value === "4x" || value === "2x") ? `antialias${value}`
          : choice.name === "transmission" && value === "full" ? "transmissionFull" : value;
        option.textContent = (strings[key] ?? value).toUpperCase(); select.append(option);
      });
      select.value = choice.value; label.append(select); form.append(label);
    }
    const label = document.createElement("label"); label.textContent = "HOME / LIST VIEW";
    const checkbox = document.createElement("input"); checkbox.type = "checkbox"; checkbox.name = "listView"; checkbox.checked = this.settings.listView;
    label.append(checkbox); form.append(label);
    const replay = document.createElement("button"); replay.type = "button"; replay.dataset.rlAction = "replay";
    replay.textContent = "REPLAY OPENING ↗"; replay.disabled = kind() !== "home"; form.append(replay); panel.append(form);
    this.updateSettings();
  }
  updateSettings() {
    if (this.type !== "settings") return;
    const strings = this.settings.config.i18n;
    const quality = this.root.querySelector<HTMLSelectElement>('select[name="quality"]');
    const auto = quality?.querySelector<HTMLOptionElement>('option[value="auto"]');
    const state = this.settings.lite ? undefined : this.scene.quality;
    if (auto) {
      const label = (strings.auto ?? "AUTO").toUpperCase();
      auto.textContent = state?.auto ? `${label} · ${(strings[state.level] ?? state.level).toUpperCase()} ${Math.round(state.scale * 100)}%` : label;
    }
    const transmissionAuto = this.root.querySelector<HTMLOptionElement>('select[name="transmission"] option[value="auto"]');
    if (transmissionAuto) {
      const label = (strings.auto ?? "AUTO").toUpperCase();
      const effective = state?.capture === .5 ? strings.half ?? "HALF" : strings.transmissionFull ?? "FULL";
      transmissionAuto.textContent = state ? `${label} · ${effective.toUpperCase()}` : label;
    }
    const values = { theme: this.settings.values.theme ?? this.settings.config.theme,
      fullEffects: this.settings.values.fullEffects ?? this.settings.config.fullEffects, quality: this.settings.quality,
      fps: this.settings.fps, transmission: this.settings.transmission, antialias: this.settings.antialias, motion: this.settings.values.motion ?? "auto" };
    for (const [name, value] of Object.entries(values)) {
      const select = this.root.querySelector<HTMLSelectElement>(`select[name="${name}"]`);
      if (select) {
        select.value = value;
        select.disabled = this.settings.lite && ["quality", "fps", "transmission", "antialias"].includes(name);
      }
    }
    const listView = this.root.querySelector<HTMLInputElement>('input[name="listView"]');
    if (listView) listView.checked = this.settings.listView;
  }
  private markActive() {
    this.root.querySelectorAll<HTMLAnchorElement>(".rl-search-result").forEach((link, index) => link.classList.toggle("rl-active", index === this.active));
  }
  private keydown(event: KeyboardEvent) {
    if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); void this.close(); return; }
    if (this.closing) { event.preventDefault(); return; }
    if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey && event.key !== "Tab") return;
    const links = [...this.root.querySelectorAll<HTMLAnchorElement>(".rl-search-result")];
    if (links.length && ["ArrowUp", "ArrowDown"].includes(event.key)) {
      event.preventDefault(); this.active = (this.active + (event.key === "ArrowDown" ? 1 : links.length - 1)) % links.length;
      this.markActive(); links[this.active].scrollIntoView({ block: "nearest" });
      if (!(event.target instanceof HTMLInputElement)) links[this.active].focus();
    }
    if (event.key === "Enter" && event.target instanceof HTMLInputElement && links[this.active]) { event.preventDefault(); links[this.active].click(); }
    if (event.key === "Tab") {
      const focusable = [...this.root.querySelectorAll<HTMLElement>('a[href],button:not(:disabled),input,select,[tabindex="0"]')];
      const first = focusable[0], last = focusable.at(-1);
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
    }
  }
  close(restoreFocus = true): Promise<void> {
    if (this.closing) return this.closeFinished!;
    if (!this.type) return Promise.resolve();
    this.closing = true; ++this.revision;
    this.closeFinished = (async () => {
      const backdrop = this.root.firstElementChild as HTMLElement | null;
      if (backdrop && !this.settings.reduced) {
        backdrop.getAnimations({ subtree: true }).forEach(animation => animation.cancel());
        await backdrop.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 200, easing: "ease-in", fill: "forwards" }).finished.catch(() => {});
      }
      this.root.replaceChildren(); this.type = undefined; this.closing = false;
      this.isolated.forEach(node => { node.inert = false; }); this.isolated = [];
      document.documentElement.classList.remove("rl-modal-open");
      if (restoreFocus && this.previous?.isConnected) this.previous.focus({ preventScroll: true });
    })();
    return this.closeFinished;
  }
}
