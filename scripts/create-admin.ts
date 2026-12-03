import "dotenv/config";
import { createInterface } from "node:readline/promises";
import { stdin, stdout } from "node:process";
import { readFileSync } from "node:fs";
import postgres from "postgres";
import { drizzle } from "drizzle-orm/postgres-js";
import { eq } from "drizzle-orm";
import bcrypt from "bcryptjs";
import * as schema from "../src/db/schema.js";
import { passwordPolicyError } from "../src/lib/password.js";

const url = process.env.DATABASE_URL;
if (!url) {
  console.error("DATABASE_URL is required");
  process.exit(1);
}

const client = postgres(url, { max: 1, prepare: false, host: process.env.DB_SOCKET_DIR || undefined });
const db = drizzle(client, { schema });
const createOnly = process.argv.includes("--create-only");
const ordinary = process.argv.includes("--ordinary-user");

async function readInteractive() {
  const rl = createInterface({ input: stdin, output: stdout });
  try {
    const email = (await rl.question("Admin email: ")).trim();
    const password = (await rl.question("Admin password (min 8 chars): ")).trim();
    const displayName = (await rl.question("Display name (optional): ")).trim() || null;
    return { email, password, displayName };
  } finally {
    rl.close();
  }
}

async function main() {
  let email = process.env.ADMIN_EMAIL?.trim();
  let password = process.env.ADMIN_PASSWORD?.trim();
  let displayName: string | null = null;

  if (createOnly) {
    if (stdin.isTTY || !email) throw new Error("Provide ACCOUNT email in ADMIN_EMAIL and password on stdin.");
    password = readFileSync(0, "utf8").replace(/\r?\n$/, "");
    email = email.toLowerCase();
    if (!/^[^\s@]+@[^\s@]+$/.test(email)) throw new Error("Invalid account email.");
    const error = passwordPolicyError(password);
    if (error) throw new Error(error);
    if (Buffer.byteLength(password) > 72) throw new Error("Password must fit in 72 UTF-8 bytes.");
    const passwordHash = await bcrypt.hash(password, 12);
    const [created] = await db.insert(schema.users).values({
      email, passwordHash, isAdmin: !ordinary, passwordSet: true, signupSource: "admin",
    }).onConflictDoNothing({ target: schema.users.email }).returning({ id: schema.users.id });
    if (!created) throw new Error("Account already exists.");
    console.log(ordinary ? "User account created." : "Administrator account created.");
    return;
  }

  if (!email || !password) {
    if (!stdin.isTTY) {
      console.error("ADMIN_EMAIL and ADMIN_PASSWORD must be set when running non-interactively.");
      process.exit(1);
    }
    const answers = await readInteractive();
    email = answers.email;
    password = answers.password;
    displayName = answers.displayName;
  }

  if (!email.includes("@")) {
    console.error("invalid email");
    process.exit(1);
  }
  if (!password || password.length < 8) {
    console.error("password must be at least 8 characters");
    process.exit(1);
  }

  const existing = await db.select().from(schema.users).where(eq(schema.users.email, email)).limit(1);
  const passwordHash = await bcrypt.hash(password, 12);

  if (existing.length > 0) {
    await db
      .update(schema.users)
      .set({ passwordHash, isAdmin: true, updatedAt: new Date(), displayName: displayName ?? existing[0]!.displayName })
      .where(eq(schema.users.email, email));
    console.log(`updated existing user as admin: ${email}`);
  } else {
    await db.insert(schema.users).values({ email, passwordHash, isAdmin: true, displayName });
    console.log(`created admin: ${email}`);
  }
}

try {
  await main();
} catch (err) {
  console.error(createOnly ? "Account creation failed. Verify database, email and password policy." : err);
  process.exitCode = 1;
} finally {
  await client.end({ timeout: 5 });
}
