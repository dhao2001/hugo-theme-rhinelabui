import { exit, sceneFade, swapMs } from "../shared/dossier-timing";
import { prepareDossier, leaveDossier, liftDossierCard, dossierMotion, stickyDossier } from "./dossier";
import type { SceneManager } from "./scene";
import { HudMorph } from "./hud-morph";
import { announce } from "./settings";
import type { Settings } from "./settings";
import { currentScrollElement } from "./scrollbar";

type Position = { x: number; y: number };
type Entry = { id: string; scroll: Position; reopenSearch?: boolean };
const resource = /\.(?:xml|json|pdf|zip|gz|png|jpe?g|gif|webp|svg|ico|avif|glb|mp[34]|ogg|wav|css|[cm]?js|woff2?|ttf|txt|csv)(?:$|\/)/i;

function sameDocument(url: URL | HTMLAnchorElement) {
  return url.pathname === location.pathname && url.search === location.search;
}

function fragmentTarget(hash: string) {
  if (!hash || hash === "#") return null;
  let id = hash.slice(1);
  try { id = decodeURIComponent(id); } catch { /* Preserve literal malformed hashes. */ }
  const target = id ? document.getElementById(id) : null;
  if (target) return { target };
  return id.toLowerCase() === "top" ? { target: null } : null;
}

function fragmentTop(target: HTMLElement | null) {
  if (!target) return 0;
  const scroller = currentScrollElement();
  const base = scroller === document.scrollingElement ? scrollY : scroller.scrollTop;
  const swap = document.getElementById("rl-swap");
  const transform = swap ? getComputedStyle(swap).transform : "none";
  const shift = transform === "none" ? 0 : new DOMMatrixReadOnly(transform).m42;
  const padding = parseFloat(getComputedStyle(document.documentElement).scrollPaddingTop) || 0;
  const max = Math.max(0, scroller.scrollHeight - scroller.clientHeight);
  return Math.max(0, Math.min(max, target.getBoundingClientRect().top + base - shift - padding));
}

// Keep a landing fragment aligned through late math, images and HUD measurement.
// Explicit history restoration and subsequent reader input always take priority.
function followFragment(swap: HTMLElement, hash: string) {
  const resolved = fragmentTarget(hash);
  if (!resolved?.target) return false;
  const { target } = resolved;
  const controller = new AbortController();
  const stop = () => { controller.abort(); observer.disconnect(); };
  const align = () => {
    if (hash !== location.hash || !target.isConnected) return stop();
    currentScrollElement().scrollTo({ left: 0, top: fragmentTop(target), behavior: "instant" });
  };
  const observer = new ResizeObserver(align);
  observer.observe(swap);
  const header = document.getElementById("rl-hud-top");
  if (header) observer.observe(header);
  const { signal } = controller;
  for (const type of ["wheel", "pointerdown", "keydown", "touchstart", "popstate", "hashchange"]) {
    addEventListener(type, stop, { signal, passive: true });
  }
  document.addEventListener("rl:beforeswap", stop, { signal });
  align();
  return true;
}

