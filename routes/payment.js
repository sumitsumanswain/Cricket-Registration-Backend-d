import { Router } from "express";
import crypto from "node:crypto";
import mongoose from "mongoose";
import Razorpay from "razorpay";
import Registration from "../models/Registration.js";

export const REGISTRATION_FEE_PAISE = 10000;
export const REGISTRATION_CURRENCY = "INR";
const router = Router();

function getRazorpay() {
  const keyId = String(process.env.RAZORPAY_KEY_ID || "").trim();
  const keySecret = String(process.env.RAZORPAY_KEY_SECRET || "").trim();
  if (
    !/^rzp_(test|live)_/.test(keyId) ||
    !keySecret ||
    keySecret.startsWith("replace-with-")
  ) {
    const error = new Error("Razorpay is not configured on the server.");
    error.statusCode = 503;
    error.publicMessage = "Razorpay is not configured correctly on the server.";
    throw error;
  }
  return new Razorpay({
    key_id: keyId,
    key_secret: keySecret,
  });
}

function logRazorpayError(operation, error) {
  console.error(`[Razorpay] ${operation} failed:`, {
    message: String(error.message || "Unknown error").slice(0, 300),
    code: error.code,
    statusCode: error.statusCode,
    providerCode: error.error?.code,
    providerDescription: String(error.error?.description || "").slice(0, 300),
  });
}

