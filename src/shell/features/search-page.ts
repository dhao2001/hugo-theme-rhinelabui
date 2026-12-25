import { searchGroup } from "../search-results";
import type { PageFeature } from "../lifecycle";
import type { SearchService } from "../search";
import type { Router } from "../router";

export function searchPage(search: SearchService, router: Router, strings: Record<string, string>): PageFeature {
  return {
    name: "search-page",
    match: ctx => !!ctx.root.querySelector(".rl-search-page"),
    mount({ root, signal, url }) {
      const page = root.querySelector<HTMLElement>(".rl-search-page")!;
      const form = page.querySelector("form")!;
      const input = form.querySelector("input")!;
      const selects = [...form.querySelectorAll("select")];
      const status = page.querySelector<HTMLElement>('[role="status"]')!;
      const list = page.querySelector(".rl-record-list")!;
      input.value = url.searchParams.get("q") ?? "";
      let revision = 0;
      async function render() {
        const current = ++revision;
        const filters = Object.fromEntries(selects.filter(s => s.value).map(s => [s.name, s.value]));
        status.textContent = strings.loading;
        list.replaceChildren();
        try {
          const response = await search.query(input.value.trim(), filters);
          if (signal.aborted || current !== revision) return;
          if (response.status === "disabled") {
            status.textContent = strings.searchDisabled;
            return;
          }
          status.textContent = response.results.length ? String(response.total)
            : input.value || Object.keys(filters).length ? strings.noResults : strings.searchPlaceholder;
          const terms = input.value.split(/[\s"]+/).filter(Boolean);
          list.replaceChildren(...response.results.map(hit => searchGroup(hit, terms, strings.moreMatches, true)));
        } catch {
          if (!signal.aborted && current === revision) status.textContent = strings.searchError;
        }
      }
      form.addEventListener("submit", event => event.preventDefault(), { signal });
      input.addEventListener("input", () => {
        router.updateQuery({ q: input.value || null });
        void render();
      }, { signal });
      selects.forEach(select => select.addEventListener("change", render, { signal }));
      void search.filters().then(facets => {
        if (signal.aborted) return;
        for (const select of selects) {
          for (const [name, count] of Object.entries(facets[select.name] ?? {})) {
            select.add(new Option(name + " (" + count + ")", name));
            select.hidden = false;
          }
        }
      }).catch(() => { /* Text search can still work without facets. */ });
      void render();
    },
  };
}
