const supabase = require("../_db");
const verifyToken = require("../_auth");
const { json, parseBody } = require("../_http");
const { normalizeBookInput } = require("../_book");

module.exports = async (req, res) => {
  res.setHeader("Cache-Control", "no-store");

  const user = verifyToken(req);
  if (!user) return json(res, 401, { error: "Unauthorized" });

  const { id } = req.query;
  const bookId = Number(id);
  if (!Number.isInteger(bookId) || bookId <= 0) {
    return json(res, 400, { error: "Invalid book id" });
  }

  /* PUT — update a book */
  if (req.method === "PUT") {
    const body = parseBody(req);
    if (body === null) return json(res, 400, { error: "Invalid request body" });

    const { value, error: validationError } = normalizeBookInput(body);
    if (validationError) return json(res, 400, { error: validationError });

    if (value.pages > 0 && value.currentPage > value.pages) {
      return json(res, 400, { error: "Current page cannot be greater than total pages" });
    }

    const { data, error } = await supabase
      .from("books")
      .update(value)
      .eq("id", bookId)
      .eq("user_id", user.id)
      .select("id")
      .maybeSingle();

    if (error) return json(res, 500, { error: "Could not update book" });
    if (!data) return json(res, 404, { error: "Book not found" });
    return json(res, 200, { message: "updated" });
  }

  /* DELETE — remove a book */
  if (req.method === "DELETE") {
    const { data, error } = await supabase
      .from("books")
      .delete()
      .eq("id", bookId)
      .eq("user_id", user.id)
      .select("id")
      .maybeSingle();

    if (error) return json(res, 500, { error: "Could not delete book" });
    if (!data) return json(res, 404, { error: "Book not found" });
    return json(res, 200, { message: "deleted" });
  }

  res.setHeader("Allow", "PUT, DELETE");
  return json(res, 405, { error: "Method not allowed" });
};
