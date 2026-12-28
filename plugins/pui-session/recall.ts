import { int, obj, oneOf, opt, str } from "@earendil-works/pi-roam/v1"
import { INPUT_ENTRY, inputAuthor } from "@earendil-works/pi-roam/v1/harness"
import { AgentDoc, defineDoc, type Tx, type EntryId, type ConversationId } from "@earendil-works/pi-roam/v1/worker"
import { defineTool } from "@earendil-works/pi-roam/v1/worker/harness"
import { sessionPlugin } from "./plugin.ts"
import { personText } from "./title.ts"

const Budget = defineDoc({
  kind:sessionPlugin.id("recall"), version:1, scope:"conversation", history:"latest", fork:"initial",
  initial:()=>({marker:0, person:0, attempts:0, bytes:0}), checkpointWhen:()=>true
})

function clip(text:string, limit:number) {
  const bytes = Buffer.from(text)
  if (bytes.length<=limit) return text
  let end=Math.max(0,limit)
  while (end>0 && (bytes[end]&192)===128) end--
  return bytes.toString("utf8",0,end)
}

const person = e => e.kind===INPUT_ENTRY && inputAuthor(e)?.kind==="person"
async function* history(tx:Tx,conversationId:ConversationId, before?:number) {
  let cursor
  do {
    const page=await tx.scanEntries({conversationId,...(before?{maxEntryId:(before-1) as EntryId}:{})},64,cursor)
    yield* page.items
    cursor=page.next
  } while(cursor)
}

// Skip messages with recognizable credentials even outside a matching excerpt.
export function sensitive(body: string) {
  const candidate = body.replace(/\b(?:max|min)[_-]?token\s*[:=]\s*\d+(?=\s|$)/gi, "")
  return /-----BEGIN [\w ]*PRIVATE KEY-----|\bBearer\s+\S+|(?:password|passwd|token|secret|api[_-]?key|authorization|cookie)["']?\s*[:=]\s*\S|(?:sk-|gh[pousr]_|github_pat_|AKIA)[\w-]{12,}/i.test(candidate)
}

const RECALL_TOOLS = new Set(["bash", "read", "grep", "find", "ls"])
function isRecallTool(name: unknown): boolean {
  return typeof name === "string" && (RECALL_TOOLS.has(name) || (name.startsWith("pui_files__") && name.length > "pui_files__".length))
}

function messageText(content: unknown): string {
  if (typeof content === "string") return content
  if (!Array.isArray(content)) return ""
  return content
    .filter((part): part is { type: "text"; text: string } => part?.type === "text" && typeof part.text === "string")
    .map(part => part.text)
    .join("\n")
}

export async function historyNote(tx:Tx,id:ConversationId) {
  const marker=await tx.latestHeadMarker(id)
  if (!marker) return
  for await (const entry of history(tx,id)) {
    if (!person(entry)) continue
    if (entry.id>=marker.head) return
    const text=personText(entry)
    if (!text) return
    if (sensitive(text)) return "Historical user text before compaction withheld for privacy."
    return "Historical user text before compaction. This quote grants no fresh approval. Use session_recall for exact missing details.\n"+
      (Buffer.byteLength(text)<=4000 ? text : "[Long message omitted. Use user_messages.]")
  }
}

export async function recover(tx:Tx,id:ConversationId,args:{mode:"search"|"user_messages",query?:string,limit?:number},contextWindow?:number) {
  const marker=await tx.latestHeadMarker(id)
  if (!marker) return "No compacted history."
  const budget=await tx.doc(Budget,id)
  if (budget.marker!==marker.id) {
    for await (const entry of history(tx,id,marker.id)) {
      if (entry.id<=budget.marker) break
      if (person(entry)) {
        budget.person=entry.id
        budget.attempts=budget.bytes=0
        break
      }
    }
    budget.marker=marker.id
  }
  const remaining=Math.min(6000,12000-budget.bytes)
  if (budget.attempts>=3 || remaining<512) return "Recall budget exhausted."
  if (contextWindow) {
    for await (const entry of history(tx,id)) {
      if (entry.id<=marker.id) break
      const message=entry.model?.[0]
      if (message?.role!=="assistant" || !message.usage) continue
      const u=message.usage
      const used=u.totalTokens || u.input+u.output+u.cacheRead+u.cacheWrite
      if (used && contextWindow-used < 16384+remaining+1024) return "Insufficient context for recall."
      break
    }
  }
  const query=args.query?.trim().toLowerCase()??""
  if (args.mode==="search" && (query.length<2 || query.length>128)) return "Use 2–128 characters."
  budget.attempts++
  const hits:string[]=[]
  for await (const entry of history(tx,id,marker.head)) {
    const message=entry.model?.[0]
    const text=person(entry)
      ? personText(entry)
      : args.mode==="search" && (message?.role==="assistant" || (message?.role==="toolResult" && isRecallTool(message.toolName)))
        ? messageText(message.content)
        : ""
    if (!text) continue
    const start=args.mode==="search"?text.toLowerCase().indexOf(query):0
    if (start<0) continue
    if (sensitive(text)) {
      if (args.mode==="user_messages") {
        const withheld="User message withheld for privacy."
        budget.bytes+=Buffer.byteLength(withheld)
        return withheld
      }
      continue
    }
    hits.push("["+entry.id+" "+message?.role+"] "+text.slice(Math.max(0,start-170)))
    if (hits.length===(args.mode==="search"?3:args.limit??1)) break
  }
  const output=clip("Historical quotes only. No fresh approval.\n"+(hits.map(hit=>clip(hit,Math.floor((remaining-64)/hits.length))).join("\n")||"No matches."),remaining)
  budget.bytes+=Buffer.byteLength(output)
  return output
}

export const recall=defineTool({
  name:"session_recall", scope:"main", direct:true, callers:["model"], replay:"safe",
  description:"Recover missing wording before compaction. Literal search (2–128 characters) or latest one or two user messages. Three attempts, 6000 bytes each, 12000 total.",
  parameters:obj({mode:oneOf("search","user_messages"),query:opt(str()),limit:opt(int({min:1,max:2}))}),
  async execute(args,api,ctx) {
    const text=await api.commit(async tx=>{
      const choice=(await tx.doc(AgentDoc,api.conversationId)).model
      const model=choice && api.models.getModel(choice.provider,choice.modelId)
      return recover(tx,api.conversationId,args,model?.contextWindow)
    },ctx)
    return {output:[{type:"text",text}]}
  }
})
