import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { $, browser } from '@wdio/globals';

/* global after, before, describe, it */

import { createTestAccount, deleteTestAccount } from './auth-emulator.mjs';
import {
  ARTIFACTS_DIR,
  assertEmulatorPreconditions,
  waitForLabel,
  waitForTestId,
} from './mobile-suite.mjs';

const APP_ID = 'com.sebastianm69.eva2todo';
const TASK_COUNT = 100;
const RUN_COUNT = 3;

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

async function measureRestarts(taskCount, expectedTopTask) {
  const durationsMs = [];
  for (let run = 0; run < RUN_COUNT; run += 1) {
    await browser.terminateApp(APP_ID);
    const startedAt = performance.now();
    await browser.activateApp(APP_ID);
    await waitForTestId('task-create', 'android', 60_000);
    if (expectedTopTask) {
      await waitForLabel(`Cambiar ${expectedTopTask} a completada`, 60_000);
    }
    durationsMs.push(Number((performance.now() - startedAt).toFixed(1)));
  }
  return {
    taskCount,
    runsMs: durationsMs,
    medianMs: median(durationsMs),
  };
}

describe('Rendimiento Android: lectura SQLite local', () => {
  let account;

  before(async function () {
    this.timeout(45_000);
    await mkdir(ARTIFACTS_DIR, { recursive: true });
    await assertEmulatorPreconditions();
    account = await createTestAccount({ verifyEmail: false });
    await waitForTestId('auth-email', 'android', 45_000);
  });

  after(async function () {
    this.timeout(30_000);
    try {
      await mkdir(ARTIFACTS_DIR, { recursive: true });
      await browser.saveScreenshot(
        join(ARTIFACTS_DIR, 'performance-android.png'),
      );
    } catch {
      // Mantener el error original del benchmark.
    }
    try {
      const logout = await $('~auth-logout');
      if (await logout.isExisting()) await logout.click();
    } catch {
      // La app puede cerrarse si falló la medición.
    }
    if (account) await deleteTestAccount(account.idToken);
  });

  it('registra tres relanzamientos con lista vacía y con 100 tareas', async function () {
    this.timeout(1_200_000);
    assert.ok(account, 'No se preparó la cuenta del Auth Emulator.');

    await (await $('~auth-email')).setValue(account.email);
    await (await $('~auth-password')).setValue(account.password);
    await (await $('~auth-login-submit')).click();
    await waitForTestId('task-create', 'android', 60_000);

    for (let index = 1; index <= TASK_COUNT; index += 1) {
      await (await waitForTestId('task-create', 'android')).click();
      await (
        await waitForLabel('Título')
      ).setValue(`Perf ${String(index).padStart(3, '0')}`);
      await (
        await waitForLabel('Descripción')
      ).setValue('Datos locales para medir lectura de cien tareas.');
      try {
        await browser.hideKeyboard();
      } catch {
        // El teclado puede estar oculto si el emulador lo cerró al enviar.
      }
      const save = await waitForTestId('task-create-submit', 'android');
      await save.scrollIntoView();
      await save.click();
      await waitForTestId('task-create', 'android', 30_000);
    }

    const fullList = await measureRestarts(TASK_COUNT, 'Perf 100');
    const result = {
      platform: 'android',
      taskCount: TASK_COUNT,
      runsMs: fullList.runsMs,
      medianMs: fullList.medianMs,
      measurement:
        'tiempo desde activateApp hasta la tarjeta más reciente visible',
      note: 'Baseline de tres relanzamientos del build actual; no es una comparación de código pre/post ni una afirmación de mejora.',
    };
    await writeFile(
      join(ARTIFACTS_DIR, 'performance-android.json'),
      `${JSON.stringify(result, null, 2)}\n`,
    );
    console.log(JSON.stringify(result));
  });
});
