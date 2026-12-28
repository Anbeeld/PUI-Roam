import { pluginFile } from "@earendil-works/chord/plugins"
import { statSync } from "node:fs"
import { awaitWithContext, BACKGROUND_CONTEXT, type Context, contribute, defineFacet, until, withAbortSignal, withTicks } from "@earendil-works/pi-roam/v1"
import { conversationKey, inputAuthor, INPUT_ENTRY } from "@earendil-works/pi-roam/v1/harness"
import {
  AgentDoc,
  cleanupSessionResources,
  defineDoc,
  defineExtension,
  GenerationTask,
  hook,
  type EntryId,
  type HookApi,
  LiveDoc,
  recordUsage,
  type Tx,
  uuidv7,
} from "@earendil-works/pi-roam/v1/worker"
import {
  HarnessPlugins,
  type OpenHarness,
  SessionHarness,
  SessionSettings,
} from "@earendil-works/pi-roam/v1/worker/harness"
import { sessionPlugin } from "./plugin.ts"
import { firstMessageName, personText, effectiveInput, extractMarkedTitle, titlePrompt } from "./title.ts"


import { readFile } from "node:fs/promises"
import { basename, dirname, join } from "node:path"
import { createPuiModelResolver } from "./resolver.ts"
import { recall, historyNote } from "./recall.ts"

export async function titleInput(api: HookApi, ctx: Context) {
  if (ctx.abortSignal?.aborted || (await api.snapshot(Attempt, ctx))?.done) return
  const live = await api.snapshot(LiveDoc, api.conversationId, ctx)
  const run = live?.run
  if (!run?.first || run.taskId !== api.taskId || run.turns !== 0 || live?.generation?.attempt !== 1) return
  // Read from the start so older prompts and inherited branch history never get retitled.
  let cursor, first
  do {
    const page = await api.entries({order:"ascending"},20,cursor,ctx)
    first ??= page.items.find(entry=>inputAuthor(entry)!==undefined)
    const substantive = page.items.find(entry=>personText(entry).trim())
    if (substantive) {
      if (first?.kind !== INPUT_ENTRY || inputAuthor(first)?.kind !== "person") return
      if (substantive.conversationId !== api.conversationId || substantive.id < run.first) return
      return {first, substantive}
    }
    cursor = page.next
  } while (cursor)
}

function isRecord(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return false
  const proto = Object.getPrototypeOf(value)
  return proto === Object.prototype || proto === null
}

export type TitleConfig = { enabled: boolean; models: string[] }

export function parseTitleConfig(value: unknown): TitleConfig | undefined {
  if (!isRecord(value) || value.schemaVersion !== 1) return undefined
  if (value.enabled !== undefined && typeof value.enabled !== "boolean") return undefined
  const enabled = value.enabled ?? true
  if (value.models === undefined) return enabled ? undefined : { enabled: false, models: [] }
  if (!Array.isArray(value.models) || value.models.length > 4) return undefined
  const seen = new Set<string>()
  const models: string[] = []
  for (const selector of value.models) {
    if (typeof selector !== "string" || selector === "" || selector !== selector.trim()) return undefined
    const normalized = selector.toLowerCase()
    if (seen.has(normalized)) return undefined
    seen.add(normalized)
    models.push(selector)
  }
  return { enabled, models }
}

const resolver = createPuiModelResolver()
function managedRoot(file = pluginFile) {
  try {
    const plugins = dirname(dirname(file("plugin.json")))
    if (basename(plugins) === "plugins") return dirname(plugins)
  } catch {
    // Direct Node imports have no Chord facet directory.
    return undefined
  }
}

function defaultConfigDir(file = pluginFile) {
  if (process.env.PUI_ROAM_CONFIG_DIR) return process.env.PUI_ROAM_CONFIG_DIR
  const root = managedRoot(file)
  if (!root) return
  const dir = join(root, "config")
  if (statSync(dir, { throwIfNoEntry: false })?.isDirectory()) return dir
}

export async function loadTitleConfig(configDir?: string, file = pluginFile): Promise<TitleConfig> {
  configDir ??= defaultConfigDir(file)
  if (!configDir) return { enabled: true, models: [] }
  try {
    const parsed = parseTitleConfig(JSON.parse(await readFile(join(configDir, "session-titles.json"), "utf8")))
    if (parsed) return parsed
    throw new Error("Invalid config")
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== "ENOENT") console.warn("PUI session title configuration unreadable. Using active model.")
    return { enabled: true, models: [] }
  }
}

export async function selectors(configDir?: string, file = pluginFile) {
  return (await loadTitleConfig(configDir, file)).models
}

export function insertHistoryNote<T extends { role?: string }>(messages: readonly T[], note: string, timestamp: number) {
  let index = 0
  while (index < messages.length && messages[index]?.role === "system") index++
  return [
    ...messages.slice(0, index),
    { role: "user" as const, content: note, timestamp },
    ...messages.slice(index),
  ]
}

export function candidates(selectors: string[], available, active) {
  const models = new Map()
  for (const selector of selectors) {
    const match = resolver.resolve(selector, available)
    if (match.status === "resolved") models.set(JSON.stringify([match.model.provider,match.model.id]), match.model)
    if (models.size === 4) break
  }
  if (active) models.set(JSON.stringify([active.provider,active.id]), active)
  return [...models.values()]
}

