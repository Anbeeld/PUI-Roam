import { CopyButton, Input, Stack } from "@earendil-works/elanor-react";
import { compareNames, defineFacet, formatTime, isLoopback, type PersonId, type PiPersonRow, Translations } from "@earendil-works/pi-roam/v1";
import { PeopleSignIns } from "@earendil-works/pi-roam/v1/sign-in";
import {
  ActionRow, ErrorLine, type Held, LinkIcon, NotAvailable, PersonIcon, PiSettings, RowHeading, RowList,
  RowNote, RowSheet, SheetFrame, useAction, useHeld, useMessages, ValueRow,
} from "@earendil-works/pi-roam/v1/web";
import { useAllPeople, useDialog } from "@earendil-works/pi-roam/v1/web/kit";
import { QrCode } from "@earendil-works/pi-roam/v1/web/things";
import { useEffect, useState } from "react";
import { Recovery, recoveryPlugin } from "./contract.ts";

const clock = { hour: "numeric", minute: "2-digit" } as const;
const messages = recoveryPlugin.messages({
  en: {
    title: "Account recovery",
    recovery: "Account recovery",
    help: "Choose a non-owner to restore access. Verify their identity privately before sharing a link.",
    search: "Search by name or person ID",
    empty: "No matching people.",
    loading: "Loading…",
    count: (n: number) => n === 1 ? "1 active sign-in" : `${n} active sign-ins`,
    until: (time: number) => `Link expires at ${formatTime(time, clock)}`,
    warning: "Anyone with this link can sign in as this person once within 10 minutes. Existing sign-ins stay active.",
    generate: "Generate link",
    replace: "Replace link",
    revoke: "Revoke link",
    replaceNote: "Replacing this link immediately invalidates the previous one.",
    copy: "Copy link",
    link: "Recovery link",
    qr: "Scan to recover this account",
    once: "Copy this link before closing. You won’t be able to view it again.",
    local: "This link works only on this machine. Configure a public address for use on other devices.",
    activity: "Recent recovery activity",
    noActivity: "No recovery activity yet.",
    event: (action: string, when: number) => `${action} · ${formatTime(when, { ...clock, day: "numeric", month: "short" })}`,
    participants: (who: string, by: string) => `For ${who} · Issued by ${by}`,
    revokedBy: (name: string) => ` · Revoked by ${name}`,
  },
});

export default defineFacet((_host, self) => {
  self.contribute(Translations, messages.translations);
  self.contribute(PiSettings, [
    { slot: "this-pi", part: recoveryPlugin.id("recovery"), order: 12, component: RecoveryRow },
  ]);
});

function RecoveryRow() {
  const { t } = useMessages(messages);
  const [shown, setShown] = useState(false);
  return (
    <>
      <ValueRow Icon={LinkIcon} label={t("title")} data={{ "data-recovery-open": "" }} onChoose={() => setShown(true)} />
      {shown && <RecoverySheet onClose={() => setShown(false)} />}
    </>
  );
}

const overview = ["overview"] as const;
const counts = ["people"] as const;
type Management = Held<typeof Recovery, typeof overview>;
type Pending = Management["data"]["overview"]["pending"][number];

function RecoverySheet({ onClose }: { onClose: () => void }) {
  const { t } = useMessages(messages);
  const { sheet, open } = useDialog(onClose);
  const people = useAllPeople();
  const signIns = useHeld(PeopleSignIns, {}, counts);
  const hold = useHeld(Recovery, {}, overview);
  if (!open) return null;
  const failures = [people, signIns, hold];
  const failed = failures.find((result) => result.kind === "failed");
  return (
    <SheetFrame title={t("title")} onClose={sheet.close}>
      {failed ? <ErrorLine text={failed.error} />
        : failures.some((result) => result.kind === "unavailable") ? <NotAvailable />
        : people.kind === "ready" && signIns.kind === "ready" && hold.kind === "ready" ? (
          <Directory held={hold.held} people={people.rows}
            signIns={new Map(signIns.held.data.people.rows.map((row) => [row.person, row.count]))} />
        ) : <RowNote>{t("loading")}</RowNote>}
    </SheetFrame>
  );
}

