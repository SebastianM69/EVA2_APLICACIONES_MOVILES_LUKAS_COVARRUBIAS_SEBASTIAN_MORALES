import { readFile } from 'node:fs/promises';
import { after, before, beforeEach, test } from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
} from '@firebase/rules-unit-testing';
import {
  Timestamp,
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  serverTimestamp,
  setDoc,
  setLogLevel,
  updateDoc,
} from 'firebase/firestore';

setLogLevel('silent');

const projectId = 'demo-eva2-rules';
const rules = await readFile(
  fileURLToPath(new URL('../firestore.rules', import.meta.url)),
  'utf8',
);
let testEnv;

before(async () => {
  testEnv = await initializeTestEnvironment({
    projectId,
    firestore: {
      host: '127.0.0.1',
      port: 8080,
      rules,
    },
  });
});

after(async () => {
  await testEnv?.cleanup();
});

beforeEach(async () => {
  await testEnv.clearFirestore();
});

function tarea(syncId, fields = {}) {
  return {
    ownerUid: 'owner-a',
    syncId,
    title: 'Tarea segura',
    description: 'Descripción local',
    completed: false,
    source: null,
    externalId: null,
    createdAt: Timestamp.fromDate(new Date('2026-01-02T03:04:05.000Z')),
    updatedAt: serverTimestamp(),
    deletedAt: null,
    ...fields,
  };
}

function referencia(db, uid = 'owner-a', syncId = 'a'.repeat(32)) {
  return doc(db, 'users', uid, 'tasks', syncId);
}

test('owner verificado crea, lee y lista solo sus tareas', async () => {
  const db = testEnv
    .authenticatedContext('owner-a', {
      email_verified: true,
    })
    .firestore();
  const ref = referencia(db);

  await assertSucceeds(setDoc(ref, tarea('a'.repeat(32))));
  await assertSucceeds(getDoc(ref));
  await assertSucceeds(getDocs(collection(db, 'users', 'owner-a', 'tasks')));
});

test('anónimo y correo no verificado no pueden leer ni escribir', async () => {
  const owner = testEnv
    .authenticatedContext('owner-a', {
      email_verified: true,
    })
    .firestore();
  const ref = referencia(owner);
  await assertSucceeds(setDoc(ref, tarea('a'.repeat(32))));

  const anonymous = testEnv.unauthenticatedContext().firestore();
  await assertFails(getDoc(referencia(anonymous)));
  await assertFails(
    getDocs(collection(anonymous, 'users', 'owner-a', 'tasks')),
  );
  await assertFails(setDoc(referencia(anonymous), tarea('a'.repeat(32))));

  const unverified = testEnv
    .authenticatedContext('owner-a', {
      email_verified: false,
    })
    .firestore();
  await assertFails(getDoc(referencia(unverified)));
  await assertFails(
    getDocs(collection(unverified, 'users', 'owner-a', 'tasks')),
  );
  await assertFails(setDoc(referencia(unverified), tarea('b'.repeat(32))));
  await assertFails(
    updateDoc(referencia(unverified), {
      title: 'No autorizada',
      updatedAt: serverTimestamp(),
    }),
  );
});

test('rechaza UID ajeno y ownerUid falsificado', async () => {
  const owner = testEnv
    .authenticatedContext('owner-a', {
      email_verified: true,
    })
    .firestore();
  await assertSucceeds(setDoc(referencia(owner), tarea('a'.repeat(32))));

  const intruder = testEnv
    .authenticatedContext('intruder', {
      email_verified: true,
    })
    .firestore();
  await assertFails(getDoc(referencia(intruder)));
  await assertFails(getDocs(collection(intruder, 'users', 'owner-a', 'tasks')));
  await assertFails(
    updateDoc(referencia(intruder), {
      title: 'No autorizada',
      updatedAt: serverTimestamp(),
    }),
  );
  await assertFails(
    setDoc(
      referencia(intruder, 'intruder', 'b'.repeat(32)),
      tarea('b'.repeat(32), { ownerUid: 'owner-a' }),
    ),
  );
  await assertFails(
    setDoc(
      referencia(owner, 'owner-a', 'c'.repeat(32)),
      tarea('c'.repeat(32), { ownerUid: 'intruder' }),
    ),
  );
});

test('rechaza campos privados, campos extra y valores fuera de límites', async () => {
  const db = testEnv
    .authenticatedContext('owner-a', {
      email_verified: true,
    })
    .firestore();
  const write = (syncId, fields) =>
    assertFails(
      setDoc(referencia(db, 'owner-a', syncId), tarea(syncId, fields)),
    );

  await write('1'.repeat(32), { photoUri: 'file:///private.jpg' });
  await write('2'.repeat(32), { latitude: -33.4, longitude: -70.6 });
  await write('3'.repeat(32), { clave_hash: 'secret' });
  await write('4'.repeat(32), { title: '' });
  await write('5'.repeat(32), { title: 'x'.repeat(101) });
  await write('6'.repeat(32), { description: 'x'.repeat(501) });
  await write('7'.repeat(32), { completed: 'false' });
  await write('8'.repeat(32), { source: 'jsonplaceholder', externalId: null });
  await write('9'.repeat(32), { syncId: 'e'.repeat(32) });
  await write('a'.repeat(32), {
    source: 's'.repeat(33),
    externalId: '1',
  });
  await write('b'.repeat(32), {
    source: 's',
    externalId: '1'.repeat(129),
  });
});

test('rechaza sync_id que la app no genera', async () => {
  const db = testEnv
    .authenticatedContext('owner-a', {
      email_verified: true,
    })
    .firestore();
  for (const malformed of ['task-not-hex', 'A'.repeat(32)]) {
    await assertFails(
      setDoc(referencia(db, 'owner-a', malformed), tarea(malformed)),
    );
  }
});

test('mantiene tombstones y no permite borrado físico ni resurrección', async () => {
  const db = testEnv
    .authenticatedContext('owner-a', {
      email_verified: true,
    })
    .firestore();
  const ref = referencia(db);

  await assertSucceeds(
    setDoc(ref, tarea('a'.repeat(32), { deletedAt: serverTimestamp() })),
  );
  await assertFails(
    updateDoc(ref, { deletedAt: null, updatedAt: serverTimestamp() }),
  );
  await assertFails(deleteDoc(ref));
});

test('permite editar datos de tarea, pero no cambia identidad ni fecha inicial', async () => {
  const db = testEnv
    .authenticatedContext('owner-a', {
      email_verified: true,
    })
    .firestore();
  const ref = referencia(db);
  await assertSucceeds(
    setDoc(
      ref,
      tarea('a'.repeat(32), {
        source: 'jsonplaceholder',
        externalId: '1',
      }),
    ),
  );

  await assertSucceeds(
    updateDoc(ref, { title: 'Editada', updatedAt: serverTimestamp() }),
  );
  await assertFails(
    updateDoc(ref, {
      source: null,
      externalId: null,
      updatedAt: serverTimestamp(),
    }),
  );
  await assertFails(
    updateDoc(ref, {
      createdAt: Timestamp.fromDate(new Date('2025-01-01T00:00:00.000Z')),
      updatedAt: serverTimestamp(),
    }),
  );
});
