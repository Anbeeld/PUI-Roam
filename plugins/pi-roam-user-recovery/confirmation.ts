import { PAGE_SIGN_IN_STORAGE, SIGN_IN_STORAGE } from "@earendil-works/pi-roam/v1";

// This page runs before the signed-in app. Keep the secret out of requests until
// a human confirms, and out of the address bar and subsequent navigation.
export function confirmation(nonce: string): string {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <meta name="referrer" content="no-referrer">
  <link rel="stylesheet" href="/fonts/elanor/niphra-sans.css">
  <link rel="stylesheet" href="/tokens.css">
  <link rel="stylesheet" href="/_pi-roam/sign-in/link/link.css">
  <title>Account recovery · Pi Roam</title>
</head>
<body>
  <main>
    <h1>Account recovery</h1>
    <p role="status" id="message">Only continue if you requested this link and received it directly from a Pi owner.</p>
    <button type="button" id="confirm" disabled>Sign in to Pi</button>
    <noscript>Enable JavaScript and reopen the original link.</noscript>
  </main>
  <script nonce="${nonce}">
    const token = location.hash.slice(1);
    history.replaceState(null, "", location.pathname);
    const button = document.getElementById("confirm");
    const message = document.getElementById("message");
    const storage = ${JSON.stringify(SIGN_IN_STORAGE)};
    const tab = ${JSON.stringify(PAGE_SIGN_IN_STORAGE)};
    const unavailable = "This link is invalid, expired or already used. Ask a Pi owner for a fresh link.";
    function canSignIn() {
      if (localStorage.getItem(storage) || sessionStorage.getItem(tab)) {
        message.textContent = "This browser already has a sign-in. Open the original link in a private window.";
        return false;
      }
      return true;
    }
    try {
      if (!token || window.top !== window) message.textContent = unavailable;
      else if (canSignIn()) button.disabled = false;
    } catch {
      message.textContent = "Enable browser storage and reopen the original link.";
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
        message.textContent = "Sign-in failed. Check your connection and browser storage, then request a new link.";
      }
    });
  </script>
</body>
</html>`;
}
