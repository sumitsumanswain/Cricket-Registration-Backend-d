import { Router } from "express";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import Admin from "../models/Admin.js";
import Registration from "../models/Registration.js";
import { requireAdmin } from "../middleware/auth.js";

const router = Router();

router.post("/login", async (req, res, next) => {
  try {
    const password = String(req.body.password || "");
    const admin = process.env.ADMIN_EMAIL
      ? await Admin.findOne({
          email: process.env.ADMIN_EMAIL.trim().toLowerCase(),
        })
      : await Admin.findOne({ role: "admin" });
    if (!admin || !(await bcrypt.compare(password, admin.passwordHash)))
      return res.status(401).json({ error: "Invalid email or password." });
    const token = jwt.sign(
      { sub: admin._id.toString(), role: admin.role, email: admin.email },
      process.env.JWT_SECRET,
      { expiresIn: process.env.JWT_EXPIRES_IN || "8h" },
    );
    res.cookie("admin_token", token, {
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
      maxAge: 8 * 60 * 60 * 1000,
    });
    res.json({ authenticated: true });
  } catch (error) {
    next(error);
  }
});

router.post("/logout", (req, res) => {
  res.clearCookie("admin_token");
  res.json({ authenticated: false });
});
router.get("/session", (req, res) => {
  const token = req.cookies?.admin_token;
  if (!token) return res.json({ authenticated: false });
  try {
    const payload = jwt.verify(token, process.env.JWT_SECRET);
    if (payload.role !== "admin") return res.json({ authenticated: false });
    return res.json({ authenticated: true, admin: { email: payload.email } });
  } catch {
    return res.json({ authenticated: false });
  }
});

router.get("/registrations", requireAdmin, async (req, res, next) => {
  try {
    const page = Math.max(Number.parseInt(req.query.page, 10) || 1, 1);
    const limit = Math.min(
      Math.max(Number.parseInt(req.query.limit, 10) || 10, 1),
      100,
    );
    const search = String(req.query.search || "").trim();
    const filter = {};
    if (search) {
      const searchPattern = new RegExp(
        search.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"),
        "i",
      );
      filter.$or = [
        { fullName: searchPattern },
        { mobileNumber: searchPattern },
        { village: searchPattern },
        { playingRole: searchPattern },
        { jerseySize: searchPattern },
      ];
    }
    if (req.query.playingRole) filter.playingRole = req.query.playingRole;
    const [registrations, total] = await Promise.all([
      Registration.find(filter)
        .sort({ createdAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit),
      Registration.countDocuments(filter),
    ]);
    res.json({
      registrations,
      pagination: { page, limit, total, pages: Math.ceil(total / limit) },
    });
  } catch (error) {
    next(error);
  }
});

router.get("/registrations/:id", requireAdmin, async (req, res, next) => {
  try {
    const registration = await Registration.findById(req.params.id);
    if (!registration)
      return res.status(404).json({ error: "Registration not found." });
    res.json({ registration });
  } catch (error) {
    next(error);
  }
});
router.delete("/registrations/:id", requireAdmin, async (req, res, next) => {
  try {
    const result = await Registration.findByIdAndDelete(req.params.id);
    if (!result)
      return res.status(404).json({ error: "Registration not found." });
    res.json({ deleted: true });
  } catch (error) {
    next(error);
  }
});
router.get("/dashboard/stats", requireAdmin, async (req, res, next) => {
  try {
    const [totalRegistrations, roleBreakdown] = await Promise.all([
      Registration.countDocuments(),
      Registration.aggregate([
        { $group: { _id: "$playingRole", count: { $sum: 1 } } },
      ]),
    ]);
    res.json({
      totalRegisteredUsers: totalRegistrations,
      totalRegistrations,
      roleBreakdown,
    });
  } catch (error) {
    next(error);
  }
});

export default router;
