import dotenv from "dotenv";
import path from "path";

// Load .env.local first, then fall back to .env
dotenv.config({ path: path.resolve(process.cwd(), ".env.local") });
dotenv.config({ path: path.resolve(process.cwd(), ".env") });

export const environmentConfig = {
  // True on Vercel: no long-running process and a read-only filesystem, so
  // no in-process timers and no log files.
  IS_SERVERLESS: Boolean(process.env.VERCEL),
  PORT: process.env.PORT || 4000,
  NODE_ENV: process.env.NODE_ENV || "development",
  API_VERSION: process.env.API_VERSION || "v1",

  DATABASE: {
    MONGODB_URI:
      process.env.MONGODB_URI || "mongodb://localhost:27017/attendance_system",
    MAX_POOL_SIZE: parseInt(process.env.DB_MAX_POOL_SIZE || "10"),
    RETRY_WRITES: process.env.DB_RETRY_WRITES === "true",
    CONNECTION_TIMEOUT: parseInt(process.env.DB_CONNECTION_TIMEOUT || "10000"),
    KEEPALIVE: process.env.DB_KEEPALIVE === "true",
    OPTIONS: {
      useNewUrlParser: true,
      useUnifiedTopology: true,
      retryWrites: true,
    },
  },

  AUTH: {
    JWT_SECRET: process.env.JWT_SECRET || "fallback_secret_key",
    JWT_EXPIRATION: process.env.JWT_EXPIRATION || "24h",
    REFRESH_TOKEN_EXPIRATION: process.env.REFRESH_TOKEN_EXPIRATION || "7d",
    PASSWORD_SALT_ROUNDS: parseInt(process.env.PASSWORD_SALT_ROUNDS || "10"),
    TOKEN_HEADER: process.env.TOKEN_HEADER || "Authorization",
  },

  LOGGING: {
    LEVEL: process.env.LOG_LEVEL || "info",
    FILE_SIZE: process.env.LOG_FILE_SIZE || "10m",
    MAX_FILES: process.env.LOG_MAX_FILES || "5",
    LOG_TO_CONSOLE: process.env.LOG_TO_CONSOLE === "true",
    LOG_TO_FILE: process.env.LOG_TO_FILE === "true",
    LOG_PATH: process.env.LOG_PATH || "./logs",
  },

  // Security Configuration
  SECURITY: {
    CORS_ORIGIN: process.env.CORS_ORIGIN || "*",
    RATE_LIMIT_WINDOW_MS: parseInt(
      process.env.RATE_LIMIT_WINDOW_MS || "900000"
    ), // 15 minutes
    // Per device per window. A check-in desk makes ~5 requests per person
    // checked in, so this must comfortably cover a whole meeting.
    RATE_LIMIT_MAX: parseInt(process.env.RATE_LIMIT_MAX || "1000"),
    // Shared secret for GET /v1/jobs/<name>. Vercel Cron sends it as
    // "Authorization: Bearer <CRON_SECRET>". Unset = job endpoint refuses.
    CRON_SECRET: process.env.CRON_SECRET,
    // Proxy hops in front of the API (Vercel / Azure front end = 1).
    TRUST_PROXY_HOPS: parseInt(process.env.TRUST_PROXY_HOPS || "1"),
    ENABLE_HTTPS: process.env.ENABLE_HTTPS === "true",
    SSL_KEY_PATH: process.env.SSL_KEY_PATH,
    SSL_CERT_PATH: process.env.SSL_CERT_PATH,
    HELMET_ENABLED: process.env.HELMET_ENABLED !== "false",
    XSS_PROTECTION: process.env.XSS_PROTECTION !== "false",
  },

  // Email Configuration
  EMAIL: {
    SMTP_HOST: process.env.SMTP_HOST,
    SMTP_PORT: parseInt(process.env.SMTP_PORT || "587"),
    SMTP_USER: process.env.SMTP_USER,
    // Google shows app passwords in groups of four ("abcd efgh ..."); the
    // spaces are not part of the password.
    SMTP_PASS: /gmail\.com$/i.test(process.env.SMTP_HOST ?? "")
      ? process.env.SMTP_PASS?.replace(/\s+/g, "")
      : process.env.SMTP_PASS,
    // Sender shown on emails, e.g. "MKA Oyo Tajneed <sender@gmail.com>".
    FROM_EMAIL: process.env.FROM_EMAIL || "abdulqaharolajide@gmail.com",
    // Where officers' replies go (Reply-To), when the sending mailbox is not
    // one that is read. Also the default recipient of admin emails.
    CONTACT_EMAIL: process.env.CONTACT_EMAIL?.trim() || undefined,
    // Comma-separated list that receives meeting summaries and the monthly
    // consecutive-absence report. Falls back to CONTACT_EMAIL, then FROM_EMAIL.
    ADMIN_NOTIFICATION_EMAILS: (
      process.env.ADMIN_NOTIFICATION_EMAILS ||
      process.env.CONTACT_EMAIL ||
      process.env.FROM_EMAIL ||
      "abdulqaharolajide@gmail.com"
    )
      .split(",")
      .map((email) => email.trim())
      .filter(Boolean),
    // Seeded officers get placeholder addresses on this domain until their
    // real email is captured. Mail is never sent to these addresses.
    PLACEHOLDER_EMAIL_DOMAIN:
      process.env.PLACEHOLDER_EMAIL_DOMAIN || "mkaoyoilaqa.org",
  },

  // Meetings, imarah (term) and scheduler configuration
  MEETINGS: {
    // All scheduling and date maths run in this timezone, regardless of the
    // server's own clock (Azure runs in UTC). Lagos is WAT, UTC+1, no DST.
    TIMEZONE: process.env.APP_TIMEZONE || "Africa/Lagos",
    // First day of the current imarah. Absence tracking ignores meetings
    // held before this date so a new Amila starts with a clean slate.
    IMARAH_START_DATE: process.env.IMARAH_START_DATE || "2026-11-01",
    // In-process timers (node-cron). Off on Vercel, where Vercel Cron calls
    // the job endpoint instead; set SCHEDULER_ENABLED=false to turn them off
    // on a second server so jobs don't run twice.
    IN_PROCESS_SCHEDULER:
      !process.env.VERCEL && process.env.SCHEDULER_ENABLED !== "false",
    // Monthly Ilaqa meeting holds on the second Saturday of each month.
    AUTO_CREATE_MONTHLY: process.env.AUTO_CREATE_MONTHLY_MEETINGS !== "false",
    DEFAULT_LOCATION: process.env.MEETING_DEFAULT_LOCATION || "Ilaqa Office",
    // Monthly meetings start at 6pm Lagos time.
    DEFAULT_START_TIME: process.env.MEETING_DEFAULT_START_TIME || "18:00",
    DEFAULT_END_TIME: process.env.MEETING_DEFAULT_END_TIME || "20:00",
    // Officers who miss this many consecutive held meetings are flagged.
    CONSECUTIVE_ABSENCE_LIMIT: parseInt(
      process.env.CONSECUTIVE_ABSENCE_LIMIT || "3"
    ),
    // Absentees are marked this many hours after a meeting's end time, so
    // late arrivals can still be checked in first.
    ABSENCE_GRACE_HOURS: parseInt(process.env.ABSENCE_GRACE_HOURS || "4"),
  },

  // Cache Configuration (if using Redis or similar)
  CACHE: {
    ENABLED: process.env.CACHE_ENABLED === "true",
    HOST: process.env.CACHE_HOST || "localhost",
    PORT: parseInt(process.env.CACHE_PORT || "6379"),
    PASSWORD: process.env.CACHE_PASSWORD,
    TTL: parseInt(process.env.CACHE_TTL || "3600"), // 1 hour in seconds
  },
};

