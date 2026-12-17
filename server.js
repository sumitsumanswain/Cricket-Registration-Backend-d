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
const host = process.env.HOST || "127.0.0.1";
if (!process.env.MONGODB_URI || !process.env.JWT_SECRET)
  throw new Error("MONGODB_URI and JWT_SECRET must be configured.");

app.use(helmet());
app.use(
  cors({
    origin: process.env.FRONTEND_ORIGIN || "http://localhost:5173",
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
app.get("/api/health", (req, res) => res.json({ ok: true }));
app.use("/api/registrations", registrationsRouter);
app.use("/api/payment", paymentRouter);
app.get("/api/registration/:id/status", statusHandler);
app.use("/api/admin", adminRouter);
app.use((req, res) => res.status(404).json({ error: "Not found." }));
app.use((error, req, res, next) => {
  console.error(error);
  res.status(error.statusCode || 500).json({ error: error.statusCode ? error.message : "Internal server error." });
});

try {
  await mongoose.connect(process.env.MONGODB_URI, {
    serverSelectionTimeoutMS: 5000,
  });
  app.listen(port, host, () =>
    console.log(`Cricket API listening on http://${host}:${port}`),
  );
} catch (error) {
  console.error(
    "MongoDB connection failed. Check MONGODB_URI and confirm MongoDB is running.",
  );
  console.error(error.message);
  process.exitCode = 1;
}