function Directory({ held, people, signIns }: {
  held: Management;
  people: readonly PiPersonRow[];
  signIns: ReadonlyMap<PersonId, number>;
}) {
  const { t } = useMessages(messages);
  const [query, setQuery] = useState("");
  const [selected, select] = useState<PersonId>();
  const { pending, activity } = held.data.overview;
  const names = new Map(people.map((p) => [p.person, p.name]));
  const identify = (id: PersonId) => names.has(id) ? `${names.get(id)} (${id})` : id;
  const visible = people.filter((p) => !p.owner && identify(p.person).toLowerCase().includes(query.trim().toLowerCase()));
  const target = people.find((p) => !p.owner && p.person === selected);
  const links = new Map(pending.map((link) => [link.person, link]));
  return (
    <Stack gap="small" align="stretch">
      <RowNote>{t("help")}</RowNote>
      <Input aria-label={t("search")} placeholder={t("search")} value={query}
        onChange={(event) => setQuery(event.currentTarget.value)} />
      {visible.length === 0 && <RowNote>{t("empty")}</RowNote>}
      <RowList>
        {visible.sort(compareNames).map(({ person, name }) => {
          const link = links.get(person);
          return (
            <ValueRow key={person} label={name} data={{ "data-recovery-person": person }}
              description={`${person} · ${t("count", signIns.get(person) ?? 0)}`}
              value={link && t("until", link.expiresAt)} onChoose={() => select(person)} />
          );
        })}
      </RowList>
      <RowHeading>{t("activity")}</RowHeading>
      {activity.length === 0 && <RowNote>{t("noActivity")}</RowNote>}
      <RowList data={{ "data-recovery-activity": "" }}>
        {activity.map(({ action, at, person, issuer, revoker }, index) => (
          <ValueRow key={index} label={t("event", action, at)}
            description={t("participants", identify(person), identify(issuer)) + (revoker ? t("revokedBy", identify(revoker)) : "")} />
        ))}
      </RowList>
      {target && <Manage key={target.person} held={held} person={target.person} name={target.name}
        pending={links.get(target.person)} onClose={() => select(undefined)} />}
    </Stack>
  );
}

function Manage({ held, person, name, pending, onClose }: {
  held: Management;
  person: PersonId;
  name: string;
  pending: Pending | undefined;
  onClose: () => void;
}) {
  const { t } = useMessages(messages);
  const action = useAction(held);
  // The URL lives only in this sheet. A new link from another owner also hides it.
  const [made, setMade] = useState<{ id: string; url: string; expiresAt: number }>();
  useEffect(() => {
    if (!made) return;
    const timer = setTimeout(() => setMade(undefined), Math.max(0, made.expiresAt - Date.now()));
    return () => clearTimeout(timer);
  }, [made]);
  const mint = async () => {
    const result = await action.run((ctx) => held.plain.mint({ person, origin: location.origin }, ctx));
    if (result.kind === "done") setMade(result.value);
  };
  const revoke = async () => {
    if (!pending) return;
    const result = await action.run((ctx) => held.plain.revoke({ person, id: pending.id }, ctx));
    if (result.kind === "done") setMade(undefined);
  };
  return (
    <RowSheet Icon={PersonIcon} title={name} line={person} onClose={onClose}>
      {() => (
        <>
          <RowNote>{t("warning")}</RowNote>
          {pending && <RowNote>{t("until", pending.expiresAt)}</RowNote>}
          {made && pending?.id === made.id && (
            <Stack gap="small" align="stretch">
              <RowNote>{t("once")}</RowNote>
              <Input aria-label={t("link")} data-recovery-url="" readOnly value={made.url} />
              <CopyButton value={made.url}>{t("copy")}</CopyButton>
              {isLoopback(new URL(made.url)) ? <RowNote>{t("local")}</RowNote> : <QrCode label={t("qr")} text={made.url} />}
            </Stack>
          )}
          <RowList>
            <ActionRow label={t(pending ? "replace" : "generate")} data={{ "data-recovery-mint": "" }}
              disabled={action.pending} onChoose={() => void mint()} />
            {pending && <ActionRow danger label={t("revoke")} data={{ "data-recovery-revoke": "" }}
              disabled={action.pending} onChoose={() => void revoke()} />}
          </RowList>
          {pending && <RowNote>{t("replaceNote")}</RowNote>}
          <ErrorLine text={action.error} />
        </>
      )}
    </RowSheet>
  );
}
