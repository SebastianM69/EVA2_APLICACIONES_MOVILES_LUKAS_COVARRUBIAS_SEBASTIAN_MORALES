# To-Do móvil — Evaluación sumativa U3

**Asignatura:** Desarrollo de Aplicaciones Móviles  
**Integrantes:** Lukas Covarrubias y Sebastian Morales  
**Repositorio:** [EVA2_APLICACIONES_MOVILES_LUKAS_COVARRUBIAS_SEBASTIAN_MORALES](https://github.com/SebastianM69/EVA2_APLICACIONES_MOVILES_LUKAS_COVARRUBIAS_SEBASTIAN_MORALES)  
**Rama:** `main`  
**Estado:** plan U3 aprobado; implementación y evidencia en curso. No se afirma todavía una nota ni CI verde.

> El informe puntuable aparece primero. La guía técnica posterior no forma parte del límite de seis páginas del informe si se exporta por separado.

## Índice

1. [Informe U3](#informe-u3)
2. [Guía técnica completa](#guía-técnica-completa)
3. [Decisiones de diseño U3 y justificación](#decisiones-de-diseño-u3-y-justificación)
4. [Verificación y evidencia](#verificación-y-evidencia)
5. [Fuentes oficiales](#fuentes-oficiales)

# Informe U3

## Objetivo y alcance

Ampliar la aplicación To-Do de U2 con autenticación remota, sincronización remota y en tiempo real, importación controlada desde una API pública, cifrado local y pruebas automatizadas multiplataforma. Se conserva React Native + Expo según la decisión aprobada; no se migra a Ionic/Capacitor. La entrega será el repositorio GitHub completo con README, documentación, código, pruebas y resultados CI; no se crea ZIP/RAR.

El objetivo de trabajo es evidenciar el descriptor **Sobresaliente (90–100 %) y 100/100** de la rúbrica U3. La calificación depende del docente y no se garantiza. Los resultados se completarán solo con ejecuciones verificables.

## Trazabilidad de rúbrica

| Indicador U3                                    | Máximo | Evidencia requerida                                                                                 | Estado al aprobar el plan |
| ----------------------------------------------- | -----: | --------------------------------------------------------------------------------------------------- | ------------------------- |
| Entornos complejos y varios sistemas            |     30 | AVD Android API 36.1 y 37.0, iOS Simulator CI, perfiles/permisos/red y logs                         | Pendiente de ejecución    |
| Depuración de problemas complejos y rendimiento |     40 | Fallo reproducible, causa raíz, regresión, DevTools/Logcat y comparación de mediana para 100 tareas | Pendiente de ejecución    |
| Automatización sofisticada y continua           |     30 | Jest, Firebase Emulator Rules, Appium Android/iOS, artefactos y workflow verde                      | Pendiente de ejecución    |

## Arquitectura resumida

```mermaid
flowchart LR
  UI[React Native + Expo] --> Local[SQLite SQLCipher]
  Local --> Outbox[Outbox local]
  Outbox --> Firestore[Cloud Firestore]
  Firestore --> Snapshots[onSnapshot]
  Snapshots --> Local
  API[JSONPlaceholder] --> Import[Importación manual idempotente]
  Import --> Local
  Key[Clave aleatoria en SecureStore] --> Local
```

SQLite mantiene lectura y escritura offline. Una outbox reintenta cambios al reconectar. Firestore recibe solo campos de tarea autorizados; fotos, URI y coordenadas siguen en el dispositivo. Las reglas autorizan únicamente al propietario con correo verificado. La importación externa es manual y no envía datos personales.

## Decisiones principales

- Firebase Authentication email/password y Cloud Firestore; Firebase SDK `13.5.0` con AsyncStorage `2.2.0`; Firebase Auth Emulator y Firestore Emulator para pruebas.
- SQLCipher con clave aleatoria de 256 bits protegida por SecureStore; migración preserva la base legacy hasta validar la copia.
- Sincronización local-first con outbox, snapshots, tombstones y última escritura aceptada por servidor.
- JSONPlaceholder `GET /todos?_limit=10`; importación idempotente por origen e ID externo.
- Fotos y GPS permanecen locales; no se usa Firebase Storage.
- GitHub Actions ejecutará Android API 36.1/37.0 e iOS Simulator, más pruebas Appium y artefactos.

La elección, necesidad, alternativa descartada, tradeoff, evidencia y fuente oficial de cada decisión están en [Decisiones de diseño U3 y justificación](#decisiones-de-diseño-u3-y-justificación).

## Resultado U3

**Auth Emulator local:** verificación de correo, reset de clave y eliminación de cuenta sintética PASS. La validación Appium/CI completa sigue pendiente: el run `49106966150` terminó sin verde.

**Estado actual:** SQLCipher, clave en SecureStore, migración legacy, Firebase Auth/vínculo y sync local-first están implementados. Antes de importar: Jest 11 suites/41 pruebas PASS. Paso 6: pruebas focales 5 suites/27 PASS; `npm run typecheck`, ESLint focal y smoke GET JSONPlaceholder HTTP 200/10 tareas válidas PASS. Paso 8 local: `npm ci`, Jest `13` suites/`54` pruebas, typecheck, lint, `format:check`, Expo install-check y `expo prebuild --platform android` PASS; Rules Emulator `7/7`. Android prebuild terminó sin advertencias tras instalar `expo-system-ui` compatible con SDK58. run `49106966150`: quality PASS, Android API36.1/37.0 boot timeout, iOS WDIO falla porque faltaba `@wdio/local-runner`. Se añadió `@wdio/local-runner@10.2.0` localmente. La matriz local también fija Android en `ubuntu-22.04` como prueba de workaround reportado en [issue #478](https://github.com/ReactiveCircus/android-emulator-runner/issues/478); aún sin ejecutar. El Node local `24.19.0` no cumple el engine WDIO `24.22.1`. El build Release local no terminó y SQLCipher no se verificó en dispositivo: CMake/Codegen fallaron por rutas Windows/raíces distintas; no hay AVD ni dispositivo conectado. Firestore Rules Emulator local: 7/7 PASS. `npm run audit:security`: umbral alto PASS; quedan 50 vulnerabilidades moderadas en el árbol completo (20 en el árbol `--omit=dev`), sin altas/críticas. Auth Emulator helper smoke PASS; E2E móvil aún sin validar. Firestore productivo, sync real y CI verde siguen pendientes; sin configuración Firebase del propietario no se afirma sync real ni una nota.

# Guía técnica completa

## 1. Base U2 y cambios U3

El baseline ya contiene React Native + Expo, Expo Router, autenticación local con hash y salt, SQLite, CRUD/filtros, cámara, GPS, Jest y React Native Testing Library. La migración U3 debe conservar esos flujos offline y las evidencias U2 versionadas en [`docs/evidencias/`](./docs/evidencias/). La rama inicial de U3 parte del commit `4f82bf7364077c792ef4ebbd7a1427aa11c71dc7`.

La ruta del repositorio local es una elección de instalación del equipo, no una dependencia del código. No guardar rutas absolutas, credenciales ni datos de máquina en archivos versionados.

## 2. Prerrequisitos

- Node.js `24.22.1` y npm 11. La versión `@wdio/* 10.2.0` exige Node `>=24.22.1 <25` o una alternativa de engine declarada por el paquete.
- Java 21 y Android Studio con SDK, platform-tools, emuladores e imágenes API 36.1 y 37.0.
- Xcode y iOS Simulator solo en macOS; Windows no ejecuta Xcode.
- Firebase CLI, Appium 4.1.0 y dispositivos/emuladores configurados para E2E.
- Expo SDK 58. En el preflight del 2026-12-12: Node `24.19.0`, npm `11.17.0`, Java `21.0.12.1`; `adb` no estaba en `PATH`. El SDK contiene imágenes API 36.1/37.0, pero no había AVD configurado ni dispositivo conectado. No hay prueba visual Android.
- Context7 MCP no estaba conectado durante la planificación; se consultaron páginas oficiales Expo, Firebase, Appium, WebdriverIO y GitHub. No se atribuye una consulta Context7.

## 3. Clonar e instalar

PowerShell, desde el Escritorio:

```powershell
Set-Location "$HOME\Desktop"
git clone https://github.com/SebastianM69/EVA2_APLICACIONES_MOVILES_LUKAS_COVARRUBIAS_SEBASTIAN_MORALES.git EVA3_APP_MOVILES_COVARRUBIAS_MORALES
Set-Location .\EVA3_APP_MOVILES_COVARRUBIAS_MORALES
nvm install 24.22.1
nvm use 24.22.1
npm ci
npx expo install --check
```

Git Bash:

```bash
cd ~/Desktop
git clone https://github.com/SebastianM69/EVA2_APLICACIONES_MOVILES_LUKAS_COVARRUBIAS_SEBASTIAN_MORALES.git EVA3_APP_MOVILES_COVARRUBIAS_MORALES
cd EVA3_APP_MOVILES_COVARRUBIAS_MORALES
nvm install 24.22.1
nvm use 24.22.1
npm ci
npx expo install --check
```

Las instrucciones se ejecutan desde la carpeta del proyecto. No se usa `--force`, `reset --hard` ni limpieza destructiva.

## 4. Configuración de Firebase

1. Crear un proyecto Firebase propio para la aplicación y registrar las apps Android/iOS con el identificador `com.sebastianm69.eva2todo`.
2. Habilitar el proveedor **Email/Password** y crear Firestore.
3. Aplicar `firestore.rules` mediante Firebase CLI después de revisar las reglas. Las pruebas locales usan el proyecto de demostración `demo-eva2-rules` y los emuladores; no necesitan credenciales productivas.
4. Crear `.env.local` desde `.env.example`.

PowerShell:

```powershell
Copy-Item .env.example .env.local
```

Git Bash:

```bash
cp .env.example .env.local
```

Variables cliente requeridas:

```dotenv
EXPO_PUBLIC_FIREBASE_API_KEY=
EXPO_PUBLIC_FIREBASE_AUTH_DOMAIN=
EXPO_PUBLIC_FIREBASE_PROJECT_ID=
EXPO_PUBLIC_FIREBASE_APP_ID=
EXPO_PUBLIC_USE_FIREBASE_EMULATORS=true
```

`.env.local` no se publica. No crear ni subir cuentas de servicio o claves privadas. La API key de cliente no es una credencial de servicio; limitar el proyecto con reglas, proveedores, dominios y controles de Firebase. La app solo debe conectar a emuladores cuando `EXPO_PUBLIC_USE_FIREBASE_EMULATORS=true`.

## 5. Scripts disponibles

| Script                                      | Uso                                                                              |
| ------------------------------------------- | -------------------------------------------------------------------------------- |
| `start`                                     | `expo start`                                                                     |
| `android`, `android:release`                | Build/run Android                                                                |
| `ios`, `ios:release`                        | Build/run iOS                                                                    |
| `firebase:emulators`                        | Auth + Firestore en `demo-eva2-rules`                                            |
| `test:security`                             | Rules Unit Testing contra Firestore Emulator                                     |
| `audit:security`                            | npm audit con umbral alto/crítico                                                |
| `test:e2e:android`, `test:e2e:ios`          | WDIO Android/iOS; Appium service, JUnit y capturas                               |
| `test:performance:android`                  | Lista local de 100 tareas, tres relanzamientos por tamaño de lista; métrica JSON |
| `typecheck`, `lint`, `format:check`, `test` | Gates estáticos y Jest                                                           |

`test:e2e:android` y `test:e2e:ios` inician Auth/Firestore Emulator y el Appium service del runner WDIO; requieren la app instalada con `EXPO_PUBLIC_USE_FIREBASE_EMULATORS=true` al compilar. JUnit y capturas se guardan bajo `e2e/artifacts/`. Nunca usar Firebase productivo en CI.

## 6. SQLCipher y conservación de datos

El config plugin `expo-sqlite` activa SQLCipher y requiere un binario nativo nuevo; Expo Go no valida este módulo configurado. Una clave aleatoria de 32 bytes se almacena como hexadecimal con SecureStore. Ejecutar `PRAGMA key` antes de cualquier consulta a la base cifrada y no escribir la clave en logs. `@types/node@24` se usa solo para tipar el test de integración con `node:sqlite`; no forma parte del bundle móvil.

La migración legacy conserva IDs, correo, salt/hash, sesión, tareas, fotos locales y coordenadas. La base anterior se mantiene hasta comprobar conteos y valores; un error debe hacer rollback y dejarla intacta. No abrir una base vacía como fallback ante una clave incorrecta. La pérdida de la clave hace ilegible la base SQLCipher; no existe recuperación de la clave en claro.

Para generar y compilar Android:

```bash
npx expo prebuild --platform android
npm run android
npm run android:release
```

Los builds Release sirven para probar reapertura offline sin depender de Metro. No afirmar prueba iOS local en Windows.

## 7. Firebase Auth, vínculo legacy y sincronización

- Auth: registro/login email/password, verificación, reenvío de verificación y restablecimiento de clave.
- `src/firebase.ts` inicializa `Auth` con `initializeAuth` y `getReactNativePersistence(AsyncStorage)`; el acceso remoto se desactiva si faltan variables `EXPO_PUBLIC_FIREBASE_*`.
- El acceso legacy conserva modo offline. Vincular exige reautenticación local y correo normalizado idéntico al correo Firebase verificado; un fallo no modifica tareas. Borrar hash/salt solo tras confirmar en Firestore todas las tareas legacy.
- Cada tarea tiene `sync_id` aleatorio de 16 bytes. Crear/editar/completar/borrar y actualizar `sync_outbox` ocurren en una transacción SQLite. Las ediciones coalescen por ID; `queued_at` evita que un ACK viejo borre una mutación nueva. Un solo `flushOutbox` por UID corre concurrentemente.
- Al autenticarse con correo verificado, `onSnapshot` aplica solo cambios del servidor y no pisa filas con outbox pendiente. AppState activo, nuevas mutaciones y `Sincronizar ahora` drenan la cola.
- Ruta Firestore: `users/{uid}/tasks/{sync_id}`; delete es tombstone `deletedAt`, no borrado físico. Nunca enviar `foto_uri`, foto, latitud, longitud, clave, hash ni salt.
- `sync_state` distingue pending/synced/error; ACK exitoso elimina outbox y conserva tombstone. Hash/salt legacy se borran solo cuando todas las operaciones del UID tienen ACK remoto.
- Conflicto: última escritura aceptada por el servidor gana. No hay fusión de campos ni historial de versiones; una edición concurrente puede sobrescribir otra.
- `SyncStatus`: `idle`, `pending`, `syncing`, `synced`, `error`; el estado aparece en la lista de tareas.

## 8. Importación de API externa

La acción manual consulta `https://jsonplaceholder.typicode.com/todos?_limit=10` y acepta como máximo 10 registros. Validar `id` entero seguro positivo, `title` no vacío de hasta 100 caracteres y `completed` booleano; guardar título, estado, `source=jsonplaceholder` y `external_id`, con descripción local que identifica el ID de origen. El esquema v4 crea un índice único parcial por usuario/origen/ID; la importación completa y sus entradas outbox se confirman en una transacción. Repetirla no duplica ni sobrescribe tareas ya importadas. Timeout de 10 s, HTTP fallido o JSON inválido no llama al repositorio y no altera SQLite; muestra el mensaje definido por el plan. No enviar correo, UID ni otros datos personales a JSONPlaceholder.

## 9. Emuladores, pruebas y depuración

Firebase Emulator Suite:

```bash
npm run firebase:emulators
npm run test:security
npm run audit:security
```

`npm run test:security` ejecuta siete casos con el proyecto local `demo-eva2-rules` y Firestore Emulator; no consulta Firebase productivo. Las reglas permiten leer/escribir solo al UID autenticado y verificado, exigen contrato estricto y límites, preservan identidad/fecha inicial, prohíben campos privados y borrado físico, y conservan tombstones. `npm run audit:security` falla con vulnerabilidades altas o críticas. Audit actual: 50 moderadas/0 altas; con `--omit=dev`: 20 moderadas/0 altas. No se forzó downgrade de Expo/Jest/Firebase CLI incompatible con el stack.

Appium:

```bash
npx appium driver install uiautomator2@10.8.5
npx appium driver install xcuitest@13.9.8
npm run test:e2e:android
npm run test:e2e:ios
```

Appium service de WDIO inicia y termina el servidor. Android usa `10.0.2.2` para llegar a los emuladores Firebase del host; iOS usa `127.0.0.1`. Los tests localizan controles por `testID`/`accessibilityLabel`, no por coordenadas. CI adjunta JUnit, capturas, Logcat y logs Appium. La suite implementa login verificado, vínculo legacy desde SQLite sintética, registro y verificación de correo, restablecimiento de clave, CRUD/filtros, cámara/GPS concedidos/denegados, importación idempotente y aislamiento entre cuentas; Android también corta/reconecta red y reintenta outbox. iOS offline visual queda pendiente. No usa perfiles ni servicios de producción; Appium se intentó en CI, pero ningún job móvil quedó verde.

Para depurar: reproducir el caso con pasos y dispositivo/versiones registrados; correlacionar error UI con Logcat y React Native DevTools; guardar logs sin PII; aislar causa; añadir regresión; repetir en la matriz que falló. `test:performance:android` mide tres relanzamientos con 100 tareas y adjunta JSON/JUnit. No hay baseline previo comparable del código; el reporte no afirma mejora ni evalúa todavía una regresión >10%.

AVD locales objetivo: `U3_API36_1_Pixel2` y `U3_API37_0_Pixel2`. El workflow usa Android API 36.1/37.0 e iOS Simulator en runner macOS. Estado de AVD/emulador local: no verificado en el preflight actual.

## 10. CI y publicación

Workflow: `.github/workflows/u3-mobile-ci.yml`, triggers push/PR a `main` y `workflow_dispatch`. Jobs previstos:

- `quality` en Ubuntu: `npm ci`, Expo install check, typecheck, lint, format, Jest y Rules Emulator.
- Android API 36.1 y 37.0: build Release, Appium UiAutomator2 y artefactos.
- iOS Simulator en `macos-latest`: build Release, Appium XCUITest y artefactos.

La acción Android queda fijada al SHA `a421e43855164a8197daf9d8d40fe71c6996bb0d`. Solo se considera cierre cuando todos los jobs del último commit publicado en `origin/main` están verdes y los artefactos son descargables. Si `origin/main` diverge, publicar la rama `u3-evaluacion`; nunca merge/rebase/force sin la condición autorizada por el plan.

## Decisiones de diseño U3 y justificación

Cada decisión incluye elección, necesidad U3, alternativa, motivo, costo/riesgo, evidencia y fuente oficial. El estado actual de cada evidencia se indica bajo la decisión correspondiente.

### U3-D-01 — React Native + Expo

- **Elección/necesidad:** conservar el stack probado de U2 para implementar sync, cámara, GPS y automatización sin reescribir pantallas.
- **Alternativa descartada:** Ionic + Capacitor, mencionado en el enunciado.
- **Motivo:** continuidad con SQLite, Expo Router, pruebas y periféricos existentes; la aprobación del usuario prevalece para este proyecto.
- **Costo/riesgo:** desviación del enunciado y necesidad de justificarla; los módulos SQLCipher requieren build nativo.
- **Evidencia/fuente:** baseline U2 y builds pendientes; [Expo: Using Firebase](https://docs.expo.dev/guides/using-firebase/) y [desarrollo local Expo](https://docs.expo.dev/guides/local-app-development/).

### U3-D-02 — README e historial GitHub

- **Elección/necesidad:** README como informe de hasta seis páginas, guía técnica a continuación y repo completo en GitHub.
- **Alternativa descartada:** archivo `.rar`/`.zip` y documentación separada no versionada.
- **Motivo:** el usuario reemplazó el comprimido por el repositorio; una fuente versionada vincula código, pruebas y CI.
- **Costo/riesgo:** el README debe separar con claridad el informe puntuable de la guía extensa; repo público expone todo lo versionado.
- **Evidencia/fuente:** commit y workflow enlazados al cierre; [runners alojados por GitHub](https://docs.github.com/actions/reference/runners/github-hosted-runners).

### U3-D-03 — Firebase Authentication + Cloud Firestore

- **Elección/necesidad:** email/password, verificación/reset y reglas por UID para autenticación y sync remotos.
- **Alternativa descartada:** Auth0, que requiere integrar un backend adicional para el modelo Firestore solicitado.
- **Motivo:** Firebase ofrece SDK cliente, persistencia móvil y emuladores de reglas en el mismo flujo.
- **Costo/riesgo:** configuración de proyecto externo y dependencia del servicio; ninguna credencial de servicio se guarda en el cliente.
- **Evidencia/fuente:** test de Auth/vínculo local incluido; Auth/Rules Emulator pendiente y sin configuración Firebase del propietario. [Firebase Auth API](https://firebase.google.com/docs/reference/js/auth), [Firestore Rules](https://firebase.google.com/docs/firestore/security/rules-conditions) y [pruebas de Rules Emulator](https://firebase.google.com/docs/firestore/security/test-rules-emulator).

### U3-D-04 — SQLCipher y clave en SecureStore

- **Elección/necesidad:** cifrar la base local que contiene usuarios, tareas y outbox.
- **Alternativa descartada:** SQLite sin cifrar o cifrado de columnas implementado a mano.
- **Motivo:** SQLCipher cifra la base completa; SecureStore protege la clave sin guardar una base grande en un almacén clave-valor.
- **Costo/riesgo:** binarios nativos obligatorios, migración delicada y datos irrecuperables si se pierde la clave.
- **Evidencia/fuente:** suite Jest de fixture/rollback `5/5` PASS; build Android Release y verificación real SQLCipher pendientes por bloqueo local. [Expo SQLite SDK 58](https://docs.expo.dev/versions/v58.0.0/sdk/sqlite/) y [Expo SecureStore SDK 58](https://docs.expo.dev/versions/v58.0.0/sdk/securestore/).

### U3-D-05 — Vínculo explícito de cuentas legacy

- **Elección/necesidad:** reautenticar localmente y exigir correo normalizado coincidente con Firebase verificado antes de asociar el UID.
- **Alternativa descartada:** vincular automáticamente por correo o borrar credenciales locales al iniciar sesión remoto.
- **Motivo:** evita asociación accidental y conserva acceso local ante cualquier error.
- **Costo/riesgo:** requiere una pantalla/acción adicional y manejo de dos modos de sesión.
- **Evidencia/fuente:** tests de vínculo verificado/no verificado y clave local; Appium y emulador pendientes. `firebase/auth` expone persistencia React Native; la declaración local en `src/types/firebase-auth.d.ts` compensa que Firebase SDK 13.5.0 publique el helper solo en su entrada RN. [Auth API: reload, verificación y persistencia](https://firebase.google.com/docs/reference/js/auth).

### U3-D-06 — SQLite local-first, outbox, snapshots y tombstones

- **Elección/necesidad:** CRUD offline y sincronización repetible con más de un dispositivo.
- **Alternativa descartada:** Firestore como única fuente online o reconciliación manual de cada campo.
- **Motivo:** outbox transaccional evita perder cambios locales; snapshots actualizan datos remotos y tombstones conservan borrados.
- **Costo/riesgo:** LWW puede perder una edición concurrente y los tombstones requieren retención; se documentará el comportamiento.
- **Evidencia/fuente:** Jest outbox/snapshot/payload/tombstone/ACK `PASS`; Firestore Emulator, dos dispositivos y reglas pendientes. [Firestore Rules](https://firebase.google.com/docs/firestore/security/rules-conditions) y [Firestore cifrado en servidor](https://cloud.google.com/firestore/docs/server-side-encryption).

### U3-D-07 — JSONPlaceholder, importación manual e idempotente

- **Elección/necesidad:** importar hasta diez tareas desde una API externa sin enviar PII ni gestionar claves.
- **Alternativa descartada:** API propia/privada con secretos, costo operativo y datos personales.
- **Motivo:** endpoint público de solo lectura y respuesta determinista para smoke test.
- **Costo/riesgo:** servicio de demostración sin SLA; timeout y errores no alteran SQLite.
- **Evidencia/fuente:** 5 suites/27 pruebas focales PASS; smoke GET público HTTP 200 con 10 registros válidos; ver CHK-055. Interacción visual/Appium queda pendiente; [JSONPlaceholder `/todos`](https://jsonplaceholder.typicode.com/todos?_limit=10).

### U3-D-08 — Fotos y GPS solo locales

- **Elección/necesidad:** reducir exposición de datos sensibles y mantener la privacidad de la ubicación/foto.
- **Alternativa descartada:** Firebase Storage o serializar URI/coordenadas en Firestore.
- **Motivo:** no son necesarios para sync de título, descripción y estado; Storage requiere configurar el plan Blaze.
- **Costo/riesgo:** fotos y coordenadas no aparecen en otros dispositivos; el usuario debe conservar el dispositivo original para esos adjuntos.
- **Evidencia/fuente:** Jest verifica que el payload no contiene foto/GPS; Rules Emulator 7/7 PASS. Firestore remoto no se configuró; [Firebase Storage billing](https://firebase.google.com/docs/storage/faqs-storage-changes-announced-sept-2024).

### U3-D-09 — GitHub Actions Android/iOS y Appium

- **Elección/necesidad:** probar API 36.1/37.0 e iOS Simulator con automatización continua, runners separados y artefactos.
- **Alternativa descartada:** verificación solo manual en Windows o una única versión Android.
- **Motivo:** Windows local no ejecuta Xcode; runners macOS y Android emulado cubren plataformas solicitadas. Action Android fija por SHA.
- **Costo/riesgo:** tiempo de build, servicios externos y mantenimiento de runners; iOS depende de la imagen macOS y del runtime disponible.
- **Evidencia/fuente:** siete runs sin verde. Run `49106966150`: quality PASS; API36.1/37.0 boot timeout e iOS WDIO falla por faltar `@wdio/local-runner`. Se añadió `@wdio/local-runner@10.2.0`; gates locales PASS, E2E CI pendiente. El árbol de auditoría tiene 50 moderadas/0 altas (20/0 sin dev). Context7 no está conectado; se consultaron [upstream #478](https://github.com/ReactiveCircus/android-emulator-runner/issues/478), [upstream #482](https://github.com/ReactiveCircus/android-emulator-runner/issues/482) y [sdkmanager](https://developer.android.com/tools/sdkmanager). Los jobs Android se pinnean localmente a `ubuntu-22.04` como prueba del workaround #478; no validado aún. La acción Android sigue fijada por SHA. [GitHub-hosted runners](https://docs.github.com/actions/reference/runners/github-hosted-runners), [Appium UiAutomator2](https://appium.io/docs/en/latest/quickstart/uiauto2-driver/) y [WDIO Appium Service](https://webdriver.io/docs/appium-service/).

### U3-D-10 — Identificadores y permisos nativos estables

- **Elección/necesidad:** ID `com.sebastianm69.eva2todo`, textos iOS de cámara/ubicación y `testID` predecibles para Appium.
- **Alternativa descartada:** IDs anónimos por prebuild y selectores basados en coordenadas.
- **Motivo:** identidad consistente entre Firebase, binarios Android/iOS y E2E; selectores accesibles y estables.
- **Costo/riesgo:** cambiar el ID tras publicar requeriría una app nueva; textos de permisos deben describir el uso real.
- **Evidencia/fuente:** `app.json` fija IDs y permisos iOS; prebuild Android PASS; E2E config usa testIDs/accessibility labels, aún sin ejecución. [configuración Expo](https://docs.expo.dev/versions/v58.0.0/config/app/).

### U3-D-11 — Node y versiones de automatización fijadas

- **Elección/necesidad:** Node `24.22.1`, WebdriverIO `10.2.0` (`@wdio/local-runner` incluido), Appium `4.1.0`, UiAutomator2 `10.8.5`, XCUITest `13.9.8` y acción Android fijada por SHA.
- **Alternativa descartada:** usar versiones flotantes o la versión local inicial de Node `24.19.0`.
- **Motivo:** reproducibilidad; `@wdio/* 10.2.0` declara engine Node `>=24.22.1 <25`; los drivers fijados declaran compatibilidad Appium 4.
- **Costo/riesgo:** actualizar el Node local y mantener las versiones sincronizadas. La metadata verificada en npm confirma el requisito de engine; CI lo comprobará en ejecución.
- **Evidencia/fuente:** `npm ci`, `npx wdio --version` (`10.2.0`), `npx appium --version` (`4.1.0`), `npm run typecheck` y `npm run lint` PASS. Node local 24.19.0 produce `EBADENGINE`; CI usa `.nvmrc` 24.22.1. `@wdio/local-runner@10.2.0` se añadió tras el error del run7; `npm ci` y resolución ESM PASS. Appium aún no completó la suite. [WDIO CLI 10.2.0](https://www.npmjs.com/package/@wdio/cli/v/10.2.0), [Appium 4.1.0](https://www.npmjs.com/package/appium/v/4.1.0), [UiAutomator2 10.8.5](https://www.npmjs.com/package/appium-uiautomator2-driver/v/10.8.5) y [XCUITest 13.9.8](https://www.npmjs.com/package/appium-xcuitest-driver/v/13.9.8).

## Verificación y evidencia

- La evidencia U3 se añade como `EV-46` en adelante solo cuando exista una ejecución real; no reutilizar capturas U2 como prueba U3.
- Reproducción del defecto Expo Go/Metro: comparar con builds Release Android/iOS que incluyen el bundle; el resultado solo se afirma después de abrir la aplicación sin Metro.
- Rendimiento: tres mediciones equivalentes con 100 tareas; registrar mediana, dispositivo, commit y perfil. Si p50 empeora más de 10 % o aparecen renders repetidos, perfilar, corregir causa raíz y repetir.
- Seguridad: `npm audit`, revisión de reglas, logs y secretos al inicio, después del sync y antes de publicar. Pentest solo en emuladores locales.
- Gates locales ya ejecutados: `npm ci`, Expo install check, typecheck, ESLint, Prettier, Jest `13` suites/`54`, Rules Emulator `7/7`, Android prebuild y `npm run audit:security` sin altas/críticas. Pendientes: WDIO/Appium, Android Release, iOS Simulator, permisos/offline visuales, baseline pre/post de rendimiento y CI/artifacts en `origin/main`.

## Fuentes oficiales

- [Expo: Using Firebase](https://docs.expo.dev/guides/using-firebase/)
- [Expo SQLite SDK 58 y SQLCipher](https://docs.expo.dev/versions/v58.0.0/sdk/sqlite/)
- [Expo Crypto SDK 58](https://docs.expo.dev/versions/v58.0.0/sdk/crypto/)
- [Expo SecureStore SDK 58](https://docs.expo.dev/versions/v58.0.0/sdk/securestore/)
- [Expo: desarrollo y builds Release](https://docs.expo.dev/guides/local-app-development/)
- [Firebase Authentication JavaScript API](https://firebase.google.com/docs/reference/js/auth)
- [Firestore Security Rules](https://firebase.google.com/docs/firestore/security/rules-conditions)
- [Pruebas de Rules con Emulator](https://firebase.google.com/docs/firestore/security/test-rules-emulator)
- [Firestore: cifrado de servidor](https://cloud.google.com/firestore/docs/server-side-encryption)
- [Firebase Storage: requisitos de plan](https://firebase.google.com/docs/storage/faqs-storage-changes-announced-sept-2024)
- [Appium UiAutomator2](https://appium.io/docs/en/latest/quickstart/uiauto2-driver/)
- [WebdriverIO Appium Service](https://webdriver.io/docs/appium-service/)
- [WebdriverIO Appium](https://webdriver.io/docs/appium/)
- [WebdriverIO CLI 10.2.0](https://www.npmjs.com/package/@wdio/cli/v/10.2.0)
- [Appium 4.1.0](https://www.npmjs.com/package/appium/v/4.1.0)
- [UiAutomator2 10.8.5](https://www.npmjs.com/package/appium-uiautomator2-driver/v/10.8.5)
- [XCUITest 13.9.8](https://www.npmjs.com/package/appium-xcuitest-driver/v/13.9.8)
- [Requisitos XCUITest](https://appium.github.io/appium-xcuitest-driver/latest/getting-started/system-requirements/)
- [GitHub-hosted runners](https://docs.github.com/actions/reference/runners/github-hosted-runners)
- [Android emulator runner: SHA fijado](https://github.com/ReactiveCircus/android-emulator-runner/tree/a421e43855164a8197daf9d8d40fe71c6996bb0d)
- [JSONPlaceholder](https://jsonplaceholder.typicode.com/todos?_limit=10)
