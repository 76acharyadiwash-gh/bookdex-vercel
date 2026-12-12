function send(res, status, body, headers = {}) {
  res.setHeader("Content-Type", "application/json");
  for (const [k, v] of Object.entries(headers)) res.setHeader(k, v);
  res.status(status).send(JSON.stringify(body));
}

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

function cleanText(value, maxLen) {
  let text = String(value ?? "");
  text = text.replace(/<[^>]*>/g, " ");
  text = decodeEntities(text);
  text = text.replace(/\s+/g, " ").trim();
  if (maxLen && text.length > maxLen) text = text.slice(0, maxLen).trimEnd() + "…";
  return text;
}

function normalizeKey(title, author) {
  return `${cleanText(title).toLowerCase()}::${cleanText(author).toLowerCase()}`;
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
      const t = cleanText(part);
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
  const title = cleanText(v.title);
  if (!title) return null;
  const authors = Array.isArray(v.authors) ? v.authors.map((a) => cleanText(a)).filter(Boolean) : [];
  const author = authors.join(", ");
  const links = v.imageLinks || {};
  let coverUrl = links.thumbnail || links.smallThumbnail || "";
  coverUrl = String(coverUrl).replace(/^http:/i, "https:");
  const isbnObj = Array.isArray(v.industryIdentifiers)
    ? (v.industryIdentifiers.find((i) => i.type === "ISBN_13") || v.industryIdentifiers[0])
    : null;
  const publishedDate = cleanText(v.publishedDate);
  const year = (publishedDate.match(/\d{4}/) || [publishedDate])[0] || "";
  return {
    key: `google:${item.id || normalizeKey(title, author)}`,
    title,
    author,
    description: cleanText(v.description, 1600),
    pages: Number.isFinite(Number(v.pageCount)) && Number(v.pageCount) > 0 ? Math.round(Number(v.pageCount)) : 0,
    genre: pickGenre(v.categories, []),
    coverUrl,
    publishedDate: year,
    isbn: isbnObj ? cleanText(isbnObj.identifier) : "",
  };
}

function normalizeOpenLibrary(doc) {
  const title = cleanText(doc && doc.title);
  if (!title) return null;
  const authors = Array.isArray(doc.author_name) ? doc.author_name.map((a) => cleanText(a)).filter(Boolean) : [];
  const author = authors.join(", ");
  const coverUrl = doc.cover_i ? `https://covers.openlibrary.org/b/id/${doc.cover_i}-L.jpg` : "";
  const firstSentence = Array.isArray(doc.first_sentence) ? doc.first_sentence[0] : doc.first_sentence;
  const description = cleanText(firstSentence, 1600);
  const isbn = Array.isArray(doc.isbn) ? cleanText(doc.isbn.find((x) => String(x).length === 13) || doc.isbn[0]) : "";
  const year = doc.first_publish_year ? String(doc.first_publish_year) : "";
  return {
    key: `openlibrary:${cleanText(doc.key) || normalizeKey(title, author)}`,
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
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

async function searchGoogle(q) {
  const params = new URLSearchParams({
    q,
    maxResults: "10",
    printType: "books",
  });
  if (process.env.GOOGLE_BOOKS_API_KEY) params.set("key", process.env.GOOGLE_BOOKS_API_KEY);
  const url = `https://www.googleapis.com/books/v1/volumes?${params.toString()}`;
  const data = await fetchJson(url, 7000);
  const items = Array.isArray(data.items) ? data.items : [];
  return dedupe(items.map(normalizeGoogle).filter(Boolean)).slice(0, 10);
}

async function searchOpenLibrary(q) {
  const params = new URLSearchParams({
    q,
    limit: "10",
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

module.exports = async (req, res) => {
  const cache = "public, s-maxage=86400, stale-while-revalidate=604800";

  if (req.method !== "GET") {
    res.setHeader("Allow", "GET");
    return send(res, 405, { error: "Method not allowed" }, { "Cache-Control": "no-store" });
  }

  const raw = req.query && typeof req.query.q === "string" ? req.query.q : "";
  const q = raw.trim();

  if (!q || q.length < 2 || q.length > 120) {
    return send(res, 400, { error: "Search query must be between 2 and 120 characters." }, { "Cache-Control": "no-store" });
  }

  let googleError = null;
  try {
    const results = await searchGoogle(q);
    if (results.length > 0) {
      return send(res, 200, { source: "google", results }, { "Cache-Control": cache });
    }
  } catch (err) {
    googleError = err;
  }

  try {
    const results = await searchOpenLibrary(q);
    if (results.length > 0) {
      return send(res, 200, { source: "openlibrary", results }, { "Cache-Control": cache });
    }
  } catch (err) {
    // if google also failed, surface 502; if google returned empty but OL failed, also 502
    if (googleError) {
      return send(res, 502, { error: "Book search is unavailable right now" }, { "Cache-Control": "no-store" });
    }
    return send(res, 502, { error: "Book search is unavailable right now" }, { "Cache-Control": "no-store" });
  }

  // Both returned no results (or google empty and OL empty)
  return send(res, 200, { source: "none", results: [] }, { "Cache-Control": cache });
};
