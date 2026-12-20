import jwt from "jsonwebtoken";
import Admin from "../models/Admin.js";

export async function requireAdmin(req, res, next) {
  const token = req.cookies?.admin_token;
  if (!token)
    return res.status(401).json({ error: "Admin authentication required." });
  try {
    const payload = jwt.verify(token, process.env.JWT_SECRET);
    if (payload.role !== "admin" || !payload.sub)
      throw new Error("Invalid role");
    const admin = await Admin.findById(payload.sub)
      .select("email role tokenVersion")
      .lean();
    if (
      !admin ||
      admin.role !== "admin" ||
      admin.tokenVersion !== (payload.tokenVersion || 0)
    )
      throw new Error("Invalid admin session");
    req.admin = { ...payload, email: admin.email };
    req.adminRecord = admin;
    next();
  } catch {
    return res
      .status(401)
      .json({ error: "Session expired. Please log in again." });
  }
}