interface ConfigValidationError {
  field: string;
  message: string;
}

// Validate critical configurations
export function validateConfig(): ConfigValidationError[] {
  const errors: ConfigValidationError[] = [];

  // Validate Database Configuration
  if (!environmentConfig.DATABASE.MONGODB_URI) {
    errors.push({
      field: "DATABASE.MONGODB_URI",
      message: "MongoDB URI is required",
    });
  }

  // Validate Authentication Configuration
  if (
    environmentConfig.AUTH.JWT_SECRET === "fallback_secret_key" &&
    environmentConfig.NODE_ENV === "production"
  ) {
    errors.push({
      field: "AUTH.JWT_SECRET",
      message: "JWT secret must be set in production environment",
    });
  }

  if (environmentConfig.AUTH.PASSWORD_SALT_ROUNDS < 10) {
    errors.push({
      field: "AUTH.PASSWORD_SALT_ROUNDS",
      message: "Password salt rounds should be at least 10",
    });
  }

  // CORS validation removed - configure CORS_ORIGIN in production for better security

  if (
    environmentConfig.SECURITY.ENABLE_HTTPS &&
    (!environmentConfig.SECURITY.SSL_KEY_PATH ||
      !environmentConfig.SECURITY.SSL_CERT_PATH)
  ) {
    errors.push({
      field: "SECURITY.SSL_PATHS",
      message:
        "SSL key and certificate paths are required when HTTPS is enabled",
    });
  }

  // Validate Rate Limiting
  if (environmentConfig.SECURITY.RATE_LIMIT_WINDOW_MS < 1000) {
    errors.push({
      field: "SECURITY.RATE_LIMIT_WINDOW_MS",
      message: "Rate limit window should be at least 1000ms",
    });
  }

  // Validate Logging Configuration
  if (
    environmentConfig.LOGGING.LOG_TO_FILE &&
    !environmentConfig.LOGGING.LOG_PATH
  ) {
    errors.push({
      field: "LOGGING.LOG_PATH",
      message: "Log path is required when file logging is enabled",
    });
  }

  // Email is optional: with incomplete SMTP settings the API still runs and
  // NotificationService simply skips sending (see isConfigured()). A
  // half-finished email setup must never stop check-in from working.

  // Validate Cache Configuration if enabled
  if (environmentConfig.CACHE.ENABLED && !environmentConfig.CACHE.HOST) {
    errors.push({
      field: "CACHE.HOST",
      message: "Cache host is required when cache is enabled",
    });
  }

  return errors;
}

// Helper function to check if running in production
export function isProduction(): boolean {
  return environmentConfig.NODE_ENV === "production";
}

// Helper function to check if running in development
export function isDevelopment(): boolean {
  return environmentConfig.NODE_ENV === "development";
}

// Helper function to check if running in test
export function isTest(): boolean {
  return environmentConfig.NODE_ENV === "test";
}

// Export the config validation result
export const configValidationErrors = validateConfig();

// Throw error if validation fails in production
if (isProduction() && configValidationErrors.length > 0) {
  throw new Error(
    `Invalid configuration: ${JSON.stringify(configValidationErrors, null, 2)}`
  );
}
