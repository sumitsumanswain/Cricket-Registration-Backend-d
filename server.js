import "dotenv/config";
import express from "express";
import cors from "cors";
import helmet from "helmet";
import cookieParser from "cookie-parser";
import morgan from "morgan";
import rateLimit from "express-rate-limit";
import mongoose from "mongoose";
import registrationsRouter from "./routes/registrations.js";
import adminRouter from "./routes/admin.js";
import paymentRouter, { statusHandler } from "./routes/payment.js";

const app = express();
const port = Number(process.env.PORT || 3001);
const host = process.env.HOST;
if (!process.env.MONGODB_URI || !process.env.JWT_SECRET)
  throw new Error("MONGODB_URI and JWT_SECRET must be configured.");

const allowedOrigins = (process.env.FRONTEND_ORIGIN || "http://localhost:5173")
  .split(",")
  .map((origin) => origin.trim())
  .filter(Boolean);

mongoose.connection.on("error", (error) => {
  console.error("[MongoDB] connection error:", error.message);
});
mongoose.connection.on("disconnected", () => {
  console.error("[MongoDB] disconnected; Mongoose will retry operations when possible.");
});
mongoose.connection.on("reconnected", () => {
  console.log("[MongoDB] reconnected.");
});

app.use(helmet());
app.use(
  cors({
    origin(origin, callback) {
      if (!origin || allowedOrigins.includes(origin)) return callback(null, true);
      return callback(null, false);
    },
    credentials: true,
  }),
);
app.use("/api/payment/webhook", express.raw({ type: "application/json", limit: "1mb" }));
app.use(express.json({ limit: "8mb" }));
app.use(cookieParser());
app.use(morgan("tiny"));
app.use(
  "/api/admin/login",
  rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 10,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: "Too many login attempts. Please try again later." },
  }),
);
app.get("/health", (req, res) => res.json({ ok: true }));
app.get("/api/health", (req, res) => res.json({ ok: true }));
app.use("/api/registrations", registrationsRouter);
app.use("/api/payment", paymentRouter);
app.get("/api/registration/:id/status", statusHandler);
app.use("/api/admin", adminRouter);
app.use((req, res) => res.status(404).json({ error: "Not found." }));
app.use((error, req, res, next) => {
  console.error(`[API] ${req.method} ${req.originalUrl} failed:`, {
    message: error.message,
    code: error.code,
    statusCode: error.statusCode,
    providerCode: error.error?.code,
    providerDescription: error.error?.description,
  });
  if (res.headersSent) return next(error);
  const statusCode = Number.isInteger(error.statusCode)
    ? error.statusCode
    : error.code === "ECONNRESET" || error.code === "ETIMEDOUT"
      ? 502
      : 500;
  const errorMessage = error.publicMessage ||
    (statusCode === 502
      ? "Payment provider is temporarily unavailable. Please try again."
      : statusCode >= 500
        ? "Internal server error."
        : error.message);
  res.status(statusCode).json({ error: errorMessage });
});

try {
  await mongoose.connect(process.env.MONGODB_URI, {
    serverSelectionTimeoutMS: 5000,
  });
  if (process.env.VERCEL !== "1") {
    const onListening = () =>
      console.log(`Cricket API listening on http://${host || "localhost"}:${port}`);

    if (host) app.listen(port, host, onListening);
    else app.listen(port, onListening);
  }
} catch (error) {
  console.error(
    "MongoDB connection failed. Check MONGODB_URI and confirm MongoDB is running.",
  );
  console.error(error.message);
  process.exitCode = 1;
}

export default app;
