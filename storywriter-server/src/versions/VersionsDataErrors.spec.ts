import { randomUUID } from "crypto";
import { TestServer, TestUser } from "../__tests__/TestServer";

jest.mock("../utils/DbUtils", () => {
  const actual = jest.requireActual("../utils/DbUtils");
  return {
    ...actual,
    DbUtilsQuerySQL: jest.fn(actual.DbUtilsQuerySQL),
  };
});

import {
  VersionsDataListByBook,
  VersionsDataGet,
  VersionsDataGetMeta,
} from "./VersionsData";
import * as DbUtils from "../utils/DbUtils";

const queryMock = DbUtils.DbUtilsQuerySQL as jest.Mock;
const actualQuery = jest.requireActual("../utils/DbUtils").DbUtilsQuerySQL;

function sqlOf(args: unknown[]): string {
  return typeof args[0] === "string" ? args[0] : String(args[1] ?? "");
}

describe("Version read errors surfacing", () => {
  let server: TestServer;
  let admin: TestUser;
  let user: TestUser;
  let bookId: string;

  beforeAll(async () => {
    server = new TestServer();
    await server.init();
    admin = await server.createUser("admin");
    user = await server.createUser("versions-errors-user", "user", admin.token);
    const book = await server.createBook(user.token, "Errors Book");
    bookId = book.id;
  });

  afterAll(async () => {
    queryMock.mockImplementation(actualQuery);
    await server.close();
  });

  afterEach(() => {
    queryMock.mockImplementation(actualQuery);
  });

  describe("data layer", () => {
    it("rethrows list query errors instead of returning []", async () => {
      queryMock.mockImplementationOnce(() =>
        Promise.reject(new Error("db down")),
      );
      await expect(VersionsDataListByBook(bookId)).rejects.toThrow("db down");
    });

    it("rethrows get errors instead of returning null", async () => {
      queryMock.mockImplementationOnce(() =>
        Promise.reject(new Error("db down")),
      );
      await expect(VersionsDataGet(randomUUID())).rejects.toThrow("db down");
    });

    it("rethrows metadata query errors instead of returning null", async () => {
      queryMock.mockImplementationOnce(() =>
        Promise.reject(new Error("db down")),
      );
      await expect(VersionsDataGetMeta(randomUUID())).rejects.toThrow(
        "db down",
      );
    });

    it("keeps a genuine absence as []/null", async () => {
      expect(await VersionsDataListByBook(bookId)).toEqual([]);
      expect(await VersionsDataGet(randomUUID())).toBeNull();
      expect(await VersionsDataGetMeta(randomUUID())).toBeNull();
    });
  });

  describe("routes", () => {
    it("returns 500 when the version storage query fails", async () => {
      queryMock.mockImplementation((...args: unknown[]) => {
        if (sqlOf(args).includes("book_versions")) {
          return Promise.reject(new Error("db down"));
        }
        return actualQuery(...args);
      });

      const list = await server.inject(
        "GET",
        `/api/books/${bookId}/versions`,
        user.token,
      );
      expect(list.statusCode).toBe(500);

      const detail = await server.inject(
        "GET",
        `/api/books/${bookId}/versions/${randomUUID()}`,
        user.token,
      );
      expect(detail.statusCode).toBe(500);

      const snapshot = await server.inject(
        "GET",
        `/api/books/${bookId}/versions/${randomUUID()}/snapshot`,
        user.token,
      );
      expect(snapshot.statusCode).toBe(500);
    });

    it("returns 200 with [] for a book without versions", async () => {
      const res = await server.inject(
        "GET",
        `/api/books/${bookId}/versions`,
        user.token,
      );
      expect(res.statusCode).toBe(200);
      expect(JSON.parse(res.body)).toEqual([]);
    });

    it("returns 404 for an absent version", async () => {
      const missing = randomUUID();
      expect(
        (
          await server.inject(
            "GET",
            `/api/books/${bookId}/versions/${missing}`,
            user.token,
          )
        ).statusCode,
      ).toBe(404);
      expect(
        (
          await server.inject(
            "GET",
            `/api/books/${bookId}/versions/${missing}/snapshot`,
            user.token,
          )
        ).statusCode,
      ).toBe(404);
      expect(
        (
          await server.inject(
            "POST",
            `/api/books/${bookId}/versions/${missing}/restore`,
            user.token,
          )
        ).statusCode,
      ).toBe(404);
    });
  });
});
