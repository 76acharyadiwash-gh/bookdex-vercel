const crypto = require("crypto");
const supabase = require("./_db");
const verifyToken = require("./_auth");
const { json, parseBody } = require("./_http");

module.exports = async (req, res) => {
  res.setHeader("Cache-Control", "no-store");

  const user = verifyToken(req);
  if (!user) return json(res, 401, { error: "Unauthorized" });

  if (req.method === "GET") {
    const { data, error } = await supabase
      .from("users")
      .select("share_token")
      .eq("id", user.id)
      .maybeSingle();

    if (error) return json(res, 500, { error: "Could not load sharing settings" });
    return json(res, 200, { token: data?.share_token || null });
  }

  if (req.method === "POST") {
    const { data: existing, error: readError } = await supabase
      .from("users")
      .select("share_token")
      .eq("id", user.id)
      .maybeSingle();

    if (readError) return json(res, 500, { error: "Could not load sharing settings" });
    if (existing && existing.share_token) return json(res, 200, { token: existing.share_token });

    const token = crypto.randomBytes(16).toString("hex");
    const { data: updated, error: updateError } = await supabase
      .from("users")
      .update({ share_token: token })
      .eq("id", user.id)
      .is("share_token", null)
      .select("share_token")
      .maybeSingle();

    if (updateError) return json(res, 500, { error: "Could not create share link" });
    if (updated) return json(res, 200, { token: updated.share_token });

    const { data: raced, error: raceError } = await supabase
      .from("users")
      .select("share_token")
      .eq("id", user.id)
      .maybeSingle();

    if (raceError) return json(res, 500, { error: "Could not create share link" });
    if (!raced || !raced.share_token) return json(res, 500, { error: "Could not create share link" });
    return json(res, 200, { token: raced.share_token });
  }

  if (req.method === "DELETE") {
    const body = parseBody(req);
    if (body === null) return json(res, 400, { error: "Invalid request body" });
    const { error } = await supabase
      .from("users")
      .update({ share_token: null })
      .eq("id", user.id);

    if (error) return json(res, 500, { error: "Could not update sharing settings" });
    return json(res, 200, { token: null });
  }

  res.setHeader("Allow", "GET, POST, DELETE");
  return json(res, 405, { error: "Method not allowed" });
};
