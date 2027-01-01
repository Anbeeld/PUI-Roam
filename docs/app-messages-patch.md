# App-specific messages

An app can customize built-in controls in the language each person uses in Roam. For example, a video app can prompt you to describe a video while Coding keeps its usual message prompt.

Choose **Language** under **Language and region** in your Roam preferences. **Browser language** is the default. Open apps follow changes immediately. There is no separate app language setting, and an app dictionary doesn't add languages to the list.

## Add a dictionary

First [register the app on the server and the web](app-navigation-patch.md#register-an-app-in-v102). In the same plugin's web facet, add a `dictionary` to the existing `appView` call. Group messages by namespace, then by locale tag. Supply only the keys to replace. Here `registration` includes the matching app ID, title, icon and component.

```ts
appView(self, {
  ...registration,
  dictionary: {
    "pi.transcript": {
      en: { message: "Video description", placeholder: "Describe your video…" },
      de: { message: "Videobeschreibung", placeholder: "Beschreiben Sie Ihr Video…" },
      ru: { message: "Описание видео", placeholder: "Опишите видео…" },
    },
    "pi.providers": {
      de: { pickedLevel: (level: string) => `Gewählt: ${level}` },
    },
  },
})
```

Keep the original parameters for message functions such as `pickedLevel`. The composer uses `message` for its screen-reader label and `placeholder` for the visible hint. An explicit placeholder prop still takes precedence. When the session name is unavailable, the shared `TextEditor` labels the agent cursor with `textAgent` from the `pi.things` namespace.

## How Roam chooses a message

For each key, Roam checks the app dictionary for the active locale, then its parent locales, then uses Roam's normal translation and fallback rules. For example, if the active locale is `de-CH`, the app's `de-CH` entry takes precedence over `de`. A missing key in both goes to Roam's catalogs, even if the app supplies an English version. If an app formatter throws, Roam reports the failure and continues the lookup.

The dictionary applies only inside the registered app's React subtree. The app switcher, other apps, server messages outside the app and hard-coded text remain unchanged. The dictionary has no effect on permissions.

## Upgrading to v1.0.3

The old flat dictionary applied the same text in every language. Move each group of messages under its locale. For example, change `"pi.transcript": { message: "Сообщение" }` to `"pi.transcript": { ru: { message: "Сообщение" } }`. That entry applies only when Roam uses Russian or a locale that falls back to Russian. PUI Roam includes [Russian catalogs](../plugins/pui-translations/README.md) for the shared controls, so a Russian app dictionary only needs the wording specific to that app.

Apps without a dictionary need no changes for this update.

## Runtime patch

[The overlay](../scripts/app-messages.js) extends Pi Roam 1.12.0's `appView` declaration and wraps its registered component. It runs after the [app gate](../scripts/app-gate.js) on the shared web export. Both `useMessages` and `useMessageText` apply the app's overrides without modifying the host's translation index. [Regression tests](../tests/app-messages.test.js) exercise the public web API and the transcript and provider catalogs.
