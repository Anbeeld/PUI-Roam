# Research

The session worker starts the pinned MCP servers lazily. It uses an optional `PUI_ROAM_MODULES` override first, then the `modulesDir` in `<managed-root>/.pui-runtime.json`, then the default standalone installation's `node_modules` if its ownership marker is valid. This works across desktop restarts without launcher environment variables. Both servers use temporary working directories (`pui-research-*`) that are removed on close and startup failure. The servers shut down with the worker. Worker restarts reset browser state and in-memory web results.

Code mode exposes these tools.

- `tools.pui_web__web_search({query, queries, numResults, includeContent, recencyFilter, domainFilter, category})` searches one or more queries (`proxy` is not exposed; `provider` is controlled by routing). Calls to a provider run serially within the session. By default, anonymous Exa runs first and DuckDuckGo handles fallback. Routing classifies MCP error text, so provider wording changes can affect fallback.
- `tools.pui_web__source_check({claim, queries, numResults, fetchContent, recencyFilter, domainFilter})` gathers sources under the same routing policy.
- `tools.pui_web__fetch_content({url, urls, mode:"raw", forceClone})` reads HTTP(S) content (`"readable"` or `"raw"`). Local paths and file URLs are rejected, including in batches. The web server gets its own Pi config directory with HTTP as its default fetch provider and no inherited API keys.
- `tools.pui_web__get_search_content({responseId, query, queryIndex, url, urlIndex, offset, limit, findText, findMode})` retrieves stored results (legacy `options` is also accepted).
- `tools.pui_browser__list({})` lists Playwright tools and schemas. `tools.pui_browser__call({tool:"browser_navigate",args:{url}})` opens a page in headless Chrome. Install Google Chrome locally. Each session worker starts its own server with `--isolated`. The browser shares state among permitted calls in the same session. Windows Chrome needs the Windows user profile path to validate its temporary browser directory.

Explorer agents can receive the `pui_web` namespace independently of `pui_browser`. Browser commands run locally and can reach local network services. Only use them with trusted projects and authorized targets.

## web-search.json

The worker automatically finds `<managed-root>/config/web-search.json` relative to the installed plugin. Set `PUI_ROAM_CONFIG_DIR` to override the directory. A missing file preserves anonymous Exa/DuckDuckGo search and HTTP-only fetch. Invalid JSON, unknown keys or `proxy` fail clearly.

```json
{
  "searchRouting": {
    "providers": ["exa", "duckduckgo"],
    "useCurrentModel": false,
    "fallbackOn": ["quota", "transient", "network", "invalid-response", "unsupported"]
  },
  "fetchRouting": {
    "providers": ["http"],
    "allowRemoteHostedProviders": false
  },
  "workflow": "none"
}
```

`searchRouting.fallbackOn` replaces the default list. For example, `["quota"]` allows the next provider only for a recognized quota failure. With quota fallback enabled, the worker skips a rate-limited provider for ten seconds. Transport failures count as `network` unless the error identifies a more specific cause. Cancellation stops the search.

The optional `empty` kind applies to `web_search` reports where all queries explicitly returned no results. The pinned MCP server sends text only. It provides no equivalent empty marker for `source_check`. The configuration accepts the upstream `domain-miss` and `off-topic` options, but the worker cannot evaluate them from MCP text and neither triggers fallback here.

`fetchRouting` defaults to `providers: ["http"]` and `allowRemoteHostedProviders: false` unless explicitly overridden. `proxy` is never allowed.

When upgrading to pi-web-access 0.49.0, remove retired search providers from custom settings (`autom`, `brightdata`, `cloro`, `outcrawl`, `search1api`, `searchapi`, `serpapi`, `serpbase`, `serpdive`, `serper`, `serply`, `sofya`, `specstream`, `xcrawl`). MCP also excludes `kimi` search. Fetch no longer accepts `search1api` or `specstream`. Unsupported names produce a configuration error and leave your file unchanged.
