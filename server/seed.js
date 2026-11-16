require('dotenv').config({ path: require('node:path').join(__dirname, '.env') });
const database = require('./db/postgres');
const { seedDefaultAndWeeklySets } = require('./seedData');

async function seedCatalog() {
    if (!process.env.DATABASE_URL) throw new Error('Set DATABASE_URL before importing the demo catalog.');
    await database.initialize();
    await seedDefaultAndWeeklySets();
}

seedCatalog()
    .catch(err => {
        console.error('Không thể khởi tạo bộ đề mẫu:', err.message);
        process.exitCode = 1;
    })
    .finally(() => database.close());
