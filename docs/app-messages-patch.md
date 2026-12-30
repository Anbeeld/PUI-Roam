# App-specific messages

An app can translate built-in controls without changing the person's language in Coding. First [register the app on the server and the web](app-navigation-patch.md#register-an-app-in-v102).

In the same plugin's web facet, add a `dictionary` to the existing `appView` call. Each dictionary entry names a Pi Roam message namespace and supplies just the keys to replace. Here `registration` includes the matching app ID, title, icon and component.

```ts
appView(self, {
  ...registration,
  dictionary: {
    "pi.transcript": {
      message: "Сообщение",
      placeholder: "Напишите Pi…",
      attach: "Прикрепить файлы",
      chatMode: "Режим чата",
      chatModeOff: "Чат выключен. Сообщения получает Pi.",
      chatModeOn: "Чат включён. Сообщения видны участникам. Упомяните @Pi, чтобы обратиться к Pi.",
    },
    "pi.providers": {
      thinkingLevel: "Уровень рассуждения",
      pickedLevel: (level: string) => `Выбрано ${level}`,
    },
  },
})
```

The dictionary applies in the app's React subtree for every host language. Use the same parameters as the original messages. The composer uses separate keys for its placeholder and screen-reader label. A control with an explicit placeholder still uses that prop. Missing keys follow the person's current catalogs, including later language changes. The app switcher, other apps, server messages outside the app and hard-coded text remain unchanged. There is no new installation-wide language choice or change to permissions.

[The overlay](../scripts/app-messages.js) extends Pi Roam 1.12.0's `appView` declaration and places the dictionary around its registered component. It runs after the [app gate](../scripts/app-gate.js) on the shared web export. Both `useMessages` and `useMessageText` read a derived Chord translation index, cached per app registration and language snapshot. The host index stays intact. [Regression tests](../tests/app-messages.test.js) use the published web API and the transcript and provider catalogs.
