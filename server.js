import "dotenv/config";
import { fileURLToPath } from "node:url";
import express from "express";
import cors from "cors";
import helmet from "helmet";
import cookieParser from "cookie-parser";
import morgan from "morgan";
import rateLimit from "express-rate-limit";
import { connectDB, isMongoAvailabilityError } from "./config/db.js";
import registrationsRouter from "./routes/registrations.js";
import adminRouter from "./routes/admin.js";
import paymentRouter, { statusHandler } from "./routes/payment.js";

const app = express();
const faviconPath = fileURLToPath(new URL("./public/favicon.png", import.meta.url));
const port = Number(process.env.PORT || 3001);
const host = process.env.HOST;
if (!process.env.MONGODB_URI || !process.env.JWT_SECRET)
  throw new Error("MONGODB_URI and JWT_SECRET must be configured.");

const defaultOrigins = [
  "http://localhost:5173",
  "https://cricket-registration-frontend-b.onrender.com",
  "https://cricket-registration-frontend-b.vercel.app",
];
const configuredOrigins = (process.env.FRONTEND_ORIGIN || "")
  .split(",")
  .map((origin) => origin.trim())
  .filter(Boolean);
const allowedOrigins = [...new Set([...configuredOrigins, ...defaultOrigins])];

async function ensureDatabase(req, res, next) {
  try {
    await connectDB();
    next();
  } catch (error) {
    console.error(`[MongoDB] ${req.method} ${req.originalUrl} unavailable:`, {
      name: error?.name,
      message: error?.message,
      code: error?.code,
      codeName: error?.codeName,
    });
    res.status(503).json({ error: "Database is temporarily unavailable." });
  }
}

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
app.get("/", (req, res) =>
  res.json({
    success: true,
    message: "Cricket Registration API is running",
  }),
);
app.get("/favicon.ico", (req, res) => res.sendFile(faviconPath));
app.get("/health", (req, res) => res.json({ ok: true }));
app.get("/api/health", (req, res) => res.json({ ok: true }));
app.use("/api/registrations", ensureDatabase, registrationsRouter);
app.use("/api/payment", ensureDatabase, paymentRouter);
app.get("/api/registration/:id/status", ensureDatabase, statusHandler);
app.use("/api/admin", ensureDatabase, adminRouter);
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
    : isMongoAvailabilityError(error)
      ? 503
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

if (process.env.VERCEL !== "1") {
  const onListening = () =>
    console.log(`Cricket API listening on http://${host || "localhost"}:${port}`);

  if (host) app.listen(port, host, onListening);
  else app.listen(port, onListening);
}

export default app;
