const { json, rateLimit, cleanText } = require("./_http");

function decodeEntities(str) {
  return String(str || "")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&quot;/gi, '"')
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&#(\d+);/g, (_, n) => {
      const code = Number(n);
      return Number.isFinite(code) ? String.fromCodePoint(code) : "";
    });
}

function cleanSearchText(value, maxLen) {
  let text = String(value ?? "");
  text = text.replace(/<[^>]*>/g, " ");
  text = decodeEntities(text);
  text = text.replace(/\s+/g, " ").trim();
  if (maxLen && text.length > maxLen) text = text.slice(0, maxLen).trimEnd() + "…";
  return text;
}

function normalizeKey(title, author) {
  return `${cleanSearchText(title).toLowerCase()}::${cleanSearchText(author).toLowerCase()}`;
}

function pickGenre(categories, subjects) {
  const generic = new Set([
    "fiction", "juvenile fiction", "nonfiction", "non-fiction", "general",
    "history", "electronic books", "large type books", "literary criticism",
    "biography & autobiography", "biography", "audio books"
  ]);
  const candidates = [];
  const push = (val) => {
    if (!val) return;
    String(val).split(/[\/,>]/).forEach((part) => {
      const t = cleanSearchText(part);
      if (t) candidates.push(t);
    });
  };
  if (Array.isArray(categories)) categories.forEach(push);
  else push(categories);
  if (Array.isArray(subjects)) subjects.forEach(push);

  const specific = candidates.find((c) => !generic.has(c.toLowerCase()));
  return specific || candidates[0] || "";
}

function normalizeGoogle(item) {
  const v = item && item.volumeInfo ? item.volumeInfo : {};
  const title = cleanSearchText(v.title);
  if (!title) return null;
  const authors = Array.isArray(v.authors) ? v.authors.map((a) => cleanSearchText(a)).filter(Boolean) : [];
  const author = authors.join(", ");
  const links = v.imageLinks || {};
  let coverUrl = links.thumbnail || links.smallThumbnail || "";
  coverUrl = String(coverUrl).replace(/^http:/i, "https:");
  const isbnObj = Array.isArray(v.industryIdentifiers)
    ? (v.industryIdentifiers.find((i) => i.type === "ISBN_13") || v.industryIdentifiers[0])
    : null;
  const publishedDate = cleanSearchText(v.publishedDate);
  const year = (publishedDate.match(/\d{4}/) || [publishedDate])[0] || "";
  return {
    key: `google:${item.id || normalizeKey(title, author)}`,
    title,
    author,
    description: cleanSearchText(v.description, 1600),
    pages: Number.isFinite(Number(v.pageCount)) && Number(v.pageCount) > 0 ? Math.round(Number(v.pageCount)) : 0,
    genre: pickGenre(v.categories, []),
    coverUrl,
    publishedDate: year,
    isbn: isbnObj ? cleanSearchText(isbnObj.identifier) : "",
  };
}

function normalizeOpenLibrary(doc) {
  const title = cleanSearchText(doc && doc.title);
  if (!title) return null;
  const authors = Array.isArray(doc.author_name) ? doc.author_name.map((a) => cleanSearchText(a)).filter(Boolean) : [];
  const author = authors.join(", ");
  const coverUrl = doc.cover_i ? `https://covers.openlibrary.org/b/id/${doc.cover_i}-L.jpg` : "";
  const firstSentence = Array.isArray(doc.first_sentence) ? doc.first_sentence[0] : doc.first_sentence;
  const description = cleanSearchText(firstSentence, 1600);
  const isbn = Array.isArray(doc.isbn) ? cleanSearchText(doc.isbn.find((x) => String(x).length === 13) || doc.isbn[0]) : "";
  const year = doc.first_publish_year ? String(doc.first_publish_year) : "";
  return {
    key: `openlibrary:${cleanSearchText(doc.key) || normalizeKey(title, author)}`,
    title,
    author,
    description,
    pages: Number.isFinite(Number(doc.number_of_pages_median)) && Number(doc.number_of_pages_median) > 0
      ? Math.round(Number(doc.number_of_pages_median)) : 0,
    genre: pickGenre([], doc.subject),
    coverUrl,
    publishedDate: year,
    isbn,
  };
}

