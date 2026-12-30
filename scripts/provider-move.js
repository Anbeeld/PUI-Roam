// Pi Roam 1.12.0. A provider can move with a workspace or remain inherited
// at the new parent and still become unusable under the destination app.
import { join } from "node:path";

const policy = {
  from: "puiProviderAllowed(thing,workspace,preview) {",
  to: "puiProviderAllowed(thing,workspace,preview,prospective) {",
  count: 1,
};
const walk = {
  from: "const walk=this.walkOf(workspace);\n    if(preview",
  to: "const walk=prospective ?? this.walkOf(workspace);\n    if(preview",
  count: 1,
};

// The native pass skips these two cases. Reuse the move's prospective
// role walk and the existing provider policy. Leave redaction and stored
// choice counts to the normal report pipeline.
function retained(now, moved, anchor, end) {
  return {
    from: anchor,
    to: `...rules.walkOf(to)];
    for (const [thing,given] of ${now}.things) {
      if (given.at !== workspace && !after.things.has(thing)) continue;
      if (!rules.puiProviderAllowed(thing,workspace,false,${moved}) && rules.newAgentsTicks(workspace,thing).length)
        things.push(thing);
    }${end}`,
    count: 1,
  };
}

export const providerMoveTargets = [
  { rel: join("dist", "src", "things", "access-rules.js"), rules: [policy, walk] },
  { rel: join("dist", "src", "things", "move-report.js"), rules: [
    retained("now", "moved", "...rules.walkOf(to)];", ""),
  ] },
  { rel: join("dist", "main.js"), rules: [
    policy, walk, retained("now2", "moved2", "...rules.walkOf(to)],rows=", "let rows="),
  ] },
];
