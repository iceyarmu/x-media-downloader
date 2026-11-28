# x-media-downloader

A Tampermonkey userscript that works through your X bookmarks from newest to oldest. Starting a run saves each post's media, likes the post, and removes its bookmark.

## Install and run

1. Enable Tampermonkey in your browser. Open the [userscript from the main branch](https://raw.githubusercontent.com/iceyarmu/x-media-downloader/main/src/x-media-downloader.user.js) and choose **Install**.
2. Sign in to X and open the Bookmarks tab on the [History page](https://x.com/i/history).
3. Click **开始下载流程** (Start downloads) in the lower-left corner. Keep the tab open as the script loads additional pages.
4. To stop, click **正在下载中** (Downloading). Start another run to continue.

## How bookmarks are processed

- Photos, videos, and media from quoted posts are saved as individual files. Each download finishes before the next starts.
- Text-only posts are liked, recorded in download history, and removed from bookmarks. Posts already in download history go directly to bookmark removal.
- If reading media or saving a file fails three times, the script keeps the bookmark and continues with the next post. The status panel shows the number skipped and the latest error.
- Starting a new run retries skipped posts. The script remembers successfully saved files from partially downloaded posts in Tampermonkey storage.

Tampermonkey checks the script on the main branch for version updates.
