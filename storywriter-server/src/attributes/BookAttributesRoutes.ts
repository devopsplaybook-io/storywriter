import { FastifyInstance, RequestGenericInterface } from "fastify";
import { BookAttribute } from "../model/BookAttribute";
import { CheckBookAccess } from "../books/BookAccess";
import {
  BookAttributesDataAdd,
  BookAttributesDataDelete,
  BookAttributesDataGet,
  BookAttributesDataListByBook,
  BookAttributesDataUpdate,
} from "./BookAttributesData";
import { DbUtilsTransaction } from "../utils/DbTransaction";
import { BookContentVersionBump } from "../books/BookContentVersion";

export class BookAttributesRoutes {
  public async getRoutes(fastify: FastifyInstance): Promise<void> {
    // ==================== LIST BY BOOK ====================
    interface ListByBook extends RequestGenericInterface {
      Querystring: { bookId: string };
    }
    fastify.get<ListByBook>("/", async (req, res) => {
      const bookId = req.query?.bookId;
      if (!bookId) {
        return res.status(400).send({ error: "Missing: bookId" });
      }
      if (!(await CheckBookAccess(req, res, bookId, "read"))) return;
      const attrs = await BookAttributesDataListByBook(bookId);
      return res.status(200).send(attrs.map((a) => a.toTransportJson()));
    });

    // ==================== GET ====================
    interface GetAttr extends RequestGenericInterface {
      Params: { id: string };
    }
    fastify.get<GetAttr>("/:id", async (req, res) => {
      const attr = await BookAttributesDataGet(req.params.id);
      if (!attr) {
        return res.status(404).send({ error: "Attribute Not Found" });
      }
      if (!(await CheckBookAccess(req, res, attr.bookId, "read"))) return;
      return res.status(200).send(attr.toTransportJson());
    });

    // ==================== CREATE ====================
    interface PostAttr extends RequestGenericInterface {
      Body: { bookId: string; title?: string; content?: string };
    }
    fastify.post<PostAttr>("/", async (req, res) => {
      const bookId = req.body?.bookId;
      if (!bookId) {
        return res.status(400).send({ error: "Missing: bookId" });
      }
      if (!(await CheckBookAccess(req, res, bookId, "write"))) return;
      const attr = new BookAttribute();
      attr.bookId = bookId;
      attr.title = req.body?.title || "New Attribute";
      attr.content = req.body?.content || "";
      await DbUtilsTransaction(async () => {
        await BookAttributesDataAdd(attr);
        await BookContentVersionBump(attr.bookId);
      });
      return res.status(201).send(attr.toTransportJson());
    });

    // ==================== UPDATE ====================
    interface PutAttr extends RequestGenericInterface {
      Params: { id: string };
      Body: { title?: string; content?: string };
    }
    fastify.put<PutAttr>("/:id", async (req, res) => {
      const attr = await BookAttributesDataGet(req.params.id);
      if (!attr) {
        return res.status(404).send({ error: "Attribute Not Found" });
      }
      if (!(await CheckBookAccess(req, res, attr.bookId, "write"))) return;
      const body = req.body || {};
      const previous = { title: attr.title, content: attr.content };
      if (body.title !== undefined) attr.title = body.title;
      if (body.content !== undefined) attr.content = body.content;
      const changed =
        attr.title !== previous.title || attr.content !== previous.content;
      if (changed) {
        await DbUtilsTransaction(async () => {
          await BookAttributesDataUpdate(attr);
          await BookContentVersionBump(attr.bookId);
        });
      } else {
        await BookAttributesDataUpdate(attr);
      }
      return res.status(200).send(attr.toTransportJson());
    });

    // ==================== DELETE ====================
    interface DeleteAttr extends RequestGenericInterface {
      Params: { id: string };
    }
    fastify.delete<DeleteAttr>("/:id", async (req, res) => {
      const attr = await BookAttributesDataGet(req.params.id);
      if (!attr) {
        return res.status(404).send({ error: "Attribute Not Found" });
      }
      if (!(await CheckBookAccess(req, res, attr.bookId, "write"))) return;
      await DbUtilsTransaction(async () => {
        await BookAttributesDataDelete(req.params.id);
        await BookContentVersionBump(attr.bookId);
      });
      return res.status(200).send({});
    });
  }
}
