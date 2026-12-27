import bcrypt from 'bcryptjs';
import { pool } from '../../db/pool.js';
import { conflict, notFound, unauthorized } from '../../lib/http-error.js';
import { signToken } from '../../middleware/auth.js';
import type { LoginInput, RegisterInput } from './auth.schemas.js';

export interface PublicUser {
  id: string;
  fullName: string;
  email: string;
  role: 'admin' | 'surveyor';
  status: 'pending' | 'active' | 'suspended';
  surconNumber: string | null;
  phone: string | null;
  lastLoginAt: string | null;
  createdAt: string;
}

export const USER_COLUMNS = `
  id, full_name AS "fullName", email, role, status,
  surcon_number AS "surconNumber", phone,
  last_login_at AS "lastLoginAt", created_at AS "createdAt"`;

// A real hash of a random value, compared when the email is unknown so that
// login takes the same time whether or not an account exists.
const DUMMY_HASH = bcrypt.hashSync('geolandmark-timing-guard', 10);

export async function register(input: RegisterInput) {
  const passwordHash = await bcrypt.hash(input.password, 12);
  try {
    const { rows } = await pool.query<PublicUser>(
      `INSERT INTO users (full_name, email, password_hash, surcon_number, phone)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING ${USER_COLUMNS}`,
      [input.fullName, input.email, passwordHash, input.surconNumber || null, input.phone || null],
    );
    const user = rows[0]!;
    return { token: signToken(user.id), user };
  } catch (error) {
    if ((error as { code?: string }).code === '23505') {
      throw conflict('An account with this email already exists', {
        email: 'This email is already registered',
      });
    }
    throw error;
  }
}

export async function login(input: LoginInput) {
  const { rows } = await pool.query<PublicUser & { passwordHash: string }>(
    `SELECT ${USER_COLUMNS}, password_hash AS "passwordHash"
     FROM users WHERE lower(email) = $1`,
    [input.email],
  );
  const found = rows[0];
  const passwordMatches = await bcrypt.compare(input.password, found?.passwordHash ?? DUMMY_HASH);
  if (!found || !passwordMatches) throw unauthorized('Email or password is incorrect');
  if (found.status === 'suspended') throw unauthorized('This account has been suspended');

  const { passwordHash: _hash, ...user } = found;
  await pool.query('UPDATE users SET last_login_at = now() WHERE id = $1', [user.id]);
  return { token: signToken(user.id), user };
}

export async function getUser(id: string) {
  const { rows } = await pool.query<PublicUser>(`SELECT ${USER_COLUMNS} FROM users WHERE id = $1`, [
    id,
  ]);
  if (!rows[0]) throw notFound('User not found');
  return rows[0];
}