async function suggest(api: HookApi, open: OpenHarness, prompt: string, ctx: Context, selected?: string[]) {
  const choice = (await api.snapshot(AgentDoc, api.conversationId, ctx))?.model
  const active = choice && api.models.getModel(choice.provider, choice.modelId)
  const resolvedSelectors = selected ?? await selectors()
  const models = candidates(resolvedSelectors, resolvedSelectors.length ? await api.models.getAvailable() : [], active)
  for (const model of models) {
    if (open.closing || ctx.abortSignal?.aborted) return
    const request = withAbortSignal(AbortSignal.timeout(10_000), ctx)
    // OpenCode needs a routing ID. Keep each title request separate from the chat.
    const sessionId = uuidv7()
    const completion = api.models.completeSimple(model, {
      messages: [{role:"user", content:titlePrompt(effectiveInput(prompt)), timestamp:Date.now()}]
    }, {sessionId, maxTokens:1024, maxRetries:2, disableContinuation:true, signal:request.abortSignal,
      reasoning: resolver.getSupportedThinkingLevels(model)[0] === "off" ? undefined : resolver.getSupportedThinkingLevels(model)[0]
    }).then(async result => {
      // A provider can still report spend after the title deadline. Account for it once
      // on settlement, independently of the cancellable wait for a usable name.
      if (!open.closing) {
        await open.durable.commit(tx => recordUsage(tx, api.conversationId, "models",
          result.provider+"/"+result.model, result.usage), BACKGROUND_CONTEXT)
          .catch(() => console.warn("PUI could not record session title usage."))
      }
      return result
    }).finally(() => cleanupSessionResources(sessionId))
    const result = await awaitWithContext(completion, request).catch(() => undefined)
    if (!result || open.closing) continue
    if (request.abortSignal?.aborted || result.stopReason !== "stop") continue
    const name = extractMarkedTitle(result.content.filter(x=>x.type==="text").map(x=>x.text).join("\n"))
    if (name) return name
  }
}

const Attempt = defineDoc<{done:boolean}>({
  kind:sessionPlugin.id("attempt"), scope:"session", version:1, initial:()=>({done:false}), checkpointWhen:()=>true
})

export async function claimTitle(tx: Tx, api: HookApi, entry: EntryId) {
  const attempt = await tx.doc(Attempt)
  if (attempt.done) return false
  // A continuation can inherit an interrupted run's first entry. Only title newly placed input.
  const {run} = await tx.doc(LiveDoc, api.conversationId)
  if (run?.taskId !== api.taskId) return false
  for (const id of run.inputs) {
    const submission = await tx.submission(id)
    if (submission?.type === "input" && submission.status === "placed" && submission.entry === entry) {
      attempt.done = true
      return true
    }
  }
  return false
}

export default defineFacet(host => contribute(host, sessionPlugin.id("worker"), self => {
  const settings = self.registry(SessionSettings)
  const harness = self.registry(SessionHarness)
  const main = (api: HookApi) => {
    const current = settings.value
    return current?.known && !current.ended && current.main === conversationKey(api.conversationId)
  }

  async function nameSession(api: HookApi, open: OpenHarness, ctx: Context) {
    const here = withTicks(open.objects?.here, "rename")
    if (!here) return
    const input = await titleInput(api, ctx)
    if (!input) return
    const {first, substantive} = input
    const config = await loadTitleConfig()
    if (!config.enabled) return

    // Roam's first-message rename runs independently. Wait briefly if it hasn't landed yet.
    // An image-only first input consumes that rename without replacing the stand-in.
    const observed = here.info.value.name
    let expected = firstMessageName([substantive])
    if (["Session", "My first session"].includes(observed)) {
      if (first !== substantive) expected = observed
      else if (observed !== expected) {
        await until(here.info, info => info.name !== observed, withAbortSignal(AbortSignal.timeout(1000), ctx))
      }
    }
    const current = () => !ctx.abortSignal?.aborted && main(api) && !open.closing && harness.value === open &&
      withTicks(open.objects?.here, "rename") === here && here.state.value.kind === "live" && here.info.value.name === expected
    if (!current()) return

    const claimed = await open.durable.commit(tx => claimTitle(tx, api, substantive.id), ctx)
    if (!claimed || !current()) return
    const name = await suggest(api, open, personText(substantive), ctx, config.models)
    if (name && name !== expected && current()) await here.setName({name}, ctx)
  }

  self.contribute(HarnessPlugins,[defineExtension({
    name:sessionPlugin.id("defaults"), tools:[recall],
    hooks:[hook(GenerationTask,{
      async beforeRequest({messages},api,ctx) {
        // A replaced, synthetic-only request intentionally excludes historical context.
        if (messages.length === 1 && typeof messages[0].content === "string") return
        const open = harness.value
        if (!open || open.closing || !main(api)) return
        const naming = withAbortSignal(AbortSignal.timeout(30_000), ctx)
        try {
          await awaitWithContext(nameSession(api, open, naming), naming)
        } catch (error) {
          if (ctx.abortSignal?.aborted) throw error
          console.warn("PUI session title unavailable. Continuing with the existing name.")
        }
        const note = await open.durable.commit(tx => historyNote(tx,api.conversationId),ctx)
        if (note) return {messages: insertHistoryNote(messages, note, api.now())}
      }
    })]
  })])
}))
