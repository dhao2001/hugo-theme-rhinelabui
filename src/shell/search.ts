import { resources } from "./resources";

interface HugoHit {
  url: string;
  anchor: string;
  localCrumbs: string[];
  title: string;
  snippet: string;
}
interface HugoGroup {
  url: string;
  hierarchy: string[];
  hits: HugoHit[];
}
interface HugoClient {
  filters(): Promise<Record<string, Record<string, number>>>;
  init(): Promise<unknown>;
  search(query: string, options: { limit: number; groupByPage: true; filters?: Record<string, string> }): Promise<{ total: number; results: HugoGroup[] }>;
}
interface HugoModule {
  createSearch(): HugoClient;
}

export interface SearchResult {
  url: string;
  title: string;
  hierarchy: string[];
  subtitle?: string;
  matches: { url: string; heading: string; snippet: string }[];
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
      const { results, total } = await client.search(text, { limit: 40, filters, groupByPage: true });
      return {
        status: "ready" as const, total,
        results: results.map(({ url, hierarchy, hits }): SearchResult => {
          const matches: SearchResult["matches"] = [];
          const seen = new Set<string>();
          if (text.trim()) {
            for (const hit of hits) {
              if ((!hit.anchor && !hit.localCrumbs?.length) || seen.has(hit.url)) continue;
              seen.add(hit.url);
              matches.push({ url: hit.url, heading: hit.localCrumbs?.join(" / ") || hit.title, snippet: hit.snippet });
            }
          }
          const pageSnippet = hits.find(hit => !hit.anchor && hit.snippet)?.snippet ?? "";
          return {
            url: url.split("#")[0], title: hierarchy.at(-1) || hits[0]?.title || url,
            hierarchy: hierarchy.slice(0, -1), matches,
            snippet: pageSnippet || (matches.length ? "" : hits[0]?.snippet || ""),
          };
        }),
      };
    } catch (error) {
      // The native client also caches rejected init and chunk promises.
      if (this.loading === loading) this.loading = undefined;
      throw error;
    }
  }
}
