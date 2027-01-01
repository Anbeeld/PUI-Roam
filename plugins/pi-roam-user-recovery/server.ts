import {
  arr, contribute, type Ctx, defineFacet, epochNow, epochPlus, forbidden, invalid,
  isLoopback, method, nul, obj, PersonId, reportError, type Static, str, union, untilAborted,
} from "@earendil-works/pi-roam/v1";
import {
  admitOwner, callerKey, hashToken, Http, matchesHash, newToken, OwnerAccess,
  People, PersonsRemoved, PublicAddresses, ServerRuntime,
} from "@earendil-works/pi-roam/v1/server";
import { SIGN_IN_PREFIX, SignInProviders, SignIns } from "@earendil-works/pi-roam/v1/server/sign-in";
import { Activity, Generated, Overview, Pending, Recovery, recoveryPlugin } from "./contract.ts";
import { messages } from "./messages.ts";
import { confirmation } from "./confirmation.ts";

const PROVIDER = "pi-roam-user-recovery";
const ActivityLog = recoveryPlugin.document("activity", {
  version: 1,
  schema: obj({ events: arr(Activity) }),
  initial: () => ({ events: [] }),
  persist: true,
  checkpointWhen: () => true,
});

const Links = recoveryPlugin.local("links", {
  version: 1, params: {},
  members: {
    overview: Overview,
    generate: method(obj({ issuer: PersonId, person: PersonId, origin: str() }), Generated),
    revoke: method(obj({ revoker: PersonId, person: PersonId, id: str() })),
    forget: method(obj({ persons: arr(PersonId) })),
    redeem: method(obj({ token: str(), origin: str() }), union([str(), nul()])),
  },
});

type Metadata = Static<typeof Pending>;
type Link = {
  data: Metadata;
  hash: string;
  origin: string;
  eligible(): boolean;
  close(): void;
};

export function linkOrigin(origin: string, hosts: ReadonlySet<string>, hosted?: string) {
  const page = URL.canParse(origin) ? new URL(origin) : undefined;
  if (!page || page.origin !== origin || !["https:", "http:"].includes(page.protocol))
    throw invalid("args", messages("invalidOrigin"), { message: messages.message("invalidOrigin") });
  if (page.protocol === "https:" && hosts.has(page.host)) return page.origin;
  if (hosted) return hosted;
  if (isLoopback(page)) return page.origin;
  throw invalid("args", messages("publicAddress"), { message: messages.message("publicAddress") });
}

const access = (person: PersonId) => ({ callerKey: callerKey({ kind: "person", person, name: "" }) });

