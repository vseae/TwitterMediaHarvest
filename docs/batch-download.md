# Batch download and download tasks

## Select posts

- The Media Harvest icon on the right side of supported X pages opens a post checklist in the current page.
- Collect downloadable media posts as the user browses Home, search results, Bookmarks, profile post lists, and profile media grids. Include posts that scroll out of view. Deduplicate by post ID within the current page, and start a fresh list when the user switches pages. Collecting posts never triggers a download.
- Default to selecting posts whose latest download has pending, failed, or unverified files. Label and deselect posts only when a download history entry is backed by a fully completed task, and let the user select them manually. The [glossary](../GLOSSARY.md) defines what the history entry means.
- The preview shows how many selected posts can be downloaded from cached media and how many need lookup. **Download ready posts** only uses the cache. **Look up posts** explicitly requests the selected posts that need more data.

## Run and manage downloads

- The extension shows how many selected posts it has processed and enqueues each post's files as soon as they are ready. It also reports preparation failures. Once the batch has finished [preparing in the background](adr/0001-accept-download-batches-in-the-background.md), closing or refreshing the source tab or navigating to another page leaves it running.
- Open **History** in the extension settings to see active and completed single-post downloads and batches, even after the source page closes. Batch rows expand to show individual files, their states, and failures. The **Download records** tab supports filtering by numeric X account ID.
- Batch files transfer one at a time. Post lookups stop when X rate-limits them. Under **Active downloads**, use **Continue post lookup** after the displayed retry time. Ready files keep downloading while the remaining posts wait.
- Pausing a batch stops new submissions and pauses its active browser downloads. Resume submits pending files and continues existing downloads that the browser can resume. A failed file that cannot be resumed can be retried from the start. Other files keep running after an individual failure, and **Retry failed files** targets only failures.
- On browser restart, restore the queue and reconcile tasks already handed to the browser with their actual browser status. Unsubmitted work waits for a manual Resume. Keep completed tasks marked complete.
- Write a download record when the browser reports completion for every required media file in a post. A successful retry can complete the post. Aria2 Explorer handoffs appear as **Sent to Aria2** and use Aria2 Explorer for progress and controls. The handoff does not confirm completed media.

## Acceptance checks

1. On each supported page, scroll until earlier posts leave the screen. Open the checklist from the page's right-side icon. It still includes the earlier posts once each. Switching to another X page starts a new list. A post with a history entry is labeled and can be manually selected.
2. Confirm a batch, wait for queue confirmation, and close the source tab. Open **History** in the settings and verify that the remaining files continue under **Active downloads**. Once every file is complete, check that the batch moves to **Completed downloads**. Start a single-post download and verify it appears in the same history view.
3. With active and pending files, pause a batch and verify that no further files are submitted. Resume it. With one failed file and three completed files, retry failures and verify that only the failed file is retried.
4. Restart the browser while a batch still has unsubmitted files. Verify that its completed and pending tasks are visible, and that pending files are submitted only after the user selects Resume.
5. Select cached posts and posts that need lookup. Verify that downloading the ready posts sends no post lookup requests. Start lookup separately, simulate a 429 response, and verify that further lookups stop. After the cooldown, continue the lookup and verify that previously prepared files are added only once.
