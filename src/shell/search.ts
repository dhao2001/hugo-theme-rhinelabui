import { resources } from "./resources";

// Hugo's ungrouped results are per fragment. The last page crumb is the
// document title, while title itself may name only the matching heading.
interface HugoHit {
  url: string;
  pageCrumbs: string[];
  localCrumbs: string[];
  title: string;
  snippet: string;
}
interface HugoClient {
  filters(): Promise<Record<string, Record<string, number>>>;
  init(): Promise<unknown>;
  search(query: string, options: { limit: number; filters?: Record<string, string> }): Promise<{ total: number; results: HugoHit[] }>;
}
interface HugoModule {
  createSearch(): HugoClient;
}

export interface SearchResult {
  url: string;
  title: string;
  hierarchy: string[];
  subtitle?: string;
  snippet: string;
}

export class SearchService {
  private loading?: Promise<HugoClient>;
  constructor(private url: string) {}

  private async initialize() {
    const { createSearch } = await resources.loadModule<HugoModule>(this.url);
    // DEFAULT_BASE already includes Hugo's language and deployment prefixes.
    const client = createSearch();
    await client.init();
    return client;
  }

  async filters() {
    if (!this.url) return {};
    const loading = this.loading ??= this.initialize();
    try { return await (await loading).filters(); }
    catch (error) {
      if (this.loading === loading) this.loading = undefined;
      throw error;
    }
  }

  async query(text: string, filters?: Record<string, string>) {
    if (!this.url) return { status: "disabled" as const };
    const loading = this.loading ??= this.initialize();
    try {
      const client = await loading;
      const { results, total } = await client.search(text, { limit: 40, filters });
      return {
        status: "ready" as const, total,
        results: results.map(hit => ({
          url: hit.url, title: hit.pageCrumbs.at(-1) || hit.title,
          hierarchy: [...hit.pageCrumbs.slice(0, -1), ...hit.localCrumbs],
          snippet: hit.snippet,
        })),
      };
    } catch (error) {
      // The native client also caches rejected init and chunk promises.
      if (this.loading === loading) this.loading = undefined;
      throw error;
    }
  }
}
