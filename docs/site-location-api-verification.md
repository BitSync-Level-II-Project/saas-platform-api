# Site & Location Management API Verification

The endpoint contract for **Module 2: Site, Location, Device Management & Monitoring** (Sites & Locations).

## Automated verification

With PostgreSQL running and `.env` pointing at the development database:

```sh
npm run check
npm run lint
npm test
npm run test:e2e
```

The end-to-end suite uses the real Nest application, production request validation settings (`ValidationPipe` with whitelist and transform), and PostgreSQL. It overrides the development context with random test organization IDs (`e2e-site-${randomUUID()}`) and safely removes all test records in `afterAll` via `$transaction`. Existing development and demo records are preserved.

## Verified Endpoints

All paths are relative to `http://localhost:3000/api/v1`.

### 1. Site Endpoints

| Method | Path | Expected Behavior |
| :--- | :--- | :--- |
| `GET` | `/sites` | `200`, lists sites with pagination and live `locations` count |
| `GET` | `/sites?status=all` | `200`, returns all sites regardless of status |
| `GET` | `/sites?status=active` | `200`, filters active sites |
| `GET` | `/sites?status=inactive` | `200`, filters inactive sites |
| `GET` | `/sites?search=colombo` | `200`, case-insensitive search by name, city, or supervisor |
| `GET` | `/sites?page=1&limit=5` | `200`, returns paginated items with pagination metadata |
| `GET` | `/sites/:id` | `200`, returns single site details with live `locations` count |
| `GET` | `/sites/:id` (invalid UUID) | `400`, validates UUID parameter |
| `GET` | `/sites/:id` (non-existent) | `404`, site not found |
| `POST` | `/sites` | `201`, creates a new site record |
| `POST` | `/sites` (invalid body) | `400`, rejects blank name, blank city, or unknown fields |
| `PATCH` | `/sites/:id` | `200`, updates site metadata (name, city, address, supervisor, status) |
| `DELETE` | `/sites/:id` | `200`, deletes site and cascade-deletes all child locations |

### 2. Location Sub-Resource Endpoints

Locations are strictly nested sub-resources under their parent site (`/sites/:siteId/locations`).

| Method | Path | Expected Behavior |
| :--- | :--- | :--- |
| `GET` | `/sites/:siteId/locations` | `200`, lists all locations belonging to the site |
| `GET` | `/sites/:siteId/locations/:id` | `200`, returns single location details |
| `GET` | `/sites/:siteId/locations/:id` (invalid) | `404`, returns 404 if site or location not found |
| `POST` | `/sites/:siteId/locations` | `201`, creates a new location under the parent site |
| `POST` | `/sites/:siteId/locations` (invalid) | `400`, rejects blank name or invalid status |
| `PATCH` | `/sites/:siteId/locations/:id` | `200`, updates location details (name, description, status) |
| `DELETE` | `/sites/:siteId/locations/:id` | `200`, deletes the specific location |

---

## Business & Technical Rules

1. **Multi-Tenant Isolation & Database Integrity**:
   - Every site and location query is scoped to the requesting tenant's `organizationId`.
   - Accessing a site or location belonging to another tenant returns `404 Not Found`.
   - The database enforces tenant matching at the schema level: `Location` references `Site` via a composite foreign key `(siteId, organizationId) REFERENCES sites(id, organizationId) ON DELETE CASCADE`. Mismatched organization associations are rejected directly by PostgreSQL constraint.

2. **Live Location Count Aggregation**:
   - The site list and site detail endpoints calculate live location counts using Prisma `_count: { select: { locations: true } }` and return them via the `locations` response field. No client-side counts or localStorage counters are used.

3. **Cascade Deletion**:
   - Deleting a parent site automatically cascades and deletes all locations associated with that site via the database foreign key constraint (`onDelete: Cascade`).

4. **Sub-Resource Integrity**:
   - Creating a location validates that the parent `siteId` exists within the tenant organization before creating the record.
