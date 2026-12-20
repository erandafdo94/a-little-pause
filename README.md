# A Little Pause

A local Chrome extension for spending less time on distracting sites. It works in four steps:

1. **Pause.** Opening a listed site shows a short countdown first.
2. **Visit.** Click **Continue** to get a few minutes on the site (5 by default). A timer shows in the corner of the page, on the extension's toolbar icon and in the popup.
3. **Close.** When the timer runs out, the site's tabs close.
4. **Daily budget.** Once your total time on these sites for the day runs out, they are blocked until midnight.

**The popup** has three tabs: **Today** (this tab's visit countdown, your daily budget and today's counts), **Stats** (the last 7 days and a breakdown by site) and **Settings** (your limits, your sites and the theme). Limits save as you change them. The extension is dark by default; choose **Light** or **System** under **Appearance**.

**Your numbers:** the popup shows today's time, budget left, visits and how often you turned back. **All your numbers →** opens a stats page with the last 14 days, a breakdown by site, and totals since you started.

 No build step, dependencies, account, analytics, or remote services.

## Install in Chrome

1. Open `chrome://extensions`.
2. Turn on **Developer mode** in the top right.
3. Click **Load unpacked** and select this project folder (the one containing `manifest.json`).
4. Pin **A Little Pause** from Chrome’s extensions menu.
5. Open a website, click the extension, and select **+ Add this site**. That tab pauses straight away.

You can also type domains directly into the popup. Each setting has its own **Save** button: **Your pause** (1–300 seconds, default 5), **Each visit** (1–240 minutes, default 5) and **Daily budget** (0–1440 minutes, 0 = off, the default). The checkbox turns everything on or off.

## How it behaves

- Adding `x.com` includes `x.com/home`, `www.x.com`, and `anything.x.com`. It does not match `notx.com` or `x.com.example.org`.
- Pasting a URL saves its hostname, ignoring the path. A leading `www.` is removed. If you add a specific subdomain such as `news.example.com`, only that subdomain and its children are included. Separately named domains (such as `twitter.com` and `x.com`) must be added separately.
- On a matching top-level HTTP/HTTPS GET navigation, Chrome redirects to the extension’s pause page. The destination is not loaded underneath an overlay.
- When the countdown ends, **Continue** becomes available. The site opens only when you click it. **Go back** returns to the previous page; if there is no previous page, it opens a new-tab page. You can go back during the countdown too.
- Clicking **Continue** starts a visit to that site and its subdomains. During the visit the site opens in any tab without another pause, and a timer in the bottom-right corner of the page shows the time left in this visit and in today's budget. It turns amber in the last minute. Drag it by its grip (or focus the grip and use the arrow keys) to move it, and press **–** to shrink it to a small chip showing just the time; click the chip to open it again. Its spot and size are remembered across sites. Refreshing a pause page keeps its countdown.
- When the visit ends, every tab on that site closes. If it is the only tab in its window, it switches to a new-tab page instead, so Chrome does not quit. **I'm done** on the timer ends the visit early, and so does **End** under **End visits now** in the popup. Chrome alarms can fire up to 30 seconds late, so a tab may close a few seconds after the timer reaches 0:00.
- The toolbar icon shows the minutes left in the visit (`4m`, then `<1m` in amber) on tabs that are on a visited site. It updates every 30 seconds; the timer on the page is exact to the second.
- **Stats** are kept per day for 90 days, on this device only. Time on sites is counted the same way as the daily budget, and is tracked even with no budget set. A pause counts once, even if you refresh it. **Turned back** counts **Go back** on a pause page. **Closed by the timer** and **Ended early** count how visits ended.
- **Daily budget** is one total for all listed sites. Time counts only while the active tab of the focused Chrome window is on a listed site and you have used the computer in the last 10 minutes. Background tabs, other apps, idle time, a locked screen and time with Chrome closed do not count. The popup shows how much you have used today. When the budget runs out, every listed site is blocked until local midnight: running visits end, tabs on those sites switch to a "done for today" page, and **Continue** is gone. While blocked, settings can only get stricter. You cannot turn the extension off, remove a site, raise the budget or turn it off until the next day.
- Changing a setting keeps running visits in sync. A new visit length applies to visits already running, counted from when they started. Removing a site or turning everything off ends its visits. Adding a site pauses tabs that already have it open. Browser restarts start fresh.
- Browser-internal pages, embedded frames, background requests, and form POST submissions are not paused. Some page loads never reach Chrome’s network rules, such as pages a website’s service worker serves itself (x.com does this) or pages restored from the back/forward cache. For those, the extension swaps the page for the pause page as soon as it starts loading, so the site may flash briefly. Same-document navigation within an already-open site does not start another pause.

## Permissions and privacy

Chrome’s declarative network rules perform the redirect. HTTP and HTTPS host access lets those rules work for whichever domains you choose. `activeTab` lets the popup offer the current site. `alarms` ends visits and runs the daily-budget timers. `idle` stops the daily-budget clock when you step away. `webNavigation` clears countdowns when you leave a pause page and spots page loads the redirect missed. `scripting` swaps those pages for the pause page without leaving the site in your back history, and adds the visit timer to listed sites. The timer only displays the time; it does not read the page. `storage` keeps your chosen sites and duration on this device, plus today's daily-budget usage and your daily stats and temporary countdown state for the current browser session. Apart from the timer, the extension does not touch page contents. It does not read them or send information anywhere. Chrome will show a broad website-access permission because sites are configurable.

## Development

Plain JavaScript modules, HTML, and CSS; Manifest V3. Edit files, click **Reload** on the extension’s card in `chrome://extensions`, and reopen the popup. No package installation is required.

Run logic and service-worker integration tests with Node.js 20+:

```sh
npm test
```

The tests cover domain boundaries, URL preservation, settings validation, redirect rules, the pause countdown, refresh persistence, visits across tabs, closing tabs when a visit ends, the daily budget and midnight reset, and keeping visits in sync when settings change. The on-page timer (`timer.js`) is not covered by tests. They mock Chrome APIs; loading the unpacked extension in Chrome is the final browser integration check.

Chrome API reference: https://developer.chrome.com/docs/extensions/reference/api/declarativeNetRequest
