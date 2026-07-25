'use strict';
// Usage: npm run hash -- 'your-password'
const bcrypt = require('bcryptjs');
const pw = process.argv[2];
if (!pw) {
  console.error("Usage: npm run hash -- 'your-password'");
  process.exit(1);
}
bcrypt.hash(pw, 12).then((h) => {
  console.log('\nAdd this to your .env:\n');
  console.log('ADMIN_PASSWORD_HASH=' + h + '\n');
});
