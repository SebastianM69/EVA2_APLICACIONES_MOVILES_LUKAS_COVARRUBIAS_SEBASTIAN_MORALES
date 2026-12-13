import { randomBytes } from 'node:crypto';
import { mkdir, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { createTestAccount, deleteTestAccount } from './auth-emulator.mjs';
import {
  createLegacyDatabase,
  grantIosPermissions,
  installLegacyDatabaseAndroid,
  installLegacyDatabaseIos,
} from './legacy-fixture.mjs';

const ARTIFACTS_DIR = fileURLToPath(new URL('./artifacts/', import.meta.url));

export async function prepareLegacyAppium(platform) {
  const account = await createTestAccount({ verifyEmail: true });
  const legacyPassword = `Legacy!${randomBytes(18).toString('base64url')}`;
  const fixturePath = join(ARTIFACTS_DIR, 'legacy-fixture.db');

  try {
    await mkdir(join(ARTIFACTS_DIR, 'appium'), { recursive: true });
    await mkdir(join(ARTIFACTS_DIR, 'junit', platform), { recursive: true });
    createLegacyDatabase(fixturePath, account.email, legacyPassword);
    if (platform === 'android') {
      await installLegacyDatabaseAndroid(fixturePath);
    } else if (platform === 'ios') {
      grantIosPermissions(process.env.IOS_SIMULATOR_UDID);
      await installLegacyDatabaseIos(
        fixturePath,
        process.env.IOS_SIMULATOR_UDID,
      );
    } else {
      throw new Error('Plataforma Appium inválida.');
    }

    process.env.E2E_TEST_EMAIL = account.email;
    process.env.E2E_FIREBASE_PASSWORD = account.password;
    process.env.E2E_LEGACY_PASSWORD = legacyPassword;
    process.env.E2E_FIREBASE_ID_TOKEN = account.idToken;
  } catch (error) {
    await deleteTestAccount(account.idToken);
    throw error;
  } finally {
    await unlink(fixturePath).catch(() => undefined);
  }
}

export async function cleanupLegacyAppium() {
  await deleteTestAccount(process.env.E2E_FIREBASE_ID_TOKEN);
  delete process.env.E2E_TEST_EMAIL;
  delete process.env.E2E_FIREBASE_PASSWORD;
  delete process.env.E2E_LEGACY_PASSWORD;
  delete process.env.E2E_FIREBASE_ID_TOKEN;
}
