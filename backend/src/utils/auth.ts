import bcrypt from "bcryptjs";
import jwt, { SignOptions } from "jsonwebtoken";

const SALT_ROUNDS = 10;

export interface AuthTokenPayload {
  userId: string;
  email: string;
}

export const MIN_PASSWORD_LENGTH = 8;
export const MAX_PASSWORD_BYTES = 72;
export const MIN_NAME_LENGTH = 2;
export const MAX_NAME_LENGTH = 100;
export const MAX_LOGIN_PASSWORD_BYTES = 4096;

/**
 * Returns the UTF-8 byte length of a string.
 * Bcrypt truncates keys at 72 bytes; calculating byte length
 * prevents silent truncation for multi-byte Unicode characters and long strings.
 */
export function getPasswordByteLength(password: string): number {
  return Buffer.byteLength(password, "utf8");
}

export function getJwtSecret(): string {
  const secret = process.env.JWT_SECRET;
  if (!secret || !secret.trim()) {
    throw new Error("JWT_SECRET environment variable is not configured.");
  }
  return secret;
}

export function getJwtExpiresIn(): string {
  return process.env.JWT_EXPIRES_IN?.trim() || "7d";
}

export async function hashPassword(password: string): Promise<string> {
  const byteLength = getPasswordByteLength(password);
  if (byteLength > MAX_PASSWORD_BYTES) {
    throw new Error(
      `Password length (${byteLength} bytes) exceeds the maximum bcrypt limit of ${MAX_PASSWORD_BYTES} bytes.`,
    );
  }
  return bcrypt.hash(password, SALT_ROUNDS);
}

export async function comparePassword(
  password: string,
  hash: string,
): Promise<boolean> {
  return bcrypt.compare(password, hash);
}

export function signToken(payload: AuthTokenPayload): string {
  const secret = getJwtSecret();
  const expiresIn = getJwtExpiresIn();
  const options: SignOptions = {
    expiresIn: expiresIn as SignOptions["expiresIn"],
  };
  return jwt.sign(payload, secret, options);
}

export function verifyToken(token: string): AuthTokenPayload {
  const secret = getJwtSecret();
  const decoded = jwt.verify(token, secret);

  if (
    typeof decoded === "object" &&
    decoded !== null &&
    "userId" in decoded &&
    "email" in decoded
  ) {
    return {
      userId: String((decoded as { userId: unknown }).userId),
      email: String((decoded as { email: unknown }).email),
    };
  }

  throw new Error("Invalid token payload structure.");
}
