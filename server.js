import "dotenv/config";
import { fileURLToPath } from "node:url";
import express from "express";
import cors from "cors";
import helmet from "helmet";
import cookieParser from "cookie-parser";
import morgan from "morgan";
import rateLimit from "express-rate-limit";
import {
  checkMongoHealth,
  connectDB,
  getMongoDiagnostics,
  getMongoFailureCode,
  isMongoAvailabilityError,
} from "./config/db.js";
import registrationsRouter from "./routes/registrations.js";
import adminRouter from "./routes/admin.js";
import paymentRouter, { statusHandler } from "./routes/payment.js";
import { ensureRegistrationNumbers } from "./utils/registrationNumbers.js";

const app = express();
const faviconPath = fileURLToPath(new URL("./public/favicon.png", import.meta.url));
const port = Number(process.env.PORT || 3001);
// Render routes traffic to the port exposed on all interfaces. Do not allow
// HOST to override this to localhost in production.
const host = "0.0.0.0";
const isVercelServerless = process.env.VERCEL === "1" && !process.env.RENDER_SERVICE_ID;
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

// Keep one request id across the browser and Render logs so a slow Admin
// navigation can be split into network, database, and response time.
app.use((req, res, next) => {
  const startedAt = Date.now();
  const requestId = req.get("x-request-id") || `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  req.requestId = requestId;
  res.setHeader("x-request-id", requestId);
  console.log(`[Request ${requestId}] ${req.method} ${req.originalUrl} started.`);
  res.on("finish", () => {
    console.log(`[Request ${requestId}] ${req.method} ${req.originalUrl} completed in ${Date.now() - startedAt}ms with ${res.statusCode}.`);
  });
  next();
});

async function ensureDatabase(req, res, next) {
  const startedAt = Date.now();
  // An unauthenticated session check is expected on the Admin login page. It
  // does not need MongoDB: requireAdmin will return 401 without a cookie.
  // Avoid making the login page wait for MongoDB server selection or a cold
  // database connection before returning that expected response.
  if (req.path === "/session" && !req.cookies?.admin_token) {
    console.log(`[MongoDB ${req.requestId}] ${req.method} ${req.originalUrl} skipped: no admin cookie.`);
    return next();
  }
  console.log(`[MongoDB ${req.requestId}] ${req.method} ${req.originalUrl} connection check started.`);
  try {
    await connectDB();
    console.log(`[MongoDB ${req.requestId}] ${req.method} ${req.originalUrl} connection ready in ${Date.now() - startedAt}ms.`);
    next();
  } catch (error) {
    console.error(`[MongoDB] ${req.method} ${req.originalUrl} connection check failed after ${Date.now() - startedAt}ms:`, {
      ...getMongoDiagnostics(),
      failureCode: getMongoFailureCode(error),
      name: error?.name,
      message: error?.message,
      code: error?.code,
      codeName: error?.codeName,
    });
    res.status(503).json({
      error: "Database is temporarily unavailable. Please try again.",
      code: "DATABASE_UNAVAILABLE",
    });
  }
}

app.get("/api/health/db", async (req, res) => {
  const startedAt = Date.now();
  try {
    const health = await checkMongoHealth();
    console.log("[MongoDB] readiness check succeeded:", health);
    res.json(health);
  } catch (error) {
    const diagnostics = {
      ok: false,
      ...getMongoDiagnostics(),
      failureCode: getMongoFailureCode(error),
      durationMs: Date.now() - startedAt,
    };
    console.error("[MongoDB] readiness check failed:", {
      ...diagnostics,
      name: error?.name,
      message: error?.message,
      code: error?.code,
      codeName: error?.codeName,
    });
    res.status(503).json({
      ok: false,
      state: diagnostics.state,
      failureCode: diagnostics.failureCode,
      durationMs: diagnostics.durationMs,
      error: "Database is unavailable. Check the server logs for the sanitized MongoDB failure details.",
    });
  }
});

app.use(helmet());
app.use(
  cors({
    origin(origin, callback) {
      if (!origin || allowedOrigins.includes(origin)) return callback(null, true);
      return callback(null, false);
    },
    credentials: true,
    exposedHeaders: ["x-request-id"],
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

if (!isVercelServerless) {
  const onListening = () =>
    console.log(`Cricket API listening on http://${host}:${port}`);

  app.listen(port, host, onListening);

  // Start the Atlas connection during service boot. The first user request
  // can reuse this promise instead of paying the cold-connect cost.
  connectDB()
    .then(async () => {
      await ensureRegistrationNumbers();
      console.log("[MongoDB] existing registration numbers synchronized.");
    })
    .catch(() => {
      console.error("[MongoDB] startup connection failed; requests will return 503 until Atlas is reachable.");
    });
}

export default app;
