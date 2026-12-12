# 02 — Decisiones y arquitectura

> **Estado:** decisiones aprobadas por el usuario el 2026-11-21.
> **Regla:** cualquier cambio requiere aprobación expresa y actualización de este documento.

## 1. Decisiones aprobadas

| #   | Área             | Decisión                                                                                                                                                                                                                                                                                                                                                                                            |
| --- | ---------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Framework        | React Native + Expo + TypeScript en modo estricto (`"strict": true`). Contradice el enunciado (Ionic + Capacitor); aprobado por el usuario. Riesgo en `docs/01`.                                                                                                                                                                                                                                    |
| 2   | Versiones        | Instalar con `npx expo install <paquete>`. Verificar con `npx expo install --check`. No fijar versiones a mano. Confirmar con Context7.                                                                                                                                                                                                                                                             |
| 3   | Navegación       | Expo Router con Stack.                                                                                                                                                                                                                                                                                                                                                                              |
| 4   | Estilos          | `StyleSheet` con tokens en `src/theme/tokens.ts`.                                                                                                                                                                                                                                                                                                                                                   |
| 5   | Estado           | Context + `useReducer` para tareas y sesión; `useState` local para formularios y filtros.                                                                                                                                                                                                                                                                                                           |
| 6   | Persistencia     | `expo-sqlite`. Modelo de datos en la sección 3.                                                                                                                                                                                                                                                                                                                                                     |
| 7   | Autenticación    | Local, sin servidor. Hash SHA-256 de `salt + clave` con `expo-crypto` (`digestStringAsync`, `SHA256`). Salt de 16 bytes con `getRandomBytesAsync`, guardado en hex. Login con mensaje genérico.                                                                                                                                                                                                     |
| 8   | Permisos         | Solicitud al ejecutar la acción (foto o creación de tarea con GPS). Si se deniega: la acción continúa sin ese dato y se muestra mensaje no bloqueante. Si está denegado permanentemente: botón "Abrir ajustes" con `Linking.openSettings()`.                                                                                                                                                        |
| 9   | Cámara           | `expo-camera`. Una foto por tarea; se guarda `foto_uri`.                                                                                                                                                                                                                                                                                                                                            |
| 10  | GPS              | `expo-location`, precisión `Balanced`, una lectura al crear la tarea. Sin seguimiento continuo.                                                                                                                                                                                                                                                                                                     |
| 11  | APIs             | Solo APIs internas del dispositivo (cámara, ubicación, SQLite, cripto). Sin servicios web ni APIs externas.                                                                                                                                                                                                                                                                                         |
| 12  | Alcance          | CRUD, validación, completar/reabrir, filtros, confirmación de eliminación, más autenticación y periféricos. Tareas asociadas a `usuario_id`.                                                                                                                                                                                                                                                        |
| 13  | Git              | Repositorio con remoto `origin` (GitHub), rama `main`. Conventional Commits en español. `push` solo con autorización expresa; sin `merge`, `rebase` ni `reset --hard`.                                                                                                                                                                                                                              |
| 14  | Idioma           | Documentos y mensajes de UI en español. Identificadores de código en inglés (`Task`, `User`). Nombres de campo SQLite en español (sección 3).                                                                                                                                                                                                                                                       |
| 15  | Entrega          | Nombre de archivo `EVA2_APLICACIONES_MOVILES_LUKAS_COVARRUBIAS_SEBASTIAN_MORALES` (decisión del usuario, CHK-002; difiere del formato `EVU2_APELLIDO_NOMBRE` del enunciado).                                                                                                                                                                                                                        |
| 16  | Ejecución        | Expo Go + Metro (`npx expo start --android`) para verificar en emulador. Build nativo (`expo run:android`) descartado en el equipo actual: ruta del proyecto más `node_modules` supera el límite MAX_PATH de 260 caracteres (`LongPathsEnabled=0`; activarlo requiere administrador y no garantiza que ninja/NDK lo respeten). Aprobado por el usuario (confirmación expresa, 2026-11-21, CHK-004). |
| 17  | Verificación GPS | El emulador (`emulator-5554`, Expo Go) no entregó posición a la app con `getCurrentPositionAsync` ni `watchPositionAsync`, aunque `adb emu geo fix` sí la registra en el sistema (CHK-012). La lectura de RF-12 se verifica en un teléfono Android físico con Expo Go y Metro por Wi-Fi local. El emulador se usa solo para flujos sin GPS. Decisión tomada por el usuario, 2026-11-21.             |

