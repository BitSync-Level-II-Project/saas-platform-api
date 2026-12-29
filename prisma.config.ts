import "dotenv/config";
import { defineConfig } from "prisma/config";

// The API uses node-postgres TLS parameters. The Prisma migration engine
// names its CA file and strict certificate verification options differently.
function migrationUrl(connectionString: string | undefined) {
  if (!connectionString) return connectionString;
  const url = new URL(connectionString);
  const rootCertificate = url.searchParams.get("sslrootcert");
  if (url.searchParams.get("sslmode") !== "verify-full" || !rootCertificate) {
    return connectionString;
  }

  url.searchParams.delete("sslrootcert");
  url.searchParams.set("sslcert", rootCertificate);
  url.searchParams.set("sslmode", "require");
  url.searchParams.set("sslaccept", "strict");
  return url.toString();
}

export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: {
    path: "prisma/migrations",
  },
  datasource: {
    url: migrationUrl(process.env.DATABASE_URL),
  },
});
