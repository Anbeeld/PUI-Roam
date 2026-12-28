import { test } from "node:test"
import assert from "node:assert/strict"
import { BACKGROUND_CONTEXT as context, withAbortSignal } from "@earendil-works/pi-roam/v1"
import { LiveDoc } from "@earendil-works/pi-roam/v1/worker"
import { claimTitle, titleInput } from "../worker.ts"

const run = {first:3,taskId:10,turns:0}
const input = (id,text,conversationId=1)=>({id,conversationId,kind:"pi.harness.input",data:{author:{kind:"person"}},
  model:[{role:"user",content:[{type:"text",text:"sender"},{type:"text",text}]}]})
const active = {run, generation:{attempt:1}}
const api = (entries,live=active,done=false)=>({
  conversationId:1,taskId:10,
  snapshot: async token=>token===LiveDoc ? live : {done},
  entries:async({order},limit,cursor=0)=>{
    assert.equal(order,"ascending")
    return {items:entries.slice(cursor,cursor+1),next:cursor+1<entries.length ? cursor+1 : undefined}
  }
})
test("titles only use first substantive text from the active run", async()=>{
  const prompt=input(3,"Current")
  assert.equal((await titleInput(api([input(1,""),prompt]),context))?.substantive,prompt)
  assert.equal(await titleInput(api([input(1,"Historic"),prompt]),context),undefined)
  assert.equal(await titleInput(api([input(3,"Fork",2)]),context),undefined)
})
test("completed attempts, interrupted runs, retries and later tool rounds skip titles",async()=>{
  const entries=[input(3,"Current")]
  assert.equal(await titleInput(api(entries,active,true),context),undefined)
  assert.equal(await titleInput(api(entries),withAbortSignal(AbortSignal.abort(),context)),undefined)
  for (const live of [{}, {...active,run:{...run,taskId:11}}, {...active,run:{...run,turns:1}}, {run,generation:{attempt:2}}])
    assert.equal(await titleInput(api(entries,live),context),undefined)
})

test("only a currently placed prompt can claim the one session title attempt", async()=>{
  const attempt = {done:false}
  const tx = {
    doc: async token=>token===LiveDoc ? {run:{...run,inputs:[7]}} : attempt,
    submission: async ()=>({type:"input",status:"placed",entry:3}),
  }
  const current = api([input(3,"Current")])
  assert.equal(await claimTitle(tx,current,6),false)
  assert.equal(await claimTitle(tx,current,3),true)
  assert.equal(await claimTitle(tx,current,3),false)
})
