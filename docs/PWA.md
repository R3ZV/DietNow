# Testing DietNow as a PWA on a phone

Run DietNow locally, add it to your phone's home screen, and check its standalone
and offline behavior. Use `make frontend` for installation testing and
`make frontend-dev` for live UI development.

## Start the local app

Complete the [initial project setup](../README.md#makefile-shortcuts-linuxmacos-or-wsl)
first. Local HTTPS also requires OpenSSL. Connect the computer and phone to the
same Wi-Fi network.

1. In one terminal at the repository root, start the database and API:

   ```bash
   make backend
   ```

2. In a second terminal at the repository root, start the PWA:

   ```bash
   make frontend
   ```

   This installs frontend dependencies when needed, generates local HTTPS
   certificates, builds the frontend and serves it on port **4173**. Keep both
   terminals running. See [Makefile:57–74](../Makefile#L57-L74).

3. Use the **preview Phone URL** printed by certificate setup:
   `https://<computer-LAN-IP>:4173`. Replace the placeholder with the computer's
   Wi-Fi address. If several addresses appear, use the Wi-Fi address rather than
   a Docker or VPN address. On the computer itself, use `https://localhost:4173`.
   On the phone, `localhost` refers to the phone, so use the computer's LAN IP.
   See [setup-https.mjs:63–70](../frontend/scripts/setup-https.mjs#L63-L70).

4. Before installing, complete certificate trust below and confirm that the page
   opens without a certificate warning. Use an ordinary browser tab rather than
   private/incognito browsing.

If testing an already deployed HTTPS build, open its URL and go straight to
installation. The local certificate steps apply to your development computer.

## Trust the local certificate

Transfer **only** `frontend/.certs/dietnow-local-ca.crt` from the computer to the
phone, using USB or another file-transfer method. Each developer's computer
generates its own CA. Never transfer either `*-key.pem` file. The generated files
are git-ignored; see [frontend/.gitignore:6](../frontend/.gitignore#L6) and
[setup-https.mjs:60–65](../frontend/scripts/setup-https.mjs#L60-L65).

### Android certificate trust

1. Open Android **Settings** and search for **Install a certificate** or
   **CA certificate**. On many phones this is under **Security & privacy →
   More security settings → Encryption & credentials**.
2. Choose **CA certificate**, select `dietnow-local-ca.crt` and confirm using
   the device PIN if requested. Choose the CA option, rather than a Wi-Fi or
   client certificate option. Menu names vary by manufacturer.
3. Restart the browser and reopen the preview URL.

Reference: [Google's certificate settings guide](https://support.google.com/pixelphone/answer/2844832).

If Firefox still rejects the certificate while Chrome accepts it, check Firefox's
support for user-installed CAs and update Firefox before retrying. Trust behavior
varies by Firefox version; do not treat **Accept the risk** as successful CA
installation. See [Mozilla's CA configuration guide](https://support.mozilla.org/en-US/kb/setting-certificate-authorities-firefox).

### iPhone certificate trust

1. Open the transferred certificate on the iPhone and allow the profile download
   if prompted.
2. In **Settings**, open **Profile Downloaded**, or **General → VPN & Device
   Management**, select the DietNow certificate profile and install it.
3. Open **Settings → General → About → Certificate Trust Settings**.
4. Enable full trust for **DietNow Local Development CA**, then reopen the URL.

Installing the profile alone does not enable full SSL trust. See
[Apple's profile installation steps](https://support.apple.com/en-gb/102400) and
[certificate trust instructions](https://support.apple.com/en-us/102390).

Trust the CA on the computer too if its browser reports a certificate warning.
The setup script does not change system trust settings. Remove the development
CA from test devices when you no longer need it.

## Install on Android

### Firefox

1. Open the HTTPS preview URL in Firefox and let the page finish loading.
2. Tap **⋮ → Install** if available. If your version shows **Add to Home
   screen**, use that option instead.
3. Confirm **Add**, **Add automatically**, or drag the icon onto the home screen.
4. Launch DietNow from the new icon and check for a window without the regular
   browser address bar. An icon alone does not prove that standalone launch is
   working; see troubleshooting if it opens a regular tab.

The menu label can differ; verify the launch behavior after adding the icon. See
[Mozilla's Android web app instructions](https://support.mozilla.org/en-US/kb/use-web-apps-firefox-android).

### Chrome

1. Open the HTTPS preview URL in Chrome and wait for it to load.
2. Tap **⋮ → Install and create shortcut → Install**. Depending on the version,
   the entry may instead say **Install app** or **Add to Home screen → Install**.
3. Confirm the installation, then launch DietNow from its home-screen icon.
4. Check that it opens without Chrome's regular address bar.

Reference: [Google's Android web app instructions](https://support.google.com/chrome/answer/9658361?co=GENIE.Platform%3DAndroid&hl=en).

### Safari

Safari is not available on Android. Use Firefox or Chrome for Android testing;
[Safari](https://www.apple.com/safari/) testing requires an Apple device.

## Install on iPhone

### Safari

1. Open the HTTPS preview URL in Safari.
2. Tap **Share**. In some layouts, first open the **Page Menu** or **More** menu.
3. Select **Add to Home Screen**. If hidden, scroll down to **Edit Actions** and
   add that action.
4. Leave **Open as Web App** enabled if the switch is offered.
5. Confirm the name **DietNow**, tap **Add**, then launch it from the home screen.

Reference: [Apple's Safari web app instructions](https://support.apple.com/en-az/guide/iphone/iphea86e5236/26/ios/26).

### Chrome

1. Open the HTTPS preview URL in Chrome.
2. Tap **Share** beside the address bar, then **Add to Home Screen**.
3. Confirm the name **DietNow** and tap **Add**. If **Open as Web App** is
   offered, leave it enabled.
4. Open the new home-screen icon and check that it launches without the regular
   browser address bar. If the action is unavailable or it opens a regular tab,
   open the same URL in Safari and follow the Safari steps above.

Reference: [Google's iPhone web app instructions](https://support.google.com/chrome/answer/9658361?co=GENIE.Platform%3DiOS&hl=en).

### Firefox

1. Open the HTTPS preview URL in Firefox.
2. Tap the **Share** icon in the address bar.
3. Choose **Add to Home Screen**, confirm the name **DietNow**, then tap **Add**.
4. Enable **Open as Web App** if the system offers it. Launch the home-screen
   icon and check for a standalone window. If the action is missing or the icon
   opens a regular tab, use the same URL in Safari and follow its steps above.

Mozilla describes this action as creating a shortcut, so verify how the icon
launches on your iOS/browser version. See
[Mozilla's iPhone home-screen instructions](https://support.mozilla.org/en-US/kb/add-website-shortcut-your-home-screen-ios).

## Verify the installed app

1. Launch the home-screen icon. Expect a standalone window without the browser's
   normal address bar. The manifest requests standalone mode and opens `/tracker`;
   sign in if prompted. See [manifest.webmanifest:7–9](../frontend/public/manifest.webmanifest#L7-L9).
2. With the backend running, sign in and check that your tracker loads.
3. Let the online page finish loading, then reload once so the installed service
   worker can control navigation. Disconnect the phone from both Wi-Fi and mobile
   data, then reload or reopen the app. Expect the **You're offline** reconnect
   page. Reconnect and tap **Try again**.
4. Expect tracking and saving to require connectivity. The worker caches only
   the public offline page; it does not cache account pages, API responses or
   queue offline edits. See [sw.js:7–39](../frontend/public/sw.js#L7-L39).

## Update and troubleshoot

| Symptom or task | What to check |
|---|---|
| Connection refused or page unavailable | Keep both Make commands running and the computer awake. On the phone use the computer's LAN IP, not `localhost`. |
| URL fails immediately | Type the full **`https://`** URL and port **4173**. HTTP is not the preview protocol. |
| Certificate warning | Install and trust the correct computer's CA. Reopen the browser. Confirm you used an IP printed by setup; bypassing the warning is not the certificate-trust step. |
| Phone cannot reach the computer | Check shared Wi-Fi, guest-network isolation, VPN and firewall access to port 4173. WSL2 may require Windows port forwarding. |
| Install option missing | Use a normal tab, let the page finish loading and reload. Confirm trusted HTTPS and port 4173. On Firefox Android try Add to Home screen and verify the resulting launch. |
| Icon opens a regular browser tab | It may be a shortcut. Verify trusted HTTPS, remove the old icon and add it again from the preview URL. On iPhone try Safari with Open as Web App enabled. |
| Need live updates while editing | Use `make frontend-dev` and the printed HTTPS URL on **5173**. Production service-worker registration is disabled in this mode; use `make frontend` for offline testing. See [main.tsx:7–14](../frontend/src/main.tsx#L7-L14). |
| Preview shows old code | Stop `make frontend`, rerun it to rebuild, then close and reopen/reload the app. Preview serves the last build. |
| Computer's IP changed | Rerun `make frontend` to regenerate the server certificate. Use the newly printed URL and recreate the home-screen icon if its saved address changed. The CA is reused. |
| Offline page remains old after editing it | Bump the offline cache version in `frontend/public/sw.js`, rebuild and load online before retesting. See [sw.js:2–4](../frontend/public/sw.js#L2-L4). |

For a reproducible report, record the phone model, OS/browser version, tested
URL, menu label, whether the icon launches standalone, and the offline result.
Installation labels and behavior vary across browser and OS versions.
