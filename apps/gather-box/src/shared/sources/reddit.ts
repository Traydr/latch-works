import type { GatherSourcePolicy } from "../source-policies";

/** A link to one comment downloads the post above it, which has an address of its own. */
export const REDDIT_POLICY: GatherSourcePolicy = {
  downloadedPageUrl: (tabUrl) => tabUrl.replace(/(\/comments\/[^/?#]+\/[^/?#]+)\/.*$/, "$1"),
};
