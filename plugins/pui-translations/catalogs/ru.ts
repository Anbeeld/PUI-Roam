// Russian: a catalog per namespace of the built-in plugins and the base, and the built-in plugins' titles and
// descriptions.

import { catalog as agentToAgent } from "./ru/agent-to-agent.ts";
import { catalog as auth } from "./ru/auth.ts";
import { catalog as backup } from "./ru/backup.ts";
import { catalog as canvas } from "./ru/canvas.ts";
import { catalog as chrome } from "./ru/chrome.ts";
import { catalog as coding } from "./ru/coding.ts";
import { catalog as commands } from "./ru/commands.ts";
import { catalog as context } from "./ru/context.ts";
import { catalog as control } from "./ru/control.ts";
import { catalog as debug } from "./ru/debug.ts";
import { catalog as docs } from "./ru/docs.ts";
import { catalog as environments } from "./ru/environments.ts";
import { catalog as files } from "./ru/files.ts";
import { catalog as git } from "./ru/git.ts";
import { catalog as harness } from "./ru/harness.ts";
import { catalog as home } from "./ru/home.ts";
import { catalog as htmlWidgets } from "./ru/html-widgets.ts";
import { catalog as layout } from "./ru/layout.ts";
import { catalog as documents } from "./ru/markdown-documents.ts";
import { catalog as mcp } from "./ru/mcp.ts";
import { catalog as mentions } from "./ru/mentions.ts";
import { catalog as modelTools } from "./ru/model-tools.ts";
import { catalog as onboarding } from "./ru/onboarding.ts";
import { pluginTexts } from "./ru/plugins.ts";
import { catalog as ports } from "./ru/ports.ts";
import { catalog as preferences } from "./ru/preferences.ts";
import { catalog as prompt } from "./ru/prompt.ts";
import { catalog as providers } from "./ru/providers.ts";
import { catalog as publicAddress } from "./ru/public-address.ts";
import { catalog as radius } from "./ru/radius.ts";
import { catalog as search } from "./ru/search.ts";
import { catalog as secrets } from "./ru/secrets.ts";
import { catalog as sessions } from "./ru/sessions.ts";
import { catalog as signIn } from "./ru/sign-in.ts";
import { catalog as ssh } from "./ru/ssh.ts";
import { catalog as subagents } from "./ru/subagents.ts";
import { catalog as terminals } from "./ru/terminals.ts";
import { catalog as things } from "./ru/things.ts";
import { catalog as thingsPage } from "./ru/things-page.ts";
import { catalog as tools } from "./ru/tools.ts";
import { catalog as transcript } from "./ru/transcript.ts";
import { catalog as vcs } from "./ru/vcs.ts";

/** The Russian texts. */
export const russian = {
	locale: "ru",
	name: "Russian",
	catalogs: [
		agentToAgent,
		auth,
		backup,
		canvas,
		chrome,
		coding,
		commands,
		context,
		control,
		docs,
		debug,
		documents,
		environments,
		files,
		git,
		harness,
		home,
		layout,
		mcp,
		mentions,
		modelTools,
		onboarding,
		htmlWidgets,
		ports,
		preferences,
		prompt,
		publicAddress,
		providers,
		radius,
		search,
		secrets,
		sessions,
		signIn,
		ssh,
		subagents,
		terminals,
		things,
		thingsPage,
		tools,
		transcript,
		vcs,
	],
	pluginTexts,
};
