import { arr, EpochMs, method, obj, oneOf, opt, PersonId, plugin, Server, str } from "@earendil-works/pi-roam/v1";

export const recoveryPlugin = plugin("pi-roam-user-recovery");
export const Pending = obj({ person: PersonId, issuer: PersonId, id: str(), expiresAt: EpochMs });
export const Activity = obj({
  person: PersonId,
  issuer: PersonId,
  revoker: opt(PersonId),
  action: oneOf("generated", "replaced", "revoked", "redeemed", "invalidated", "expired", "failed"),
  at: EpochMs,
});
export const Overview = obj({ pending: arr(Pending), activity: arr(Activity) });
export const Generated = obj({ url: str(), expiresAt: EpochMs, id: str() });

export const Recovery = recoveryPlugin.remote("recovery", {
  version: 1,
  params: {},
  admission: obj({}),
  hostAddress: () => Server(),
  state: { overview: Overview },
  methods: {
    mint: method(obj({ person: PersonId, origin: str({ min: 1 }) }), Generated),
    revoke: method(obj({ person: PersonId, id: str() })),
  },
});
