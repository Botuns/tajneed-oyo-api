import mongoose from "mongoose";
import { environmentConfig } from "./environment";
import { Logger } from "../utils/logger";

export class Database {
  private static logger = new Logger("Database");
  private static listenersAttached = false;

  /**
   * Initialize database connection
   */
  public static async connect(): Promise<void> {
    // Already connected (e.g. a warm serverless instance): reuse it.
    if (mongoose.connection.readyState === 1) return;

    try {
      mongoose.set("strictQuery", true);

      await mongoose.connect(environmentConfig.DATABASE.MONGODB_URI, {
        ...environmentConfig.DATABASE.OPTIONS,
        // Fail fast with a clear error instead of hanging for 30 seconds.
        serverSelectionTimeoutMS: 10000,
      });

      if (!this.listenersAttached) {
        this.setupMongooseEventListeners();
        this.listenersAttached = true;
      }

      this.logger.info("Connected to MongoDB successfully");
    } catch (error: any) {
      // Never log the connection string: it contains the database password.
      this.logger.error("MongoDB connection error:", error?.stack, {
        error: error?.message,
      });
      // Let the caller decide: server.ts exits, the serverless handler
      // answers 503 and retries on the next request.
      throw error;
    }
  }

  /**
   * Close database connection
   */
  public static async disconnect(): Promise<void> {
    try {
      await mongoose.disconnect();
      this.logger.info("Disconnected from MongoDB");
    } catch (error: any) {
      this.logger.error("Error disconnecting from MongoDB:", error?.stack);
      process.exit(1);
    }
  }

  /**
   * Setup mongoose event listeners for monitoring
   */
  private static setupMongooseEventListeners(): void {
    mongoose.connection.on("disconnected", () => {
      this.logger.warn("MongoDB disconnected");
    });

    mongoose.connection.on("reconnected", () => {
      this.logger.info("MongoDB reconnected");
    });

    mongoose.connection.on("error", (error) => {
      this.logger.error("MongoDB error:", error?.stack, {
        error: error?.message,
      });
    });

    // Handle process termination
    process.on("SIGINT", async () => {
      await this.disconnect();
      process.exit(0);
    });
  }

  /**
   * Check database connection status
   */
  public static async healthCheck(): Promise<boolean> {
    try {
      const state = mongoose.connection.readyState;
      return state === 1; // 1 = connected
    } catch (error: any) {
      this.logger.error("Database health check failed:", error?.stack);
      return false;
    }
  }
}
