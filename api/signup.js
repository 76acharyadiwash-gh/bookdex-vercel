const bcrypt = require("bcrypt");
const supabase = require("./_db");
const { json, rateLimit, cleanText, parseBody } = require("./_http");

module.exports = async (req, res) => {
  res.setHeader("Cache-Control", "no-store");

  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return json(res, 405, { error: "Method not allowed" });
  }

  const rl = rateLimit(req, { key: "signup", limit: 10, windowMs: 10 * 60 * 1000 });
  if (!rl.ok) return json(res, 429, { error: "Too many signup attempts. Please wait a few minutes and try again." });

  const body = parseBody(req);
  if (body === null) return json(res, 400, { error: "Invalid request body" });

  const name = cleanText(body.name, 80);
  const email = cleanText(body.email, 254).toLowerCase();
  const password = typeof body.password === "string" ? body.password : "";

  if (!name || !email || !password) return json(res, 400, { error: "Name, email, and password are required" });
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return json(res, 400, { error: "Please enter a valid email address" });
  if (password.length < 8) return json(res, 400, { error: "Password must be at least 8 characters" });
  if (password.length > 200) return json(res, 400, { error: "Password is too long" });

  const { data: existing, error: existingError } = await supabase
    .from("users")
    .select("id")
    .eq("email", email)
    .maybeSingle();

  if (existingError) return json(res, 500, { error: "Could not create account right now" });
  if (existing) return json(res, 409, { error: "An account with that email already exists" });

  const hashed = await bcrypt.hash(password, 10);

  const { error } = await supabase
    .from("users")
    .insert({ name, email, password: hashed });

  if (error) return json(res, 500, { error: "Could not create account right now" });

  return json(res, 200, { message: "Account created. Please log in." });
};
