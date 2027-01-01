import { plugin } from "@earendil-works/pi-roam/v1";
import { catalogs } from "./messages.ts";

export const updatesPlugin = plugin("pui.updates");
export const messages = updatesPlugin.messages(catalogs);
