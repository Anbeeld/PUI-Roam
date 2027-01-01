# Account recovery

**Every Pi owner can use a recovery link to sign in as any non-owner.** Enable this plugin only where all owners are trusted with that access. It is on by default when installed and has no agent tool.

Recovery works without checking an external sign-in provider. Current owners are excluded, but another owner can remove their ownership first. Only the machine owner is permanently exempt.

Settings, recovery activity and errors follow your Roam language. Before sign-in, the confirmation page uses the browser’s preferred supported language, with English as a fallback. New recovery sign-ins use Roam’s localized browser label and recovery provider title.

## Restore access

Recovery keeps the person's ID, roles, history and existing sign-ins. If a device was stolen or a link leaked, start with **Secure a compromised account** below.

1. Verify the recipient through a trusted channel. Open **Global → Settings → This Pi → Account recovery**, search by name or person ID and check the ID.
2. Select the person and choose **Generate link** or **Replace link**. Replacing a link cancels the previous one immediately.
3. Choose **Copy link** before closing the panel. The URL cannot be retrieved later. Send it privately or let the person scan the QR code in private. Anyone with either can sign in once within ten minutes.
4. The recipient opens the original URL in a signed-out browser profile and selects **Sign in to Pi**. The page refuses to switch accounts. Closing a private window can end access.
5. Confirm access with the recipient. **Recent recovery activity** shows the latest 100 recorded events, including person IDs, timestamps and outcomes. Revocations identify the issuer and the revoking owner. A `redeemed` event cannot confirm who used the link or whether the browser saved the sign-in.

A loopback link works only on the computer running Pi. For another device, configure a reachable HTTPS host in **Global → Settings → Public address**. Recovery links cannot be redeemed through a Radius relay.

## Secure a compromised account

Select the person in **Account recovery** and choose **Revoke link** if a link is pending. Then open **Global → Settings → This Pi → All people**, select the person and choose **End sign-ins**. This ends all their sign-ins. Verify the recipient again before issuing a new link.

Pending links expire when the recipient is removed or promoted to owner, the issuer loses ownership, the plugin reloads or the server restarts. Disabling or removing this plugin discards pending links but leaves existing sign-ins and stored activity intact.
