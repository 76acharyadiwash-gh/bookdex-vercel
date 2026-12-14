const supabase = require("./_db");
const { json } = require("./_http");

module.exports = async (req, res) => {
  res.setHeader("Cache-Control", "no-store");

  if (req.method !== "GET") {
    res.setHeader("Allow", "GET");
    return json(res, 405, { error: "Method not allowed" });
  }

  const token = req.query.t;
  if (typeof token !== "string" || !/^[a-f0-9]{32}$/i.test(token))
    return json(res, 400, { error: "Invalid share link" });

  const { data: owner, error: ownerError } = await supabase
    .from("users")
    .select("id, name")
    .eq("share_token", token)
    .maybeSingle();

  if (ownerError) return json(res, 500, { error: "Could not load this library" });
  if (!owner) return json(res, 404, { error: "This link is invalid or sharing was turned off" });

  const { data: books, error: booksError } = await supabase
    .from("books")
    .select("id,title,author,genre,description,pages,currentPage,status,rating,notes,startDate,finishDate,coverUrl")
    .eq("user_id", owner.id)
    .order("id", { ascending: false });

  if (booksError) return json(res, 500, { error: "Could not load this library" });

  return json(res, 200, { owner: owner.name || "BookDex user", books: books || [] });
};
