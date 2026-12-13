import { router } from 'expo-router';
import { useState } from 'react';
import { Alert, FlatList, StyleSheet, Text, View } from 'react-native';

import { ActionButton } from '@/components/ActionButton';
import { useAuth } from '@/features/auth/auth-context';
import { TaskCard } from '@/features/tasks/components/TaskCard';
import type { Task } from '@/features/tasks/model/task';
import { useTasks } from '@/features/tasks/tasks-context';
import {
  filtrarTareas,
  type FiltroTareas,
} from '@/features/tasks/tasks-service';
import { colors, spacing } from '@/theme/tokens';

const FILTROS: { valor: FiltroTareas; etiqueta: string }[] = [
  { valor: 'todas', etiqueta: 'Todas' },
  { valor: 'pendientes', etiqueta: 'Pendientes' },
  { valor: 'completadas', etiqueta: 'Completadas' },
];

export default function TasksScreen() {
  const {
    usuario,
    status,
    cerrarSesion,
    reenviarVerificacion,
    verificarCorreo,
  } = useAuth();
  const {
    tareas,
    cambiarCompletada,
    eliminar,
    sincronizar,
    syncStatus,
    syncError,
    importStatus,
    importCount,
    importError,
    importarTareas,
  } = useTasks();
  const [filtro, setFiltro] = useState<FiltroTareas>('todas');
  const visibles = filtrarTareas(tareas, filtro);
  const mensajeSync =
    syncError ??
    {
      idle: 'Sin cambios pendientes',
      pending: 'Cambios pendientes de sincronización',
      syncing: 'Sincronizando…',
      synced: 'Sincronizado',
      error: 'Error de sincronización',
    }[syncStatus];

  const confirmarEliminacion = (tarea: Task) => {
    Alert.alert(
      'Eliminar tarea',
      `¿Quieres eliminar "${tarea.title}"? Esta acción no se puede deshacer.`,
      [
        { text: 'Cancelar', style: 'cancel' },
        {
          text: 'Eliminar',
          style: 'destructive',
          onPress: () => void eliminar(tarea.id),
        },
      ],
    );
  };

  const reenviarCorreo = async () => {
    try {
      await reenviarVerificacion();
      Alert.alert('Verificación', 'Se envió un nuevo correo de verificación.');
    } catch {
      Alert.alert(
        'Verificación',
        'No se pudo reenviar el correo. Intenta nuevamente.',
      );
    }
  };

  const revisarCorreo = async () => {
    try {
      await verificarCorreo();
    } catch {
      Alert.alert(
        'Verificación',
        'No se pudo comprobar el correo. Intenta nuevamente.',
      );
    }
  };

  return (
    <View style={styles.container}>
      <View style={styles.header}>
        <Text style={styles.title}>Tareas</Text>
        <Text style={styles.subtitle}>
          Sesión iniciada como {usuario?.nombre ?? ''}.
        </Text>
      </View>

      {status === 'authenticated' && usuario && !usuario.emailVerified ? (
        <View style={styles.verificationNotice}>
          <Text style={styles.verificationText}>
            Verifica tu correo para sincronizar. Tus tareas locales siguen
            disponibles.
          </Text>
          <ActionButton
            label="Reenviar verificación"
            testID="auth-resend-verification"
            onPress={() => void reenviarCorreo()}
          />
          <ActionButton
            label="Ya verifiqué"
            testID="auth-verify-email"
            variant="secondary"
            onPress={() => void revisarCorreo()}
          />
        </View>
      ) : null}

      <View style={styles.importNotice}>
        <ActionButton
          label={importStatus === 'loading' ? 'Importando…' : 'Importar tareas'}
          testID="task-import"
          disabled={importStatus === 'loading'}
          onPress={() => void importarTareas()}
        />
        {importStatus === 'success' ? (
          <Text
            accessibilityRole="status"
            testID="task-import-status"
            style={styles.importText}
          >
            {importCount === 0
              ? 'No hay tareas nuevas para importar.'
              : `Se importaron ${importCount} tareas.`}
          </Text>
        ) : null}
        {importError ? (
          <Text
            accessibilityRole="alert"
            testID="task-import-error"
            style={styles.importError}
          >
            {importError}
          </Text>
        ) : null}
      </View>

      {status === 'authenticated' && usuario?.emailVerified ? (
        <View style={styles.syncNotice}>
          <Text
            accessibilityRole="status"
            testID="sync-status"
            style={styles.syncText}
          >
            {mensajeSync}
          </Text>
          <ActionButton
            label="Sincronizar ahora"
            testID="sync-now"
            variant="secondary"
            onPress={() => void sincronizar()}
          />
        </View>
      ) : null}

      <View style={styles.filters}>
        {FILTROS.map(({ valor, etiqueta }) => (
          <View key={valor} style={styles.filterItem}>
            <ActionButton
              label={etiqueta}
              variant={filtro === valor ? 'primary' : 'secondary'}
              accessibilityLabel={`Filtrar tareas: ${etiqueta}`}
              compact
              onPress={() => setFiltro(valor)}
            />
          </View>
        ))}
      </View>

      <FlatList
        style={styles.list}
        data={visibles}
        keyExtractor={(tarea) => String(tarea.id)}
        contentContainerStyle={styles.listContent}
        ListEmptyComponent={
          <Text style={styles.emptyText}>
            {tareas.length === 0
              ? 'Sin tareas por ahora.'
              : 'No hay tareas en este filtro.'}
          </Text>
        }
        renderItem={({ item }) => (
          <TaskCard
            task={item}
            onToggle={() => void cambiarCompletada(item.id, !item.completed)}
            onView={() =>
              router.push({
                pathname: '/tasks/detalle/[id]',
                params: { id: String(item.id) },
              })
            }
            onEdit={() =>
              router.push({
                pathname: '/tasks/[id]',
                params: { id: String(item.id) },
              })
            }
            onDelete={() => confirmarEliminacion(item)}
          />
        )}
      />

      <ActionButton
        label="Nueva tarea"
        testID="task-create"
        onPress={() => router.push('/tasks/new')}
      />
      <ActionButton
        label="Cerrar sesión"
        testID="auth-logout"
        variant="secondary"
        onPress={cerrarSesion}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: colors.background,
    padding: spacing.six,
    gap: spacing.three,
  },
  header: {
    gap: spacing.one,
    paddingTop: spacing.four,
  },
  title: {
    color: colors.textPrimary,
    fontSize: 24,
    fontWeight: '700',
  },
  subtitle: {
    color: colors.textSecondary,
    fontSize: 16,
  },
  verificationNotice: {
    gap: spacing.two,
    padding: spacing.three,
    borderRadius: spacing.two,
    backgroundColor: colors.surface,
  },
  verificationText: {
    color: colors.textPrimary,
    fontSize: 14,
  },
  importNotice: {
    gap: spacing.two,
  },
  importText: {
    color: colors.textSecondary,
    fontSize: 14,
  },
  importError: {
    color: colors.danger,
    fontSize: 14,
  },
  syncNotice: {
    gap: spacing.two,
  },
  syncText: {
    color: colors.textSecondary,
    fontSize: 14,
  },
  filters: {
    flexDirection: 'row',
    gap: spacing.one,
  },
  filterItem: {
    flexGrow: 1,
  },
  list: {
    flex: 1,
  },
  listContent: {
    flexGrow: 1,
    gap: spacing.three,
  },
  emptyText: {
    color: colors.textSecondary,
    fontSize: 16,
    textAlign: 'center',
    marginTop: spacing.six,
  },
});
