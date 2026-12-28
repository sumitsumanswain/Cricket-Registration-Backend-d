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
        { registrationNumber: searchPattern },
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
        { registrationNumber: searchPattern },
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
router.put("/registrations/:id", requireAdmin, async (req, res, next) => {
  try {
    const registration = await Registration.findById(req.params.id);
    if (!registration)
      return res.status(404).json({ error: "Registration not found." });

    const allowedFields = [
      "fullName",
      "mobileNumber",
      "dateOfBirth",
      "age",
      "village",
      "playingRole",
      "jerseySize",
      "battingStyle",
      "bowlingStyle",
      "passportPhoto",
      "paymentStatus",
      "registrationStatus",
    ];
    const updates = {};
    for (const field of allowedFields) {
      if (Object.prototype.hasOwnProperty.call(req.body, field))
        updates[field] = req.body[field];
    }

    if (updates.fullName !== undefined) updates.fullName = String(updates.fullName).trim();
    if (updates.mobileNumber !== undefined) updates.mobileNumber = String(updates.mobileNumber).trim();
    if (updates.village !== undefined) updates.village = String(updates.village).trim();
    if (updates.mobileNumber && !/^\d{10}$/.test(updates.mobileNumber))
      return res.status(400).json({ error: "Mobile number must be exactly 10 digits." });
    if (updates.fullName === "")
      return res.status(400).json({ error: "Full name is required." });
    if (updates.village === "")
      return res.status(400).json({ error: "Village is required." });
    if (updates.dateOfBirth !== undefined) {
      const date = /^([0-9]{4})-([0-9]{2})-([0-9]{2})$/.exec(updates.dateOfBirth);
      if (!date)
        return res.status(400).json({ error: "Please enter a valid date of birth." });
      const parsed = new Date(Date.UTC(Number(date[1]), Number(date[2]) - 1, Number(date[3])));
      if (
        parsed > new Date() ||
        parsed.getUTCFullYear() !== Number(date[1]) ||
        parsed.getUTCMonth() !== Number(date[2]) - 1 ||
        parsed.getUTCDate() !== Number(date[3])
      )
        return res.status(400).json({ error: "Please enter a valid date of birth." });
      const today = new Date();
      let age = today.getUTCFullYear() - parsed.getUTCFullYear();
      if (
        today.getUTCMonth() < parsed.getUTCMonth() ||
        (today.getUTCMonth() === parsed.getUTCMonth() &&
          today.getUTCDate() < parsed.getUTCDate())
      )
        age -= 1;
      if (age < 15)
        return res.status(400).json({ error: "Invalid! Minimum age must be 15 years." });
      updates.age = String(age);
    }
    if (updates.playingRole && !["batting", "bowling", "all-rounder"].includes(updates.playingRole))
      return res.status(400).json({ error: "Please select a valid playing role." });
    if (updates.jerseySize && !["s", "m", "l", "xl", "xxl"].includes(updates.jerseySize))
      return res.status(400).json({ error: "Please select a valid jersey size." });
    const resultingRole = updates.playingRole || registration.playingRole;
    const resultingBattingStyle =
      Object.prototype.hasOwnProperty.call(updates, "battingStyle")
        ? updates.battingStyle
        : registration.battingStyle;
    const resultingBowlingStyle =
      Object.prototype.hasOwnProperty.call(updates, "bowlingStyle")
        ? updates.bowlingStyle
        : registration.bowlingStyle;
    if (
      (resultingRole === "batting" && !resultingBattingStyle) ||
      (resultingRole === "bowling" && !resultingBowlingStyle) ||
      (resultingRole === "all-rounder" && (!resultingBattingStyle || !resultingBowlingStyle))
    )
      return res.status(400).json({
        error: "Please provide the batting and bowling styles required by the selected role.",
      });
    if (updates.paymentStatus && !["PENDING", "PAID", "FAILED"].includes(updates.paymentStatus))
      return res.status(400).json({ error: "Please select a valid payment status." });
    if (updates.registrationStatus && !["PENDING", "CONFIRMED"].includes(updates.registrationStatus))
      return res.status(400).json({ error: "Please select a valid registration status." });

    if (updates.mobileNumber) {
      const duplicate = await Registration.findOne({
        _id: { $ne: registration._id },
        mobileNumber: updates.mobileNumber,
      });
      if (duplicate)
        return res.status(409).json({ error: "This mobile number is already registered." });
    }

    Object.assign(registration, updates);
    await registration.save();
    res.json({ registration });
  } catch (error) {
    if (error?.code === 11000)
      return res.status(409).json({ error: "This mobile number is already registered." });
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
