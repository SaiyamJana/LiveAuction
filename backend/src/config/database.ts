import mongoose from "mongoose";

export async function connectDB(): Promise<void> {
  const uri = process.env.MONGODB_URI;
  if (!uri) {
    throw new Error("MONGODB_URI is not set in the environment");
  }

  mongoose.connection.on("error", (err) => {
    console.error("MongoDB runtime error:", err.name);
  });
  mongoose.connection.on("disconnected", () => {
    console.warn("MongoDB disconnected");
  });

  try {
    await mongoose.connect(uri, {
      // Bids, finalize and admin transactions can overlap with page loads; the default pool of 5 queues them.
      maxPoolSize: Number(process.env.MONGO_MAX_POOL) || 20,
      // Keep a few sockets warm so the first bid after a quiet period does not pay a TLS handshake.
      minPoolSize: Number(process.env.MONGO_MIN_POOL) || 3,
      maxIdleTimeMS: 5 * 60_000,
      serverSelectionTimeoutMS: 10_000,
      socketTimeoutMS: 45_000,
    });
    console.log("MongoDB connected");
  } catch (err) {
    // Log only the error name/message, never the connection string
    const e = err as Error;
    console.error(`MongoDB connection failed: ${e.name}`);
    process.exit(1);
  }
}