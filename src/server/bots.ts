const BOT =
  /bot|crawl|spider|slurp|bingpreview|facebookexternalhit|embedly|quora link preview|outbrain|pinterest|vkshare|whatsapp|telegram|discord|linkedin|twitter|prerender/i;

/**
 * Whether a `User-Agent` looks like a crawler or link previewer. They read the HTML without running scripts, so they
 * get the complete page (title and meta tags included) instead of a streamed one.
 */
export function isBot(userAgent: string | null | undefined): boolean {
  return !!userAgent && BOT.test(userAgent);
}
