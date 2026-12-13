import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { connect } from 'node:net';
import { execFileSync } from 'node:child_process';
import { mkdir, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { $, browser } from '@wdio/globals';
import {
  aplicarCodigoOob,
  aplicarResetClave,
  eliminarTestAccountPorCredenciales,
  obtenerCodigoOob,
} from './auth-emulator.mjs';

/* global after, before, describe, it */

const APP_ID = 'com.sebastianm69.eva2todo';
export const ARTIFACTS_DIR = fileURLToPath(
  new URL('./artifacts/', import.meta.url),
);
const AUTH_EMAIL_ID = 'auth-email';
const AUTH_LOGOUT_ID = 'auth-logout';
const AUTH_PASSWORD_ID = 'auth-password';
const AUTH_SUBMIT_ID = 'auth-login-submit';
const AUTH_TIMEOUT_MS = 10_000;

function assertLocalPort(port, service) {
  return new Promise((resolve, reject) => {
    const socket = connect({ host: '127.0.0.1', port });
    const timeout = setTimeout(() => {
      socket.destroy();
      reject(new Error(`${service} no respondió en 127.0.0.1:${port}.`));
    }, AUTH_TIMEOUT_MS);

    socket.once('connect', () => {
      clearTimeout(timeout);
      socket.destroy();
      resolve();
    });
    socket.once('error', () => {
      clearTimeout(timeout);
      reject(new Error(`${service} no está disponible en 127.0.0.1:${port}.`));
    });
  });
}

function selectorsForTestId(testId, platform) {
  const selectors = [`~${testId}`];
  if (platform === 'android') {
    selectors.push(`id=${APP_ID}:id/${testId}`, `id=${testId}`);
  }
  return selectors;
}

async function findExisting(selectors) {
  for (const selector of selectors) {
    const element = await $(selector);
    if (await element.isExisting()) return element;
  }
  return null;
}

async function waitForElement(selectors, description, timeout = 30_000) {
  let found = null;
  await browser.waitUntil(
    async () => {
      found = await findExisting(selectors);
      return found !== null && (await found.isDisplayed().catch(() => false));
    },
    {
      timeout,
      interval: 250,
      timeoutMsg: `No apareció el selector accesible «${description}».`,
    },
  );
  return found;
}

export function waitForTestId(testId, platform, timeout) {
  return waitForElement(selectorsForTestId(testId, platform), testId, timeout);
}

export function waitForLabel(label, timeout) {
  return waitForElement([`~${label}`], label, timeout);
}

async function waitForMissingLabel(label, timeout = 15_000) {
  await browser.waitUntil(
    async () => !(await (await $(`~${label}`)).isExisting()),
    {
      timeout,
      interval: 250,
      timeoutMsg: `El selector «${label}» siguió visible.`,
    },
  );
}

async function waitForTestIdText(testId, platform, expected, timeout) {
  await browser.waitUntil(
    async () => {
      const element = await findExisting(selectorsForTestId(testId, platform));
      return element !== null && (await element.getText()) === expected;
    },
    {
      timeout,
      interval: 250,
      timeoutMsg: `El selector «${testId}» no mostró el texto esperado.`,
    },
  );
}

async function ensureLoginScreen(platform) {
  await browser.waitUntil(
    async () =>
      (await findExisting(selectorsForTestId(AUTH_LOGOUT_ID, platform))) !==
        null ||
      (await findExisting(selectorsForTestId(AUTH_EMAIL_ID, platform))) !==
        null,
    {
      timeout: 45_000,
      interval: 250,
      timeoutMsg: 'La app no llegó a una pantalla de sesión reconocible.',
    },
  );

  const logout = await findExisting(
    selectorsForTestId(AUTH_LOGOUT_ID, platform),
  );
  if (logout) {
    await logout.click();
    await waitForTestId(AUTH_EMAIL_ID, platform);
  }
}

export async function assertEmulatorPreconditions() {
  await Promise.all([
    assertLocalPort(9099, 'Firebase Auth Emulator'),
    assertLocalPort(8080, 'Firestore Emulator'),
  ]);
}

function activarModoAvion(enabled) {
  execFileSync('adb', [
    'shell',
    'cmd',
    'connectivity',
    'airplane-mode',
    enabled ? 'enable' : 'disable',
  ]);
}

function revocarCamara(platform) {
  if (platform === 'android') {
    execFileSync('adb', [
      'shell',
      'pm',
      'revoke',
      APP_ID,
      'android.permission.CAMERA',
    ]);
    return;
  }
  execFileSync('xcrun', [
    'simctl',
    'privacy',
    process.env.IOS_SIMULATOR_UDID ?? 'booted',
    'revoke',
    APP_ID,
    'camera',
  ]);
}

function revocarUbicacion(platform) {
  if (platform === 'android') {
    for (const permission of [
      'android.permission.ACCESS_FINE_LOCATION',
      'android.permission.ACCESS_COARSE_LOCATION',
    ]) {
      execFileSync('adb', ['shell', 'pm', 'revoke', APP_ID, permission]);
      execFileSync('adb', [
        'shell',
        'pm',
        'set-permission-flags',
        APP_ID,
        permission,
        'user-set',
        'user-fixed',
      ]);
    }
    return;
  }
  execFileSync('xcrun', [
    'simctl',
    'privacy',
    process.env.IOS_SIMULATOR_UDID ?? 'booted',
    'revoke',
    APP_ID,
    'location',
  ]);
}

async function resolverAvisoUbicacion(platform) {
  const denegarSistema =
    platform === 'android'
      ? [
          'id=com.android.permissioncontroller:id/permission_deny_button',
          'id=com.google.android.permissioncontroller:id/permission_deny_button',
          'android=new UiSelector().text("Don\'t allow")',
        ]
      : ["~Don't Allow", '~Don’t Allow'];
  let systemButton = null;
  await browser.waitUntil(
    async () => {
      systemButton = await findExisting(denegarSistema);
      if (systemButton) return true;
      return (await findExisting(['~Abrir ajustes', '~Aceptar'])) !== null;
    },
    {
      timeout: 30_000,
      interval: 250,
      timeoutMsg: 'No apareció la resolución de permiso de ubicación.',
    },
  );

  if (systemButton) {
    await systemButton.click();
    await waitForElement(
      ['~Abrir ajustes', '~Aceptar'],
      'aviso de ubicación sin permiso',
      30_000,
    );
  }

  const openSettings = await findExisting(['~Abrir ajustes']);
  if (openSettings) {
    const cancel = await waitForLabel('Cancelar', 10_000);
    await cancel.click();
    return;
  }
  const accept = await findExisting(['~Aceptar']);
  if (!accept) throw new Error('El aviso de ubicación no ofreció una acción.');
  await accept.click();
}

export function registerMobileSuite(platform) {
  assert.ok(
    platform === 'android' || platform === 'ios',
    'La plataforma debe ser android o ios.',
  );

  let account;
  const testTitle = `E2E ${randomUUID().slice(0, 8)}`;
  const description = 'Tarea de prueba local de Appium.';

  describe(`E2E móvil ${platform}`, () => {
    before(async function () {
      this.timeout(45_000);
      await mkdir(ARTIFACTS_DIR, { recursive: true });
      await assertEmulatorPreconditions();
      account = {
        email: process.env.E2E_TEST_EMAIL,
        password: process.env.E2E_FIREBASE_PASSWORD,
        legacyPassword: process.env.E2E_LEGACY_PASSWORD,
      };
      assert.ok(
        account.email && account.password && account.legacyPassword,
        'WDIO debe recibir credenciales de prueba del Auth Emulator.',
      );
      await browser.activateApp(APP_ID);
      await ensureLoginScreen(platform);
    });

    after(async function () {
      this.timeout(30_000);
      let screenshotFailure;
      try {
        await mkdir(ARTIFACTS_DIR, { recursive: true });
        const filename = join(
          ARTIFACTS_DIR,
          `${platform}-${new Date().toISOString().replaceAll(':', '-')}.png`,
        );
        await browser.saveScreenshot(filename);
        assert.ok(
          (await stat(filename)).size > 0,
          'La captura E2E quedó vacía.',
        );
      } catch (error) {
        screenshotFailure = error;
      }

      try {
        const logout = await findExisting(
          selectorsForTestId(AUTH_LOGOUT_ID, platform),
        );
        if (logout) await logout.click();
      } catch {
        // Una app cerrada o una sesión invalidada no impide liberar recursos.
      }
      if (screenshotFailure) {
        throw new Error('No se pudo guardar la captura E2E en artifacts.', {
          cause: screenshotFailure,
        });
      }
    });

    it('login, tareas, importación idempotente y logout', async function () {
      this.timeout(480_000);
      assert.ok(account, 'No se preparó la cuenta del Auth Emulator.');

      const email = await waitForTestId(AUTH_EMAIL_ID, platform);
      const password = await waitForTestId(AUTH_PASSWORD_ID, platform);
      await email.setValue(account.email);
      await password.setValue(account.password);
      await (await waitForTestId(AUTH_SUBMIT_ID, platform)).click();
      await waitForTestId('legacy-password', platform, 45_000);
      await (
        await waitForTestId('legacy-password', platform)
      ).setValue(account.legacyPassword);
      await (await waitForTestId('auth-link-submit', platform)).click();
      await waitForTestId(AUTH_LOGOUT_ID, platform, 45_000);
      await waitForLabel('Cambiar Legacy E2E task a completada', 30_000);
      await waitForTestIdText('sync-status', platform, 'Sincronizado', 60_000);

      if (platform === 'android') {
        activarModoAvion(true);
        try {
          await (await waitForTestId('task-create', platform)).click();
          await (await waitForLabel('Título')).setValue('E2E offline task');
          await (
            await waitForLabel('Descripción')
          ).setValue('Persistida localmente hasta reconectar.');
          await (await waitForTestId('task-create-submit', platform)).click();
          await waitForLabel('Cambiar E2E offline task a completada', 30_000);
          await waitForTestIdText(
            'sync-status',
            platform,
            'No se pudo sincronizar. Intenta nuevamente.',
            45_000,
          );
        } finally {
          activarModoAvion(false);
        }
        await (await waitForTestId('sync-now', platform)).click();
        await waitForTestIdText(
          'sync-status',
          platform,
          'Sincronizado',
          60_000,
        );
      }

      await (await waitForTestId('task-create', platform)).click();
      await (await waitForTestId('task-camera', platform)).click();
      if (
        !(await findExisting(
          selectorsForTestId('task-camera-capture', platform),
        ))
      ) {
        await (await waitForTestId('task-camera-grant', platform)).click();
      }
      await waitForTestId('task-camera-capture', platform, 30_000);
      await (await waitForTestId('task-camera-cancel', platform)).click();
      revocarCamara(platform);
      await browser.terminateApp(APP_ID);
      await browser.activateApp(APP_ID);
      await waitForTestId('task-create', platform, 45_000);
      await (await waitForTestId('task-create', platform)).click();
      await (await waitForTestId('task-camera', platform)).click();
      await waitForTestId('task-camera-permission-denied', platform, 30_000);
      await (await waitForTestId('task-camera-cancel', platform)).click();
      await (await waitForLabel('Título')).setValue(testTitle);
      await (await waitForLabel('Descripción')).setValue(description);
      try {
        await browser.hideKeyboard();
      } catch {
        // En algunos simuladores el teclado ya se oculta al enviar el formulario.
      }
      const save = await waitForTestId('task-create-submit', platform);
      await save.scrollIntoView();
      await save.click();

      const pendingLabel = `Cambiar ${testTitle} a completada`;
      await waitForLabel(pendingLabel, 30_000);
      await (await waitForLabel(pendingLabel)).click();
      revocarUbicacion(platform);
      await browser.terminateApp(APP_ID);
      await browser.activateApp(APP_ID);
      await waitForTestId('task-create', platform, 45_000);
      await (await waitForTestId('task-create', platform)).click();
      await (await waitForLabel('Título')).setValue('E2E GPS denied');
      await (
        await waitForLabel('Descripción')
      ).setValue('Sin permiso de ubicación.');
      await (await waitForTestId('task-create-submit', platform)).click();
      await resolverAvisoUbicacion(platform);
      await waitForLabel(
        'Ubicación de E2E GPS denied: Sin ubicación registrada',
        30_000,
      );

      const completedLabel = `Cambiar ${testTitle} a pendiente`;
      await waitForLabel(completedLabel);

      await (await waitForLabel('Filtrar tareas: Pendientes')).click();
      await waitForMissingLabel(completedLabel);
      await (await waitForLabel('Filtrar tareas: Completadas')).click();
      await waitForLabel(completedLabel);

      const editedTitle = `${testTitle} editada`;
      const editButton = await waitForLabel(`Editar tarea ${testTitle}`);
      await editButton.scrollIntoView();
      await editButton.click();
      const titleInput = await waitForLabel('Título');
      await titleInput.clearValue();
      await titleInput.setValue(editedTitle);
      const descriptionInput = await waitForLabel('Descripción');
      await descriptionInput.clearValue();
      await descriptionInput.setValue(`${description} Actualizada.`);
      try {
        await browser.hideKeyboard();
      } catch {
        // El teclado puede estar oculto en algunos simuladores.
      }
      const saveChanges = await waitForTestId('task-edit-submit', platform);
      await saveChanges.scrollIntoView();
      await saveChanges.click();
      const editedCheckbox = `Cambiar ${editedTitle} a pendiente`;
      await waitForLabel(editedCheckbox, 30_000);

      const deleteButton = await waitForLabel(`Eliminar tarea ${editedTitle}`);
      await deleteButton.scrollIntoView();
      await deleteButton.click();
      let confirmDelete;
      await browser.waitUntil(
        async () => {
          confirmDelete = await findExisting(['~Eliminar']);
          if (confirmDelete) return true;
          return !(await (await $(`~${editedCheckbox}`)).isExisting());
        },
        {
          timeout: 15_000,
          interval: 250,
          timeoutMsg: 'No apareció la confirmación de eliminación.',
        },
      );
      if (confirmDelete) await confirmDelete.click();
      await waitForMissingLabel(editedCheckbox, 30_000);

      await (await waitForTestId('task-import', platform)).click();
      await waitForTestId('task-import-status', platform, 45_000);
      await waitForTestIdText(
        'task-import-status',
        platform,
        'Se importaron 10 tareas.',
        30_000,
      );

      await (await waitForTestId('task-import', platform)).click();
      await waitForTestIdText(
        'task-import-status',
        platform,
        'No hay tareas nuevas para importar.',
        30_000,
      );

      await (await waitForTestId(AUTH_LOGOUT_ID, platform)).click();
      await waitForTestId(AUTH_EMAIL_ID, platform, 30_000);

      const secondEmail = `register-${randomUUID()}@example.test`;
      let passwordForCleanup = `E2e!${randomBytes(24).toString('base64url')}`;
      try {
        await (await waitForTestId('auth-register-link', platform)).click();
        await (
          await waitForTestId('auth-register-name', platform)
        ).setValue('Cuenta E2E');
        await (
          await waitForTestId('auth-register-email', platform)
        ).setValue(secondEmail);
        await (
          await waitForTestId('auth-register-password', platform)
        ).setValue(passwordForCleanup);
        try {
          await browser.hideKeyboard();
        } catch {
          // El teclado puede estar oculto antes del submit.
        }
        await (await waitForTestId('auth-register-submit', platform)).click();
        await waitForTestId('auth-resend-verification', platform, 45_000);

        const verificationCode = await obtenerCodigoOob(
          secondEmail,
          'VERIFY_EMAIL',
        );
        await aplicarCodigoOob(verificationCode);
        await (await waitForTestId('auth-verify-email', platform)).click();
        await waitForTestId(AUTH_LOGOUT_ID, platform, 45_000);
        await waitForTestIdText(
          'sync-status',
          platform,
          'Sincronizado',
          60_000,
        );
        await waitForLabel('Sin tareas por ahora.', 30_000);
        await waitForMissingLabel(
          'Cambiar Legacy E2E task a completada',
          30_000,
        );

        await (await waitForTestId(AUTH_LOGOUT_ID, platform)).click();
        await waitForTestId(AUTH_EMAIL_ID, platform, 30_000);
        await (
          await waitForTestId(AUTH_EMAIL_ID, platform)
        ).setValue(secondEmail);
        try {
          await browser.hideKeyboard();
        } catch {
          // El teclado puede estar oculto antes del reset.
        }
        await (await waitForTestId('auth-reset-password', platform)).click();
        const resetCode = await obtenerCodigoOob(secondEmail, 'PASSWORD_RESET');
        const resetPassword = `Reset!${randomBytes(24).toString('base64url')}`;
        await aplicarResetClave(resetCode, resetPassword);
        passwordForCleanup = resetPassword;
        const alertButton = await findExisting(['~OK', '~Aceptar']);
        if (alertButton) await alertButton.click();
        await (
          await waitForTestId(AUTH_PASSWORD_ID, platform)
        ).setValue(resetPassword);
        try {
          await browser.hideKeyboard();
        } catch {
          // El teclado puede estar oculto antes del login.
        }
        await (await waitForTestId(AUTH_SUBMIT_ID, platform)).click();
        await waitForTestId(AUTH_LOGOUT_ID, platform, 45_000);
        await waitForLabel('Sin tareas por ahora.', 30_000);
        await (await waitForTestId(AUTH_LOGOUT_ID, platform)).click();
        await waitForTestId(AUTH_EMAIL_ID, platform, 30_000);
      } finally {
        await eliminarTestAccountPorCredenciales(
          secondEmail,
          passwordForCleanup,
        );
      }
    });
  });
}
