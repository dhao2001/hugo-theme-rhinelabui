export interface ResourceOptions {
  integrity?: string;
  crossOrigin?: "anonymous" | "use-credentials";
}

export class ResourceLoader {
  private pending = new Map<string, Promise<unknown>>();
  private retries = new Map<string, number>();

  private load<T>(kind: string, url: string, start: (href: string) => Promise<T>): Promise<T> {
    const href = new URL(url, document.baseURI).href;
    const key = kind + ":" + href;
    const cached = this.pending.get(key);
    if (cached) return cached as Promise<T>;
    const promise = start(href).catch(error => {
      this.pending.delete(key);
      throw error;
    });
    this.pending.set(key, promise);
    return promise;
  }

  private inject(node: HTMLScriptElement | HTMLLinkElement, options: ResourceOptions) {
    return new Promise<void>((resolve, reject) => {
      if (options.integrity) node.integrity = options.integrity;
      if (options.crossOrigin) node.crossOrigin = options.crossOrigin;
      node.onload = () => resolve();
      node.onerror = () => {
        node.remove();
        reject(new Error("Failed to load " + ("src" in node ? node.src : node.href)));
      };
      document.head.append(node);
    });
  }

  loadScript(url: string, options: ResourceOptions = {}) {
    return this.load("script", url, href => {
      const script = document.createElement("script");
      script.src = href;
      return this.inject(script, options);
    });
  }

  // Widget scripts read currentScript and must execute once per mounted container.
  mountScript(parent: HTMLElement, url: string, attributes: Record<string, string>) {
    const script = document.createElement("script");
    script.src = url;
    script.async = true;
    script.crossOrigin = "anonymous";
    Object.assign(script.dataset, attributes);
    parent.append(script);
    return script;
  }

  loadStyle(url: string, options: ResourceOptions = {}) {
    return this.load("style", url, href => {
      const link = document.createElement("link");
      link.rel = "stylesheet";
      link.href = href;
      return this.inject(link, options);
    });
  }

  loadModule<T>(url: string): Promise<T> {
    return this.load("module", url, async href => {
      // Browsers also cache failed imports in the document's module map.
      const target = new URL(href);
      const retry = this.retries.get(href) ?? 0;
      if (retry) target.searchParams.set("rl-retry", String(retry));
      try {
        const module = await import(target.href);
        this.retries.delete(href);
        return module as T;
      } catch (error) {
        this.retries.set(href, retry + 1);
        throw error;
      }
    });
  }
}

export const resources = new ResourceLoader();