function safeEqual(left, right) {
  const a = Buffer.from(String(left || ""));
  const b = Buffer.from(String(right || ""));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function verifyPaymentSignature(orderId, paymentId, signature) {
  const expected = crypto
    .createHmac("sha256", process.env.RAZORPAY_KEY_SECRET)
    .update(`${orderId}|${paymentId}`)
    .digest("hex");
  return safeEqual(expected, signature);
}

function paymentMatchesRegistration(payment, orderId) {
  return (
    payment.order_id === orderId &&
    payment.amount === REGISTRATION_FEE_PAISE &&
    payment.currency === REGISTRATION_CURRENCY
  );
}

async function fetchAndCapturePayment(razorpay, paymentId, orderId) {
  let payment = await razorpay.payments.fetch(paymentId);
  if (!paymentMatchesRegistration(payment, orderId)) {
    throw Object.assign(
      new Error("Payment does not match the registration order or amount."),
      { statusCode: 400 },
    );
  }

  if (payment.status === "authorized") {
    try {
      await razorpay.payments.capture(
        paymentId,
        REGISTRATION_FEE_PAISE,
        REGISTRATION_CURRENCY,
      );
    } catch (error) {
      // A duplicate verify/webhook can race an in-flight capture. Re-fetching
      // makes the operation idempotent when the first capture already won.
      payment = await razorpay.payments.fetch(paymentId);
      if (payment.status !== "captured") throw error;
    }
    // Razorpay can be briefly eventually-consistent after capture. The final
    // state is always read from the API, with a short bounded retry.
    for (let attempt = 0; attempt < 3; attempt += 1) {
      payment = await razorpay.payments.fetch(paymentId);
      if (payment.status === "captured") break;
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
  }

  if (!paymentMatchesRegistration(payment, orderId) || payment.status !== "captured") {
    throw Object.assign(
      new Error("Payment has not been captured."),
      { statusCode: 400 },
    );
  }
  return payment;
}

async function markPaymentPaid({ registration, paymentId, orderId, razorpay }) {
  if (registration.paymentStatus === "PAID") {
    if (registration.razorpayPaymentId !== paymentId)
      throw Object.assign(
        new Error("Registration already has a different payment."),
        { statusCode: 409 },
      );
    return registration;
  }
  if (registration.razorpayOrderId !== orderId)
    throw Object.assign(
      new Error("Payment order does not match registration."),
      { statusCode: 400 },
    );
  await fetchAndCapturePayment(razorpay, paymentId, orderId);
  const updated = await Registration.findOneAndUpdate(
    {
      _id: registration._id,
      paymentStatus: { $ne: "PAID" },
      razorpayOrderId: orderId,
    },
    {
      $set: {
        razorpayPaymentId: paymentId,
        paymentStatus: "PAID",
        registrationStatus: "CONFIRMED",
        paymentVerifiedAt: new Date(),
        paymentFailureReason: undefined,
      },
    },
    { new: true },
  );
  return updated || Registration.findById(registration._id);
}

router.post("/create-order", async (req, res, next) => {
  const startedAt = Date.now();
  const requestedRegistrationId = String(req.body?.registrationId || "");
  try {
    const { registrationId } = req.body || {};
    if (!mongoose.isValidObjectId(registrationId))
      return res
        .status(400)
        .json({ error: "A valid registration ID is required." });
    const registration = await Registration.findById(registrationId);
    if (!registration)
      return res.status(404).json({ error: "Registration not found." });
    if (registration.paymentStatus === "PAID")
      return res
        .status(409)
        .json({ error: "This registration is already paid." });
    const amount = Number(registration.paymentAmount);
    const currency = String(registration.paymentCurrency || "").toUpperCase();
    if (amount !== REGISTRATION_FEE_PAISE || currency !== REGISTRATION_CURRENCY) {
      console.error("[Razorpay] registration payment configuration mismatch:", {
        registrationId: registration._id.toString(),
        amount,
        currency,
        expectedAmount: REGISTRATION_FEE_PAISE,
        expectedCurrency: REGISTRATION_CURRENCY,
      });
      return res.status(409).json({
        error: "This registration has an invalid payment amount or currency configuration.",
        code: "REGISTRATION_PAYMENT_CONFIGURATION_INVALID",
      });
    }
    const razorpay = getRazorpay();
    const order = await razorpay.orders.create({
      amount: REGISTRATION_FEE_PAISE,
      currency: REGISTRATION_CURRENCY,
      receipt: `reg_${registration._id}`,
      notes: { registrationId: registration._id.toString() },
    });
    if (
      order.amount !== REGISTRATION_FEE_PAISE ||
      order.currency !== REGISTRATION_CURRENCY
    ) {
      throw Object.assign(new Error("Razorpay returned an invalid order."), {
        statusCode: 502,
        publicMessage: "Razorpay returned an invalid payment order. Please try again.",
      });
    }
    console.info("[Razorpay] order created", {
      orderId: order.id,
      amount: order.amount,
      currency: order.currency,
      mode: String(process.env.RAZORPAY_KEY_ID).startsWith("rzp_test_") ? "test" : "live",
      registrationId: registration._id.toString(),
      durationMs: Date.now() - startedAt,
    });
    await Registration.findByIdAndUpdate(registration._id, {
      $set: {
        razorpayOrderId: order.id,
        paymentAmount: REGISTRATION_FEE_PAISE,
        paymentCurrency: REGISTRATION_CURRENCY,
        paymentStatus: "PENDING",
        registrationStatus: "PENDING",
      },
    });
    res
      .status(201)
      .json({
        orderId: order.id,
        amount: order.amount,
        currency: order.currency,
        keyId: process.env.RAZORPAY_KEY_ID,
        registrationId: registration._id.toString(),
      });
  } catch (error) {
    logRazorpayError(`create order for ${requestedRegistrationId}`, error);
    if (error?.statusCode === 400 || error?.error?.code === "BAD_REQUEST_ERROR") {
      error.statusCode = 400;
      error.publicMessage =
        error.error?.description ||
        error.message ||
        "Razorpay rejected the order request. Check the Razorpay credentials and order values.";
    }
    if (!error.statusCode) {
      error.statusCode = 502;
      error.publicMessage = "Unable to create a Razorpay order. Check Razorpay test credentials and network connectivity.";
    }
    next(error);
  }
});

router.post("/verify", async (req, res, next) => {
  try {
    const {
      registrationId,
      razorpay_order_id: orderId,
      razorpay_payment_id: paymentId,
      razorpay_signature: signature,
    } = req.body || {};
    if (
      !mongoose.isValidObjectId(registrationId) ||
      !orderId ||
      !paymentId ||
      !signature
    )
      return res
        .status(400)
        .json({ error: "Incomplete payment verification data." });
    const razorpay = getRazorpay();
    if (!verifyPaymentSignature(orderId, paymentId, signature))
      return res
        .status(400)
        .json({ error: "Payment signature verification failed." });
    const registration = await Registration.findById(registrationId);
    if (!registration)
      return res.status(404).json({ error: "Registration not found." });
    const updated = await markPaymentPaid({
      registration,
      paymentId,
      orderId,
      razorpay,
    });
    res.json({
      registration: {
        id: updated._id,
        fullName: updated.fullName,
        paymentAmount: updated.paymentAmount,
        paymentStatus: updated.paymentStatus,
        registrationStatus: updated.registrationStatus,
        paymentReferenceId: updated.razorpayPaymentId,
      },
    });
  } catch (error) {
    logRazorpayError("verify payment", error);
    if (error.code === "ECONNRESET" || error.code === "ETIMEDOUT") {
      error.statusCode = 502;
      error.publicMessage = "Razorpay could not be reached while verifying the payment. Please retry.";
    }
    next(error);
  }
});

router.post("/webhook", async (req, res, next) => {
  try {
    const signature = req.headers["x-razorpay-signature"];
    const rawBody = Buffer.isBuffer(req.body) ? req.body : Buffer.from("");
    if (
      !process.env.RAZORPAY_WEBHOOK_SECRET ||
      !safeEqual(
        crypto
          .createHmac("sha256", process.env.RAZORPAY_WEBHOOK_SECRET)
          .update(rawBody)
          .digest("hex"),
        signature,
      )
    )
      return res.status(400).json({ error: "Invalid webhook signature." });
    const event = JSON.parse(rawBody.toString("utf8"));
    const paymentEntity = event.payload?.payment?.entity;
    const orderEntity = event.payload?.order?.entity;
    const orderId = paymentEntity?.order_id || orderEntity?.id;
    const registrationId =
      orderEntity?.notes?.registrationId ||
      paymentEntity?.notes?.registrationId;
    if (
      !orderId ||
      !registrationId ||
      !mongoose.isValidObjectId(registrationId)
    )
      return res.json({ received: true });
    const registration = await Registration.findById(registrationId);
    if (!registration || registration.razorpayOrderId !== orderId)
      return res.json({ received: true });
    if (event.event === "payment.captured" || event.event === "order.paid") {
      let paymentId = paymentEntity?.id || registration.razorpayPaymentId;
      if (!paymentId && event.event === "order.paid") {
        const payments = await getRazorpay().orders.fetchPayments(orderId);
        paymentId = payments.items?.find(
          (payment) =>
            payment.status === "captured" &&
            payment.amount === REGISTRATION_FEE_PAISE &&
            payment.currency === REGISTRATION_CURRENCY,
        )?.id;
      }
      if (paymentId)
        await markPaymentPaid({
          registration,
          paymentId,
          orderId,
          razorpay: getRazorpay(),
        });
    } else if (
      event.event === "payment.failed" &&
      registration.paymentStatus !== "PAID"
    ) {
      await Registration.findOneAndUpdate(
        { _id: registration._id, paymentStatus: { $ne: "PAID" } },
        {
          $set: {
            paymentStatus: "FAILED",
            paymentFailureReason: String(
              paymentEntity?.error_description || "Payment failed",
            ).slice(0, 500),
          },
        },
      );
    }
    res.json({ received: true });
  } catch (error) {
    logRazorpayError("process webhook", error);
    next(error);
  }
});

export async function statusHandler(req, res, next) {
  try {
    if (!mongoose.isValidObjectId(req.params.id))
      return res.status(400).json({ error: "Invalid registration ID." });
    const registration = await Registration.findById(req.params.id).select(
      "fullName paymentAmount paymentStatus registrationStatus razorpayPaymentId createdAt",
    );
    if (!registration)
      return res.status(404).json({ error: "Registration not found." });
    res.json({
      registration: {
        id: registration._id,
        fullName: registration.fullName,
        paymentAmount: registration.paymentAmount,
        paymentStatus: registration.paymentStatus,
        registrationStatus: registration.registrationStatus,
        paymentReferenceId: registration.razorpayPaymentId,
        createdAt: registration.createdAt,
      },
    });
  } catch (error) {
    next(error);
  }
}

export default router;
