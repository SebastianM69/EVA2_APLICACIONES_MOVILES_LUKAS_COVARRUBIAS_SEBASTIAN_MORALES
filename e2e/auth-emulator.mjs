import { randomBytes, randomUUID } from 'node:crypto';

const AUTH_EMULATOR = 'http://127.0.0.1:9099';
const AUTH_TIMEOUT_MS = 10_000;

async function postAuthEmulator(endpoint, body) {
  const response = await fetch(
    `${AUTH_EMULATOR}/identitytoolkit.googleapis.com/v1/${endpoint}?key=fake-api-key`,
    {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(AUTH_TIMEOUT_MS),
    },
  );
  const payload = await response.json().catch(() => null);
  if (!response.ok) {
    const code = payload?.error?.message;
    throw new Error(
      `Auth Emulator rechazó ${endpoint} (${response.status}${code ? `: ${code}` : ''}).`,
    );
  }
  return payload;
}

export async function createTestAccount({ verifyEmail }) {
  const email = `u3-${randomUUID()}@example.test`;
  const password = `E2e!${randomBytes(24).toString('base64url')}`;
  const created = await postAuthEmulator('accounts:signUp', {
    email,
    password,
    returnSecureToken: true,
  });

  if (!verifyEmail) {
    return { email, password, idToken: created.idToken };
  }

  try {
    await postAuthEmulator('accounts:sendOobCode', {
      requestType: 'VERIFY_EMAIL',
      idToken: created.idToken,
    });
    const verificationCode = await obtenerCodigoOob(email, 'VERIFY_EMAIL');
    await aplicarCodigoOob(verificationCode);
    const verified = await postAuthEmulator('accounts:signInWithPassword', {
      email,
      password,
      returnSecureToken: true,
    });
    const lookup = await postAuthEmulator('accounts:lookup', {
      idToken: verified.idToken,
    });
    if (lookup.users?.[0]?.emailVerified !== true) {
      throw new Error('La cuenta E2E no quedó verificada en Auth Emulator.');
    }

    return { email, password, idToken: verified.idToken };
  } catch (error) {
    await deleteTestAccount(created.idToken);
    throw error;
  }
}

export async function obtenerCodigoOob(email, requestType) {
  const response = await fetch(
    `${AUTH_EMULATOR}/emulator/v1/projects/demo-eva2-rules/oobCodes`,
    { signal: AbortSignal.timeout(AUTH_TIMEOUT_MS) },
  );
  if (!response.ok) {
    throw new Error(
      `Auth Emulator no entregó códigos OOB (${response.status}).`,
    );
  }
  const { oobCodes = [] } = await response.json();
  const code = oobCodes.find(
    (entry) => entry.email === email && entry.requestType === requestType,
  )?.oobCode;
  if (!code)
    throw new Error(`Auth Emulator no generó el código ${requestType}.`);
  return code;
}

export async function aplicarCodigoOob(oobCode, fields = {}) {
  return postAuthEmulator('accounts:update', {
    oobCode,
    returnSecureToken: true,
    ...fields,
  });
}

export async function aplicarResetClave(oobCode, newPassword) {
  return postAuthEmulator('accounts:resetPassword', { oobCode, newPassword });
}

export async function eliminarTestAccountPorCredenciales(email, password) {
  try {
    const account = await postAuthEmulator('accounts:signInWithPassword', {
      email,
      password,
      returnSecureToken: true,
    });
    await deleteTestAccount(account.idToken);
  } catch {
    // La limpieza best-effort no debe ocultar el error E2E original.
  }
}

export async function deleteTestAccount(idToken) {
  if (!idToken) return;
  try {
    await postAuthEmulator('accounts:delete', { idToken });
  } catch {
    // La limpieza no debe ocultar el resultado de la prueba.
  }
}