export class Router {
  private cache = new Map<string, Promise<string>>();
  private controller?: AbortController;
  private fade?: Animation;
  private hud: HudMorph;
  private revision = 0;
  private entry: Entry;
  private currentURL = location.href;
  private scriptURL = document.querySelector<HTMLScriptElement>('script#rl-shell[src]')?.src;
  private rememberTimer = 0;
  private lastReplace = 0;
  private fragmentJump?: AbortController;
  constructor(private settings: Settings, private scene: SceneManager) {
    this.hud = new HudMorph(settings);
    const initial = document.querySelector<HTMLElement>("#rl-swap");
    if (initial && location.hash && !history.state?.rl) {
      followFragment(initial, location.hash);
    }
    this.entry = history.state?.rl ?? { id: crypto.randomUUID(), scroll: { x: scrollX, y: scrollY } };
    this.writeState(true);
    history.scrollRestoration = "manual";
    let scheduled = false;
    document.addEventListener("scroll", event => {
      const target = currentScrollElement();
      if (event.target !== target && !(event.target === document && target === document.scrollingElement)) return;
      if (scheduled) return;
      scheduled = true;
      requestAnimationFrame(() => { scheduled = false; this.remember(); });
    }, { capture: true, passive: true });
    addEventListener("pagehide", () => this.remember(true));
    addEventListener("hashchange", () => {
      if (history.state?.rl) return;
      const target = currentScrollElement();
      this.entry = { id: crypto.randomUUID(), scroll: target === document.scrollingElement ? { x: scrollX, y: scrollY } : { x: target.scrollLeft, y: target.scrollTop } };
      this.currentURL = location.href;
      this.writeState(true);
    });
    document.addEventListener("click", event => {
      if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
      const link = (event.target as Element).closest<HTMLAnchorElement>("a[href]");
      if (!link || !this.eligible(link)) return;
      if (sameDocument(link)) {
        event.preventDefault();
        if (link.hash) this.scrollToFragment(link.hash);
        return;
      }
      event.preventDefault();
      void this.navigate(link.href);
    });
    let hoverTimer = 0;
    let hoverLink: HTMLAnchorElement | null = null;
    const prefetch = (link: HTMLAnchorElement) => {
      if (this.eligible(link) && !sameDocument(link)) this.fetchPage(link.href).catch(() => {});
    };
    document.addEventListener("pointerover", event => {
      const link = (event.target as Element).closest<HTMLAnchorElement>("a[href]");
      if (!link || link === hoverLink) return;
      clearTimeout(hoverTimer);
      hoverLink = link;
      hoverTimer = window.setTimeout(() => { hoverTimer = 0; prefetch(link); }, 65);
    }, { passive: true });
    document.addEventListener("pointerout", event => {
      if (!hoverLink) return;
      const related = event.relatedTarget as Element | null;
      if (related && hoverLink.contains(related)) return;
      clearTimeout(hoverTimer);
      hoverTimer = 0;
      hoverLink = null;
    }, { passive: true });
    document.addEventListener("touchstart", event => {
      const link = (event.target as Element).closest<HTMLAnchorElement>("a[href]");
      if (link) prefetch(link);
    }, { passive: true });
    addEventListener("popstate", event => {
      this.fragmentJump?.abort();
      if (sameDocument(new URL(this.currentURL))) {
        ++this.revision; this.controller?.abort();
        document.documentElement.classList.remove("rl-swapping");
        if (event.state?.rl) {
          this.entry = event.state.rl;
          this.currentURL = location.href;
          currentScrollElement().scrollTo({ left: this.entry.scroll.x, top: this.entry.scroll.y, behavior: "instant" });
        } else {
          const resolved = fragmentTarget(location.hash);
          const scroller = currentScrollElement();
          if (resolved) scroller.scrollTo({ left: 0, top: fragmentTop(resolved.target), behavior: "instant" });
          const scroll = scroller === document.scrollingElement ? { x: scrollX, y: scrollY } : { x: scroller.scrollLeft, y: scroller.scrollTop };
          this.entry = { id: crypto.randomUUID(), scroll };
          this.currentURL = location.href;
          this.writeState(true);
        }
        this.onFragmentRestore();
        return;
      }
      const entry: Entry = event.state?.rl ?? { id: crypto.randomUUID(), scroll: { x: 0, y: 0 } };
      void this.navigate(location.href, entry);
    });
  }
  onFragmentRestore = () => {};
  markSearchOrigin(link: HTMLAnchorElement) {
    if (sameDocument(link) && (!link.hash || link.hash === location.hash)) return;
    this.entry.reopenSearch = true;
    this.remember(true);
  }
  consumeSearchOrigin() {
    if (!this.entry.reopenSearch || history.state?.rl?.id !== this.entry.id) return false;
    delete this.entry.reopenSearch;
    this.writeState(true);
    return true;
  }
  private scrollToFragment(hash: string) {
    const resolved = fragmentTarget(hash);
    if (!resolved) return;
    this.fragmentJump?.abort();
    this.remember(true);
    const top = fragmentTop(resolved.target);
    const oldURL = location.href;
    const nextURL = new URL(hash, oldURL).href;
    if (nextURL !== oldURL) {
      this.entry = { id: crypto.randomUUID(), scroll: { x: 0, y: top } };
      try { history.pushState({ rl: this.entry }, "", nextURL); } catch { /* Fall through to scrolling. */ }
      this.lastReplace = performance.now();
      this.currentURL = location.href;
      dispatchEvent(new HashChangeEvent("hashchange", { oldURL, newURL: location.href }));
    } else {
      this.entry.scroll = { x: 0, y: top };
      this.writeState(true);
    }
    const controller = this.fragmentJump = new AbortController();
    const { signal } = controller;
    const stop = () => controller.abort();
    const go = (targetTop?: number) => {
      if (signal.aborted || (resolved.target && !resolved.target.isConnected)) return;
      currentScrollElement().scrollTo({
        left: 0,
        top: targetTop ?? fragmentTop(resolved.target),
        behavior: this.settings.reduced ? "instant" : "smooth",
      });
    };
    if (document.documentElement.classList.contains("rl-modal-open")) {
      const unlock = new MutationObserver(() => {
        if (!document.documentElement.classList.contains("rl-modal-open")) {
          unlock.disconnect();
          go();
        }
      });
      unlock.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
      signal.addEventListener("abort", () => unlock.disconnect(), { once: true });
    } else {
      go(top);
    }
    for (const type of ["wheel", "touchstart", "keydown"]) {
      addEventListener(type, stop, { signal, passive: true });
    }
    document.addEventListener("rl:beforeswap", stop, { signal, once: true });
  }
  private eligible(link: HTMLAnchorElement) {
    return link.origin === location.origin && /^https?:$/.test(link.protocol) &&
      !link.hasAttribute("download") && !link.hasAttribute("target") &&
      !link.hasAttribute("data-rl-no-pjax") && !resource.test(link.pathname);
  }
  private writeState(immediate = false) {
    clearTimeout(this.rememberTimer);
    this.rememberTimer = 0;
    const commit = () => {
      this.rememberTimer = 0;
      if (history.state?.rl && history.state.rl.id !== this.entry.id) return;
      this.lastReplace = performance.now();
      try { history.replaceState({ ...history.state, rl: this.entry }, ""); } catch { /* Ignore browser History rate limits. */ }
    };
    const elapsed = performance.now() - this.lastReplace;
    if (immediate || elapsed >= 100) commit();
    else this.rememberTimer = window.setTimeout(commit, 100 - elapsed);
  }
  private remember(immediate = false) {
    // A pending popstate already points history at the destination entry.
    if (history.state?.rl?.id !== this.entry.id) return;
    const target = currentScrollElement();
    this.entry.scroll = target === document.scrollingElement ? { x: scrollX, y: scrollY } : { x: target.scrollLeft, y: target.scrollTop };
    this.writeState(immediate);
  }
  private fetchPage(href: string, signal?: AbortSignal): Promise<string> {
    const url = new URL(href, location.href); url.hash = "";
    const key = url.href;
    const cached = this.cache.get(key);
    if (cached) return cached;
    const request = fetch(key, { signal, headers: { Accept: "text/html", "X-Rhine-Navigation": "1" } }).then(async response => {
      if (!response.ok || !response.headers.get("content-type")?.includes("text/html") || (response.redirected && new URL(response.url).origin !== location.origin)) throw new Error("Not a shell page");
      return response.text();
    }).catch(error => { this.cache.delete(key); throw error; });
    this.cache.set(key, request);
    if (this.cache.size > 16) this.cache.delete(this.cache.keys().next().value!);
    return request;
  }
  updateQuery(changes: Record<string, string | null>) {
    const url = new URL(location.href);
    for (const [key, value] of Object.entries(changes)) {
      if (value === null) url.searchParams.delete(key);
      else url.searchParams.set(key, value);
    }
    history.replaceState({ ...history.state, rl: this.entry }, "", url);
    this.currentURL = url.href;
  }

