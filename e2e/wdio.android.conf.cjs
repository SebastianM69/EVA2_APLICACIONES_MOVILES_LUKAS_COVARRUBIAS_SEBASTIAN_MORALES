const { resolve } = require('node:path');
const { pathToFileURL } = require('node:url');

const LEGACY_HELPERS_URL = pathToFileURL(
  resolve(process.cwd(), 'e2e', 'prepare-legacy-appium.mjs'),
).href;
const APP_ID = 'com.sebastianm69.eva2todo';

exports.config = {
  runner: 'local',
  specs: ['./e2e/android.e2e.test.mjs'],
  maxInstances: 1,
  capabilities: [
    {
      platformName: 'Android',
      'appium:automationName': 'UiAutomator2',
      'appium:deviceName':
        process.env.E2E_ANDROID_DEVICE_NAME ?? 'Android Emulator',
      'appium:appPackage': APP_ID,
      'appium:appActivity': `${APP_ID}.MainActivity`,
      'appium:appWaitActivity': '*',
      'appium:autoGrantPermissions': true,
      'appium:autoLaunch': false,
      'appium:noReset': true,
      'appium:fullReset': false,
      'appium:newCommandTimeout': 180,
    },
  ],
  logLevel: 'info',
  bail: 0,
  baseUrl: 'http://127.0.0.1',
  waitforTimeout: 30_000,
  connectionRetryTimeout: 120_000,
  connectionRetryCount: 1,
  services: [
    [
      'appium',
      {
        command: 'appium',
        args: {
          address: '127.0.0.1',
          port: 4723,
          logLevel: 'warn',
          logTimestamp: true,
          logNoColors: true,
        },
        logPath: './e2e/artifacts',
        appiumStartTimeout: 60_000,
      },
    ],
  ],
  port: 4723,
  path: '/',
  framework: 'mocha',
  reporters: [
    [
      'junit',
      {
        outputDir: './e2e/artifacts/junit/android',
        outputFileFormat: ({ cid }) => `results-${cid}.xml`,
      },
    ],
  ],
  onPrepare: async () => {
    const { prepareLegacyAppium } = await import(LEGACY_HELPERS_URL);
    await prepareLegacyAppium('android');
  },
  onComplete: async () => {
    const { cleanupLegacyAppium } = await import(LEGACY_HELPERS_URL);
    await cleanupLegacyAppium();
  },
  mochaOpts: {
    ui: 'bdd',
    timeout: 480_000,
  },
};
