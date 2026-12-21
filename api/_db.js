import { neon } from '@neondatabase/serverless';

const sql = neon(process.env.DATABASE_URL);

// Compativel com as versoes 0.10 (sql(text, params)) e 1.x (sql.query).
export const q = (text, params = []) => (typeof sql.query === 'function' ? sql.query(text, params) : sql(text, params));

export const json = (res, code, body) => {
  res.setHeader('content-type', 'application/json; charset=utf-8');
  res.status(code).send(JSON.stringify(body));
};

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
