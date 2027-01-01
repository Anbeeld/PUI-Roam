import { Checkbox } from "@earendil-works/elanor-react";
import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import type { ProviderId } from "@earendil-works/pi-roam/v1/providers";
import { componentOf, Components, ErrorLine, plugin, RowNote, useAction, useHeld, useMessages } from "@earendil-works/pi-roam/v1/web";
import type { ReactNode } from "react";
import { ModelVisibility, ModelVisibilityAdmin } from "./contract.ts";
import { messages } from "./messages.ts";
import { visibilityPlugin } from "./plugin.ts";

// Offer the actual contract to Roam's shared provider hook without importing a local plugin from upstream.
const catalog = visibilityPlugin.registry<typeof ModelVisibility, typeof ModelVisibility | undefined>("catalog", { version: 1 });
type Props = {
  provider: ProviderId;
  render: (checkbox?: (model: string, name: string) => ReactNode) => ReactNode;
};
const Checklist = plugin("pui.model-visibility").component<Props>("checklist");

export default defineFacet((host, self) => {
  host.serve(catalog, { compose: (entries) => entries[0]?.value });
  self.contribute(Translations, messages.translations);
  self.contribute(catalog, ModelVisibility);
  self.contribute(Components, [componentOf(Checklist, VisibilityList)]);
});

function VisibilityList({ provider, render }: Props) {
  const { t } = useMessages(messages);
  const read = useHeld(ModelVisibility, { provider }, ["canEdit", "hidden"]);
  const state = read.kind === "ready" ? read.held.data : undefined;
  const write = useHeld(ModelVisibilityAdmin, state?.canEdit ? {} : undefined, []);
  const admin = write.kind === "ready" ? write.held : undefined;
  const action = useAction(admin);
  if (!state?.canEdit) return <>{render()}<ErrorLine text={read.kind === "failed" ? read.error : undefined} /></>;
  const error = write.kind === "failed" ? write.error : write.kind === "unavailable" ? write.why : action.error;
  return (
    <>
      <RowNote>{t("note")}</RowNote>
      {render((model, name) => (
        <Checkbox.Root
          aria-label={t("show", name)}
          data-pui-model-visibility={model}
          checked={!state.hidden.includes(model)}
          disabled={!admin || action.pending}
          onCheckedChange={(visible: boolean) => {
            if (admin) void action.run((ctx) => admin.plain.setVisible({ provider, model, visible }, ctx));
          }}
        >
          <Checkbox.Indicator />
        </Checkbox.Root>
      ))}
      <ErrorLine text={error} />
    </>
  );
}
