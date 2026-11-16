const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { once } = require('node:events');
const express = require('express');
const { PGlite } = require('@electric-sql/pglite');
const database = require('../db/postgres');
const User = require('../models/User');

test('a fresh PostgreSQL database supports the existing API without demo records', async (t) => {
    const postgres = new PGlite();
    t.after(() => postgres.close());
    const schema = await fs.readFile(path.join(__dirname, '../db/schema.sql'), 'utf8');
    await postgres.exec(schema);
    await postgres.exec(schema);
    t.mock.method(database, 'query', (sql, params) => postgres.query(sql, params));
    t.mock.method(database, 'transaction', operation => postgres.transaction(operation));

    process.env.JWT_SECRET = 'isolated-postgres-integration-test-secret';
    process.env.BREVO_API_KEY = 'fake-api-key';
    process.env.BREVO_SENDER_EMAIL = 'sender@example.test';
    const fetchLocal = globalThis.fetch;
    let sentOtp;
    t.mock.method(globalThis, 'fetch', async (url, options) => {
        if (url === 'https://api.brevo.com/v3/smtp/email') {
            sentOtp = JSON.parse(options.body).textContent.match(/\b\d{6}\b/)[0];
            return new Response(null, { status: 201 });
        }
        return fetchLocal(url, options);
    });

    const app = express();
    app.use(express.json());
    for (const route of ['auth', 'users', 'questions', 'questionSets', 'classes', 'scores', 'settings', 'schoolRequests', 'admin']) {
        const endpoint = { questionSets: 'sets', schoolRequests: 'school-requests' }[route] || route;
        app.use('/api/' + endpoint, require('../routes/' + route));
    }
    const server = app.listen(0, '127.0.0.1');
    t.after(() => server.close());
    await once(server, 'listening');
    const base = 'http://127.0.0.1:' + server.address().port + '/api';
    async function request(endpoint, { method = 'GET', body, token, status = 200 } = {}) {
        const response = await fetchLocal(base + endpoint, {
            method,
            headers: {
                ...(body ? { 'Content-Type': 'application/json' } : {}),
                ...(token ? { Authorization: 'Bearer ' + token } : {})
            },
            body: body && JSON.stringify(body)
        });
        const text = await response.text();
        assert.equal(response.status, status, endpoint + ' ' + text);
        return JSON.parse(text);
    }

    assert.equal(await User.countDocuments({}), 0);
    assert.deepEqual(await request('/sets/defaults'), []);
    assert.deepEqual(await request('/sets/weekly'), []);
    assert.deepEqual(await request('/sets/library'), []);
    async function account(username, role) {
        await request('/auth/register', { method: 'POST', body: { username, role, password: 'local-test-password' }, status: 201 });
        return request('/auth/login', { method: 'POST', body: { username, password: 'local-test-password' } });
    }
    const teacher = await account('test-teacher', 'teacher');
    const student = await account('test-student', 'user');
    const admin = await account('test-admin', 'user');
    await User.findByIdAndUpdate(admin._id, { role: 'admin' });
    const signedAdmin = await request('/auth/login', { method: 'POST', body: { username: 'test-admin', password: 'local-test-password' } });
    const teacherToken = teacher.accessToken;
    const studentToken = student.accessToken;
    const adminToken = signedAdmin.accessToken;
    assert.equal((await request('/auth/current-session', { token: teacherToken })).userId, teacher._id);
    assert.ok(!Object.hasOwn(await request('/users/me', { token: teacherToken }), 'password'));

    const question = await request('/questions', {
        method: 'POST', token: teacherToken,
        body: { questionText: '2 + 2?', options: ['4', '5'], correctAnswer: '4', topic: 'Toán' }
    });
    const set = await request('/sets', {
        method: 'POST', token: teacherToken,
        body: { title: 'Toán cơ bản', topic: 'Toán', isPublic: true, questions: [question._id] }
    });
    assert.equal(set.owner.username, teacher.username);
    assert.equal((await request('/sets/' + set._id)).questions[0]._id, question._id);
    await request('/sets/' + set._id + '/like', { method: 'PUT', token: studentToken, body: {} });
    assert.equal((await request('/sets/library'))[0].likesCount, 1);
    await request('/sets/' + set._id + '/like', { method: 'PUT', token: studentToken, body: {} });
    assert.equal((await request('/sets/library'))[0].likesCount, 0);

    const classDoc = await request('/classes', {
        method: 'POST', token: teacherToken, status: 201,
        body: { className: 'Lớp thử nghiệm', teacherName: 'Giáo viên' }
    });
    const membersPath = '/classes/' + classDoc._id + '/members';
    const emptyRoster = { data: [], pagination: { page: 1, limit: 20, totalItems: 0, totalPages: 0 } };
    assert.deepEqual(await request(membersPath + '?role=students', { token: teacherToken }), emptyRoster);
    await request('/classes/join-by-code', { method: 'POST', token: studentToken, body: { classCode: classDoc.classCode } });
    const [students, assistants] = await Promise.all([
        request(membersPath + '?role=students&search=TEST-ST', { token: teacherToken }),
        request(membersPath + '?role=teachers', { token: teacherToken })
    ]);
    assert.equal(students.data[0]._id, student._id);
    assert.deepEqual(assistants, emptyRoster);

    await request('/scores/score', {
        method: 'POST', token: studentToken,
        body: { score: 40, setId: set._id, roomType: 'solo' }
    });
    assert.equal((await request('/scores/leaderboard?type=all'))[0].highScore, 40);
    await request('/settings/version', { method: 'POST', token: adminToken, body: { version: 'v3.0' } });
    assert.equal((await request('/settings/version')).version, 'v3.0');

    const schoolRequest = await request('/school-requests', {
        method: 'POST', token: teacherToken, status: 201,
        body: {
            schoolName: 'Trường thử nghiệm', abbreviation: 'TTN', representativeName: 'Test Teacher',
            representativeRole: 'Teacher', contactEmail: 'teacher@example.test', description: 'Test', reason: 'Test'
        }
    });
    const reviewed = await request('/school-requests/' + schoolRequest._id + '/review', {
        method: 'PATCH', token: adminToken, body: { decision: 'approve' }
    });
    const schools = await request('/admin/schools?search=tr%C6%B0%E1%BB%9Dng', { token: adminToken });
    assert.equal(schools.data[0]._id, reviewed.school._id);
    assert.equal(schools.data[0].teacherCount, 1);

    const email = 'student@example.test';
    await request('/users/update-profile', { method: 'PUT', token: studentToken, body: { email } });
    await request('/auth/forgot-password', { method: 'POST', body: { email } });
    assert.match(sentOtp, /^\d{6}$/);
    const { resetToken } = await request('/auth/verify-reset-otp', { method: 'POST', body: { email, otp: sentOtp } });
    const reset = { email, resetToken, password: 'new-test-password', confirmPassword: 'new-test-password' };
    await request('/auth/reset-password', { method: 'POST', body: reset });
    await request('/auth/reset-password', { method: 'POST', body: reset, status: 400 });
    await request('/auth/login', { method: 'POST', body: { username: student.username, password: reset.password } });
});
