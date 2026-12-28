import type { CallToolResult } from "@earendil-works/pi-roam/v1/worker";

function classifyReason(reason: string, transport = false) {
  const status = Number(/(?:^|\b(?:error|status|http)\s+)(\d{3})\b/i.exec(reason)?.[1]);
  if (status===403 && /bot.?check|rate.?limit/i.test(reason)) return "quota";
  if ([400,401,403,422].includes(status)) return "stop";
  if (status===402 || status===429) return "quota";
  if (status===408 || status===425 || status>=500) return "transient";
  if (/quota|rate.?limit|too many requests|bot.?check/i.test(reason)) return "quota";
  if (/unauthorized|forbidden|permission denied|bad request|invalid (?:request|argument|param)|cancelled|canceled|aborted(?! due to timeout)/i.test(reason)) return "stop";
  if (/invalid json|no parseable (response|results)|invalid.response|returned (?:an )?empty (?:response|content)/i.test(reason)) return "invalid-response";
  if (/unsupported|not supported|does not support/i.test(reason)) return "unsupported";
  if (/temporar|service unavailable|server error|transient/i.test(reason)) return "transient";
  if (transport || /network|fetch failed|timeout|timed out|socket|ECONN|ETIMEDOUT|ENOTFOUND|EAI_AGAIN/i.test(reason)) return "network";
  return "stop";
}

function action(kind: string, fallbackOn?: string[]) {
  if (kind==="stop" || (fallbackOn && !fallbackOn.includes(kind))) return "stop";
  return kind==="quota" ? "quota" : "retry";
}

export function transportFailure(error: unknown, fallbackOn: string[]) {
  if (error instanceof Error && error.name==="AbortError") return "stop";
  return action(classifyReason(error instanceof Error ? error.message : String(error), true), fallbackOn);
}

// pi-web-access prints query text verbatim. Consume the entire known header
// before looking for provider output, even if the query includes line breaks.
function batchBodies(text: string, queries: string[]) {
  const bodies: string[] = [];
  let cursor = text.indexOf("\n\n");
  const header = '\n\n## Query: "';
  while (cursor >= 0 && text.startsWith(header, cursor)) {
    cursor += header.length;
    if (queries.length) {
      const query = queries[bodies.length];
      if (query === undefined || !text.startsWith(query + '"\n\n', cursor)) return [];
      cursor += query.length;
    } else {
      cursor = text.indexOf('"\n\n', cursor);
      if (cursor < 0) return [];
    }
    const start = cursor + 3;
    // Raw provider errors may contain blank lines. Only a query heading
    // starts another section; the next iteration checks its exact text.
    cursor = text.indexOf(header, start);
    const body = text.slice(start, cursor < 0 ? undefined : cursor);
    if (body.includes("\n\n---\n[Output truncated.]")) return [];
    bodies.push(body.split("\n---\nFull search results are stored as responseId ")[0].trimEnd());
  }
  if (queries.length && queries.length !== bodies.length) return [];
  return bodies;
}

// Match the pinned MCP summary, excluding answers and partial multi-query results.
export function emptySearch(result: CallToolResult, queries: string[] = []) {
  const text = result.content[0];
  if (text?.type!=="text") return false;
  if (text.text.startsWith("**Providers used:**")) {
    const bodies = batchBodies(text.text, queries);
    return bodies.length > 0 && bodies.every(body => body==="No results found.");
  }
  const summary = text.text.split(/\n+---\nFull search results are stored as responseId /)[0].trim();
  return /^\*\*Provider:\*\* [^\n]+\n\nNo results found\.$/.test(summary);
}

// pi-web-access echoes each effective source_check query before its
// provider error. Match the same trimmed, capped list before classifying.
function sourceErrors(text: string, claim: string, queries: string[]) {
  const requested = queries.map(query => query.trim()).filter(Boolean);
  const effective = requested.length ? requested.slice(0, 8) : [claim.trim()];
  const prefix = "Search errors: " + effective[0] + ": ";
  const start = text.lastIndexOf(prefix);
  if (start < 0) return [];
  let rest = text.slice(start+prefix.length).split("\nArtifact responseId:")[0];
  const errors: string[] = [];
  for (const query of effective.slice(1)) {
    const marker = "; " + query + ": ";
    const end = rest.indexOf(marker);
    if (end < 0) return [];
    errors.push(rest.slice(0, end));
    rest = rest.slice(end + marker.length);
  }
  errors.push(rest);
  return errors.some(error => /; [^;]*: /.test(error)) ? [] : errors;
}

export function failure(result:CallToolResult, claim?:string, fallbackOn?:string[], queries:string[] = []) {
  const text = result.content.map(c=>c.type==="text"?c.text:"").join(" ");
  let reason = text;
  if (text.startsWith("# Source check:") || text.startsWith("Search errors:")) {
    if (!claim) return "stop";
    const actions = sourceErrors(text, claim, queries).map(error => action(classifyReason(error), fallbackOn));
    if (!actions.length || actions.includes("stop")) return "stop";
    return actions.includes("quota") ? "quota" : "retry";
  } else if (text.startsWith("**Provider:**")) {
    reason = text.split("\nError: ")[1]?.split("\n\n")[0] ?? "";
  } else if (text.startsWith("**Providers used:**")) {
    const bodies = batchBodies(text, queries);
    if (!bodies.length || bodies.some(body => !body.startsWith("Error: "))) return "stop";
    const kinds = bodies.map(body => classifyReason(body.slice("Error: ".length)));
    if (fallbackOn && kinds.some(kind => kind!=="stop" && !fallbackOn.includes(kind))) return "stop";
    if (kinds.includes("quota")) return "quota";
    if (kinds.some(kind => kind!=="stop")) return "retry";
    return "stop";
  }
  return action(classifyReason(reason), fallbackOn);
}
