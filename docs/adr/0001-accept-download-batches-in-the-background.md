# Accept download batches in the extension background

Users can close the source X tab after the extension confirms that it has finished preparing the batch. Resolving a post may require data from the source tab, so the extension resolves posts one at a time, saves ready files to its own queue, and makes them eligible for download immediately. A slow post can delay final confirmation while previously prepared files continue downloading.

Completed and pending tasks stay visible after the browser restarts. Restored pending tasks wait for the user to select Resume, so opening the browser by itself never submits the rest of a batch.