  async navigate(href: string, restore?: Entry) {
    href = new URL(href, location.href).href;
    this.fade?.cancel();
    this.fade = undefined;
    const revision = ++this.revision;
    if (this.controller && !this.controller.signal.aborted) {
      this.controller.abort();
    }
    const controller = this.controller = new AbortController();
    const requestURL = new URL(href);
    const fragment = requestURL.hash;
    requestURL.hash = "";
    this.fragmentJump?.abort();
    if (!restore) this.remember(true);
    let releaseBridge: (() => void) | undefined;
    try {
      const source = await this.fetchPage(href, controller.signal);
      if (controller.signal.aborted || revision !== this.revision) return;
      const page = new DOMParser().parseFromString(source, "text/html");
      const next = page.querySelector<HTMLElement>("#rl-swap");
      const current = document.querySelector<HTMLElement>("#rl-swap");
      const script = page.querySelector<HTMLScriptElement>('script#rl-shell[src]');
      if (page.documentElement.lang !== document.documentElement.lang) throw new Error("Language changed");
      if (!next || !current || !script || new URL(script.getAttribute("src")!, href).href !== this.scriptURL) throw new Error("Shell changed");
      const dossier = page.documentElement.hasAttribute("data-rl-dossier");
      const previous = document.documentElement.hasAttribute("data-rl-dossier");
      const animate = (previous || dossier) && dossierMotion(this.settings);
      const lift = animate && dossier && !previous && !restore && !fragment
        ? liftDossierCard(current, requestURL, this.scene.controller, controller.signal) : undefined;
      const cinematicSwitch = previous && dossier && animate && !restore && !fragment;
      let exitTime = cinematicSwitch ? exit.switch : swapMs;
      if (animate && previous && !dossier && !restore) {
        exitTime = next.dataset.rlKind === "home" ? exit.home : exit.page;
        if (!stickyDossier(current)) exitTime = exit.banner;
      }
      const departure = cinematicSwitch || (animate && previous && !dossier && !restore)
        ? leaveDossier(current, cinematicSwitch, exitTime, controller.signal) : undefined;
      const roll = departure?.roll;
      const interrupt = () => {
        roll?.cancel();
        document.querySelector("#rl-swap")?.classList.remove("rl-dossier-switch");
        document.documentElement.classList.remove("rl-swapping");
      };
      controller.signal.addEventListener("abort", interrupt, { once: true });
      document.documentElement.classList.add("rl-swapping");
      if (!this.settings.reduced && document.documentElement.animate) {
        const wait = document.documentElement.animate([], { duration: exitTime });
        const cancel = () => wait.cancel();
        controller.signal.addEventListener("abort", cancel, { once: true });
        const preference = new MutationObserver(() => {
          if (!dossierMotion(this.settings)) cancel();
        });
        if (animate) preference.observe(document.documentElement, { attributes: true, attributeFilter: ["data-rl-motion", "class"] });
        await wait.finished.catch(() => {});
        preference.disconnect();
        controller.signal.removeEventListener("abort", cancel);
      }
      if (revision !== this.revision) return;
      const sourceRect = lift?.() ?? null;
      const switching = cinematicSwitch && dossierMotion(this.settings);
      if (!switching) roll?.cancel();
      const morph = this.hud.capture(revision);
      document.dispatchEvent(new CustomEvent("rl:beforeswap", { detail: { url: href } }));
      if (!restore) {
        this.entry = { id: crypto.randomUUID(), scroll: { x: 0, y: 0 } };
        history.pushState({ rl: this.entry }, "", href);
      } else this.entry = restore;
      this.currentURL = location.href;
      document.title = page.title;
      document.head.querySelectorAll("[data-rl-page-head]").forEach(node => node.remove());
      page.head.querySelectorAll("[data-rl-page-head]").forEach(node => document.head.append(document.importNode(node, true)));

      const languages = page.querySelector(".rl-languages");
      if (languages) document.querySelector(".rl-languages")?.replaceWith(languages);
      const states = new Map([...page.querySelectorAll("a[data-rl-menu-id]")].map(link =>
        [link.getAttribute("data-rl-menu-id"), link.getAttribute("aria-current")]));
      document.querySelectorAll("a[data-rl-menu-id]").forEach(link => {
        const state = states.get(link.getAttribute("data-rl-menu-id"));
        if (state) link.setAttribute("aria-current", state); else link.removeAttribute("aria-current");
      });
      const swapped = document.importNode(next, true);
      if (switching) {
        swapped.classList.add("rl-dossier-switch");
        roll?.swap(swapped);
      }
      current.replaceWith(swapped);
      releaseBridge = departure?.finishExit(switching ? swapped : undefined);
      document.documentElement.dataset.rlKind = swapped.dataset.rlKind;
      if (dossier || previous) this.scene.setDossier(dossier);
      if (animate && previous && !dossier && document.documentElement.classList.contains("rl-live")) {
        this.fade = document.getElementById("rl-scene")?.animate({ opacity: [0, 1] },
          { ...sceneFade, easing: "ease-out", fill: "backwards" });
      }
      for (const old of swapped.querySelectorAll("script")) {
        const fresh = document.createElement("script");
        for (const attribute of old.attributes) fresh.setAttribute(attribute.name, attribute.value);
        if (old.src) fresh.src = new URL(old.getAttribute("src")!, href).href;
        fresh.textContent = old.textContent;
        old.replaceWith(fresh);
      }
      morph?.();
      // Keep focus and scroll restoration independent of HUD animation timing.
      await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
      if (revision !== this.revision) return;
      document.querySelector<HTMLElement>("#rl-main")?.focus({ preventScroll: true });
      // Page changes jump; html's `scroll-behavior: smooth` is meant for in-page anchors only.
      if (restore) currentScrollElement().scrollTo({ left: restore.scroll.x, top: restore.scroll.y, behavior: "instant" });
      else if (!location.hash || !followFragment(swapped, location.hash)) {
        currentScrollElement().scrollTo({ left: 0, top: 0, behavior: "instant" });
      }
      document.documentElement.classList.remove("rl-swapping");
      if (animate && dossier && (!previous || switching) && dossierMotion(this.settings) && !restore && !scrollY && !location.hash) {
        prepareDossier(swapped, { source: sourceRect, roll, locator: departure?.locator });
      } else roll?.cancel();
      announce(document.title);
      document.dispatchEvent(new CustomEvent("rl:navigate", { detail: { url: location.href, kind: swapped.dataset.rlKind } }));
      controller.signal.removeEventListener("abort", interrupt);
      swapped.classList.remove("rl-dossier-switch");
    } catch (error) {
      controller.abort();
      if (revision === this.revision) location.assign(href);
    } finally {
      releaseBridge?.();
      if (revision === this.revision) document.documentElement.classList.remove("rl-swapping");
    }
  }
}
