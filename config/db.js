import mongoose from "mongoose";

let connectionPromise;

// A request must never sit in Mongoose's command buffer while the driver is
// disconnected. The database middleware is responsible for establishing a
// connection, so buffered model operations only hide the real outage.
mongoose.set("bufferCommands", false);

const connectionOptions = {
  serverSelectionTimeoutMS: 10000,
  connectTimeoutMS: 10000,
  socketTimeoutMS: 45000,
  maxPoolSize: 10,
  minPoolSize: 0,
  heartbeatFrequencyMS: 10000,
};

function getMongoTarget(uri = process.env.MONGODB_URI) {
  if (!uri) return "missing";
  try {
    const parsed = new URL(uri);
    return `${parsed.protocol}//${parsed.hostname}${parsed.port ? `:${parsed.port}` : ""}${parsed.pathname}`;
  } catch {
    return "invalid-uri";
  }
}

function getMongoState() {
  return mongoose.STATES[mongoose.connection.readyState] || "unknown";
}

export function getMongoDiagnostics() {
  return {
    state: getMongoState(),
    readyState: mongoose.connection.readyState,
    target: getMongoTarget(),
  };
}

export function getMongoFailureCode(error) {
  const message = `${error?.message || ""} ${error?.cause?.message || ""}`.toLowerCase();
  if (!process.env.MONGODB_URI) return "MONGODB_URI_MISSING";
  if (error?.code === 18 || /authentication failed|bad auth|auth failed/.test(message)) {
    return "MONGODB_AUTHENTICATION_FAILED";
  }
  if (/querysrv|enotfound|dns|srv record/.test(message)) {
    return "MONGODB_DNS_LOOKUP_FAILED";
  }
  if (/timed out|timeout|econnrefused|network|server selection/.test(message)) {
    return "MONGODB_NETWORK_UNAVAILABLE";
  }
  return "MONGODB_CONNECTION_FAILED";
}

export function isMongoAvailabilityError(error) {
  return [
    "MongooseServerSelectionError",
    "MongoServerSelectionError",
    "MongoNetworkError",
    "MongoNetworkTimeoutError",
    "MongoTimeoutError",
    "MongoNotConnectedError",
  ].includes(error?.name) || error?.code === 18;
}

function logConnectionError(error) {
  const servers = error?.reason?.servers;
  const serverErrors = servers instanceof Map
    ? [...servers.entries()].map(([address, server]) => ({
        address,
        type: server?.type,
        error: server?.error?.message,
        code: server?.error?.code,
        codeName: server?.error?.codeName,
      }))
    : undefined;

  console.error("[MongoDB] connection failed:", {
    target: getMongoTarget(),
    name: error?.name,
    message: error?.message,
    code: error?.code,
    codeName: error?.codeName,
    causeCode: error?.cause?.code,
    causeCodeName: error?.cause?.codeName,
    causeMessage: error?.cause?.message,
    serverErrors,
  });
}

mongoose.connection.on("error", (error) => {
  logConnectionError(error);
});

mongoose.connection.on("disconnected", () => {
  console.error("[MongoDB] disconnected.");
  // Allow the next database-dependent request to establish a fresh connection
  // instead of reusing a resolved promise from the old connection.
  connectionPromise = undefined;
});

mongoose.connection.on("reconnected", () => {
  console.log("[MongoDB] reconnected.");
});

export function connectDB() {
  if (!process.env.MONGODB_URI) {
    const error = new Error("MONGODB_URI must be configured.");
    error.statusCode = 503;
    return Promise.reject(error);
  }

  if (mongoose.connection.readyState === 1) {
    return Promise.resolve(mongoose.connection);
  }

  // A previous request can arrive while Mongoose is still completing its
  // initial connection. Reuse that promise instead of opening another pool.
  if (mongoose.connection.readyState === 2 && connectionPromise) {
    return connectionPromise;
  }

  // Do not reuse a promise left behind by a failed/disconnected connection.
  if (mongoose.connection.readyState === 0) connectionPromise = undefined;

  if (!connectionPromise) {
    console.log(`[MongoDB] connecting to ${getMongoTarget()}...`);
    connectionPromise = mongoose
      .connect(process.env.MONGODB_URI, connectionOptions)
      .then(() => {
        console.log("[MongoDB] connected.");
        return mongoose.connection;
      })
      .catch((error) => {
        connectionPromise = undefined;
        error.statusCode = 503;
        error.publicMessage = "Database is temporarily unavailable.";
        logConnectionError(error);
        throw error;
      });
  }

  return connectionPromise;
}

export function isMongoConnected() {
  return mongoose.connection.readyState === 1;
}

export async function checkMongoHealth() {
  const startedAt = Date.now();
  const connection = await connectDB();
  await connection.db.admin().ping();
  return {
    ok: true,
    ...getMongoDiagnostics(),
    durationMs: Date.now() - startedAt,
  };
}
