import mongoose from "mongoose";

const photoSchema = new mongoose.Schema(
  {
    name: String,
    size: Number,
    type: String,
    dataUrl: String,
  },
  { _id: false },
);

const registrationSchema = new mongoose.Schema(
  {
    registrationNumber: {
      type: Number,
      unique: true,
      sparse: true,
      immutable: true,
      index: true,
    },
    fullName: { type: String, required: true, trim: true, maxlength: 100 },
    mobileNumber: {
      type: String,
      required: true,
      trim: true,
      unique: true,
      maxlength: 20,
    },
    dateOfBirth: { type: String, required: true },
    age: { type: String, trim: true, maxlength: 20 },
    village: { type: String, required: true, trim: true },
    playingRole: {
      type: String,
      required: true,
      enum: ["batting", "bowling", "all-rounder"],
    },
    jerseySize: {
      type: String,
      required: true,
      enum: ["s", "m", "l", "xl", "xxl"],
    },
    battingStyle: { type: String, trim: true },
    bowlingStyle: { type: String, trim: true },
    termsAccepted: { type: Boolean, required: true, default: false },
    passportPhoto: photoSchema,
    paymentAmount: { type: Number, default: 10000, immutable: true },
    paymentCurrency: { type: String, enum: ["INR"], default: "INR", immutable: true },
    razorpayOrderId: { type: String, unique: true, sparse: true, index: true },
    razorpayPaymentId: { type: String, unique: true, sparse: true, index: true },
    paymentStatus: { type: String, enum: ["PENDING", "PAID", "FAILED"], default: "PENDING" },
    registrationStatus: { type: String, enum: ["PENDING", "CONFIRMED"], default: "PENDING" },
    paymentVerifiedAt: { type: Date },
    paymentFailureReason: { type: String, maxlength: 500 },
  },
  { timestamps: true, versionKey: false },
);

registrationSchema.index({ fullName: "text", mobileNumber: "text" });

export default mongoose.model("Registration", registrationSchema);
