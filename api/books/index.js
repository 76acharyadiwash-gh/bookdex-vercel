const supabase = require("../_db");
const verifyToken = require("../_auth");
const { json, parseBody } = require("../_http");
const { normalizeBookInput } = require("../_book");

module.exports = async (req, res) => {
  res.setHeader("Cache-Control", "no-store");

  const user = verifyToken(req);
  if (!user) return json(res, 401, { error: "Unauthorized" });

  /* GET — list all books for this user */
  if (req.method === "GET") {
    const { data, error } = await supabase
      .from("books")
      .select("*")
      .eq("user_id", user.id)
      .order("id", { ascending: false });

    if (error) return json(res, 500, { error: "Could not load books" });
    return json(res, 200, data || []);
  }

  /* POST — add a new book */
  if (req.method === "POST") {
    const body = parseBody(req);
    if (body === null) return json(res, 400, { error: "Invalid request body" });

    const { value, error: validationError } = normalizeBookInput(body);
    if (validationError) return json(res, 400, { error: validationError });

    // Enforce currentPage <= pages when pages known
    if (value.pages > 0 && value.currentPage > value.pages) {
      return json(res, 400, { error: "Current page cannot be greater than total pages" });
    }

    const { data, error } = await supabase
      .from("books")
      .insert({ ...value, user_id: user.id })
      .select("id")
      .single();

    if (error) return json(res, 500, { error: "Could not save book" });
    return json(res, 200, { id: data.id });
  }

  res.setHeader("Allow", "GET, POST");
  return json(res, 405, { error: "Method not allowed" });
};
