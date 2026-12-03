import { randomBytes, createHash } from "node:crypto";
import { and, eq, gt, isNull, like } from "drizzle-orm";
import { db, schema } from "../db/client.js";

const TTL_MS = 60 * 60 * 1000; // 1 hour

export function newResetToken(): string {
  return randomBytes(32).toString("base64url");
}

// Store only a SHA-256 of the token, never the raw value. The token is 256-bit
// random so a plain (unsalted) hash is sufficient and not brute-forceable —
// a leaked DB / backup / log can no longer be turned into live reset links.
function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export async function createReset(userId: string): Promise<string> {
  const token = newResetToken();
  await db.insert(schema.passwordResets).values({
    token: hashToken(token),
    userId,
    expiresAt: new Date(Date.now() + TTL_MS),
  });
  return token; // raw token goes only into the emailed link
}

export async function loadValidReset(token: string): Promise<{ userId: string } | null> {
  const [row] = await db
    .select()
    .from(schema.passwordResets)
    .where(and(
      eq(schema.passwordResets.token, hashToken(token)),
      isNull(schema.passwordResets.usedAt),
      gt(schema.passwordResets.expiresAt, new Date()),
    ))
    .limit(1);
  return row ? { userId: row.userId } : null;
}

export async function applyPasswordReset(token: string, userId: string, passwordHash: string): Promise<boolean> {
  return db.transaction(async tx => {
    await tx.select({ id: schema.users.id }).from(schema.users).where(eq(schema.users.id, userId)).for("update");
    const [valid] = await tx.delete(schema.passwordResets).where(and(
      eq(schema.passwordResets.token, hashToken(token)), eq(schema.passwordResets.userId, userId),
      isNull(schema.passwordResets.usedAt), gt(schema.passwordResets.expiresAt, new Date()),
    )).returning({ id: schema.passwordResets.userId });
    if (!valid) return false;
    await tx.update(schema.users).set({ passwordHash, passwordSet: true, failedLoginCount: 0, lockedUntil: null, updatedAt: new Date() })
      .where(eq(schema.users.id, userId));
    await tx.delete(schema.passwordResets).where(eq(schema.passwordResets.userId, userId));
    return true;
  });
}

// Offline codes are a separate token namespace. Only the exchange below can redeem them.
const offlinePrefix = "offline:";
const recoveryTtl = 365 * 24 * 60 * 60 * 1000;

export async function issueRecoveryCode(userId: string, expectedHash: string): Promise<string | null> {
  return db.transaction(async tx => {
    const [owner] = await tx.select({ id: schema.users.id }).from(schema.users).where(and(
      eq(schema.users.id, userId), eq(schema.users.passwordHash, expectedHash), isNull(schema.users.disabledAt),
    )).for("update");
    if (!owner) return null;
    const code = randomBytes(16).toString("hex").toUpperCase();
    await tx.delete(schema.passwordResets).where(and(eq(schema.passwordResets.userId, userId), like(schema.passwordResets.token, offlinePrefix + "%")));
    await tx.insert(schema.passwordResets).values({ token: offlinePrefix + hashToken(code), userId, expiresAt: new Date(Date.now() + recoveryTtl) });
    return code.match(/.{4}/g)!.join("-");
  });
}

export async function exchangeRecoveryCode(email: string, input: string): Promise<string | null> {
  const code = input.replace(/[\s-]/g, "").toUpperCase();
  if (!/^[0-9A-F]{32}$/.test(code)) return null;
  return db.transaction(async tx => {
    const [owner] = await tx.select({ id: schema.users.id }).from(schema.users)
      .where(and(eq(schema.users.email, email), isNull(schema.users.disabledAt))).for("update");
    if (!owner) return null;
    const [matched] = await tx.delete(schema.passwordResets).where(and(
      eq(schema.passwordResets.userId, owner.id), eq(schema.passwordResets.token, offlinePrefix + hashToken(code)),
      gt(schema.passwordResets.expiresAt, new Date()), isNull(schema.passwordResets.usedAt),
    )).returning({ id: schema.passwordResets.userId });
    if (!matched) return null;
    const token = newResetToken();
    await tx.insert(schema.passwordResets).values({ token: hashToken(token), userId: owner.id, expiresAt: new Date(Date.now() + TTL_MS) });
    return token;
  });
}
