import { createHash, randomBytes } from 'node:crypto';
import { execFileSync, spawnSync } from 'node:child_process';
import { access, copyFile, mkdir } from 'node:fs/promises';
import { constants as fsConstants } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';

const APP_ID = 'com.sebastianm69.eva2todo';
const LEGACY_DATABASE = 'eva2-todo.db';
const SECURE_DATABASE = 'eva2-todo-secure.db';

export function createLegacyDatabase(databasePath, email, password) {
  const database = new DatabaseSync(databasePath);
  const salt = randomBytes(16).toString('hex');
  const passwordHash = createHash('sha256')
    .update(salt + password)
    .digest('hex');

  try {
    database.exec(`
      PRAGMA foreign_keys = ON;
      CREATE TABLE usuarios (
        id INTEGER PRIMARY KEY,
        nombre TEXT NOT NULL,
        correo TEXT NOT NULL UNIQUE,
        clave_hash TEXT NOT NULL,
        salt TEXT NOT NULL,
        creado_en TEXT NOT NULL
      );
      CREATE TABLE sesion (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        usuario_id INTEGER NOT NULL REFERENCES usuarios(id)
      );
      CREATE TABLE tareas (
        id INTEGER PRIMARY KEY,
        usuario_id INTEGER NOT NULL REFERENCES usuarios(id),
        titulo TEXT NOT NULL,
        descripcion TEXT NOT NULL,
        completada INTEGER NOT NULL DEFAULT 0,
        latitud REAL,
        longitud REAL,
        foto_uri TEXT,
        creada_en TEXT NOT NULL
      );
      PRAGMA user_version = 1;
    `);
    database
      .prepare(
        'INSERT INTO usuarios (id, nombre, correo, clave_hash, salt, creado_en) VALUES (?, ?, ?, ?, ?, ?)',
      )
      .run(
        7,
        'Legacy E2E',
        email,
        passwordHash,
        salt,
        '2026-12-01T10:00:00.000Z',
      );
    database
      .prepare(
        'INSERT INTO tareas (id, usuario_id, titulo, descripcion, completada, creada_en) VALUES (?, ?, ?, ?, ?, ?)',
      )
      .run(
        21,
        7,
        'Legacy E2E task',
        'Migrada antes de vincular Firebase',
        0,
        '2026-12-02T10:00:00.000Z',
      );
    database
      .prepare(
        'INSERT INTO tareas (id, usuario_id, titulo, descripcion, completada, creada_en) VALUES (?, ?, ?, ?, ?, ?)',
      )
      .run(
        22,
        7,
        'Legacy E2E second',
        'Debe conservarse durante el vínculo',
        1,
        '2026-12-03T10:00:00.000Z',
      );
  } finally {
    database.close();
  }
}

function run(command, args) {
  return execFileSync(command, args, { encoding: 'utf8' }).trim();
}

export function grantIosPermissions(simulatorUdid) {
  run('xcrun', ['simctl', 'privacy', simulatorUdid, 'grant', APP_ID, 'camera']);
  run('xcrun', [
    'simctl',
    'privacy',
    simulatorUdid,
    'grant',
    APP_ID,
    'location',
  ]);
}

function androidPathExists(path) {
  return (
    spawnSync('adb', ['shell', 'test', '-e', path], {
      encoding: 'utf8',
      stdio: 'ignore',
    }).status === 0
  );
}

export async function installLegacyDatabaseAndroid(databasePath) {
  run('adb', ['root']);
  run('adb', ['wait-for-device']);

  const packageDirectory = `/data/user/0/${APP_ID}`;
  const sqliteDirectory = `${packageDirectory}/files/SQLite`;
  const legacyPath = `${sqliteDirectory}/${LEGACY_DATABASE}`;
  const securePath = `${sqliteDirectory}/${SECURE_DATABASE}`;
  if (androidPathExists(legacyPath) || androidPathExists(securePath)) {
    throw new Error(
      'Android ya contiene una base de To-Do; no se sobrescribió.',
    );
  }

  const owner = run('adb', ['shell', 'stat', '-c', '%u:%g', packageDirectory]);
  run('adb', ['shell', 'mkdir', '-p', sqliteDirectory]);
  run('adb', ['shell', 'chown', '-R', owner, sqliteDirectory]);
  run('adb', ['shell', 'restorecon', '-R', sqliteDirectory]);
  run('adb', ['push', databasePath, legacyPath]);
  run('adb', ['shell', 'chown', owner, legacyPath]);
  run('adb', ['shell', 'chmod', '600', legacyPath]);
}

export async function installLegacyDatabaseIos(databasePath, simulatorUdid) {
  if (!simulatorUdid) {
    throw new Error('IOS_SIMULATOR_UDID es obligatorio para la prueba iOS.');
  }
  const container = run('xcrun', [
    'simctl',
    'get_app_container',
    simulatorUdid,
    APP_ID,
    'data',
  ]);
  const sqliteDirectory = join(container, 'Documents', 'SQLite');
  const legacyPath = join(sqliteDirectory, LEGACY_DATABASE);
  const securePath = join(sqliteDirectory, SECURE_DATABASE);
  await mkdir(sqliteDirectory, { recursive: true });
  for (const path of [legacyPath, securePath]) {
    try {
      await access(path);
      throw new Error(
        'iOS Simulator ya contiene una base de To-Do; no se sobrescribió.',
      );
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
  }
  await copyFile(databasePath, legacyPath, fsConstants.COPYFILE_EXCL);
}
