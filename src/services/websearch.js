const axios = require("axios");
const logger = require("../logger");

/**
 * Cari informasi dari web menggunakan DuckDuckGo Instant Answer API
 * (Gratis, tidak perlu API Key)
 */
async function searchWeb(query) {
  try {
    logger.info(`Web search: "${query}"`);

    // Coba DuckDuckGo Instant Answer API
    const response = await axios.get("https://api.duckduckgo.com/", {
      params: {
        q: query,
        format: "json",
        no_html: 1,
        skip_disambig: 1,
      },
      timeout: 10000,
    });

    const data = response.data;
    let results = [];

    // Ambil Abstract jika ada
    if (data.AbstractText) {
      results.push({
        title: data.Headline || data.AbstractSource || "Ringkasan",
        snippet: data.AbstractText,
        source: data.AbstractSource || "DuckDuckGo",
      });
    }

    // Ambil dari RelatedTopics
    if (data.RelatedTopics && data.RelatedTopics.length > 0) {
      for (const topic of data.RelatedTopics.slice(0, 5)) {
        if (topic.Text) {
          results.push({
            title: topic.FirstURL
              ? topic.FirstURL.replace(/^https?:\/\//, "").split("/")[0]
              : "Hasil terkait",
            snippet: topic.Text,
            url: topic.FirstURL || "",
          });
        }
        // Handle sub-topics (topics can have Topics array)
        if (topic.Topics && topic.Topics.length > 0) {
          for (const sub of topic.Topics.slice(0, 3)) {
            if (sub.Text) {
              results.push({
                title: sub.FirstURL
                  ? sub.FirstURL.replace(/^https?:\/\//, "").split("/")[0]
                  : "Hasil terkait",
                snippet: sub.Text,
                url: sub.FirstURL || "",
              });
            }
          }
        }
      }
    }

    // Fallback: jika hasil terlalu sedikit, gunakan API DuckDuckGo HTML
    if (results.length < 3) {
      try {
        const htmlResponse = await axios.get(
          "https://lite.duckduckgo.com/lite/",
          {
            params: { q: query },
            timeout: 8000,
          }
        );

        // Parse HTML sederhana untuk hasil
        const html = htmlResponse.data;
        const linkRegex =
          /<a[^>]*href="([^"]*)"[^>]*class="result-link"[^>]*>([\s\S]*?)<\/a>/g;
        const snippetRegex =
          /<td[^>]*class="result-snippet"[^>]*>([\s\S]*?)<\/td>/g;

        const links = [];
        let match;
        while ((match = linkRegex.exec(html)) !== null && links.length < 5) {
          links.push({
            url: match[1],
            title: match[2].replace(/<[^>]*>/g, "").trim(),
          });
        }

        const snippets = [];
        while (
          (match = snippetRegex.exec(html)) !== null &&
          snippets.length < 5
        ) {
          snippets.push(match[1].replace(/<[^>]*>/g, "").trim());
        }

        for (let i = 0; i < Math.min(links.length, 5); i++) {
          if (!results.find((r) => r.snippet === snippets[i])) {
            results.push({
              title: links[i]?.title || "Hasil pencarian",
              snippet: snippets[i] || "Lihat link untuk detail",
              url: links[i]?.url || "",
            });
          }
        }
      } catch (htmlErr) {
        // HTML fallback juga gagal, pakai apa yang ada
        logger.warn("Web search HTML fallback failed: " + htmlErr.message);
      }
    }

    // Batasi maksimal 8 hasil
    results = results.slice(0, 8);

    return {
      query,
      results,
      total: results.length,
    };
  } catch (err) {
    logger.error("Web search error: " + err.message);
    return {
      query,
      results: [],
      total: 0,
      error: err.message,
    };
  }
}

module.exports = { searchWeb };
