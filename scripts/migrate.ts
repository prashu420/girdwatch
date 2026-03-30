import { Pool } from "pg";
import fs from "fs";
import path from "path";

async function migrate() {
  const pool = new Pool({ connectionString: process.env.DATABASE_URL });

  const schemaPath = path.join(__dirname, "..", "src", "lib", "db", "schema.sql");
  const schema = fs.readFileSync(schemaPath, "utf-8");

  try {
    await pool.query(schema);
    console.log("Migration completed successfully");
  } catch (err) {
    console.error("Migration failed:", err);
    process.exit(1);
  } finally {
    await pool.end();
  }
}

migrate();
