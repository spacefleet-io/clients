import type { SQLiteDatabase } from "react-native-sqlite-storage";

type SqlRow = Record<string, unknown>;

/** Every row of one query. */
export const queryAll = async <T extends SqlRow>(
  db: SQLiteDatabase,
  sql: string,
  params: unknown[] = []
) => {
  const res = await db.executeSql(sql, params);
  const rows = res[0]?.rows;
  const result: T[] = [];
  if (!rows) return result;
  for (let i = 0; i < rows.length; i += 1) {
    result.push(rows.item(i) as T);
  }
  return result;
};
