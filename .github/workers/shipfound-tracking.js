// Shipfound AI crawler tracking for the Cloudflare Worker in front of GitHub Pages.
// Configure SHIPFOUND_SECRET and SHIPFOUND_SITE_KEY as Worker secrets/variables.
// Optional: SHIPFOUND_TRACKER_URL (defaults to https://t.shipfound.co).
// Never put the secret in this repository.

const SF_BOTS = /oai-searchbot|chatgpt-user|gptbot|perplexity-user|perplexitybot|claude-user|claude-searchbot|claudebot|google-inspectiontool|googlebot|bingbot|applebot|duckassistbot|meta-externalagent|bytespider|ccbot|amazonbot/i;

export default {
  async fetch(request, env, ctx) {
    const started = Date.now();
    const response = await fetch(request);
    const ua = request.headers.get("user-agent") || "";

    if (SF_BOTS.test(ua) && env.SHIPFOUND_SECRET && env.SHIPFOUND_SITE_KEY) {
      const tracker = (env.SHIPFOUND_TRACKER_URL || "https://t.shipfound.co").replace(/\/$/, "");
      ctx.waitUntil(
        fetch(tracker + "/t/crawler", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "x-shipfound-secret": env.SHIPFOUND_SECRET
          },
          body: JSON.stringify({
            k: env.SHIPFOUND_SITE_KEY,
            ua: ua.slice(0, 500),
            path: new URL(request.url).pathname,
            status: response.status,
            ms: Date.now() - started,
            ip: request.headers.get("cf-connecting-ip") || undefined
          })
        }).catch(() => {})
      );
    }

    return response;
  }
};
