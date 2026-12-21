import mongoose from "mongoose";

let connectionPromise;

const connectionOptions = {
  serverSelectionTimeoutMS: 10000,
  connectTimeoutMS: 10000,
  socketTimeoutMS: 45000,
};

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
    return Promise.reject(new Error("MONGODB_URI must be configured."));
  }

  if (mongoose.connection.readyState === 1) {
    return Promise.resolve(mongoose.connection);
  }

  if (!connectionPromise) {
    connectionPromise = mongoose
      .connect(process.env.MONGODB_URI, connectionOptions)
      .then(() => {
        console.log("[MongoDB] connected.");
        return mongoose.connection;
      })
      .catch((error) => {
        connectionPromise = undefined;
        logConnectionError(error);
        throw error;
      });
  }

  return connectionPromise;
}
