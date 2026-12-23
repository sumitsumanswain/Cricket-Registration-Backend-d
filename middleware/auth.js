import jwt from "jsonwebtoken";
import Admin from "../models/Admin.js";

export async function requireAdmin(req, res, next) {
  const startedAt = Date.now();
  const token = req.cookies?.admin_token;
  if (!token) {
    console.log(`[Auth ${req.requestId || "unknown"}] no admin cookie; rejected in ${Date.now() - startedAt}ms.`);
    return res.status(401).json({ error: "Admin authentication required." });
  }
  try {
    const payload = jwt.verify(token, process.env.JWT_SECRET);
    if (payload.role !== "admin" || !payload.sub)
      throw new Error("Invalid role");
    const queryStartedAt = Date.now();
    const admin = await Admin.findById(payload.sub)
      .select("email role tokenVersion")
      .lean();
    console.log(`[Auth ${req.requestId || "unknown"}] admin lookup completed in ${Date.now() - queryStartedAt}ms.`);
    if (
      !admin ||
      admin.role !== "admin" ||
      admin.tokenVersion !== (payload.tokenVersion || 0)
    )
      throw new Error("Invalid admin session");
    req.admin = { ...payload, email: admin.email };
    req.adminRecord = admin;
    console.log(`[Auth ${req.requestId || "unknown"}] admin session verified in ${Date.now() - startedAt}ms.`);
    next();
  } catch {
    console.log(`[Auth ${req.requestId || "unknown"}] admin session rejected in ${Date.now() - startedAt}ms.`);
    return res
      .status(401)
      .json({ error: "Session expired. Please log in again." });
  }
}
