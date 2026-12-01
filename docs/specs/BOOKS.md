# Books

Books are the top-level organizational unit in Storywriter. Each book represents a writing project.

## Attributes

| Attribute       | Description                        |
| --------------- | ---------------------------------- |
| [x] Name        | The title of the book              |
| [x] Description | A short summary of the book        |
| [x] Writing Goal | Word-count target for the book (0 = no goal) |
| [x] Owner       | The user who created the book (`books.ownerId`) |
| [x] Access      | Users granted read or write access |

## Management

- [x] Create: any authenticated user can create a book; the creator becomes its explicit **owner**.
- [x] Edit: the book name and description can be updated (write access).
- [x] Edit: a per-book **writing goal** (words) can be set via the Edit Book dialog; 0 means no goal.
- [x] Delete: owner or admin only. Deleting a book also deletes all its sections, attributes, properties, and version history (cascade).
- [x] List: the books page shows all books the user owns or has access to, as a responsive card grid. Books with no owner and no access grant are no longer visible to non-admins.

## Access Control

- [x] The book owner has full access (read, write, access management, delete).
- [x] Admins keep a global bypass; every other user resolves to `owner`, `write`, `read` or no access.
- [x] The owner (or an admin) can grant **read** or **write** access to specific users.
- [x] The owner row cannot be changed or removed through the access endpoints.
- [x] Users with **read** access can view the book but not edit sections or content.
- [x] Users with **write** access can edit sections, attributes, and properties.
- [x] Access is managed via a dialog accessible from the books list.
- [x] Every book-scoped GET requires at least read access; an unauthenticated request returns `401`; a missing book **and** a book the caller cannot access both return `404` (no existence leak); `403` is only returned when the caller can read the book but lacks the required write access (`Write Access Required`).

## Data Model

- [x] Books are stored in the `books` table.
- [x] The writing goal is stored in the `books.writingGoal` column (integer, default 0; migration `init-0005`).
- [x] Ownership is stored in `books.ownerId` (nullable for migration safety; migration `init-0006` backfills it from the first `write` grantee, else the first admin, and ensures an owner `write` access row).
- [x] Access grants are stored in the `book_access` table (composite key: bookId + userId).
- [x] SQLite UPSERT correctly uses 4 `?` parameters; PostgreSQL reuses `$N` numbered parameters.
- [x] Book list/detail responses include `ownerId` and the caller's `permission` (`admin`/`owner`/`write`/`read`/null).
- [x] Books carry an internal `contentVersion` counter (migration `init-0010`, default 1). Every content-bearing write bumps it in the same transaction as the write — book metadata, sections (create/update/delete/move/copy/reorder), AI notes, attributes, property definitions and values, media add/update/delete, imports and version restores. No-op saves do not bump it. The field is **not** exposed in transport JSON (API contract unchanged); it is used to detect stale book analysis without re-reading the book. Future write paths must keep bumping it.
- [x] Book version **list and metadata responses omit the heavy `snapshot`** (the queries select metadata plus the snapshot `size` only); clients fetch the payload from the read-checked `GET /api/books/:id/versions/:versionId/snapshot` or restore via POST.

## Version Snapshots

- [x] A snapshot captures the book content: sections (including AI notes), attributes, media metadata, property definitions and their section values, and the book `name`, `description` and `writingGoal`.
- [x] Ownership and access grants are **not** part of a snapshot: restoring a version never changes who can access the book.
- [x] Restoring a version restores the captured book metadata together with the content, atomically in one transaction.
- [x] Legacy snapshots without book metadata still restore: their content is restored and the current book metadata is left unchanged.
- [x] Version numbers are unique per book (`UNIQUE(bookId, versionNumber)`); concurrent creations retry number allocation instead of silently sharing a number.
- [x] A failed version creation (insert error) removes the version's media directory before rethrowing; a successful creation keeps it — no orphaned version media.
- [x] Version list/metadata/snapshot reads surface storage errors as `500` (logged) instead of masking them as `[]`/`404`; a genuinely missing version id still returns `404`.

_Implementation: [x]=Done [~]=Partial [ ]=Not Started | Last spec review: 2026-12-01_
