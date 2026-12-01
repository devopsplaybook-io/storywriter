import { acceptHMRUpdate, defineStore } from "pinia";
import api from "../utils/api";

/**
 * Extract the server's `{ error }` message from a failed export response whose
 * body was requested as a Blob (`responseType: "blob"`). Returns null when the
 * body is missing or is not a JSON error payload.
 */
export async function ExtractExportErrorMessage(
  data: unknown,
): Promise<string | null> {
  if (!data || typeof (data as Blob).text !== "function") return null;
  try {
    const parsed = JSON.parse(await (data as Blob).text());
    const error = (parsed as { error?: unknown })?.error;
    return typeof error === "string" && error ? error : null;
  } catch {
    return null;
  }
}

export interface Book {
  id: string;
  name: string;
  description: string;
  dateCreated: string;
  writingGoal: number;
  ownerId: string | null;
  permission?: "admin" | "owner" | "write" | "read" | null;
}

export interface BookVersionSummary {
  id: string;
  bookId: string;
  versionNumber: number;
  note: string;
  dateCreated: string;
}

export interface BookAccess {
  bookId: string;
  userId: string;
  permission: "read" | "write";
}

export interface BookAnalysisResult {
  generatedAt: string | null;
  bookId: string;
  bookName: string;
  summary: string | null;
  strengths: string | null;
  improvements: string | null;
  suggestions: string | null;
  rawOutput: string | null;
  stale?: boolean;
}

export const useBooksStore = defineStore("books", {
  state: () => ({
    books: [] as Book[],
    currentBook: null as Book | null,
  }),

  actions: {
    async fetchAll() {
      const res = await api.get("/books");
      this.books = res.data;
    },

    async fetchById(id: string) {
      const res = await api.get(`/books/${id}`);
      this.currentBook = res.data;
      return res.data;
    },

    async create(name: string, description?: string) {
      const res = await api.post("/books", { name, description });
      this.books.push(res.data);
      return res.data;
    },

    async update(id: string, data: Partial<Book>) {
      const res = await api.put(`/books/${id}`, data);
      const index = this.books.findIndex((b) => b.id === id);
      if (index >= 0) this.books[index] = res.data;
      if (this.currentBook?.id === id) this.currentBook = res.data;
      return res.data;
    },

    async remove(id: string) {
      await api.delete(`/books/${id}`);
      this.books = this.books.filter((b) => b.id !== id);
      if (this.currentBook?.id === id) this.currentBook = null;
    },

    async fetchAccess(bookId: string): Promise<BookAccess[]> {
      const res = await api.get(`/books/${bookId}/access`);
      return res.data;
    },

    async setAccess(
      bookId: string,
      userId: string,
      permission: "read" | "write",
    ) {
      await api.put(`/books/${bookId}/access`, { userId, permission });
    },

    async removeAccess(bookId: string, userId: string) {
      await api.delete(`/books/${bookId}/access/${userId}`);
    },

    async fetchAnalysis(bookId: string): Promise<BookAnalysisResult> {
      const res = await api.get(`/books/${bookId}/analysis`);
      return res.data;
    },

    async analyzeBook(bookId: string): Promise<BookAnalysisResult> {
      const res = await api.post(`/books/${bookId}/analysis`);
      return res.data;
    },

    async exportBook(
      bookId: string,
      format = "targz",
      include = "content",
    ) {
      try {
        const res = await api.get(`/books/${bookId}/export`, {
          responseType: "blob",
          params: { format, include },
        });
        const url = window.URL.createObjectURL(res.data);
        const a = document.createElement("a");
        a.href = url;
        const fallbackNames: Record<string, string> = {
          targz: "book-export.tar.gz",
          markdown: "book-export.md",
          docx: "book-export.docx",
          epub: "book-export.epub",
        };
        const filename = res.headers["x-filename"] || fallbackNames[format] || "book-export.tar.gz";
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        // Revoke on a short delay: revoking synchronously right after click()
        // can cancel the download in Firefox/Safari.
        setTimeout(() => window.URL.revokeObjectURL(url), 4000);
      } catch (e) {
        const responseData = (
          e as { response?: { data?: unknown } } | null
        )?.response?.data;
        const message = await ExtractExportErrorMessage(responseData);
        if (message) {
          const err = new Error(message);
          err.name = "ExportError";
          throw err;
        }
        throw e;
      }
    },

    async importBook(file: File): Promise<Book> {
      const formData = new FormData();
      formData.append("file", file);
      const res = await api.post("/books/import", formData, {
        headers: { "Content-Type": "multipart/form-data" },
      });
      this.books.push(res.data);
      return res.data;
    },

    // ==================== Versioning ====================

    async createVersion(
      bookId: string,
      note: string,
    ): Promise<BookVersionSummary> {
      const res = await api.post(`/books/${bookId}/versions`, { note });
      return res.data;
    },

    async fetchVersions(bookId: string): Promise<BookVersionSummary[]> {
      const res = await api.get(`/books/${bookId}/versions`);
      return res.data;
    },

    async fetchVersion(
      bookId: string,
      versionId: string,
    ): Promise<{ snapshot: string }> {
      const res = await api.get(
        `/books/${bookId}/versions/${versionId}/snapshot`,
      );
      return res.data;
    },

    async restoreVersion(bookId: string, versionId: string): Promise<void> {
      await api.post(`/books/${bookId}/versions/${versionId}/restore`);
    },
  },
});

if (import.meta.hot) {
  import.meta.hot.accept(acceptHMRUpdate(useBooksStore, import.meta.hot));
}
