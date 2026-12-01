import * as fs from "fs-extra";
import * as os from "os";
import * as path from "path";
import Fastify, { FastifyInstance } from "fastify";
import fastifyMultipart from "@fastify/multipart";
import fastifyStatic from "@fastify/static";
import { StandardTracer } from "@devopsplaybook.io/otel-utils";
import {
  AuthInit,
  AuthSetOTel,
  DbUtilsExecSQL,
  DbUtilsGetDatabase,
  DbUtilsInit,
  DbUtilsQuerySQL,
  DbUtilsSetOTel,
  UsersApiTokensDataSetOTel,
  UsersDataSetOTel,
} from "@devopsplaybook.io/common-utils";
import { Config } from "../Config";
import { OTelLogger, OTelSetTracer } from "../OTelContext";
import { RegisterUsersRoutesWithLoginThrottle } from "../users/LoginThrottle";
import { BooksRoutes } from "../books/BooksRoutes";
import { SectionsRoutes } from "../sections/SectionsRoutes";
import { PropertiesRoutes } from "../properties/PropertiesRoutes";
import { BookAttributesRoutes } from "../attributes/BookAttributesRoutes";
import { BookAnalysisRoutes } from "../analysis/BookAnalysisRoutes";
import { BookAnalysisInit } from "../analysis/BookAnalysis";
import { LlmClientInit } from "../analysis/LlmClient";
import { MediaRoutes } from "../media/MediaRoutes";
import { RegisterSecurityHeaders } from "../SecurityHeaders";
import { StaticCacheControl } from "../StaticFiles";
import { RegisterErrorHandler } from "../ErrorHandler";
import { RegisterCors } from "../Cors";

const SQL_DIR = path.join(__dirname, "../../sql/sqlite");

export interface TestUser {
  id: string;
  name: string;
  token: string;
}

/**
 * Build a multipart request body for `POST /api/books/:bookId/media` (and the
 * import endpoint) without adding a dependency: a minimal multipart/form-data
 * encoder for a single file field.
 */
export function MultipartFileBody(
  field: string,
  filename: string,
  content: Buffer | string,
  contentType = "application/octet-stream",
): { body: Buffer; contentType: string } {
  const boundary = `----storywirtertest${Math.random().toString(36).slice(2)}`;
  const head = Buffer.from(
    `--${boundary}\r\n` +
      `Content-Disposition: form-data; name="${field}"; filename="${filename}"\r\n` +
      `Content-Type: ${contentType}\r\n\r\n`,
  );
  const tail = Buffer.from(`\r\n--${boundary}--\r\n`);
  const body = Buffer.concat([
    head,
    typeof content === "string" ? Buffer.from(content) : content,
    tail,
  ]);
  return { body, contentType: `multipart/form-data; boundary=${boundary}` };
}

/**
 * Build a tar.gz archive in memory (the same way the exporter does), for
 * import tests: `files` maps archive entry names to contents.
 */
export async function BuildTarGz(
  files: { name: string; content: Buffer | string }[],
): Promise<Buffer> {
  const { TarArchive } = await import("archiver");
  const chunks: Buffer[] = [];
  const archive = new TarArchive({ gzip: true });
  archive.on("data", (chunk: Buffer) => chunks.push(chunk));
  const done = new Promise<void>((resolve, reject) => {
    archive.on("error", reject);
    archive.on("end", () => resolve());
  });
  for (const file of files) {
    archive.append(
      typeof file.content === "string" ? Buffer.from(file.content) : file.content,
      { name: file.name },
    );
  }
  await archive.finalize();
  await done;
  return Buffer.concat(chunks);
}

export interface TestServerOptions {
  trustProxy?: boolean;
  corsPolicyOrigin?: string;
  loginCodeEnabled?: boolean;
  importMaxUploadBytes?: number;
  logger?: false | { level: string; stream: NodeJS.WritableStream };
}

/**
 * Route-level test harness: a Fastify instance backed by a throwaway SQLite
 * database in a temporary DATA_DIR, with the same routes and prefixes as
 * `App.ts`.
 */
export class TestServer {
  public app: FastifyInstance;
  public config: Config;
  public dataDir: string;

