# A Little Pause

A local Chrome extension that gives you a breathing space before opening distracting sites. No build step, dependencies, account, analytics, or remote services.

## Install in Chrome

1. Open `chrome://extensions`.
2. Turn on **Developer mode** in the top right.
3. Click **Load unpacked** and select this project folder (the one containing `manifest.json`).
4. Pin **A Little Pause** from Chrome’s extensions menu.
5. Open a website, click the extension, and select **+ Add this site**. The pause starts on your next visit, or after reloading that page.

You can also type domains directly into the popup. Change **Your pause** and click **Save** to set a whole number from 1 to 300 seconds. The default is 5. The checkbox turns all pauses on or off.

## How it behaves

- Adding `x.com` includes `x.com/home`, `www.x.com`, and `anything.x.com`. It does not match `notx.com` or `x.com.example.org`.
- Pasting a URL saves its hostname, ignoring the path. A leading `www.` is removed. If you add a specific subdomain such as `news.example.com`, only that subdomain and its children are included. Separately named domains (such as `twitter.com` and `x.com`) must be added separately.
- On a matching top-level HTTP/HTTPS GET navigation, Chrome redirects to the extension’s pause page. The destination is not loaded underneath an overlay.
- When the countdown ends, **Continue** becomes available. The site opens only when you click it. **Go back** returns to the previous page; if there is no previous page, it opens a new-tab page. You can go back during the countdown too.
- Clicking **Continue** approves the site and its subdomains across all tabs for 10 minutes. Opening links during that window does not restart the timer. Refreshing a pause page preserves its deadline. To end the window early, click **Reset** under **Pause again now** in the popup.
- Settings changes clear existing visit permissions. Browser restarts also start fresh.
- Browser-internal pages, embedded frames, background requests, and form POST submissions are not paused. Some page loads never reach Chrome’s network rules, such as pages a website’s service worker serves itself (x.com does this) or pages restored from the back/forward cache. For those, the extension swaps the page for the pause page as soon as it starts loading, so the site may flash briefly. Same-document navigation within an already-open site does not start another pause.

## Permissions and privacy

Chrome’s declarative network rules perform the redirect. HTTP and HTTPS host access lets those rules work for whichever domains you choose. `activeTab` lets the popup offer the current site. `alarms` expires site approvals. `webNavigation` clears countdowns when you leave a pause page and spots page loads the redirect missed. `scripting` swaps those pages for the pause page without leaving the site in your back history. `storage` keeps your chosen sites and duration on this device, plus temporary countdown state for the current browser session. The extension does not read page contents or send information anywhere. Chrome will show a broad website-access permission because sites are configurable.

## Development

Plain JavaScript modules, HTML, and CSS; Manifest V3. Edit files, click **Reload** on the extension’s card in `chrome://extensions`, and reopen the popup. No package installation is required.

Run logic and service-worker integration tests with Node.js 20+:

```sh
npm test
```

The tests cover domain boundaries, URL preservation, settings validation, redirect rules, timer enforcement, refresh persistence, cross-tab approvals, and expiration. They mock Chrome APIs; loading the unpacked extension in Chrome is the final browser integration check.

Chrome API reference: https://developer.chrome.com/docs/extensions/reference/api/declarativeNetRequest
