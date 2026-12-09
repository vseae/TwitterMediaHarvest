# Accept download batches in the extension background

Users can close the source X tab after the extension confirms that a batch has entered the queue. The existing single-post flow may request data from that tab, so the extension resolves and stores the selected download targets in its own queue before confirming acceptance. This lets the background worker submit the remaining files and lets the download manager show the same batch from another tab.

Completed and pending tasks stay visible after the browser restarts. Restored pending tasks wait for the user to select Resume, so opening the browser by itself never submits the rest of a batch.
