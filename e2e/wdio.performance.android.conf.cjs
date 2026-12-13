const { mkdirSync } = require('node:fs');

mkdirSync('./e2e/artifacts/junit/performance', { recursive: true });

const APP_ID = 'com.sebastianm69.eva2todo';

exports.config = {
  runner: 'local',
  specs: ['./e2e/performance.android.spec.mjs'],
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
      'appium:noReset': false,
      'appium:fullReset': false,
      'appium:newCommandTimeout': 180,
    },
  ],
  logLevel: 'info',
  bail: 0,
  waitforTimeout: 60_000,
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
        outputDir: './e2e/artifacts/junit/performance',
        outputFileFormat: ({ cid }) => `results-${cid}.xml`,
      },
    ],
  ],
  mochaOpts: {
    ui: 'bdd',
    timeout: 1_200_000,
  },
};
