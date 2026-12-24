import { comments } from "./features/comments";
import { archives } from "./features/archives";
import { searchPage } from "./features/search-page";
import { mermaid } from "./features/mermaid";
import { math } from "./features/math";
import { gallery } from "./features/gallery";
import { Settings, kind, roll, pad } from "./settings";
import type { Config } from "./settings";
import { mountHudFit } from "./hud-fit";
import { Router } from "./router";
import { Archive } from "./archive";
import { SceneManager } from "./scene";
import { Modals } from "./modals";
import { Reader } from "./reader";
import { Scrollbar } from "./scrollbar";
import { PageLifecycle } from "./lifecycle";
import { resources } from "./resources";
import { overlays } from "./overlays";

function extensions(settings: Settings, router: Router, archive: Archive, modals: Modals) {
  const getTheme = (): "dark" | "light" => settings.dark ? "dark" : "light";
  const lifecycle = new PageLifecycle(getTheme);
  lifecycle.registerFeature(new Reader(settings, archive));
  lifecycle.registerFeature(comments);
  lifecycle.registerFeature(archives(router, settings.config.i18n));
  lifecycle.registerFeature(searchPage(modals.search, router, settings.config.i18n));
  lifecycle.registerFeature(mermaid);
  lifecycle.registerFeature(math);
  lifecycle.registerFeature(gallery);
  return {
    registerFeature: lifecycle.registerFeature.bind(lifecycle),
    loadScript: resources.loadScript.bind(resources),
    loadStyle: resources.loadStyle.bind(resources),
    loadModule: resources.loadModule.bind(resources),
    pushOverlay: overlays.push.bind(overlays),
    getTheme,
    navigate: (url: string) => router.navigate(url),
    updateQuery: router.updateQuery.bind(router),
  };
}

declare global {
  interface Window { Rhine: ReturnType<typeof extensions> }
}