function dedupe(results) {
  const seen = new Set();
  const out = [];
  for (const r of results) {
    if (!r || !r.title) continue;
    const k = normalizeKey(r.title, r.author);
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(r);
  }
  return out;
}

async function fetchJson(url, timeoutMs, headers = {}) {
  const res = await fetch(url, {
    headers,
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) {
    const err = new Error(`HTTP ${res.status}`);
    err.status = res.status;
    throw err;
  }
  return res.json();
}

async function searchGoogle(q, offset = 0) {
  const params = new URLSearchParams({
    q,
    maxResults: "10",
    startIndex: String(offset),
    printType: "books",
  });
  if (process.env.GOOGLE_BOOKS_API_KEY) params.set("key", process.env.GOOGLE_BOOKS_API_KEY);
  const url = `https://www.googleapis.com/books/v1/volumes?${params.toString()}`;
  const data = await fetchJson(url, 7000);
  const items = Array.isArray(data.items) ? data.items : [];
  return dedupe(items.map(normalizeGoogle).filter(Boolean)).slice(0, 10);
}

async function searchOpenLibrary(q, offset = 0) {
  const page = Math.floor(offset / 10) + 1;
  const params = new URLSearchParams({
    q,
    limit: "10",
    page: String(page),
    fields: "key,title,author_name,first_publish_year,number_of_pages_median,cover_i,subject,first_sentence,isbn",
  });
  const url = `https://openlibrary.org/search.json?${params.toString()}`;
  const data = await fetchJson(url, 7000, {
    "User-Agent": "BookDex/1.0 (https://bookdex-vercel.vercel.app)",
    "Accept": "application/json",
  });
  const docs = Array.isArray(data.docs) ? data.docs : [];
  return dedupe(docs.map(normalizeOpenLibrary).filter(Boolean)).slice(0, 10);
}

async function handler(req, res) {
  const cache = "public, s-maxage=86400, stale-while-revalidate=604800";

  if (req.method !== "GET") {
    res.setHeader("Allow", "GET");
    return json(res, 405, { error: "Method not allowed" }, { "Cache-Control": "no-store" });
  }

  const rl = rateLimit(req, { key: "search", limit: 40, windowMs: 60 * 1000 });
  if (!rl.ok) {
    return json(res, 429, { error: "Too many search requests. Please wait a moment and try again." }, { "Cache-Control": "no-store" });
  }

  const raw = req.query && typeof req.query.q === "string" ? req.query.q : "";
  const q = cleanText(raw, 120);
  const offsetRaw = req.query && (typeof req.query.offset === "string" || typeof req.query.offset === "number") ? Number(req.query.offset) : 0;
  const offset = Number.isFinite(offsetRaw) && offsetRaw > 0 ? Math.min(200, Math.floor(offsetRaw / 10) * 10) : 0;

  if (!q || q.length < 2) {
    return json(res, 400, { error: "Search query must be between 2 and 120 characters." }, { "Cache-Control": "no-store" });
  }

  // guardrail: reject queries that are mostly punctuation/noise
  const lettersOrDigits = (q.match(/[a-z0-9]/gi) || []).length;
  if (lettersOrDigits < 2) {
    return json(res, 400, { error: "Please enter a more specific search term." }, { "Cache-Control": "no-store" });
  }

  let googleError = null;
  try {
    const results = await searchGoogle(q, offset);
    if (results.length > 0) {
      return json(res, 200, { source: "google", results, offset }, { "Cache-Control": cache });
    }
  } catch (err) {
    googleError = err;
    console.error("search:google_error", { message: err && err.message, status: err && err.status });
  }

  try {
    const results = await searchOpenLibrary(q, offset);
    if (results.length > 0) {
      return json(res, 200, { source: "openlibrary", results, offset }, { "Cache-Control": cache });
    }
  } catch (err) {
    console.error("search:openlibrary_error", { message: err && err.message, status: err && err.status, googleFailed: !!googleError });
    return json(res, 502, { error: "Book search is unavailable right now" }, { "Cache-Control": "no-store" });
  }

  // Both returned no results (or google empty and OL empty)
  return json(res, 200, { source: "none", results: [], offset }, { "Cache-Control": cache });
}

module.exports = handler;
module.exports._internals = {
  decodeEntities,
  cleanSearchText,
  normalizeKey,
  pickGenre,
  normalizeGoogle,
  normalizeOpenLibrary,
  dedupe,
};
