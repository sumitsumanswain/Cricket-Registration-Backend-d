import { Router } from "express";
import Registration from "../models/Registration.js";
import { validateRegistration } from "../middleware/validate.js";
import { isMongoConnected } from "../config/db.js";
import { allocateRegistrationNumber } from "../utils/registrationNumbers.js";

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

    const registrationNumber = await allocateRegistrationNumber();
    const registration = await Registration.create({
      registrationNumber,
      fullName: req.body.fullName,
      mobileNumber: req.body.mobileNumber,
      dateOfBirth: req.body.dateOfBirth,
      age: req.body.age,
      village: req.body.village,
      playingRole: req.body.playingRole,
      jerseySize: req.body.jerseySize,
      battingStyle: req.body.battingStyle,
      bowlingStyle: req.body.bowlingStyle,
      termsAccepted: req.body.termsAccepted === true || req.body.termsAccepted === "true",
      passportPhoto: req.body.passportPhoto,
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
      const existing = await Registration.findOne({
        mobileNumber: req.body.mobileNumber,
      });
      if (existing && existing.paymentStatus !== "PAID") {
        console.info("[Registration] reused existing registration", {
          id: existing._id.toString(),
          paymentStatus: existing.paymentStatus,
          durationMs: Date.now() - startedAt,
        });
        return res.status(200).json({ registration: existing, reused: true });
      }
      console.warn("[Registration] duplicate mobile number", {
        mobileNumber: req.body.mobileNumber,
        existingId: existing?._id?.toString(),
        paymentStatus: existing?.paymentStatus,
        durationMs: Date.now() - startedAt,
      });
      return res.status(409).json({
        error: existing?.paymentStatus === "PAID"
          ? "This mobile number already has a paid registration."
          : "A registration already exists with this mobile number.",
        code: existing?.paymentStatus === "PAID"
          ? "REGISTRATION_ALREADY_PAID"
          : "REGISTRATION_DUPLICATE",
        registrationId: existing?._id?.toString(),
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
