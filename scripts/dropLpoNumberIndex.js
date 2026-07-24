// One-off maintenance: drop the stale `lpoNumber_1` unique index left over from
// an older schema (the field was renamed to `lpoId`). Safe + idempotent.
require('dotenv').config();
const mongoose = require('mongoose');

(async () => {
  await mongoose.connect(process.env.MONGO_URI, { maxPoolSize: 5 });
  const coll = mongoose.connection.db.collection('lpos');

  const indexes = await coll.indexes();
  console.log('Current indexes on lpos:');
  indexes.forEach((i) => console.log(' -', i.name, JSON.stringify(i.key), i.unique ? '(unique)' : ''));

  const stale = indexes.find((i) => i.name === 'lpoNumber_1');
  if (stale) {
    await coll.dropIndex('lpoNumber_1');
    console.log('\n✅ Dropped stale index lpoNumber_1');
  } else {
    console.log('\nℹ️  No lpoNumber_1 index found — nothing to drop.');
  }

  await mongoose.disconnect();
  process.exit(0);
})().catch((err) => {
  console.error('Failed:', err.message);
  process.exit(1);
});
