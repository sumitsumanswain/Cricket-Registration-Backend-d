import { Router } from "express";
import Registration from "../models/Registration.js";
import { validateRegistration } from "../middleware/validate.js";

const router = Router();

router.post("/", validateRegistration, async (req, res, next) => {
  try {
    const registration = await Registration.create({
      ...req.body,
      paymentStatus: "PENDING",
      registrationStatus: "PENDING",
    });
    res.status(201).json({ registration });
  } catch (error) {
    if (error.code === 11000) {
      const existing = await Registration.findOne({
        mobileNumber: req.body.mobileNumber,
      });
      if (existing?.paymentStatus === "PENDING")
        return res.status(200).json({ registration: existing, reused: true });
      return res
        .status(409)
        .json({
          error: "A registration already exists with this mobile number.",
        });
    }
    if (error.name === "ValidationError") {
      return res.status(400).json({ error: "Some registration fields are invalid." });
    }
    next(error);
  }
});

export default router;
