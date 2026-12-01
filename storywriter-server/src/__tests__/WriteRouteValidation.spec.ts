import { TestServer, TestUser } from "./TestServer";

describe("Write routes — malformed requests return 400, never 500", () => {
  let server: TestServer;
  let admin: TestUser;
  let owner: TestUser;
  let bookId: string;
  let propertyId: string;
  let rootId: string;
  let sectionId: string;

  beforeAll(async () => {
    server = new TestServer();
    await server.init();
    admin = await server.createUser("validation-admin", "admin");
    owner = await server.createUser("validation-owner", "user", admin.token);
    const book = await server.createBook(owner.token, "Validation Book");
    bookId = book.id;
    rootId = (await server.getRootSection(owner.token, bookId)).id;
    const props = await server.inject(
      "GET",
      `/api/properties?bookId=${bookId}`,
      owner.token,
    );
    propertyId = JSON.parse(props.body)[0].id;
    const sectionRes = await server.inject(
      "POST",
      "/api/sections",
      owner.token,
      { bookId, parentId: rootId, title: "Scene" },
    );
    sectionId = JSON.parse(sectionRes.body).id;
  });

  afterAll(async () => {
    await server.close();
  });

  it("bodyless POST /api/properties returns 400", async () => {
    const res = await server.inject("POST", "/api/properties", owner.token);
    expect(res.statusCode).toBe(400);
    expect(JSON.parse(res.body)).toEqual({ error: "Missing: bookId" });
  });

  it("bodyless POST /api/book-attributes returns 400", async () => {
    const res = await server.inject(
      "POST",
      "/api/book-attributes",
      owner.token,
    );
    expect(res.statusCode).toBe(400);
    expect(JSON.parse(res.body)).toEqual({ error: "Missing: bookId" });
  });

  it("bodyless POST /api/books returns 400", async () => {
    const res = await server.inject("POST", "/api/books", owner.token);
    expect(res.statusCode).toBe(400);
    expect(JSON.parse(res.body)).toEqual({ error: "Missing: Name" });
  });

  it("bodyless PUT /api/books/:id/access returns 400", async () => {
    const res = await server.inject(
      "PUT",
      `/api/books/${bookId}/access`,
      owner.token,
    );
    expect(res.statusCode).toBe(400);
    expect(JSON.parse(res.body)).toEqual({
      error: "Missing: userId or permission",
    });
  });

  it("bodyless PUT /api/sections/:id/order returns 400", async () => {
    const res = await server.inject(
      "PUT",
      `/api/sections/${sectionId}/order`,
      owner.token,
    );
    expect(res.statusCode).toBe(400);
    expect(JSON.parse(res.body)).toEqual({
      error: "Missing or invalid: orderIndex",
    });
  });

  it("POST /api/sections/:id/copy without orderIndex returns 400", async () => {
    const res = await server.inject(
      "POST",
      `/api/sections/${sectionId}/copy`,
      owner.token,
      { targetParentId: rootId },
    );
    expect(res.statusCode).toBe(400);
    expect(JSON.parse(res.body)).toEqual({
      error: "Missing or invalid: orderIndex",
    });
  });

  it("PUT /api/sections/:id/move without orderIndex returns 400", async () => {
    const res = await server.inject(
      "PUT",
      `/api/sections/${sectionId}/move`,
      owner.token,
      { parentId: rootId },
    );
    expect(res.statusCode).toBe(400);
    expect(JSON.parse(res.body)).toEqual({
      error: "Missing or invalid: orderIndex",
    });
  });

  it("bodyless POST /api/sections/:id/ai-action returns 400", async () => {
    const res = await server.inject(
      "POST",
      `/api/sections/${sectionId}/ai-action`,
      owner.token,
    );
    expect(res.statusCode).toBe(400);
    expect(JSON.parse(res.body)).toEqual({ error: "Missing: action" });
  });

  it("bodyless PUT /api/properties/:id is a no-op 200", async () => {
    const res = await server.inject(
      "PUT",
      `/api/properties/${propertyId}`,
      owner.token,
    );
    expect(res.statusCode).toBe(200);
  });
});
