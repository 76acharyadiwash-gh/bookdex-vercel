const { cleanText, isValidDateString, safeHttpUrl } = require("./_http");

const STATUSES = new Set(["Reading", "Completed", "Plan to Read", "On Hold", "Dropped"]);

function normalizeBookInput(body, { partial = false } = {}) {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return { error: "Invalid request body" };
  }

  const out = {};
  const has = (k) => Object.prototype.hasOwnProperty.call(body, k);

  if (!partial || has("title")) {
    const title = cleanText(body.title, 200);
    if (!title) return { error: "Title is required" };
    out.title = title;
  }
  if (!partial || has("author")) {
    const author = cleanText(body.author, 200);
    if (!author) return { error: "Author is required" };
    out.author = author;
  }

  if (!partial || has("genre")) out.genre = cleanText(body.genre, 80);
  if (!partial || has("description")) out.description = cleanText(body.description, 4000);
  if (!partial || has("notes")) out.notes = cleanText(body.notes, 4000);

  if (!partial || has("pages")) {
    const raw = body.pages;
    if (raw === "" || raw == null) out.pages = 0;
    else {
      const n = Number(raw);
      if (!Number.isFinite(n) || !Number.isInteger(n) || n < 0 || n > 200000) {
        return { error: "Pages must be a whole number between 0 and 200000" };
      }
      out.pages = n;
    }
  }

  if (!partial || has("currentPage")) {
    const raw = body.currentPage;
    if (raw === "" || raw == null) out.currentPage = 0;
    else {
      const n = Number(raw);
      if (!Number.isFinite(n) || !Number.isInteger(n) || n < 0 || n > 200000) {
        return { error: "Current page must be a whole number between 0 and 200000" };
      }
      out.currentPage = n;
    }
  }

  if (!partial || has("status")) {
    const status = cleanText(body.status, 40) || "Plan to Read";
    if (!STATUSES.has(status)) return { error: "Invalid status" };
    out.status = status;
  }

  if (!partial || has("rating")) {
    const raw = body.rating;
    if (raw === "" || raw == null || raw === 0 || raw === "0") out.rating = null;
    else {
      const n = Number(raw);
      if (!Number.isFinite(n) || !Number.isInteger(n) || n < 1 || n > 10) {
        return { error: "Rating must be a whole number between 1 and 10" };
      }
      out.rating = n;
    }
  }

  if (!partial || has("startDate")) {
    const v = asCleanDate(body.startDate);
    if (v === null) return { error: "Start date must be a valid YYYY-MM-DD date" };
    out.startDate = v;
  }
  if (!partial || has("finishDate")) {
    const v = asCleanDate(body.finishDate);
    if (v === null) return { error: "Finish date must be a valid YYYY-MM-DD date" };
    out.finishDate = v;
  }

  if (!partial || has("coverUrl")) {
    const raw = body.coverUrl;
    const url = safeHttpUrl(raw);
    if (url === null) return { error: "Cover URL must be a valid http(s) URL" };
    out.coverUrl = url;
  }

  // logical checks when both present
  const pages = out.pages;
  const current = out.currentPage;
  if (typeof pages === "number" && typeof current === "number" && pages > 0 && current > pages) {
    return { error: "Current page cannot be greater than total pages" };
  }

  return { value: out };
}

function asCleanDate(value) {
  const s = typeof value === "string" ? value.trim() : (value == null ? "" : String(value).trim());
  if (!s) return "";
  if (!isValidDateString(s)) return null;
  return s;
}

module.exports = { normalizeBookInput, STATUSES };
