const mongoose = require('mongoose');
const database = require('./postgres');

const table = 'easylearn.documents';
const json = value => JSON.stringify(value);
const normalize = value => JSON.parse(json(value));

function selection(collection, filter, options = {}) {
    const params = [collection];
    const bind = value => {
        params.push(value);
        return '$' + params.length;
    };
    const field = key => `(data #> ${bind(key.split('.'))}::text[])`;
    const equals = (expression, value) => {
        const expected = `${bind(json(value))}::jsonb`;
        if (value === null) return `(${expression} IS NULL OR ${expression} = ${expected})`;
        if (Array.isArray(value)) return `${expression} = ${expected}`;
        return `(${expression} = ${expected} OR ${expression} @> jsonb_build_array(${expected}))`;
    };
    function predicate(conditions) {
        return Object.entries(conditions).map(([key, raw]) => {
            if (key === '$or') return `(${raw.map(condition => predicate(condition)).join(' OR ') || 'FALSE'})`;
            if (raw === undefined) return `${field(key)} IS NULL`;
            let value = normalize(raw);
            if (raw instanceof RegExp) value = { $regex: raw.source, $options: raw.flags };
            if (key === '_id' && typeof value === 'string') return `id = ${bind(value)}`;
            if (Array.isArray(value?.$in) && value.$in.length === 0) return 'FALSE';
            const expression = field(key);
            if (!value || typeof value !== 'object' || Array.isArray(value)) return equals(expression, value);

            const operators = Object.keys(value);
            if (!operators.some(operator => operator.startsWith('$'))) return equals(expression, value);
            return operators.filter(operator => operator !== '$options').map(operator => {
                const operand = value[operator];
                switch (operator) {
                case '$in': {
                    const conditions = operand.map(item => equals(expression, item));
                    return `(${conditions.join(' OR ') || 'FALSE'})`;
                }
                case '$ne':
                    return `NOT COALESCE(${equals(expression, operand)}, FALSE)`;
                case '$lt':
                case '$gt':
                    return `${expression} ${operator === '$lt' ? '<' : '>'} ${bind(json(operand))}::jsonb`;
                case '$regex':
                    return `(${expression} #>> '{}') ${value.$options?.includes('i') ? '~*' : '~'} ${bind(operand)}`;
                default:
                    throw new Error('Unsupported PostgreSQL model filter: ' + operator);
                }
            }).join(' AND ');
        }).join(' AND ') || 'TRUE';
    }
    const where = 'collection = $1 AND (' + predicate(filter || {}) + ')';
    let order = ' ORDER BY id';
    if (options.sort && Object.keys(options.sort).length) {
        order = ' ORDER BY ' + Object.entries(options.sort)
            .map(([key, direction]) => `${key === '_id' ? 'id' : field(key)} ${direction === -1 ? 'DESC' : 'ASC'} NULLS LAST`)
            .join(', ');
    }
    const limit = options.limit > 0 ? ` LIMIT ${bind(options.limit)}` : '';
    const skip = options.skip > 0 ? ` OFFSET ${bind(options.skip)}` : '';
    return { where, suffix: order + limit + skip, params };
}

function project(doc, projection) {
    if (!projection || !Object.keys(projection).length) return doc;
    const included = Object.keys(projection).filter(key => projection[key] && key !== '_id');
    const inclusive = included.length > 0 || projection._id === 1;
    const output = inclusive
        ? Object.fromEntries(included.filter(key => key in doc).map(key => [key, doc[key]]))
        : { ...doc };
    if (projection._id === 0) delete output._id;
    else output._id = doc._id;
    for (const key of Object.keys(projection).filter(key => !projection[key])) delete output[key];
    return output;
}

function applyUpdate(doc, update, inserting = false) {
    for (const [operator, fields] of Object.entries(normalize(update))) {
        if (operator === '$setOnInsert' && !inserting) continue;
        for (const [key, value] of Object.entries(fields)) {
            const parts = key.split('.');
            const leaf = parts.pop();
            if ([...parts, leaf].some(part => ['__proto__', 'constructor', 'prototype'].includes(part))) {
                throw new Error('Invalid PostgreSQL model update path');
            }
            // Mongoose-generated paths can point into arrays of embedded records.
            const parent = parts.reduce((object, part, index) => {
                if (!Object.hasOwn(object, part) || object[part] === null) {
                    object[part] = /^\d+$/.test(parts[index + 1] || leaf) ? [] : {};
                }
                return object[part];
            }, doc);
            switch (operator) {
            case '$set':
            case '$setOnInsert':
                parent[leaf] = value;
                break;
            case '$unset':
                if (Array.isArray(parent)) parent[leaf] = null;
                else delete parent[leaf];
                break;
            case '$inc':
                parent[leaf] = (parent[leaf] || 0) + value;
                break;
            case '$push':
            case '$addToSet': {
                const values = parent[leaf] || [];
                const additions = value?.$each || [value];
                for (const entry of additions) {
                    if (operator === '$push' || !values.some(item => json(item) === json(entry))) values.push(entry);
                }
                parent[leaf] = values;
                break;
            }
            case '$pull':
                parent[leaf] = (parent[leaf] || []).filter(entry => json(entry) !== json(value));
                break;
            default:
                throw new Error('Unsupported PostgreSQL model update: ' + operator);
            }
        }
    }
    return doc;
}

