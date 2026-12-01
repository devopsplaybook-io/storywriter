import { FastifyInstance, RequestGenericInterface } from "fastify";
import { Property } from "../model/Property";
import { CheckBookAccess } from "../books/BookAccess";
import { SectionsDataGet } from "../sections/SectionsData";
import {
  PropertiesDataAdd,
  PropertiesDataCleanupSectionValues,
  PropertiesDataDelete,
  PropertiesDataGet,
  PropertiesDataGetAllSectionValuesForBook,
  PropertiesDataGetSectionValues,
  PropertiesDataListByBook,
  PropertiesDataRemoveSectionValue,
  PropertiesDataSetSectionValue,
  PropertiesDataUpdate,
} from "./PropertiesData";
import { DbUtilsTransaction } from "../utils/DbTransaction";
import { BookContentVersionBump } from "../books/BookContentVersion";

export class PropertiesRoutes {
  public async getRoutes(fastify: FastifyInstance): Promise<void> {
    // ==================== LIST PROPERTIES BY BOOK ====================
    interface ListByBook extends RequestGenericInterface {
      Querystring: { bookId: string };
    }
    fastify.get<ListByBook>("/", async (req, res) => {
      const bookId = req.query?.bookId;
      if (!bookId) {
        return res.status(400).send({ error: "Missing: bookId" });
      }
      if (!(await CheckBookAccess(req, res, bookId, "read"))) return;
      const properties = await PropertiesDataListByBook(bookId);
      return res.status(200).send(properties.map((p) => p.toTransportJson()));
    });

    // ==================== CREATE PROPERTY ====================
    interface PostProperty extends RequestGenericInterface {
      Body: { bookId: string; name: string; options?: string[] };
    }
    fastify.post<PostProperty>("/", async (req, res) => {
      const bookId = req.body?.bookId;
      if (!bookId) {
        return res.status(400).send({ error: "Missing: bookId" });
      }
      if (!(await CheckBookAccess(req, res, bookId, "write"))) return;
      if (!req.body?.name) {
        return res.status(400).send({ error: "Missing: name" });
      }
      const property = new Property();
      property.bookId = bookId;
      property.name = req.body.name;
      property.options = req.body.options || [];
      await DbUtilsTransaction(async () => {
        await PropertiesDataAdd(property);
        await BookContentVersionBump(property.bookId);
      });
      return res.status(201).send(property.toTransportJson());
    });

    // ==================== UPDATE PROPERTY ====================
    interface PutProperty extends RequestGenericInterface {
      Params: { id: string };
      Body: { name?: string; options?: string[] };
    }
    fastify.put<PutProperty>("/:id", async (req, res) => {
      const property = await PropertiesDataGet(req.params.id);
      if (!property) {
        return res.status(404).send({ error: "Property Not Found" });
      }
      if (!(await CheckBookAccess(req, res, property.bookId, "write"))) return;
      const body = req.body || {};
      const previousOptions = property.options;
      const previousName = property.name;
      const previousType = property.type;
      if (body.name !== undefined) property.name = body.name;
      if (body.options !== undefined) property.options = body.options;
      const optionsChanged =
        body.options !== undefined &&
        JSON.stringify(property.options) !== JSON.stringify(previousOptions);
      const changed =
        property.name !== previousName ||
        property.type !== previousType ||
        optionsChanged;
      if (changed) {
        await DbUtilsTransaction(async () => {
          await PropertiesDataUpdate(property);
          // Any options change (rename, same-length replacement, removal) can
          // leave stale comma-separated values behind: keep only valid options.
          if (optionsChanged) {
            await PropertiesDataCleanupSectionValues(
              property.id,
              property.options,
            );
          }
          await BookContentVersionBump(property.bookId);
        });
      } else {
        await PropertiesDataUpdate(property);
      }
      return res.status(200).send(property.toTransportJson());
    });

    // ==================== DELETE PROPERTY ====================
    interface DeleteProperty extends RequestGenericInterface {
      Params: { id: string };
    }
    fastify.delete<DeleteProperty>("/:id", async (req, res) => {
      const property = await PropertiesDataGet(req.params.id);
      if (!property) {
        return res.status(404).send({ error: "Property Not Found" });
      }
      if (!(await CheckBookAccess(req, res, property.bookId, "write"))) return;
      await DbUtilsTransaction(async () => {
        await PropertiesDataDelete(req.params.id);
        await BookContentVersionBump(property.bookId);
      });
      return res.status(200).send({});
    });

    // ==================== SECTION PROPERTY VALUES ====================

    // Bulk: get all section property values for a book
    interface GetAllSectionValues extends RequestGenericInterface {
      Querystring: { bookId: string };
    }
    fastify.get<GetAllSectionValues>("/sections", async (req, res) => {
      const bookId = req.query.bookId;
      if (!bookId) {
        return res.status(400).send({ error: "Missing: bookId" });
      }
      if (!(await CheckBookAccess(req, res, bookId, "read"))) return;
      const values = await PropertiesDataGetAllSectionValuesForBook(bookId);
      return res.status(200).send(values);
    });

    // Get values for a section
    interface GetSectionValues extends RequestGenericInterface {
      Params: { sectionId: string };
    }
    fastify.get<GetSectionValues>("/section/:sectionId", async (req, res) => {
      const section = await SectionsDataGet(req.params.sectionId);
      if (!section) {
        return res.status(404).send({ error: "Section Not Found" });
      }
      if (!(await CheckBookAccess(req, res, section.bookId, "read"))) return;
      const values = await PropertiesDataGetSectionValues(req.params.sectionId);
      return res.status(200).send(values);
    });

    // Set value for a section property
    interface PutSectionValue extends RequestGenericInterface {
      Params: { sectionId: string };
      Body: { propertyId: string; value: string };
    }
    fastify.put<PutSectionValue>("/section/:sectionId", async (req, res) => {
      const section = await SectionsDataGet(req.params.sectionId);
      if (!section) {
        return res.status(404).send({ error: "Section Not Found" });
      }
      if (!(await CheckBookAccess(req, res, section.bookId, "write"))) return;
      if (!req.body?.propertyId) {
        return res.status(400).send({ error: "Missing: propertyId" });
      }
      const property = await PropertiesDataGet(req.body.propertyId);
      if (!property) {
        return res.status(404).send({ error: "Property Not Found" });
      }
      if (property.bookId !== section.bookId) {
        return res
          .status(400)
          .send({ error: "Property and section are in different books" });
      }
      const currentValues = await PropertiesDataGetSectionValues(
        req.params.sectionId,
      );
      const current = currentValues.find(
        (v) => v.propertyId === req.body.propertyId,
      );
      if (!current || current.value !== req.body.value) {
        await DbUtilsTransaction(async () => {
          await PropertiesDataSetSectionValue(
            req.params.sectionId,
            req.body.propertyId,
            req.body.value,
          );
          await BookContentVersionBump(section.bookId);
        });
      } else {
        await PropertiesDataSetSectionValue(
          req.params.sectionId,
          req.body.propertyId,
          req.body.value,
        );
      }
      return res.status(200).send({});
    });

    // Remove value for a section property
    interface DeleteSectionValue extends RequestGenericInterface {
      Params: { sectionId: string; propertyId: string };
    }
    fastify.delete<DeleteSectionValue>(
      "/section/:sectionId/:propertyId",
      async (req, res) => {
        const section = await SectionsDataGet(req.params.sectionId);
        if (!section) {
          return res.status(404).send({ error: "Section Not Found" });
        }
        if (!(await CheckBookAccess(req, res, section.bookId, "write"))) return;
        const property = await PropertiesDataGet(req.params.propertyId);
        if (!property) {
          return res.status(404).send({ error: "Property Not Found" });
        }
        if (property.bookId !== section.bookId) {
          return res
            .status(400)
            .send({ error: "Property and section are in different books" });
        }
        const currentValues = await PropertiesDataGetSectionValues(
          req.params.sectionId,
        );
        const exists = currentValues.some(
          (v) => v.propertyId === req.params.propertyId,
        );
        if (exists) {
          await DbUtilsTransaction(async () => {
            await PropertiesDataRemoveSectionValue(
              req.params.sectionId,
              req.params.propertyId,
            );
            await BookContentVersionBump(section.bookId);
          });
        } else {
          await PropertiesDataRemoveSectionValue(
            req.params.sectionId,
            req.params.propertyId,
          );
        }
        return res.status(200).send({});
      },
    );
  }
}
