import { beforeEach, describe, expect, it, vi } from "vitest";
import { createPinia, setActivePinia } from "pinia";
import {
  ExtractExportErrorMessage,
  useBooksStore,
} from "../stores/books";

vi.mock("../utils/api", () => ({
  default: {
    get: vi.fn(),
    post: vi.fn(),
    put: vi.fn(),
    delete: vi.fn(),
  },
}));

import api from "../utils/api";

const mockedApi = api as unknown as {
  get: ReturnType<typeof vi.fn>;
  post: ReturnType<typeof vi.fn>;
};

function mockDownload() {
  const created: HTMLAnchorElement[] = [];
  const originalCreate = document.createElement.bind(document);
  vi.spyOn(document, "createElement").mockImplementation((tag: string) => {
    const el = originalCreate(tag);
    if (tag === "a") created.push(el as HTMLAnchorElement);
    return el;
  });
  window.URL.createObjectURL = vi.fn(() => "blob:mock-url");
  window.URL.revokeObjectURL = vi.fn();
  return created;
}

describe("books store — exportBook", () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    mockedApi.get.mockReset();
    vi.restoreAllMocks();
  });

  it("requests the export with format and include params", async () => {
    mockDownload();
    mockedApi.get.mockResolvedValueOnce({
      data: new Blob(["x"]),
      headers: { "x-filename": "My_Book.epub" },
    });
    const store = useBooksStore();
    await store.exportBook("b1", "epub", "full");
    expect(mockedApi.get).toHaveBeenCalledWith("/books/b1/export", {
      responseType: "blob",
      params: { format: "epub", include: "full" },
    });
  });

  it("uses the X-Filename header for the download", async () => {
    const created = mockDownload();
    mockedApi.get.mockResolvedValueOnce({
      data: new Blob(["x"]),
      headers: { "x-filename": "My_Book.epub" },
    });
    const store = useBooksStore();
    await store.exportBook("b1", "epub");
    expect(created).toHaveLength(1);
    expect(created[0].download).toBe("My_Book.epub");
  });

  it("falls back to a format-based filename when the header is missing", async () => {
    const created = mockDownload();
    mockedApi.get.mockResolvedValueOnce({
      data: new Blob(["x"]),
      headers: {},
    });
    const store = useBooksStore();
    await store.exportBook("b1", "markdown");
    expect(created).toHaveLength(1);
    expect(created[0].download).toBe("book-export.md");
  });

  it("defaults to the backup archive format", async () => {
    mockDownload();
    mockedApi.get.mockResolvedValueOnce({
      data: new Blob(["x"]),
      headers: {},
    });
    const store = useBooksStore();
    await store.exportBook("b1");
    expect(mockedApi.get).toHaveBeenCalledWith("/books/b1/export", {
      responseType: "blob",
      params: { format: "targz", include: "content" },
    });
  });

  it("revokes the object URL on a delay, not synchronously after the click", async () => {
    vi.useFakeTimers();
    try {
      mockDownload();
      mockedApi.get.mockResolvedValueOnce({
        data: new Blob(["x"]),
        headers: { "x-filename": "book.tar.gz" },
      });
      const store = useBooksStore();
      await store.exportBook("b1", "targz");
      expect(window.URL.revokeObjectURL).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(4000);
      expect(window.URL.revokeObjectURL).toHaveBeenCalledWith("blob:mock-url");
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("books store — export error handling", () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    mockedApi.get.mockReset();
    vi.restoreAllMocks();
  });

  it("extracts the error message from a Blob JSON body", async () => {
    const blob = new Blob([
      JSON.stringify({ error: "Book too large to export as targz" }),
    ]);
    await expect(ExtractExportErrorMessage(blob)).resolves.toBe(
      "Book too large to export as targz",
    );
  });

  it("returns null for a non-JSON Blob and for undefined", async () => {
    await expect(
      ExtractExportErrorMessage(new Blob(["not json"])),
    ).resolves.toBeNull();
    await expect(ExtractExportErrorMessage(undefined)).resolves.toBeNull();
  });

  it("rethrows an ExportError with the server message on a 413", async () => {
    mockDownload();
    mockedApi.get.mockRejectedValueOnce({
      response: {
        status: 413,
        data: new Blob([
          JSON.stringify({ error: "Book too large to export as targz" }),
        ]),
      },
    });
    const store = useBooksStore();
    await expect(store.exportBook("b1", "targz")).rejects.toMatchObject({
      name: "ExportError",
      message: "Book too large to export as targz",
    });
  });

  it("rethrows the original error when the body is not a JSON error", async () => {
    mockDownload();
    const original = {
      response: { status: 500, data: new Blob(["<html>oops</html>"]) },
    };
    mockedApi.get.mockRejectedValueOnce(original);
    const store = useBooksStore();
    await expect(store.exportBook("b1", "targz")).rejects.toBe(original);
  });
});

describe("books store — importBook", () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    mockedApi.post.mockReset();
  });

  it("posts the file as multipart to /books/import and adds the book", async () => {
    const file = new File(["archive-bytes"], "book.tar.gz", {
      type: "application/gzip",
    });
    const created = { id: "b2", name: "Imported" };
    mockedApi.post.mockResolvedValueOnce({ data: created });

    const store = useBooksStore();
    const result = await store.importBook(file);

    expect(mockedApi.post).toHaveBeenCalledTimes(1);
    const [url, formData, config] = mockedApi.post.mock.calls[0];
    expect(url).toBe("/books/import");
    expect(formData).toBeInstanceOf(FormData);
    expect(formData.get("file")).toBe(file);
    expect(config.headers["Content-Type"]).toBe("multipart/form-data");
    expect(result).toEqual(created);
    expect(store.books).toContainEqual(created);
  });
});
