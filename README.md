# Pick2Watch

**Less browsing. More watching.**

We often get confused which movie or show to watch as we browse through numerous listings in netflix. Pick2Watch adds useful movie and show information (like IMDB rating) directly while you browse Netflix, helping you decide what to watch without repeatedly switching between Netflix and IMDb.

Pick2Watch is an experimental Chrome extension for an early friends/beta release. Requires Google Chrome on a computer. Pick2Watch doesn’t work in Chrome on Android or in the Netflix mobile app. It is not affiliated with, endorsed by, or sponsored by Netflix, IMDb, or OMDb. Works only on desktop

## What Pick2Watch does

- Shows an IMDb rating directly on supported Netflix title cards.
- Lets you hover over the IMDb badge for additional information.
- Shows genre, runtime, release year, and IMDb vote count when OMDb provides them.
- Detects new cards as Netflix loads them while you browse and scroll.
- Reuses information already fetched during the current page session to avoid unnecessary API requests.
- Displays `⭐ IMDb ?` instead of knowingly showing an uncertain match.

## Screenshot

### IMDb ratings on Netflix cards

![Pick2Watch showing IMDb ratings on Netflix cards](docs/screenshots/pick2watch-rating-badges.png)

### Additional details on hover

![Pick2Watch showing genre, runtime, year, and IMDb vote count](docs/screenshots/pick2watch-metadata-popover.png)

## What you need

- Google Chrome or another compatible Chromium browser.
- A Netflix account.
- Your own activated OMDb API key (required to fetch IMDB rating).

Pick2Watch does not include an API key. Each user configures their own key locally.

## Installation

These steps assume you have never installed an unpacked Chrome extension.

1. Download this repository using GitHub's **Code → Download ZIP**, then unzip it. Alternatively, clone the repository with Git.
2. Open Chrome and enter `chrome://extensions` in the address bar.
3. Turn on **Developer mode** using the switch in the top-right corner.
4. Click **Load unpacked**.
5. Select the Pick2Watch folder—the folder containing `manifest.json`.
6. Confirm that **Pick2Watch** appears and is enabled.
7. Click **Details**, then **Extension options** to open Pick2Watch settings.
8. Request your personal API key from [OMDb API Key](https://www.omdbapi.com/apikey.aspx), then open the activation link OMDb sends by email. The API key and the email's `VERIFYKEY` activation value are different. Helpful Tip: Ensure at least 2 letters in first and last name fields while requesting API key. Or else it might just fail even after corrections. At worst, write to the owner of the site whose email is listed at the bottom of the page. 
9. Paste the activated API key into Pick2Watch and click **Save API key**.
10. Open Netflix, or refresh any Netflix tab that was already open.

There is no build step, and there are no npm packages to install.

## Configure or replace the OMDb key

1. Open `chrome://extensions`.
2. Find **Pick2Watch** and click **Details**.
3. Click **Extension options**.
4. Enter the activated OMDb API key.
5. Click **Save API key**.
6. Refresh Netflix.

The key is stored in Chrome's extension-local storage. It is not written into this repository or any source file. Removing Pick2Watch from Chrome clears that extension-local storage.

## Using Pick2Watch

1. Sign in to Netflix and open a browse, movies, TV shows, or search-results page.
2. Pick2Watch adds a badge such as `⭐ IMDb 8.3` to detected title cards after OMDb responds.
3. Hover directly over the badge to see genre, runtime, year, and IMDb vote count.
4. If Pick2Watch cannot safely validate a result, the badge displays `⭐ IMDb ?`.

## Current limitations

- Pick2Watch currently supports Netflix only (on Google chrome in a desktop).
- Movie and show matching depends on metadata exposed by Netflix and returned by OMDb.
- Some titles may fail to match.
- Similarly named titles, remakes, and regional title variations can be ambiguous.
- Very new titles may have an IMDb rating that has not yet appeared in OMDb data.
- Netflix changes its interface periodically, which may temporarily break card or title detection.
- Ratings and metadata depend on OMDb availability, accuracy, and usage limits.
- Cached title and rating data is kept only in memory for the current Netflix page session.
- This is an experimental early release, not a Chrome Web Store package.

## Privacy

Pick2Watch reads visible Netflix card information needed to identify a movie or show. For cards with a usable title, it sends the title—and an available year or movie/series type hint—to the OMDb API to request metadata. The user's OMDb API key is included in that request as required by OMDb.

The Netflix numeric content ID, title cache, OMDb response cache, ratings, and popover metadata are held in memory for the current page session. The OMDb key is stored separately in `chrome.storage.local` so it persists for that local Chrome installation.

The current code does not intentionally read or send Netflix passwords, cookies, authentication tokens, payment details, or profile details. Users should review OMDb's own terms and privacy practices because lookup data is sent to that third-party service.

## Feedback and bugs

If something does not work, open an Issue using this repository's **Issues** tab. Helpful details include:

- The Netflix title.
- What you expected Pick2Watch to display.
- What Pick2Watch actually displayed.
- Whether the badge was missing, showed `?`, or showed an incorrect rating.
- Your browser name and version, when relevant.
- A cropped screenshot or a complete `[Pick2Watch] OMDb matched`, `uncertain`, or `error` console line, if useful.

Never post an OMDb API key, activation link, Netflix cookie, authentication data, email address, profile information, or an uncropped screenshot containing personal Netflix information.

## Reload after changing the code

1. Save the changed files.
2. Open `chrome://extensions`.
3. Click the circular **Reload** button on Pick2Watch.
4. Refresh the Netflix tab.

## Permissions

- `https://www.netflix.com/*`: runs card detection and displays Pick2Watch UI on Netflix.
- `https://www.omdbapi.com/*`: lets the extension service worker request title metadata from OMDb.
- `storage`: stores the user's OMDb key in Chrome's extension-local storage.

## Project files

- `manifest.json`: Chrome Manifest V3 configuration and permissions.
- `content.js`: Netflix card detection, matching, caching, badge, and popover behavior.
- `background.js`: constrained OMDb requests using the locally configured key.
- `options.html` and `options.js`: local API-key settings page.
- `styles.css`: badge and popover styling.

## License

Pick2Watch is available under the [MIT License](LICENSE).
