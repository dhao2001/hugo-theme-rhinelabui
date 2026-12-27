import type { PageFeature } from "../lifecycle";
import type { Router } from "../router";

function options(select: HTMLSelectElement, values: string[], selected: string, descending = false) {
  const counts = new Map<string, number>();
  for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1);
  const names = [...counts.keys()].sort((a, b) => a.localeCompare(b));
  select.length = 1;
  for (const value of descending ? names.reverse() : names) {
    select.add(new Option(`${value} (${counts.get(value)})`, value));
  }
  select.value = counts.has(selected) ? selected : "";
  select.hidden = !names.length;
}

export function archives(router: Router, strings: Record<string, string>): PageFeature {
  return {
    name: "archives",
    match: ctx => !!ctx.root.querySelector(".rl-archives"),
    mount({ root, signal, url }) {
      const bar = root.querySelector<HTMLElement>(".rl-archive-filters");
      if (!bar) return;
      const year = bar.querySelector<HTMLSelectElement>('[name="year"]')!;
      const month = bar.querySelector<HTMLSelectElement>('[name="month"]')!;
      const category = bar.querySelector<HTMLSelectElement>('[name="category"]')!;
      const status = bar.querySelector('[role="status"]')!;
      const reset = bar.querySelector("button")!;
      const empty = root.querySelector<HTMLElement>(".rl-archives > .rl-empty")!;
      const groups = [...root.querySelectorAll<HTMLElement>(".rl-archives .rl-record-group")].map(section => ({
        section, badge: section.querySelector(".rl-group-head span")!,
        rows: [...section.querySelectorAll<HTMLElement>("li[data-year]")].map(item => ({
          item, year: item.dataset.year!, month: item.dataset.month!,
          categories: JSON.parse(item.dataset.categories!) as string[],
        })),
      }));
      const rows = groups.flatMap(group => group.rows);
      options(year, rows.map(row => row.year), url.searchParams.get("year") ?? "", true);
      options(category, rows.flatMap(row => row.categories), url.searchParams.get("category") ?? "");
      function months(selected: string) {
        options(month, rows.filter(row => !year.value || row.year === year.value).map(row => row.month), selected);
      }
      function filter() {
        let visible = 0;
        for (const group of groups) {
          let count = 0;
          for (const row of group.rows) {
            row.item.hidden = (year.value !== "" && year.value !== row.year) ||
              (month.value !== "" && month.value !== row.month) ||
              (category.value !== "" && !row.categories.includes(category.value));
            if (!row.item.hidden) count++;
          }
          group.section.hidden = !count;
          group.badge.textContent = `${count} ${strings.records}`;
          visible += count;
        }
        status.textContent = strings.archiveStatus.replace("{visible}", String(visible)).replace("{total}", String(rows.length));
        empty.hidden = visible > 0;
        reset.hidden = !year.value && !month.value && !category.value;
        const changes: Record<string, string | null> = {
          year: year.value || null,
          month: month.value || null,
          category: category.value || null,
        };
        const current = new URLSearchParams(location.search);
        const next = new URLSearchParams(location.search);
        for (const [key, value] of Object.entries(changes)) {
          if (value === null) next.delete(key);
          else next.set(key, value);
        }
        if (next.toString() !== current.toString()) router.updateQuery(changes);
      }
      bar.addEventListener("change", event => {
        if (event.target === year) months(month.value);
        filter();
      }, { signal });
      reset.addEventListener("click", () => {
        year.value = category.value = "";
        months("");
        filter();
        year.focus();
      }, { signal });
      months(url.searchParams.get("month") ?? "");
      filter();
      bar.hidden = false;
    },
  };
}
