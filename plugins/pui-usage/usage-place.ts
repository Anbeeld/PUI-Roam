// The session's Usage tab and the address of the Usage page in the coding app.
import { PI_WORKSPACE, type ThingId, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { CodingApp } from "@earendil-works/pi-roam/v1/coding";
import { plugin, useLinks, useThings, useWorkspace } from "@earendil-works/pi-roam/v1/web";
import { UsagePageKind } from "./contract.ts";

/** The page as a tab beside a chat. */
export const UsagePaneEntry = plugin("local.usage").sidePart<undefined>("page");

const INFO = ["info"] as const;
const HERE = { kind: UsagePageKind, from: "here" } as const;
const IN_CODING = { kind: "app", app: CodingApp } as const;

export type UsagePlace = {
	readonly pi: WorkspaceId;
	/** The page's thing; undefined for a reader who may not see it. */
	readonly page: { readonly thing: ThingId; readonly href: string } | undefined;
};

/** Pi and the page's place in it, from the reader's own list of Pi's things; undefined while they load. */
export function useUsagePlace(): UsagePlace | undefined {
	const info = useWorkspace(PI_WORKSPACE, INFO);
	const things = useThings(PI_WORKSPACE, HERE);
	const links = useLinks();
	if (info.kind !== "ready" || things.kind === "loading") return undefined;
	const pi = info.held.data.info.workspace;
	const thing = things.kind === "ready" ? things.rows[0]?.thing : undefined;
	if (thing === undefined) return { pi, page: undefined };
	return { pi, page: { thing, href: links.href({ kind: "thing", workspace: pi, thing }, IN_CODING) } };
}
