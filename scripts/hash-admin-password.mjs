// Usage: node scripts/hash-admin-password.mjs '<password>'  -> paste output into ADMIN_PASSWORD_HASH
import { randomBytes, scryptSync } from "node:crypto";
const pw = process.argv[2];
if (!pw || pw.length < 14) { console.error("Use a password of at least 14 characters."); process.exit(1); }
const salt = randomBytes(16);
console.log(`scrypt$${salt.toString("hex")}$${scryptSync(pw, salt, 32, { N: 16384, r: 8, p: 1 }).toString("hex")}`);
