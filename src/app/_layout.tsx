import { Stack } from 'expo-router';
import { SQLiteProvider } from 'expo-sqlite';
import {
  Component,
  Suspense,
  useEffect,
  useState,
  type ReactNode,
} from 'react';
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';

import {
  abrirBaseCifrada,
  DATABASE_NAME,
  prepararBaseDeDatos,
} from '@/db/migrations';
import { AuthProvider, useAuth } from '@/features/auth/auth-context';
import { TasksProvider } from '@/features/tasks/tasks-context';
import { colors } from '@/theme/tokens';

export default function RootLayout() {
  const [intento, setIntento] = useState(0);
  const [estadoBase, setEstadoBase] = useState<'loading' | 'ready' | 'error'>(
    'loading',
  );

  useEffect(() => {
    let activo = true;
    void prepararBaseDeDatos()
      .then(() => {
        if (activo) setEstadoBase('ready');
      })
      .catch(() => {
        if (activo) setEstadoBase('error');
      });
    return () => {
      activo = false;
    };
  }, [intento]);

  if (estadoBase === 'loading') {
    return <LoadingScreen />;
  }
  if (estadoBase === 'error') {
    return (
      <DatabaseErrorScreen
        onRetry={() => {
          setEstadoBase('loading');
          setIntento((actual) => actual + 1);
        }}
      />
    );
  }

  return (
    <DatabaseProviderErrorBoundary>
      <Suspense fallback={<LoadingScreen />}>
        <SQLiteProvider
          databaseName={DATABASE_NAME}
          onInit={abrirBaseCifrada}
          useSuspense
        >
          <AuthProvider>
            <TasksProvider>
              <AuthStack />
            </TasksProvider>
          </AuthProvider>
        </SQLiteProvider>
      </Suspense>
    </DatabaseProviderErrorBoundary>
  );
}

function LoadingScreen() {
  return (
    <View style={styles.loading}>
      <ActivityIndicator color={colors.primary} />
    </View>
  );
}

function DatabaseErrorScreen({ onRetry }: { onRetry?: () => void }) {
  return (
    <View style={styles.error}>
      <Text style={styles.errorTitle}>No se pudo abrir la base cifrada</Text>
      <Text style={styles.errorMessage}>
        La aplicación no usará una base vacía ni borrará datos para continuar.
        Corrige el problema y vuelve a intentar.
      </Text>
      {onRetry ? (
        <Pressable
          accessibilityRole="button"
          onPress={onRetry}
          style={styles.retryButton}
        >
          <Text style={styles.retryText}>Reintentar</Text>
        </Pressable>
      ) : (
        <Text style={styles.errorMessage}>
          Cierra y vuelve a abrir la aplicación para reintentar.
        </Text>
      )}
    </View>
  );
}

type BoundaryState = { hasError: boolean };

class DatabaseProviderErrorBoundary extends Component<
  { children: ReactNode },
  BoundaryState
> {
  state: BoundaryState = { hasError: false };

  static getDerivedStateFromError(): BoundaryState {
    return { hasError: true };
  }

  render() {
    if (this.state.hasError) {
      return <DatabaseErrorScreen />;
    }
    return this.props.children;
  }
}

function AuthStack() {
  const { status } = useAuth();
  if (status === 'loading') {
    return null;
  }
  const autenticado = status === 'authenticated' || status === 'legacy';
  const requiereVinculo = status === 'migration_required';

  return (
    <Stack
      screenOptions={{
        headerStyle: { backgroundColor: colors.surface },
        headerTintColor: colors.textPrimary,
      }}
    >
      <Stack.Protected guard={autenticado}>
        <Stack.Screen name="index" options={{ title: 'Inicio' }} />
        <Stack.Screen name="tasks/new" options={{ headerShown: false }} />
        <Stack.Screen name="tasks/[id]" options={{ headerShown: false }} />
        <Stack.Screen
          name="tasks/detalle/[id]"
          options={{ headerShown: false }}
        />
      </Stack.Protected>
      <Stack.Protected guard={requiereVinculo}>
        <Stack.Screen name="link-legacy" options={{ headerShown: false }} />
      </Stack.Protected>
      <Stack.Protected guard={!autenticado && !requiereVinculo}>
        <Stack.Screen name="login" options={{ title: 'Iniciar sesión' }} />
        <Stack.Screen name="register" options={{ title: 'Crear cuenta' }} />
      </Stack.Protected>
    </Stack>
  );
}

const styles = StyleSheet.create({
  loading: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.background,
  },
  error: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 16,
    padding: 24,
    backgroundColor: colors.background,
  },
  errorTitle: {
    color: colors.textPrimary,
    fontSize: 20,
    fontWeight: '700',
    textAlign: 'center',
  },
  errorMessage: {
    color: colors.textPrimary,
    fontSize: 16,
    textAlign: 'center',
  },
  retryButton: {
    minHeight: 48,
    justifyContent: 'center',
    paddingHorizontal: 24,
    borderRadius: 12,
    backgroundColor: colors.primary,
  },
  retryText: {
    color: colors.surface,
    fontSize: 16,
    fontWeight: '600',
  },
});
