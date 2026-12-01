import { StandardMeter, StandardTracer } from "@devopsplaybook.io/otel-utils";
import { StandardTracerFastifyRegisterHooks } from "@devopsplaybook.io/otel-utils-fastify";
import fastifyStatic from "@fastify/static";
import Fastify from "fastify";
import { watchFile } from "fs-extra";
import * as path from "path";
import { Config } from "./Config";
import {
  OTelLogger,
  OTelSetMeter,
  OTelSetTracer,
  OTelTracer,
} from "./OTelContext";
import {
  AuthInit,
  AuthSetOTel,
  DbUtilsInit,
  DbUtilsSetOTel,
  UsersApiTokensDataSetOTel,
  UsersDataSetOTel,
} from "@devopsplaybook.io/common-utils";
import { RegisterUsersRoutesWithLoginThrottle } from "./users/LoginThrottle";
import { BooksRoutes } from "./books/BooksRoutes";
import { SectionsRoutes } from "./sections/SectionsRoutes";
import { PropertiesRoutes } from "./properties/PropertiesRoutes";
import { BookAttributesRoutes } from "./attributes/BookAttributesRoutes";
import { BookAnalysisInit } from "./analysis/BookAnalysis";
import { BookAnalysisRoutes } from "./analysis/BookAnalysisRoutes";
import { LlmClientInit } from "./analysis/LlmClient";
import { LlmRoutes } from "./analysis/LlmRoutes";
import { MediaRoutes } from "./media/MediaRoutes";
import { LegacyMetadataMigrate } from "./utils/LegacyMetadata";
import { RegisterSecurityHeaders } from "./SecurityHeaders";
import { StaticCacheControl } from "./StaticFiles";
import { RegisterErrorHandler } from "./ErrorHandler";
import { RegisterCors } from "./Cors";

import fastifyCompress from "@fastify/compress";
import fastifyMultipart from "@fastify/multipart";

const logger = OTelLogger().createModuleLogger("app");

logger.info("====== Starting Storywriter Server ======");

Promise.resolve().then(async () => {
  //
  const config = new Config();
  await config.reload();
  watchFile(config.CONFIG_FILE, () => {
    logger.info(`Config updated: ${config.CONFIG_FILE}`);
    config.reload();
  });

  OTelSetTracer(new StandardTracer(config));
  OTelSetMeter(new StandardMeter(config));
  OTelLogger().initOTel(config);

  DbUtilsSetOTel(OTelTracer(), OTelLogger());

  const span = OTelTracer().startSpan("init");

  // Convert pre-v0.2.0 metadata table (key/value) to the common-utils schema
  // (type/value/dateCreated) before DbUtilsInit queries it.
  await LegacyMetadataMigrate(config);

  // Initialize database (runs migrations automatically)
  await DbUtilsInit(
    span,
    config,
    path.join(__dirname, `../sql/${config.DATABASE_TYPE}`),
  );

  // Initialize auth (loads/generates JWT key from metadata table)
  AuthSetOTel(OTelTracer());
  UsersDataSetOTel(OTelTracer());
  UsersApiTokensDataSetOTel(OTelTracer());
  await AuthInit(span, config, []);

  LlmClientInit(config);
  await BookAnalysisInit(config);

  span.end();

  // APIs

  const fastify = Fastify({
    logger: {
      level: "error",
    },
    // Only trust X-Forwarded-For when the deployment declares it runs behind
    // a trusted reverse proxy (see docs/specs/USERS.md).
    trustProxy: config.TRUST_PROXY,
  });

  RegisterErrorHandler(fastify);

  RegisterSecurityHeaders(fastify, path.join(__dirname, "../web"));

  await fastify.register(fastifyCompress, {
    global: true,
    threshold: 1024,
    encodings: ["gzip", "deflate"],
  });

  await fastify.register(fastifyMultipart, {
    limits: {
      fileSize: config.IMPORT_MAX_UPLOAD_BYTES,
    },
  });

  await RegisterCors(fastify, config);

  StandardTracerFastifyRegisterHooks(fastify, OTelTracer(), OTelLogger(), {
    ignoreList: ["GET-/api/status"],
  });

  fastify.get("/api/status", async () => {
    return { started: true };
  });

  // Register common-utils users routes (session, CRUD, password) behind a
  // per-IP login throttle
  await RegisterUsersRoutesWithLoginThrottle(fastify, config);

  await fastify.register(
    async (instance) => {
      await new BooksRoutes(config).getRoutes(instance);
    },
    { prefix: "/api/books" },
  );

  await fastify.register(
    async (instance) => {
      await new SectionsRoutes(config).getRoutes(instance);
    },
    { prefix: "/api/sections" },
  );

  await fastify.register(
    async (instance) => {
      await new PropertiesRoutes().getRoutes(instance);
    },
    { prefix: "/api/properties" },
  );

  await fastify.register(
    async (instance) => {
      await new BookAttributesRoutes().getRoutes(instance);
    },
    { prefix: "/api/book-attributes" },
  );

  await fastify.register(
    async (instance) => {
      await new BookAnalysisRoutes(config).getRoutes(instance);
    },
    { prefix: "/api/books" },
  );

  await fastify.register(
    async (instance) => {
      await new MediaRoutes(config).getRoutes(instance);
    },
    { prefix: "/api/books" },
  );

  await fastify.register(
    async (instance) => {
      await new LlmRoutes().getRoutes(instance);
    },
    { prefix: "/api/llm" },
  );

  fastify.register(fastifyStatic, {
    root: path.join(__dirname, "../web"),
    prefix: "/",
    etag: true,
    lastModified: true,
    cacheControl: false,
    setHeaders: StaticCacheControl,
  });

  fastify.setNotFoundHandler((request, reply) => {
    if (
      request.raw.url &&
      !request.raw.url.startsWith("/api/") &&
      !path.extname(request.raw.url)
    ) {
      reply.header("Cache-Control", "no-cache");
      return (reply as any).sendFile("index.html");
    }
    reply.status(404).send({ error: "Not Found" });
  });

  fastify.listen({ port: config.API_PORT, host: "0.0.0.0" }, (err) => {
    if (err) {
      logger.error("Error starting API", err);
      process.exit(1);
    }
    logger.info("API Listening");

    // Graceful shutdown: stop accepting connections, let in-flight requests
    // finish, then exit (a force-exit timer guards against a hung close).
    const shutdown = (signal: string) => {
      logger.info(`${signal} received, shutting down`);
      const forceExit = setTimeout(() => process.exit(0), 10000);
      forceExit.unref();
      fastify
        .close()
        .then(() => process.exit(0))
        .catch((closeErr) => {
          logger.error("Error during shutdown", closeErr);
          process.exit(1);
        });
    };
    process.on("SIGTERM", () => shutdown("SIGTERM"));
    process.on("SIGINT", () => shutdown("SIGINT"));
  });
});