  public async init(options: TestServerOptions = {}): Promise<void> {
    this.dataDir = await fs.mkdtemp(
      path.join(os.tmpdir(), "storywriter-test-"),
    );
    this.config = new Config();
    this.config.DATA_DIR = this.dataDir;
    this.config.TMP_DIR = path.join(this.dataDir, "tmp");
    await fs.ensureDir(this.config.TMP_DIR);
    this.config.DATABASE_TYPE = "sqlite";
    this.config.JWT_KEY = "test-jwt-key";
    // Route tests log in several users; the login throttle is exercised
    // explicitly in the RateLimit spec which lowers this knob. The common-utils
    // limiter runs on the same route, so it is raised out of the way here.
    this.config.AUTH_RATE_LIMIT_LOGIN_MAX = 1000;
    this.config.RATE_LIMIT_LOGIN_MAX = 1000;
    this.config.OPENTELEMETRY_COLLECTOR_HTTP_TRACES = "";
    this.config.OPENTELEMETRY_COLLECTOR_HTTP_METRICS = "";
    this.config.OPENTELEMETRY_COLLECTOR_HTTP_LOGS = "";
    this.config.CORS_POLICY_ORIGIN = options.corsPolicyOrigin ?? "";
    this.config.TRUST_PROXY = options.trustProxy === true;
    this.config.LOGIN_CODE_ENABLED = options.loginCodeEnabled === true;
    this.config.IMPORT_MAX_UPLOAD_BYTES =
      options.importMaxUploadBytes ?? this.config.IMPORT_MAX_UPLOAD_BYTES;

    const tracer = new StandardTracer(this.config);
    OTelSetTracer(tracer);
    DbUtilsSetOTel(tracer, OTelLogger());

    const span = tracer.startSpan("test-init");
    await DbUtilsInit(span, this.config, SQL_DIR);
    AuthSetOTel(tracer);
    UsersDataSetOTel(tracer);
    UsersApiTokensDataSetOTel(tracer);
    await AuthInit(span, this.config, []);
    LlmClientInit(this.config);
    await BookAnalysisInit(this.config);
    span.end();

    this.app = Fastify({
      logger: options.logger ?? false,
      trustProxy: this.config.TRUST_PROXY,
    });
    RegisterErrorHandler(this.app);
    RegisterSecurityHeaders(this.app);
    await RegisterCors(this.app, this.config);
    await this.app.register(fastifyMultipart, {
      limits: { fileSize: this.config.IMPORT_MAX_UPLOAD_BYTES },
    });
    // Static web root with an index page, like App.ts serves the SPA; this
    // lets the security-headers and static-caching specs assert headers on
    // non-API responses too. Same per-file cache policy as App.ts.
    const webRoot = path.join(this.dataDir, "web");
    await fs.ensureDir(path.join(webRoot, "_nuxt"));
    await fs.ensureDir(path.join(webRoot, "images"));
    await fs.writeFile(
      path.join(webRoot, "index.html"),
      "<!DOCTYPE html><html><body>storywriter test</body></html>",
    );
    await fs.writeFile(
      path.join(webRoot, "_nuxt", "entry.abc123.js"),
      "// hashed build asset",
    );
    await fs.writeFile(
      path.join(webRoot, "images", "logo.svg"),
      "<svg xmlns=\"http://www.w3.org/2000/svg\" />",
    );
    await this.app.register(fastifyStatic, {
      root: webRoot,
      prefix: "/",
      serve: true,
      etag: true,
      cacheControl: false,
      setHeaders: StaticCacheControl,
    });
    // SPA fallback, like App.ts: extensionless non-API routes get index.html
    this.app.setNotFoundHandler((request, reply) => {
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
    this.app.get("/api/status", async () => ({ started: true }));
    await RegisterUsersRoutesWithLoginThrottle(this.app, this.config);
    await this.app.register(
      async (instance) => {
        await new BooksRoutes(this.config).getRoutes(instance);
      },
      { prefix: "/api/books" },
    );
    await this.app.register(
      async (instance) => {
        await new SectionsRoutes(this.config).getRoutes(instance);
      },
      { prefix: "/api/sections" },
    );
    await this.app.register(
      async (instance) => {
        await new PropertiesRoutes().getRoutes(instance);
      },
      { prefix: "/api/properties" },
    );
    await this.app.register(
      async (instance) => {
        await new BookAttributesRoutes().getRoutes(instance);
      },
      { prefix: "/api/book-attributes" },
    );
    await this.app.register(
      async (instance) => {
        await new BookAnalysisRoutes(this.config).getRoutes(instance);
      },
      { prefix: "/api/books" },
    );
    await this.app.register(
      async (instance) => {
        await new MediaRoutes(this.config).getRoutes(instance);
      },
      { prefix: "/api/books" },
    );
    await this.app.ready();
  }

  /** Create a user. The first call bootstraps the admin (no auth needed). */
  public async createUser(
    name: string,
    role?: "admin" | "user",
    adminToken?: string,
  ): Promise<TestUser> {
    const res = await this.inject("POST", "/api/users", adminToken, {
      name,
      password: "password",
      role,
    });
    if (res.statusCode !== 201) {
      throw new Error(
        `createUser(${name}) failed: ${res.statusCode} ${res.body}`,
      );
    }
    const user = JSON.parse(res.body).user;
    const token = await this.login(name);
    return { id: user.id, name, token };
  }

  public async login(name: string): Promise<string> {
    const res = await this.inject("POST", "/api/users/session", undefined, {
      name,
      password: "password",
    });
    if (res.statusCode !== 201) {
      throw new Error(`login(${name}) failed: ${res.statusCode} ${res.body}`);
    }
    return JSON.parse(res.body).token;
  }

  public async createBook(
    token: string,
    name: string,
  ): Promise<{ id: string; ownerId: string }> {
    const res = await this.inject("POST", "/api/books", token, { name });
    if (res.statusCode !== 201) {
      throw new Error(`createBook(${name}) failed: ${res.statusCode} ${res.body}`);
    }
    return JSON.parse(res.body);
  }

  public async getRootSection(token: string, bookId: string): Promise<any> {
    const res = await this.inject(
      "GET",
      `/api/sections/root?bookId=${bookId}`,
      token,
    );
    if (res.statusCode !== 200) {
      throw new Error(`getRootSection failed: ${res.statusCode} ${res.body}`);
    }
    return JSON.parse(res.body);
  }

  public async exec(sql: string, params: unknown[] = []): Promise<number> {
    return DbUtilsExecSQL(undefined, sql, params);
  }

  /** Run a multi-statement SQL script (e.g. a migration file) on SQLite. */
  public async execMulti(sql: string): Promise<void> {
    DbUtilsGetDatabase().exec(sql);
  }

  public async query(sql: string, params: unknown[] = []): Promise<any[]> {
    return DbUtilsQuerySQL(undefined, sql, params);
  }

  public async inject(
    method: "GET" | "POST" | "PUT" | "DELETE" | "OPTIONS",
    url: string,
    token?: string,
    payload?: unknown,
    extraHeaders?: Record<string, string>,
    remoteAddress?: string,
  ) {
    const headers: Record<string, string> = { ...extraHeaders };
    if (token) {
      headers.authorization = `Bearer ${token}`;
    }
    return this.app.inject({
      method,
      url,
      headers,
      payload: payload as any,
      ...(remoteAddress ? { remoteAddress } : {}),
    });
  }

  /** Upload a media file through the multipart media endpoint. */
  public async uploadMedia(
    token: string,
    bookId: string,
    filename: string,
    content: Buffer | string,
    contentType: string,
  ) {
    const { body, contentType: header } = MultipartFileBody(
      "file",
      filename,
      content,
      contentType,
    );
    return this.app.inject({
      method: "POST",
      url: `/api/books/${bookId}/media`,
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": header,
      },
      payload: body,
    });
  }

  public async close(): Promise<void> {
    if (this.app) {
      await this.app.close();
    }
    try {
      DbUtilsGetDatabase()?.close?.();
    } catch {
      // Ignore double-close errors
    }
    if (this.dataDir) {
      await fs.remove(this.dataDir);
    }
  }
}
