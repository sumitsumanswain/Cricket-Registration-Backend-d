import mongoose from "mongoose";

let connectionPromise;

const connectionOptions = {
  serverSelectionTimeoutMS: 10000,
  connectTimeoutMS: 10000,
  socketTimeoutMS: 45000,
};

function logConnectionError(error) {
  console.error("[MongoDB] connection failed:", {
    name: error?.name,
    message: error?.message,
    code: error?.code,
  });
}

mongoose.connection.on("error", (error) => {
  logConnectionError(error);
});

mongoose.connection.on("disconnected", () => {
  console.error("[MongoDB] disconnected.");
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
