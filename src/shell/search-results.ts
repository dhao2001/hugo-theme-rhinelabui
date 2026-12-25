import type { SearchResult } from "./search";

function highlight(node: HTMLElement, text: string, terms: string[]) {
  if (!terms.length) { node.textContent = text; return; }
  const expression = new RegExp(terms.map(term => term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|"), "gi");
  let start = 0;
  for (const match of text.matchAll(expression)) {
    node.append(text.slice(start, match.index));
    const mark = document.createElement("mark"); mark.textContent = match[0]; node.append(mark); start = match.index! + match[0].length;
  }
  node.append(text.slice(start));
}

export function searchGroup(entry: SearchResult, terms: string[], more: string, standalone = false) {
  const group = document.createElement("article");
  group.className = "rl-search-group";
  const link = document.createElement("a");
  link.href = entry.url;
  link.className = standalone ? "rl-record" : "rl-search-result";
  const body = document.createElement("div");
  body.className = "rl-record-body";
  const content = standalone ? body : link;
  if (entry.hierarchy.length) {
    const crumbs = document.createElement("small");
    highlight(crumbs, entry.hierarchy.join(" / "), terms);
    content.append(crumbs);
  }
  const title = document.createElement("strong");
  highlight(title, entry.title, terms);
  content.append(title);
  if (entry.subtitle) {
    const subtitle = document.createElement("span");
    subtitle.textContent = entry.subtitle;
    content.append(subtitle);
  }
  if (entry.snippet) {
    const summary = document.createElement("p");
    summary.className = "rl-record-summary";
    highlight(summary, entry.snippet, terms);
    content.append(summary);
  }
  if (standalone) link.append(body);
  group.append(link);
  if (!entry.matches.length) return group;

  const list = document.createElement("div");
  list.className = "rl-search-matches";
  for (const [index, match] of entry.matches.entries()) {
    const section = document.createElement("a");
    section.className = "rl-search-match";
    section.href = match.url;
    section.hidden = index >= 3;
    const heading = document.createElement("strong");
    highlight(heading, match.heading, terms);
    const snippet = document.createElement("p");
    highlight(snippet, match.snippet, terms);
    section.append(heading, snippet);
    list.append(section);
  }
  if (entry.matches.length > 3) {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = more.replace("{count}", String(entry.matches.length - 3));
    button.addEventListener("click", () => {
      const extra = list.querySelectorAll<HTMLAnchorElement>("a[hidden]");
      extra.forEach(link => link.hidden = false);
      if (document.activeElement === button) extra[0].focus({ preventScroll: true });
      button.remove();
    });
    list.append(button);
  }
  group.append(list);
  return group;
}