function makeCollection(collection) {
    async function read(filter, options) {
        const { where, suffix, params } = selection(collection, filter, options);
        const { rows } = await database.query(`SELECT data FROM ${table} WHERE ${where}${suffix}`, params);
        return rows.map(row => project(row.data, options?.projection));
    }

    async function insert(client, document) {
        await client.query(`INSERT INTO ${table} (collection, id, data) VALUES ($1, $2, $3::jsonb)`,
            [collection, String(document._id), json(document)]);
    }

    async function updateRows(filter, update, options, single) {
        return database.transaction(async client => {
            if (options.upsert) {
                await client.query('SELECT pg_advisory_xact_lock(hashtext($1)::bigint)', [collection]);
            }
            const { where, suffix, params } = selection(collection, filter, { ...options, limit: single ? 1 : undefined });
            const { rows } = await client.query(`SELECT id, data FROM ${table} WHERE ${where}${suffix} FOR UPDATE`, params);
            let modifiedCount = 0;
            let updatedDocument = null;
            for (const row of rows) {
                const original = json(row.data);
                const updated = applyUpdate(row.data, update);
                if (original !== json(updated)) {
                    await client.query(`UPDATE ${table} SET data = $3::jsonb WHERE collection = $1 AND id = $2`,
                        [collection, row.id, json(updated)]);
                    modifiedCount++;
                }
                updatedDocument = options.returnDocument === 'after' ? updated : JSON.parse(original);
            }
            if (!rows.length && options.upsert) {
                const inserted = applyUpdate({ ...normalize(filter), _id: String(new mongoose.Types.ObjectId()) }, update, true);
                await insert(client, inserted);
                updatedDocument = options.returnDocument === 'after' ? inserted : null;
                return { matchedCount: 0, modifiedCount: 0, upsertedCount: 1, upsertedId: inserted._id, updatedDocument };
            }
            return { matchedCount: rows.length, modifiedCount, upsertedCount: 0, updatedDocument };
        });
    }

    async function deleteRows(filter, options, single) {
        const { where, suffix, params } = selection(collection, filter, { ...options, limit: single ? 1 : undefined });
        const { rows, rowCount } = await database.query(
            `DELETE FROM ${table} WHERE collection = $1 AND id IN
                (SELECT id FROM ${table} WHERE ${where}${suffix} FOR UPDATE) RETURNING data`, params
        );
        return { acknowledged: true, deletedCount: rowCount, document: rows[0]?.data ?? null };
    }

    return {
        find: (filter, options) => ({ toArray: () => read(filter, options) }),
        findOne: async (filter, options) => (await read(filter, { ...options, limit: 1 }))[0] ?? null,
        countDocuments: async filter => {
            const { where, params } = selection(collection, filter);
            const { rows } = await database.query(`SELECT count(*) AS count FROM ${table} WHERE ${where}`, params);
            return Number(rows[0].count);
        },
        insertOne: async doc => {
            await insert(database, doc);
            return { acknowledged: true, insertedId: doc._id };
        },
        insertMany: docs => database.transaction(async client => {
            for (const doc of docs) await insert(client, doc);
            return { acknowledged: true, insertedCount: docs.length, insertedIds: docs.map(doc => doc._id) };
        }),
        updateOne: async (filter, update, options = {}) => ({
            acknowledged: true, ...await updateRows(filter, update, options, true)
        }),
        updateMany: async (filter, update, options = {}) => ({
            acknowledged: true, ...await updateRows(filter, update, options, false)
        }),
        findOneAndUpdate: async (filter, update, options = {}) =>
            (await updateRows(filter, update, options, true)).updatedDocument,
        findOneAndDelete: async (filter, options) => (await deleteRows(filter, options, true)).document,
        deleteOne: (filter, options) => deleteRows(filter, options, true),
        deleteMany: (filter, options) => deleteRows(filter, options, false)
    };
}

// Keep Mongoose's existing validation, casting and relation hydration. All I/O goes to PostgreSQL.
function model(name, schema) {
    schema.set('autoCreate', false);
    schema.set('autoIndex', false);
    schema.set('bufferCommands', false);
    const Model = mongoose.model(name, schema);
    Object.assign(Model.collection, makeCollection(Model.collection.name));
    return Model;
}

module.exports = { model };
