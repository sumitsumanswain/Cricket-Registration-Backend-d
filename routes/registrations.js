import { Router } from "express";
import Registration from "../models/Registration.js";
import { validateRegistration } from "../middleware/validate.js";
import { isMongoConnected } from "../config/db.js";

const router = Router();

router.post("/", validateRegistration, async (req, res, next) => {
  const startedAt = Date.now();
  console.log("[Registration] create started", {
    mobileNumber: req.body.mobileNumber,
    hasPhoto: Boolean(req.body.passportPhoto),
  });
  try {
    if (!isMongoConnected()) {
      const error = new Error("MongoDB is not connected.");
      error.statusCode = 503;
      error.publicMessage = "Database is temporarily unavailable. Please try again.";
      throw error;
    }

    const registration = await Registration.create({
      ...req.body,
      paymentStatus: "PENDING",
      registrationStatus: "PENDING",
    });
    console.log("[Registration] create succeeded", {
      id: registration._id.toString(),
      durationMs: Date.now() - startedAt,
    });
    res.status(201).json({ registration });
  } catch (error) {
    if (error.code === 11000) {
      console.warn("[Registration] duplicate mobile number", {
        mobileNumber: req.body.mobileNumber,
        durationMs: Date.now() - startedAt,
      });
      return res.status(409).json({
        error: "A registration already exists with this mobile number.",
      });
    }
    if (error.name === "ValidationError") {
      return res.status(400).json({ error: "Some registration fields are invalid." });
    }
    console.error("[Registration] create failed", {
      mobileNumber: req.body.mobileNumber,
      durationMs: Date.now() - startedAt,
      name: error.name,
      message: error.message,
      code: error.code,
    });
    next(error);
  }
});

export default router;
