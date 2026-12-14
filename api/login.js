const bcrypt = require("bcrypt");
const jwt = require("jsonwebtoken");
const supabase = require("./_db");
const { json, rateLimit, cleanText, parseBody } = require("./_http");

module.exports = async (req, res) => {
  res.setHeader("Cache-Control", "no-store");

  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return json(res, 405, { error: "Method not allowed" });
  }

  const rl = rateLimit(req, { key: "login", limit: 20, windowMs: 10 * 60 * 1000 });
  if (!rl.ok) return json(res, 429, { error: "Too many login attempts. Please wait a few minutes and try again." });

  const body = parseBody(req);
  if (body === null) return json(res, 400, { error: "Invalid request body" });

  const email = cleanText(body.email, 254).toLowerCase();
  const password = typeof body.password === "string" ? body.password : "";

  if (!email || !password) return json(res, 400, { error: "Email and password are required" });
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return json(res, 400, { error: "Please enter a valid email address" });

  const { data: user, error } = await supabase
    .from("users")
    .select("id,name,email,password")
    .eq("email", email)
    .maybeSingle();

  if (error) return json(res, 500, { error: "Could not sign in right now" });
  if (!user) return json(res, 401, { error: "No account found for that email" });

  const valid = await bcrypt.compare(password, user.password || "");
  if (!valid) return json(res, 401, { error: "Incorrect password" });

  if (!process.env.JWT_SECRET) return json(res, 500, { error: "Server configuration error" });

  const token = jwt.sign(
    { id: user.id, name: user.name },
    process.env.JWT_SECRET,
    { expiresIn: "7d" }
  );

  return json(res, 200, { token, name: user.name || "User" });
};
