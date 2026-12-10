import swaggerJsdoc from "swagger-jsdoc";
import { environmentConfig } from "./environment";

// Public address of the API: PUBLIC_API_URL if set, else the Vercel
// production domain when running there.
const productionUrl =
  process.env.PUBLIC_API_URL ||
  (process.env.VERCEL_PROJECT_PRODUCTION_URL
    ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`
    : "https://tajneed-oyo-api.vercel.app");

const options: swaggerJsdoc.Options = {
  definition: {
    openapi: "3.0.0",
    info: {
      title: "Tajneed OYO API",
      version: "1.0.0",
      description: "API documentation for Tajneed OYO Management System",
      contact: {
        name: "API Support",
      },
    },
    servers: [
      {
        url: `${productionUrl}/${environmentConfig.API_VERSION}`,
        description: "Production server",
      },
      {
        url: `http://localhost:${environmentConfig.PORT}/${environmentConfig.API_VERSION}`,
        description: "Development server",
      },
    ],
    components: {
      securitySchemes: {
        bearerAuth: {
          type: "http",
          scheme: "bearer",
          bearerFormat: "JWT",
          description: "Enter your JWT token",
        },
      },
      schemas: {
        Error: {
          type: "object",
          properties: {
            status: {
              type: "string",
              example: "error",
            },
            message: {
              type: "string",
              example: "Error message",
            },
          },
        },
        Success: {
          type: "object",
          properties: {
            status: {
              type: "string",
              example: "success",
            },
            message: {
              type: "string",
              example: "Operation successful",
            },
            data: {
              type: "object",
            },
          },
        },
      },
    },
    security: [
      {
        bearerAuth: [],
      },
    ],
  },
  apis: [
    "./src/routes/*.ts",
    "./src/controllers/*.ts",
    "./src/lib/types/DTOs/*.ts",
  ],
};

export const swaggerSpec = swaggerJsdoc(options);
