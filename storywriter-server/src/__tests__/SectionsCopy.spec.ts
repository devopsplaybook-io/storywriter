import { TestServer, TestUser } from "./TestServer";

describe("Sections — copy duplicates section-type labels", () => {
  let server: TestServer;
  let admin: TestUser;
  let owner: TestUser;
  let bookId: string;
  let propertyId: string;

  beforeAll(async () => {
    server = new TestServer();
    await server.init();
    admin = await server.createUser("copy-admin", "admin");
    owner = await server.createUser("copy-owner", "user", admin.token);
    const book = await server.createBook(owner.token, "Copy Book");
    bookId = book.id;
    const props = await server.inject(
      "GET",
      `/api/properties?bookId=${bookId}`,
      owner.token,
    );
    propertyId = JSON.parse(props.body)[0].id;
  });

  afterAll(async () => {
    await server.close();
  });

  async function addSection(parentId: string, title: string, type = "text") {
    const res = await server.inject("POST", "/api/sections", owner.token, {
      bookId,
      parentId,
      type,
      title,
      content: `Content of ${title}`,
    });
    expect(res.statusCode).toBe(201);
    return JSON.parse(res.body);
  }

  async function assignLabels(sectionId: string, value: string) {
    const res = await server.inject(
      "PUT",
      `/api/properties/section/${sectionId}`,
      owner.token,
      { propertyId, value },
    );
    expect(res.statusCode).toBe(200);
  }

  async function readValue(sectionId: string): Promise<string | null> {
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

  it("copies the labels of the whole subtree and keeps AI notes empty", async () => {
    const root = await server.getRootSection(owner.token, bookId);
    const part = await addSection(root.id, "Part", "container");
    const scene = await addSection(part.id, "Scene");
    await assignLabels(part.id, "Chapter");
    await assignLabels(scene.id, "Chapter,Scene");

    const res = await server.inject(
      "POST",
      `/api/sections/${part.id}/copy`,
      owner.token,
      { targetParentId: root.id, orderIndex: 0 },
    );
    expect(res.statusCode).toBe(201);
    const partCopy = JSON.parse(res.body);
    expect(partCopy.title).toBe("Part (copy)");
    expect(partCopy.analysis).toBe("");

    const sectionsRes = await server.inject(
      "GET",
      `/api/sections?bookId=${bookId}`,
      owner.token,
    );
    const sections = JSON.parse(sectionsRes.body);
    const sceneCopy = sections.find(
      (s: { parentId: string; title: string }) =>
        s.parentId === partCopy.id && s.title === "Scene (copy)",
    );
    expect(sceneCopy).toBeDefined();
    expect(sceneCopy.analysis).toBe("");

    expect(await readValue(partCopy.id)).toBe("Chapter");
    expect(await readValue(sceneCopy.id)).toBe("Chapter,Scene");
  });

  async function addSectionAt(
    parentId: string,
    title: string,
    orderIndex: number,
    type = "text",
  ) {
    const res = await server.inject("POST", "/api/sections", owner.token, {
      bookId,
      parentId,
      type,
      title,
      orderIndex,
    });
    expect(res.statusCode).toBe(201);
    return JSON.parse(res.body);
  }

  async function siblingOrder(
    parentId: string,
  ): Promise<{ id: string; orderIndex: number }[]> {
    return server.query(
      'SELECT "id", "orderIndex" FROM sections WHERE "parentId" = ? ORDER BY "orderIndex"',
      [parentId],
    );
  }

  async function orderedContainer() {
    const root = await server.getRootSection(owner.token, bookId);
    const container = await addSectionAt(root.id, "Ordered", 0, "container");
    const a = await addSectionAt(container.id, "A", 0);
    const b = await addSectionAt(container.id, "B", 1);
    const c = await addSectionAt(container.id, "C", 2);
    return { container, items: [a, b, c] };
  }

  it.each([0, 1, 2])(
    "copy at position %i yields unique contiguous sibling indices",
    async (position) => {
      const { container, items } = await orderedContainer();
      const source = items[position];

      const res = await server.inject(
        "POST",
        `/api/sections/${source.id}/copy`,
        owner.token,
        { targetParentId: container.id, orderIndex: position },
      );
      expect(res.statusCode).toBe(201);
      const copy = JSON.parse(res.body);

      const rows = await siblingOrder(container.id);
      expect(rows.map((r) => r.orderIndex)).toEqual([0, 1, 2, 3]);
      expect(rows[position].id).toBe(copy.id);
    },
  );

  it("clamps an out-of-range index to the end of the sibling list", async () => {
    const { container, items } = await orderedContainer();

    const res = await server.inject(
      "POST",
      `/api/sections/${items[2].id}/copy`,
      owner.token,
      { targetParentId: container.id, orderIndex: 99 },
    );
    expect(res.statusCode).toBe(201);
    const copy = JSON.parse(res.body);

    const rows = await siblingOrder(container.id);
    expect(rows.map((r) => r.orderIndex)).toEqual([0, 1, 2, 3]);
    expect(rows[3].id).toBe(copy.id);
  });

  it("copies a deep subtree into a parent with existing siblings without collisions", async () => {
    const root = await server.getRootSection(owner.token, bookId);
    const container = await addSectionAt(root.id, "Deep", 0, "container");
    const a = await addSectionAt(container.id, "A", 0, "container");
    await addSectionAt(a.id, "X", 0);
    await addSectionAt(a.id, "Y", 1);
    const b = await addSectionAt(container.id, "B", 1);

    const res = await server.inject(
      "POST",
      `/api/sections/${a.id}/copy`,
      owner.token,
      { targetParentId: container.id, orderIndex: 1 },
    );
    expect(res.statusCode).toBe(201);
    const copy = JSON.parse(res.body);

    const rows = await siblingOrder(container.id);
    expect(rows.map((r) => r.orderIndex)).toEqual([0, 1, 2]);
    expect(rows[1].id).toBe(copy.id);
    expect(rows[2].id).toBe(b.id);

    const childRows = await siblingOrder(copy.id);
    expect(childRows.map((r) => r.orderIndex)).toEqual([0, 1]);
  });
});
