export class OverlayStack {
  onOpen = () => {};
  private stack: Array<{ close: () => void }> = [];

  constructor() {
    document.addEventListener("keydown", event => {
      const top = this.stack.at(-1);
      if (!top || event.key !== "Escape") return;
      event.preventDefault();
      event.stopImmediatePropagation();
      if (!event.repeat) top.close();
    }, true);
  }

  get opened() { return this.stack.length > 0; }

  // Keep the entry until its exit animation has finished.
  push(close: () => void) {
    const entry = { close };
    this.stack.push(entry);
    document.documentElement.classList.add("rl-modal-open");
    this.onOpen();
    return () => {
      const index = this.stack.indexOf(entry);
      if (index >= 0) this.stack.splice(index, 1);
      document.documentElement.classList.toggle("rl-modal-open", this.opened);
    };
  }
}

export const overlays = new OverlayStack();
