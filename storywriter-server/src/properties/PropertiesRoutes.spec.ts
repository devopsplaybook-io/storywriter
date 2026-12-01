import { TestServer, TestUser } from "../__tests__/TestServer";

describe("Properties — option changes clean stale section values", () => {
  let server: TestServer;
  let admin: TestUser;
  let owner: TestUser;

  beforeAll(async () => {
    server = new TestServer();
    await server.init();
    admin = await server.createUser("properties-admin", "admin");
    owner = await server.createUser("properties-owner", "user", admin.token);
  });

  afterAll(async () => {
    await server.close();
  });

  async function setupBook() {
    const book = await server.createBook(owner.token, "Properties Book");
    const root = await server.getRootSection(owner.token, book.id);
    const props = await server.inject(
      "GET",
      `/api/properties?bookId=${book.id}`,
      owner.token,
    );
    expect(props.statusCode).toBe(200);
    const property = JSON.parse(props.body)[0];
    const sectionRes = await server.inject(
      "POST",
      "/api/sections",
      owner.token,
      { bookId: book.id, parentId: root.id, title: "Scene" },
    );
    expect(sectionRes.statusCode).toBe(201);
    return {
      bookId: book.id as string,
      propertyId: property.id as string,
      sectionId: JSON.parse(sectionRes.body).id as string,
    };
  }

  async function addSection(bookId: string, parentId: string, title: string) {
    const res = await server.inject("POST", "/api/sections", owner.token, {
      bookId,
      parentId,
      title,
    });
    expect(res.statusCode).toBe(201);
    return JSON.parse(res.body).id as string;
  }

  async function setOptions(propertyId: string, options: string[]) {
    const res = await server.inject(
      "PUT",
      `/api/properties/${propertyId}`,
      owner.token,
      { options },
    );
    expect(res.statusCode).toBe(200);
  }

  async function setValue(
    sectionId: string,
    propertyId: string,
    value: string,
  ) {
    const res = await server.inject(
      "PUT",
      `/api/properties/section/${sectionId}`,
      owner.token,
      { propertyId, value },
    );
    expect(res.statusCode).toBe(200);
  }

  async function readValue(
    sectionId: string,
    propertyId: string,
  ): Promise<string | null> {
    const res = await server.inject(
      "GET",
      `/api/properties/section/${sectionId}`,
      owner.token,
    );
    expect(res.statusCode).toBe(200);
    const row = JSON.parse(res.body).find(
      (v: { propertyId: string }) => v.propertyId === propertyId,
    );
    return row ? row.value : null;
  }

  it("renaming an option removes the stale value from sections", async () => {
    const { propertyId, sectionId } = await setupBook();
    await setValue(sectionId, propertyId, "Chapter");

    await setOptions(propertyId, ["Preface"]);

    expect(await readValue(sectionId, propertyId)).toBeNull();
    const rows = await server.query(
      'SELECT "sectionId" FROM section_properties WHERE "sectionId" = ? AND "propertyId" = ?',
      [sectionId, propertyId],
    );
    expect(rows.length).toBe(0);
  });

  it("remove-one + add-one (same length) cleans values that no longer match", async () => {
    const { bookId, propertyId, sectionId } = await setupBook();
    const rootRes = await server.inject(
      "GET",
      `/api/sections/root?bookId=${bookId}`,
      owner.token,
    );
    const second = await addSection(
      bookId,
      JSON.parse(rootRes.body).id,
      "Interlude",
    );

    await setOptions(propertyId, ["Chapter", "Scene"]);
    await setValue(sectionId, propertyId, "Chapter,Scene");
    await setValue(second, propertyId, "Scene");

    await setOptions(propertyId, ["Chapter", "Interlude"]);

    expect(await readValue(sectionId, propertyId)).toBe("Chapter");
    expect(await readValue(second, propertyId)).toBeNull();
  });

  it("a name-only change leaves section values untouched", async () => {
    const { propertyId, sectionId } = await setupBook();
    await setValue(sectionId, propertyId, "Chapter");

    const res = await server.inject(
      "PUT",
      `/api/properties/${propertyId}`,
      owner.token,
      { name: "Genres" },
    );
    expect(res.statusCode).toBe(200);

    expect(await readValue(sectionId, propertyId)).toBe("Chapter");
  });
});
