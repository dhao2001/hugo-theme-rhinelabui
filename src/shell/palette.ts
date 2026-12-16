const tokens = ["ink", "muted", "line", "paper", "panel", "field", "accent", "reader-paper", "reader-ink", "reader-muted", "reader-accent"];

interface Channel {
  name: string;
  light: number[];
  dark: number[];
  last?: string;
}

/** Only private motion properties are written. Public colors stay in the cascade. */
export class Palette {
  private readonly root = document.documentElement;
  private channels: Channel[] = [];

  start() {
    // Read before changing data-rl-theme so Chroma transitions from the previous style.
    const style = getComputedStyle(this.root);
    const read = (name: string) => style.getPropertyValue(name).split(",").map(Number);
    this.channels = tokens.map(token => ({
      name: `--rl-motion-${token}-rgb`,
      light: read(`--rl-light-${token}-rgb`),
      dark: read(`--rl-dark-${token}-rgb`),
    }));
    this.root.setAttribute("data-rl-theme-motion", "");
  }

  render(amount: number) {
    for (const channel of this.channels) {
      const rgb = channel.light.map((v, i) => Math.round(v + (channel.dark[i] - v) * amount)).join(",");
      if (rgb === channel.last) continue;
      this.root.style.setProperty(channel.name, rgb);
      channel.last = rgb;
    }
  }

  clear() {
    for (const channel of this.channels) this.root.style.removeProperty(channel.name);
    this.channels = [];
    this.root.removeAttribute("data-rl-theme-motion");
  }
}
