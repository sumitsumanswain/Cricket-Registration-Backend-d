import { Router } from "express";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import Admin from "../models/Admin.js";
import Registration from "../models/Registration.js";
import { requireAdmin } from "../middleware/auth.js";
import { ensureRegistrationNumbers } from "../utils/registrationNumbers.js";

const router = Router();
const passwordPattern =
  /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[^A-Za-z\d]).{12,}$/;
const cookieOptions = {
  httpOnly: true,
  sameSite: process.env.NODE_ENV === "production" ? "none" : "lax",
  secure: process.env.NODE_ENV === "production",
};

function issueAdminCookie(res, admin) {
  const token = jwt.sign(
    {
      sub: admin._id.toString(),
      role: admin.role,
      email: admin.email,
      tokenVersion: admin.tokenVersion || 0,
    },
    process.env.JWT_SECRET,
    { expiresIn: process.env.JWT_EXPIRES_IN || "15m" },
  );
  res.cookie("admin_token", token, cookieOptions);
}

router.get("/setup-status", async (req, res, next) => {
  try {
    res.json({
      setupRequired: (await Admin.exists({ role: "admin" })) === null,
    });
  } catch (error) {
    next(error);
  }
});
router.post("/setup", async (req, res, next) => {
  try {
    if (!process.env.ADMIN_SETUP_KEY)
      return res.status(503).json({ error: "Admin setup is disabled." });
    if (req.get("x-admin-setup-key") !== process.env.ADMIN_SETUP_KEY)
      return res.status(403).json({ error: "Invalid setup key." });
    if (await Admin.exists({ role: "admin" }))
      return res
        .status(409)
        .json({ error: "Admin setup has already been completed." });
    const email = String(req.body.email || "")
      .trim()
      .toLowerCase();
    const password = String(req.body.password || "");
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
      return res.status(400).json({ error: "Enter a valid email address." });
    if (!passwordPattern.test(password))
      return res
        .status(400)
        .json({
          error:
            "Password must be at least 12 characters and include uppercase, lowercase, number, and symbol.",
        });
    await Admin.create({
      email,
      passwordHash: await bcrypt.hash(password, 12),
      role: "admin",
      tokenVersion: 0,
    });
    res.status(201).json({ created: true });
  } catch (error) {
    if (error?.code === 11000)
      return res
        .status(409)
        .json({ error: "Admin setup has already been completed." });
    next(error);
  }
});

// The admin UI intentionally asks only for the password. The account is selected server-side.
router.post("/login", async (req, res, next) => {
  try {
    const password = String(req.body.password || "");
    const adminEmail = String(process.env.ADMIN_EMAIL || "")
      .trim()
      .toLowerCase();
    const admin = await Admin.findOne({
      role: "admin",
      email: adminEmail,
    }).select("+passwordHash email role tokenVersion");
    if (!admin || !(await bcrypt.compare(password, admin.passwordHash)))
      return res.status(401).json({ error: "Invalid password." });
    issueAdminCookie(res, admin);
    res.json({ authenticated: true });
  } catch (error) {
    next(error);
  }
});

router.post("/logout", (req, res) => {
  res.clearCookie("admin_token", cookieOptions);
  res.json({ authenticated: false });
});
router.get("/session", requireAdmin, (req, res) => {
  console.log(`[Admin ${req.requestId || "unknown"}] session response ready.`);
  res.json({ authenticated: true, admin: { email: req.admin.email } });
});
router.post("/change-password", requireAdmin, async (req, res, next) => {
  try {
    const currentPassword = String(req.body.currentPassword || "");
    const newPassword = String(req.body.newPassword || "");
    const confirmPassword = String(req.body.confirmPassword || "");
    const admin = await Admin.findById(req.admin.sub).select(
      "+passwordHash email role tokenVersion",
    );
    if (!admin || !(await bcrypt.compare(currentPassword, admin.passwordHash)))
      return res.status(401).json({ error: "Current password is incorrect." });
    if (!passwordPattern.test(newPassword))
      return res
        .status(400)
        .json({
          error:
            "New password must be at least 12 characters and include uppercase, lowercase, number, and symbol.",
        });
    if (newPassword !== confirmPassword)
      return res.status(400).json({ error: "New passwords do not match." });
    if (await bcrypt.compare(newPassword, admin.passwordHash))
      return res.status(400).json({ error: "New password must be different." });
    admin.passwordHash = await bcrypt.hash(newPassword, 12);
    admin.tokenVersion += 1;
    await admin.save();
    res.clearCookie("admin_token", cookieOptions);
    res.json({ changed: true, requiresLogin: true });
  } catch (error) {
    next(error);
  }
});

router.get("/registrations", requireAdmin, async (req, res, next) => {
  const startedAt = Date.now();
  try {
    await ensureRegistrationNumbers();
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
    console.log(`[Admin ${req.requestId || "unknown"}] registrations query completed in ${Date.now() - startedAt}ms.`);
  } catch (error) {
    next(error);
  }
});
router.get("/registrations/suggestions", requireAdmin, async (req, res, next) => {
  try {
    const search = String(req.query.search || "").trim();
    if (!search) return res.json({ suggestions: [] });

    const searchPattern = new RegExp(
      search.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"),
      "i",
    );
    const suggestions = await Registration.find({
      $or: [
        { fullName: searchPattern },
        { mobileNumber: searchPattern },
      ],
    })
      .select("_id registrationNumber fullName mobileNumber playingRole village passportPhoto.dataUrl")
      .sort({ fullName: 1 })
      .limit(8);

    res.json({ suggestions });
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
  const startedAt = Date.now();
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
    console.log(`[Admin ${req.requestId || "unknown"}] dashboard stats query completed in ${Date.now() - startedAt}ms.`);
  } catch (error) {
    next(error);
  }
});

export default router;
