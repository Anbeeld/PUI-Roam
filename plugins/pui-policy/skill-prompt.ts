import type { Message } from "@earendil-works/pi-roam/v1/worker";
import { skillProhibited, type ModelCapabilityPolicy } from "./policy.ts";

export function filterSkillMentions(message: Extract<Message, { role: "user" }>, policy: ModelCapabilityPolicy) {
  // Roam expands each mention into its own text part. Raw Markdown can contain
  // literal closing tags, so only the part boundary reliably ends the expansion.
  const redact = (text: string) => {
    const start = text.indexOf('<skill name="');
    if (start < 0) return text;
    // Name and path are interpolated without escaping. Reject ambiguous
    // headers, including an apparent second location injected into a name.
    const block = text.slice(start);
    const lineEnd = block.search(/[\r\n]/);
    const firstLine = lineEnd < 0 ? block : block.slice(0, lineEnd);
    const header = /^<skill name="([^"\r\n]+)" location="[^"\r\n]+">/.exec(firstLine);
    if (!header || firstLine.includes('" location="', header[0].length) || /^\r?\n" location="/.test(block.slice(header[0].length)) || skillProhibited(policy, header[1])) {
      return "[Skill withheld by model policy]";
    }
    return text;
  };
  const content = typeof message.content === "string" ? redact(message.content)
    : message.content.map(part => part.type === "text" ? { ...part, text: redact(part.text) } : part);
  return { ...message, content };
}
