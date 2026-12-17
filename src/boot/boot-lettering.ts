import artwork from "./boot-lettering-art.json";

type PhraseKey = keyof typeof artwork;
const ns = "http://www.w3.org/2000/svg";

/** Authored phrase outlines, or accessible live text without any font download. */
export class BootLettering {
  private label = document.createElement("span");
  private phrases: { text: string; node: HTMLSpanElement; letters: HTMLSpanElement[] }[];
  private value: string | undefined;

  static auth(host: HTMLElement, identity: string, useArtwork: boolean) {
    // A partial prefix must never select baked artwork for a custom operator.
    const keys: PhraseKey[] = ["request", "processing", "processingGlitch"];
    if (identity === artwork.identity.text) keys.unshift("identity");
    return new BootLettering(host, keys, useArtwork);
  }

  constructor(private host: HTMLElement, keys: PhraseKey[], useArtwork: boolean) {
    this.label.className = "rl-boot-phrase-label";
    this.phrases = useArtwork ? keys.map((key) => {
      const art = artwork[key];
      const node = document.createElement("span");
      node.className = "rl-boot-phrase";
      node.dataset.phrase = key;
      node.setAttribute("aria-hidden", "true");
      node.hidden = true;
      const letters = art.letters.map((letter) => {
        const cell = document.createElement("span");
        cell.className = "rl-boot-phrase-letter";
        cell.style.width = `${letter.width}em`;
        if (letter.path) {
          const svg = document.createElementNS(ns, "svg");
          svg.classList.add("rl-boot-letter-art");
          svg.setAttribute("viewBox", `0 0 ${letter.width * art.units} ${art.units}`);
          svg.setAttribute("focusable", "false");
          const path = document.createElementNS(ns, "path");
          path.setAttribute("d", letter.path);
          svg.append(path);
          cell.append(svg);
        }
        node.append(cell);
        return cell;
      });
      return { text: art.text, node, letters };
    }) : [];
    host.replaceChildren(this.label, ...this.phrases.map((phrase) => phrase.node));
  }

  measureLine(line: HTMLElement, text: string) {
    const current = this.value ?? "";
    this.setText(text);
    const width = Math.ceil(parseFloat(getComputedStyle(line).width));
    this.setText(current);
    return width;
  }

  setText(value: string) {
    if (this.value === value) return;
    this.value = value;
    this.label.textContent = value;
    const active = value ? this.phrases.find((phrase) => phrase.text.startsWith(value)) : undefined;
    this.host.dataset.letteringRenderer = active ? "artwork" : "text";
    this.host.classList.toggle("rl-boot-lettering-fallback", Boolean(value && !active));
    for (const phrase of this.phrases) {
      const visible = phrase === active;
      if (phrase.node.hidden === visible) phrase.node.hidden = !visible;
      if (!visible) continue;
      phrase.letters.forEach((letter, i) => {
        const hidden = i >= value.length;
        if (letter.hidden !== hidden) letter.hidden = hidden;
      });
    }
  }
}