## 2. Estructura de carpetas

```
src/
  app/                 rutas Expo Router: `_layout.tsx`, `index.tsx`, `login.tsx`, `register.tsx`, `tasks/`
  components/          `ActionButton.tsx`, `BackButton.tsx`
  db/                  migración y acceso a SQLite
  features/auth/       registro, login, hash y sesión local
  features/tasks/      CRUD, filtros, validación y estado de tareas
  features/camera/     captura y almacenamiento local de fotos
  features/location/   lectura GPS de una sola vez
  theme/tokens.ts      tokens de diseño
```

Esta estructura es la única aprobada. Crear un directorio o capa nueva requiere aprobación.

Estado revisado en CHK-050: RF-01 a RF-13 están implementados; las rutas, módulos y pruebas automatizadas constan en el repositorio. La validación de producto y sus riesgos se detallan en `README.md` y `docs/03`.

## 3. Modelo de datos (SQLite)

```sql
usuarios(
  id INTEGER PRIMARY KEY,
  nombre TEXT NOT NULL,
  correo TEXT NOT NULL UNIQUE,
  clave_hash TEXT NOT NULL,
  salt TEXT NOT NULL,
  creado_en TEXT NOT NULL
)

tareas(
  id INTEGER PRIMARY KEY,
  usuario_id INTEGER NOT NULL REFERENCES usuarios(id),
  titulo TEXT NOT NULL,
  descripcion TEXT NOT NULL,
  completada INTEGER NOT NULL DEFAULT 0,
  latitud REAL,
  longitud REAL,
  foto_uri TEXT,
  creada_en TEXT NOT NULL
)

sesion(
  id INTEGER PRIMARY KEY CHECK (id = 1),
  usuario_id INTEGER NOT NULL REFERENCES usuarios(id)
)
```

- `sesion` tiene como máximo una fila. Sin fila = sin sesión.
- `latitud`, `longitud` y `foto_uri` son `NULL` cuando el permiso fue denegado o la función no se usó.

## 4. Justificación del stack frente a Capacitor (requisito del enunciado)

| Función            | Capacitor / Ionic (enunciado)  | Expo / React Native (aprobado)  | Estado y evidencia                                                                          |
| ------------------ | ------------------------------ | ------------------------------- | ------------------------------------------------------------------------------------------- |
| Cámara             | Capacitor Camera               | `expo-camera`                   | Implementada; pruebas CP-PER-01/02 y casos Android CP-MOV-02/03.                            |
| Ubicación          | Capacitor Geolocation          | `expo-location`                 | Implementada; pruebas CP-GPS-01/02 y casos Android CP-MOV-04/05.                            |
| Persistencia local | Capacitor Preferences / SQLite | `expo-sqlite`                   | Implementada; autenticación y tareas persisten localmente (CHK-006/007/016).               |
| CLI                | Ionic CLI                      | `npx expo start`                | Expo Go + Metro verificados; build nativo Android no ejecutado (decisión 16).               |
| UI                 | Componentes Ionic              | Componentes RN con `StyleSheet` | Pantallas implementadas; evidencia Android en `README.md`, sección 4.3.                     |

La tabla registra tecnologías y evidencia disponible; no afirma superioridad ni ventajas cuantitativas no medidas.

## 5. Permisos: política

1. Solicitar en la acción, nunca al arrancar.
2. Denegado: continuar sin el dato; mensaje no bloqueante.
3. Denegado permanentemente: ofrecer "Abrir ajustes".
4. No almacenar coordenadas ni fotos fuera del dispositivo.

## 6. Riesgo aceptado

- **APIs externas no implementadas.** RUB-04 y RUB-05 (48 puntos) no cubiertos. Exención confirmada por escrito por el profesor (README sección 16.3): solo se evalúa la conexión con APIs internas del dispositivo. Sin implementación, no se declara Sobresaliente.
- **Stack distinto del enunciado.** Ionic + Capacitor pedido; React Native + Expo aprobado. Explicar en la entrega con la tabla de la sección 4.
- **Sin pruebas de integración de red** (no hay red que probar).
- **Expo Go como runtime.** Los flujos de `expo-sqlite`, `expo-camera`, `expo-location` y `expo-crypto` se ejercitaron en la app con Expo Go según `README.md` y `docs/03`. Esto no valida un build nativo, que no se ejecutó. CP-MOV-06 conserva el riesgo aceptado de Expo Go al perder la conexión con Metro (CHK-047).