export default defineFacet((host) => {
  host.serve(Links, (_params, self) => {
    const audit = self.document(ActivityLog);
    const runtime = self.registry(ServerRuntime);
    const people = self.get(People, {});
    const sessions = self.get(SignIns, {});
    const pending = self.writable<Metadata[]>([]);
    // This singleton is held by the provider. Only the bounded audit log survives
    // reloads. In-flight links must never outlive their live permission checks.
    const links = new Map<PersonId, Link>();
    let lifetime: Ctx | undefined;
    self.onLive(async (ctx) => {
      lifetime = ctx;
      await untilAborted(ctx);
      lifetime = undefined;
      for (const link of links.values()) link.close();
      links.clear();
    });

    function record({ person, issuer }: Metadata, action: Static<typeof Activity>["action"], ctx: Ctx, revoker?: PersonId) {
      return audit.change((draft) => {
        draft.events.unshift({ person, issuer, action, at: epochNow(), ...(revoker === undefined ? {} : { revoker }) });
        if (draft.events.length > 100) draft.events.length = 100;
      }, ctx);
    }
    function publish() {
      pending.set(Array.from(links.values(), (link) => link.data));
    }
    function remove(link: Link) {
      if (links.get(link.data.person) !== link) return false;
      links.delete(link.data.person);
      link.close();
      publish();
      return true;
    }

    return {
      overview: self.derive([pending, audit], ([pending, log]) => ({ pending, activity: log.events })),
      generate: async ({ issuer, person, origin }, ctx) => {
        const life = lifetime;
        if (!life || issuer === person || !await people.named({ person }, ctx)) throw forbidden(messages("accountUnavailable"), { message: messages.message("accountUnavailable") });
        const owner = await runtime.value.host.get(OwnerAccess, access(issuer), life);
        const target = await runtime.value.host.get(OwnerAccess, access(person), life).catch((error) => {
          owner.release();
          throw error;
        });
        const id = newToken(12);
        const secret = newToken();
        const expiresAt = epochPlus(epochNow(), 10 * 60_000);
        const data = { person, issuer, id, expiresAt };
        let closed = false;
        let timer: ReturnType<typeof setTimeout> | undefined;
        const link: Link = {
          data, hash: hashToken(secret), origin,
          eligible: () => !closed && lifetime === life && owner.owner.value && !target.owner.value,
          close() {
            if (closed) return;
            closed = true;
            clearTimeout(timer);
            owner.release();
            target.release();
          },
        };
        const end = async (action: "invalidated" | "expired") => {
          if (!remove(link)) return link.close();
          try {
            await record(data, action, life);
          } catch (error) {
            reportError("Could not audit recovery link invalidation", error, life);
          }
        };
        try {
          const issuing = await owner.owner.watch(life);
          const receiving = await target.owner.watch(life);
          issuing.start(async (call) => {
            if (call.kind !== "value" || !call.value) await end("invalidated");
          });
          receiving.start(async (call) => {
            if (call.kind !== "value" || call.value) await end("invalidated");
          });
          // Losing either watch must not leave a usable link behind.
          for (const watch of [issuing, receiving]) {
            void watch.closed.then(() => {
              if (!closed && !life.abortSignal?.aborted) return end("invalidated");
            });
          }
          if (!await people.named({ person }, ctx) || !link.eligible()) throw forbidden(messages("accountUnavailable"), { message: messages.message("accountUnavailable") });
          const prior = links.get(person);
          prior?.close();
          links.set(person, link);
          publish();
          timer = setTimeout(() => void end("expired"), Math.max(0, expiresAt - epochNow()));
          await record(data, prior ? "replaced" : "generated", ctx);
          if (!link.eligible()) throw forbidden(messages("linkUnavailable"), { message: messages.message("linkUnavailable") });
          return { url: origin + SIGN_IN_PREFIX + PROVIDER + "/#" + id + "." + secret, expiresAt, id };
        } catch (error) {
          if (!remove(link)) link.close();
          throw error;
        }
      },
      revoke: async ({ revoker, id, person }, ctx) => {
        const link = links.get(person);
        if (!link || link.data.id !== id) throw invalid("args", messages("inactive"), { message: messages.message("inactive") });
        remove(link);
        await record(link.data, "revoked", ctx, revoker);
        return null;
      },
      forget: async ({ persons }, ctx) => {
        for (const link of links.values()) {
          if (persons.includes(link.data.person) || persons.includes(link.data.issuer)) {
            remove(link);
            await record(link.data, "invalidated", ctx);
          }
        }
        return null;
      },
      redeem: async ({ token, origin }, ctx) => {
        const [id, secret] = token.split(".");
        const link = Array.from(links.values()).find((row) => row.data.id === id);
        if (!link || link.origin !== origin || !matchesHash(secret, link.hash)) return null;
        // No await between matching and claiming. Keep the permission watches
        // until issuance finishes, including while the sign-in store commits.
        const { data } = link;
        const { person, expiresAt } = data;
        links.delete(person);
        publish();
        let issued;
        try {
          const named = await people.named({ person }, ctx);
          if (!named || !link.eligible() || epochNow() >= expiresAt) {
            await record(data, epochNow() >= expiresAt ? "expired" : "invalidated", ctx);
            return null;
          }
          issued = await sessions.issue({
            person, name: named.name, provider: PROVIDER, subject: person,
            // Let Roam render the browser label and the recovery provider in the viewer's language.
            label: "", kind: "browser",
          }, ctx);
          if (!await people.named({ person }, ctx) || !link.eligible()) {
            await record(data, "invalidated", ctx);
            return null;
          }
          await record(data, "redeemed", ctx);
          if (!link.eligible()) {
            await record(data, "invalidated", ctx);
            return null;
          }
          const token = issued.token;
          issued = undefined;
          return token;
        } catch (error) {
          await record(data, "failed", ctx);
          throw error;
        } finally {
          link.close();
          if (issued) await sessions.revoke({ person, signIn: issued.signIn }, ctx);
        }
      },
    };
  });

  host.serve(Recovery, (_params, principal, _admitted, self) => {
    if (principal.kind !== "person") throw forbidden(messages("peopleOnly"), { message: messages.message("peopleOnly") });
    const links = self.get(Links, {});
    const router = self.registry(Http);
    const addresses = self.registry(PublicAddresses);
    const issuer = principal.person;
    return {
      overview: links.overview,
      mint: ({ person, origin }, ctx) => {
        const hosted = addresses.value.find((address) => address.kind === "host")?.origin;
        if (ctx.admittedOrigin && ctx.admittedOrigin !== origin) throw invalid("args", messages("wrongOrigin"), { message: messages.message("wrongOrigin") });
        const at = linkOrigin(origin, router.value.hosts, hosted);
        return links.generate({ issuer, person, origin: at }, ctx);
      },
      revoke: ({ person, id }, ctx) => links.revoke({ person, id, revoker: issuer }, ctx),
    };
  }, { admit: admitOwner });

  contribute(host, recoveryPlugin.id("provider"), (self) => {
    const links = self.get(Links, {});
    self.contribute(PersonsRemoved, async (persons, ctx) => {
      await links.forget({ persons: [...persons] }, ctx);
    });
    self.contribute(SignInProviders, {
      name: PROVIDER,
      title: messages.message("recovery"),
      routes: {
        "GET /": async (request) => ({
          kind: "html", body: confirmation(request.nonce, request.headers.get("accept-language")), headers: { "Cache-Control": "no-store" },
        }),
        "POST /": async (request, ctx) => {
          const refused = { kind: "json", status: 403, value: { refused: true } } as const;
          if (ctx.principal || request.provenance.kind === "relayed") return refused;
          const body = await request.json(1024) as { token?: unknown; confirm?: unknown } | null;
          if (body?.confirm !== true || typeof body.token !== "string" ||
              !/^[A-Za-z0-9_-]{16}\.[A-Za-z0-9_-]{43}$/.test(body.token)) return refused;
          const token = await links.redeem({ token: body.token, origin: request.origin }, ctx);
          return token === null ? refused : { kind: "json", value: { token }, headers: { "Cache-Control": "no-store" } };
        },
      },
    });
  });
});
