# Batch download and download tasks

## Select posts

- The Media Harvest toolbar menu includes **Download browsed posts** and **Download tasks**. The first opens a preview for the current X page. The second is available even after that page closes.
- Collect downloadable media posts as the user browses Home, search results, Bookmarks, profile post lists, and profile media grids. Include posts that scroll out of view. Deduplicate by post ID within the current page, and start a fresh list when the user switches pages. Collecting posts never triggers a download.
- Select posts without a download history entry by default. Label and deselect posts with an entry, and let the user select them manually. The [glossary](../GLOSSARY.md) defines what the history entry means.
- The preview shows the selected post count. Confirming the selection requests all downloadable media for those posts under the existing filename and media selection settings.

## Run and manage downloads

- The extension prepares the selected files and reports any preparation failures. Once the prepared batch is [accepted in the background](adr/0001-accept-download-batches-in-the-background.md), closing or refreshing the source tab or navigating to another page leaves it running.
- The task manager lists new single-post downloads and batches started by Media Harvest. Batch rows expand to show individual files, their states, and failures. Show the completed file count for a batch and the byte percentage for active files when the downloader reports the total size.
- Pausing a batch stops new submissions and pauses its active browser downloads. Resume submits pending files and continues existing downloads that the browser can resume. A failed file that cannot be resumed can be retried from the start. Other files keep running after an individual failure, and **Retry failed files** targets only failures.
- On browser restart, restore the queue and reconcile tasks already handed to the browser with their actual browser status. Unsubmitted work waits for a manual Resume. Keep completed tasks marked complete.
- First-release batches use the browser downloader for progress and controls. Existing single-post Aria2 Explorer handoffs are visible as **Sent to Aria2**. Aria2 Explorer handles their transfer progress and controls.

## Acceptance checks

1. On each supported page, scroll until earlier posts leave the screen. The preview still includes them once each. Switching to another X page starts a new list. A post with a history entry is labeled and can be manually selected.
2. Confirm a batch, wait for queue confirmation, and close the source tab. Open **Download tasks** from the toolbar and verify that the remaining files continue. Start a single-post download and verify it appears in the same task manager.
3. With active and pending files, pause a batch and verify that no further files are submitted. Resume it. With one failed file and three completed files, retry failures and verify that only the failed file is retried.
4. Restart the browser while a batch still has unsubmitted files. Verify that its completed and pending tasks are visible, and that pending files are submitted only after the user selects Resume.