const configNode = document.querySelector("#rl-config");
if (configNode?.textContent) {
  let hudObserver: ResizeObserver | undefined;
  let disposeClock: (() => void) | undefined;
  try {
    const config = JSON.parse(configNode.textContent) as Config;
    const settings = new Settings(config);
    const archive = new Archive(settings);
    const scene = new SceneManager(settings, archive);
    const router = new Router(settings, scene);
    const modals = new Modals(settings, archive, scene, router);
    window.Rhine = extensions(settings, router, archive, modals);
    const html = document.documentElement;
    mountHudFit(document.getElementById("rl-hud-bottom")!);
    const heights = new Map<Element, string>();
    hudObserver = new ResizeObserver(entries => {
      for (const entry of entries) {
        html.style.setProperty(heights.get(entry.target)!, `${entry.borderBoxSize[0].blockSize}px`);
      }
    });
    for (const [selector, property] of [["#rl-hud-top", "--rl-header-height"], ["#rl-hud-bottom", "--rl-hud-bottom-height"]]) {
      const bar = document.querySelector(selector);
      if (!bar) continue;
      heights.set(bar, property);
      html.style.setProperty(property, `${bar.getBoundingClientRect().height}px`);
      hudObserver.observe(bar, { box: "border-box" });
    }
    html.classList.replace("no-js", "js"); html.classList.add("js");
    new Scrollbar();
    archive.onSelect = selection => scene.controller?.select(selection);
    const open = () => {
      if (scene.blocked || kind() !== "home") return;
      const record = archive.current;
      if (!record) return;
      // Only an arrived route owns the scene, even if this request stalls or is cancelled.
      void router.navigate(record.url);
    };
    overlays.onOpen = () => scene.cancelSeek();
    scene.onActivate = open;
    scene.onQuality = () => modals.updateSettings();
    modals.onReplay = () => { if (kind() === "home") void scene.start(true); };
    settings.onTheme = immediate => scene.updateTheme(immediate);
    settings.onChange = () => { archive.resetHover(); scene.updateSettings(); modals.updateSettings(); archive.render(); };
    const restoreSearch = () => {
      if (html.classList.contains("rl-booting") || !router.consumeSearchOrigin()) return false;
      void modals.open("search");
      return true;
    };
    router.onFragmentRestore = () => {
      if (!restoreSearch()) void modals.close(false);
    };
    addEventListener("pageshow", event => { if (event.persisted) restoreSearch(); });
    const arrived = () => {
      settings.applyView(); archive.render();
      const started = scene.start();
      if (html.classList.contains("rl-booting")) void started.then(restoreSearch);
      else restoreSearch();
    };
    document.addEventListener("rl:navigate", arrived);
    document.addEventListener("rl:beforeswap", () => { archive.resetHover(); settings.applyView(); scene.cancelBoot(); void modals.close(false); });
    // Capture prevents the generic PJAX listener from stealing archive activation.
    document.addEventListener("click", event => {
      const target = (event.target as Element).closest<HTMLElement>("[data-rl-action], [data-rl-row]");
      if (!target || event.defaultPrevented || event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
      const action = target.dataset.rlAction;
      if (html.classList.contains("rl-booting")) return;
      if (action === "open" && archive.current && kind() === "home") { event.preventDefault(); open(); return; }
      if (action === "search" || action === "saved" || action === "settings") { event.preventDefault(); void modals.open(action); return; }
      if (action === "save") {
        const path = target.dataset.rlPath;
        if (path) { event.preventDefault(); archive.toggleSaved(path); } return;
      }
      if (action === "reinit") {
        event.preventDefault();
        if (kind() === "home") void scene.start(true);
        else void router.navigate(config.homeURL).then(() => { if (kind() === "home") void scene.start(true); });
        return;
      }
      if (kind() !== "home" || overlays.opened) return;
      if (action === "prev") { event.preventDefault(); archive.stepFile(-1); }
      if (action === "next") { event.preventDefault(); archive.stepFile(1); }
      if (action === "column-prev") { event.preventDefault(); archive.stepColumn(-1); }
      if (action === "column-next") { event.preventDefault(); archive.stepColumn(1); }
      if (action === "listview") { event.preventDefault(); settings.update({ listView: !settings.listView }); }
      if (target.dataset.rlRow !== undefined) { event.preventDefault(); archive.select({ column: archive.selection.column, row: Number(target.dataset.rlRow) }); }
    }, true);
    document.addEventListener("keydown", event => {
      if (event.defaultPrevented || html.classList.contains("rl-booting") || overlays.opened || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
      const target = event.target as HTMLElement;
      if (target.closest('input,textarea,select,[contenteditable=""],[contenteditable="true"]')) return;
      if (event.key === "/") { event.preventDefault(); void modals.open("search"); return; }
      if (event.key === "Escape" && kind() !== "home") {
        event.preventDefault();
        const parent = document.querySelector<HTMLAnchorElement>('[data-rl-action="back"]');
        void router.navigate(parent?.href ?? config.homeURL); return;
      }
      if (kind() !== "home") return;
      const cardView = !settings.listView && html.matches(".rl-live,.rl-lite");
      if (cardView && ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(event.key)) {
        if (target.closest("a,button") && !target.closest(".rl-archive-controls")) return;
        event.preventDefault();
        if (event.key === "ArrowLeft") archive.stepColumn(-1);
        if (event.key === "ArrowRight") archive.stepColumn(1);
        if (event.key === "ArrowUp") archive.stepFile(-1);
        if (event.key === "ArrowDown") archive.stepFile(1);
      }
      if (event.key.toLowerCase() === "l") { event.preventDefault(); settings.update({ listView: !settings.listView }); }
      if (cardView && event.key === "Enter" && (!target.closest("a,button") || target.closest(".rl-archive-controls"))) { event.preventDefault(); open(); }
    });
    const clock = document.querySelector<HTMLElement>(".rl-clock");
    if (clock) {
      clock.setAttribute("role", "timer");
      clock.replaceChildren();
      const parts = [0, 1, 2].map((_, index) => { const part = document.createElement("span"); part.setAttribute("aria-hidden", "true"); if (index) clock.append(":"); clock.append(part); return part; });
      const tick = (instant = false) => {
        const date = new Date(); const values = [date.getHours(), date.getMinutes(), date.getSeconds()].map(pad);
        clock.setAttribute("aria-label", values.join(":"));
        if (clock instanceof HTMLTimeElement) clock.dateTime = values.join(":");
        values.forEach((value, index) => roll(parts[index], value, instant || settings.reduced, 460));
      };
      let timer: number | undefined;
      const boot = document.getElementById("rl-boot");
      const visible = () => !document.hidden && !html.classList.contains("rl-boot-pending")
        && clock.getClientRects().length > 0 && getComputedStyle(clock).visibility === "visible";
      const canRun = () => !html.classList.contains("rl-booting") && visible();
      const reveal = () => { if (visible()) tick(true); };
      const syncClock = () => {
        if (!canRun()) {
          window.clearInterval(timer);
          timer = undefined;
          // The HUD or tab can become visible partway through a fade.
          if (boot?.style.opacity && Number(boot.style.opacity) < 1) reveal();
        } else if (timer === undefined) {
          tick(true);
          timer = window.setInterval(() => {
            if (!canRun()) syncClock();
            else tick();
          }, 1000);
        }
      };
      const sizeObserver = new ResizeObserver(syncClock);
      const classObserver = new MutationObserver(syncClock);
      disposeClock = () => {
        sizeObserver.disconnect();
        classObserver.disconnect();
        window.clearInterval(timer);
        boot?.removeEventListener("rl:bootfade", reveal);
        document.removeEventListener("visibilitychange", syncClock);
        window.removeEventListener("resize", syncClock);
      };
      boot?.addEventListener("rl:bootfade", reveal);
      document.addEventListener("visibilitychange", syncClock);
      window.addEventListener("resize", syncClock);
      sizeObserver.observe(clock);
      classObserver.observe(html, { attributes: true, attributeFilter: ["class"] });
      syncClock();
    }
    void archive.load().catch(() => {});
    document.dispatchEvent(new CustomEvent("rl:navigate", { detail: { url: location.href, kind: kind() } }));
  } catch (error) {
    disposeClock?.();
    hudObserver?.disconnect();
    // Keep server-rendered navigation and archive links usable if initialization fails.
    document.documentElement.classList.remove("js", "rl-scrollbar", "rl-booting", "rl-boot-pending", "rl-scene-pending", "rl-modal-open");
    document.documentElement.classList.add("no-js");
    console.error("Rhine shell could not start", error);
  }
}
