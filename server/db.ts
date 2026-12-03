import { Pool, type PoolClient, type QueryResultRow } from "pg";

let pool: Pool | undefined;

export function db() {
  if (!process.env.DATABASE_URL) throw new Error("Managed PostgreSQL is unavailable");
  return pool ??= new Pool({
    connectionString: process.env.DATABASE_URL, connectionTimeoutMillis: 4000,
    statement_timeout: 6000, max: 8,
  });
}

export async function one<T extends QueryResultRow>(client: Pool | PoolClient, query: string, values: unknown[] = []) {
  return (await client.query<T>(query, values)).rows[0];
}

export async function transaction<T>(work: (client: PoolClient) => Promise<T>) {
  const client = await db().connect();
  try {
    await client.query("begin");
    const result = await work(client);
    await client.query("commit");
    return result;
  } catch (error) {
    await client.query("rollback").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}
