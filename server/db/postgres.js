const fs = require('node:fs/promises');
const path = require('node:path');

let pool;

function getPool() {
    if (!pool) {
        const { Pool } = require('pg');
        pool = new Pool({
            connectionString: process.env.DATABASE_URL,
            ssl: process.env.NODE_ENV === 'production' ? { rejectUnauthorized: true } : undefined,
            max: 5,
            connectionTimeoutMillis: 10000,
            query_timeout: 20000
        });
        pool.on('error', (err) => console.error('PostgreSQL idle connection:', err.message));
    }
    return pool;
}

const query = (sql, params) => getPool().query(sql, params);

async function transaction(operation) {
    const client = await getPool().connect();
    try {
        await client.query('BEGIN');
        const result = await operation(client);
        await client.query('COMMIT');
        return result;
    } catch (err) {
        await client.query('ROLLBACK').catch(() => {});
        throw err;
    } finally {
        client.release();
    }
}

function cleanExpiredOtps() {
    return query(
        "DELETE FROM easylearn.documents WHERE collection = 'passwordresetotps' AND data->>'expiresAt' <= $1",
        [new Date().toISOString()]
    );
}

async function initialize() {
    const schema = await fs.readFile(path.join(__dirname, 'schema.sql'), 'utf8');
    await transaction(async client => {
        await client.query('SELECT pg_advisory_xact_lock(19570105)');
        await client.query(schema);
    });
    await cleanExpiredOtps();
    const cleanup = setInterval(() => {
        cleanExpiredOtps().catch(err => console.error('PostgreSQL OTP cleanup:', err.message));
    }, 60 * 60 * 1000);
    cleanup.unref();
}

const close = () => pool?.end();

module.exports = { query, transaction, initialize, close };
