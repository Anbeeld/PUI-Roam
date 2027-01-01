import { PAGE_SIGN_IN_STORAGE, SIGN_IN_STORAGE } from "@earendil-works/pi-roam/v1";
import { catalogs } from "./messages.ts";

// Before sign-in only the browser language is available. Never interpolate a header into the page.
function browserLanguage(header: string | null): keyof typeof catalogs {
  let best: keyof typeof catalogs = "en";
  let weight = 0;
  for (const item of header?.split(",") ?? []) {
    const [tag = "", q = "1"] = item.trim().split(/\s*;\s*q=/i);
    const quality = Number(q);
    if (!(quality > weight && quality <= 1)) continue;
    try {
      const locale = new Intl.Locale(tag);
      const code = locale.language === "zh" ? "zh-" + locale.maximize().script : locale.language;
      if (Object.hasOwn(catalogs, code)) {
        best = code as keyof typeof catalogs;
        weight = quality;
      }
    } catch (error) {
      if (!(error instanceof RangeError)) throw error;
    }
  }
  return best;
}

// This page runs before the signed-in app. Keep the secret out of requests until
// a human confirms, and out of the address bar and subsequent navigation.
export function confirmation(nonce: string, header: string | null = null): string {
  const language = browserLanguage(header);
  const text = catalogs[language];
  const scriptText = (value: string) => JSON.stringify(value).replaceAll("<", "\\u003c");
  return `<!doctype html>
<html lang="${language}">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <meta name="referrer" content="no-referrer">
  <link rel="stylesheet" href="/fonts/elanor/niphra-sans.css">
  <link rel="stylesheet" href="/tokens.css">
  <link rel="stylesheet" href="/_pi-roam/sign-in/link/link.css">
  <title>${text.title} · Pi Roam</title>
</head>
<body>
  <main>
    <h1>${text.title}</h1>
    <p role="status" id="message">${text.confirmNotice}</p>
    <button type="button" id="confirm" disabled>${text.signIn}</button>
    <noscript>${text.noScript}</noscript>
  </main>
  <script nonce="${nonce}">
    const token = location.hash.slice(1);
    history.replaceState(null, "", location.pathname);
    const button = document.getElementById("confirm");
    const message = document.getElementById("message");
    const storage = ${JSON.stringify(SIGN_IN_STORAGE)};
    const tab = ${JSON.stringify(PAGE_SIGN_IN_STORAGE)};
    const unavailable = ${scriptText(text.invalidLink)};
    function canSignIn() {
      if (localStorage.getItem(storage) || sessionStorage.getItem(tab)) {
        message.textContent = ${scriptText(text.signedIn)};
        return false;
      }
      return true;
    }
    try {
      if (!token || window.top !== window) message.textContent = unavailable;
      else if (canSignIn()) button.disabled = false;
    } catch {
      message.textContent = ${scriptText(text.storage)};
    }
    button.addEventListener("click", async () => {
      button.disabled = true;
      try {
        if (!canSignIn()) return;
        const response = await fetch(location.pathname, {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ token, confirm: true }), redirect: "error"
        });
        if (!response.ok) { message.textContent = unavailable; return; }
        const answer = await response.json();
        if (!canSignIn()) return;
        localStorage.setItem(storage, answer.token);
        location.replace("/");
      } catch {
        message.textContent = ${scriptText(text.failedSignIn)};
      }
    });
  </script>
</body>
</html>`;
}
