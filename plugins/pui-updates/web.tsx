import { Checkbox, Stack } from "@earendil-works/elanor-react";
import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import {
  ActionRow, ErrorLine, type Held, NotAvailable, PiSettings, RowHeading, RowList, RowNote,
  SheetFrame, useAction, useHeld, useMessages, ValueRow,
} from "@earendil-works/pi-roam/v1/web";
import { useDialog } from "@earendil-works/pi-roam/v1/web/kit";
import { useState } from "react";
import { Updates } from "./contract.ts";
import { messages, updatesPlugin } from "./plugin.ts";

export default defineFacet((_host, self) => {
  self.contribute(Translations, messages.translations);
  self.contribute(PiSettings, [
    { slot: "this-pi", part: updatesPlugin.id("updates"), order: 13, component: UpdatesRow },
  ]);
});

function UpdatesRow() {
  const { t } = useMessages(messages);
  const [shown, setShown] = useState(false);
  return (
    <>
      <ValueRow label={t("title")} onChoose={() => setShown(true)} />
      {shown && <UpdatesSheet onClose={() => setShown(false)} />}
    </>
  );
}

const fields = ["status"] as const;

function UpdatesSheet({ onClose }: { onClose: () => void }) {
  const { t } = useMessages(messages);
  const { sheet, open } = useDialog(onClose);
  const hold = useHeld(Updates, {}, fields);
  if (!open) return null;
  return (
    <SheetFrame title={t("title")} onClose={sheet.close}>
      {hold.kind === "failed" ? <ErrorLine text={hold.error} />
        : hold.kind === "unavailable" ? <NotAvailable />
        : hold.kind === "ready" ? <Controls held={hold.held} />
        : <RowNote>{t("loading")}</RowNote>}
    </SheetFrame>
  );
}

function Controls({ held }: { held: Held<typeof Updates, typeof fields> }) {
  const { t } = useMessages(messages);
  const action = useAction(held);
  const { status } = held.data;
  const disabled = status.busy || !status.canUpdate || action.pending;
  return (
    <Stack gap="small" align="stretch">
      <RowList>
        <ValueRow label={t("current")} value={status.currentVersion || t("unknown")} />
        <ValueRow label={t("mode")} value={t(status.installMode)} />
        {status.latestVersion && <ValueRow label={t("latest")} value={status.latestVersion}
          description={!status.updateAvailable && !status.busy && status.toolsError === "none" ? t("currentBadge") : undefined} />}
        <ValueRow label={t("last")} value={t(status.lastUpdate)} />
      </RowList>
      {status.busy && <RowNote>{t("busy")}</RowNote>}
      <RowList>
        <ActionRow label={t("check")} disabled={disabled}
          onChoose={() => void action.run(ctx => held.plain.check({}, ctx))} />
        <ActionRow label={t("update")} disabled={disabled || !status.updateAvailable}
          onChoose={() => void action.run(ctx => held.plain.startUpdate({}, ctx))} />
      </RowList>
      <RowNote>{t("restart")}</RowNote>
      <RowHeading>{t("auto")}</RowHeading>
      <RowList>
        <ValueRow label={t("autoNote", status.intervalHours)} control={
          <Checkbox.Root aria-label={t("auto")} checked={status.autoUpdate} disabled={action.pending}
            onCheckedChange={(autoUpdate: boolean) => void action.run(ctx =>
              held.plain.setAutoUpdate({ autoUpdate, intervalHours: status.intervalHours }, ctx))}>
            <Checkbox.Indicator />
          </Checkbox.Root>
        } />
      </RowList>
      <ErrorLine text={action.error ?? (status.toolsError === "none" ? undefined : t(status.toolsError))} />
    </Stack>
  );
}
