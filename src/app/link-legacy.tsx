import { useState } from 'react';
import { StyleSheet, Text, TextInput, View } from 'react-native';

import { ActionButton } from '@/components/ActionButton';
import { useAuth } from '@/features/auth/auth-context';
import { colors, spacing } from '@/theme/tokens';

export default function LinkLegacyScreen() {
  const {
    usuario,
    vincularCuentaLegacy,
    iniciarSesionLegacy,
    reenviarVerificacion,
    verificarCorreo,
  } = useAuth();
  const [clave, setClave] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [mensaje, setMensaje] = useState<string | null>(null);

  if (!usuario) return null;

  const datos = { correo: usuario.correo, clave };
  const verificarCuentaLocal = async (vincular: boolean) => {
    setError(null);
    setMensaje(null);
    const resultado = vincular
      ? await vincularCuentaLegacy(datos)
      : await iniciarSesionLegacy(datos);
    if (resultado) setError(resultado);
  };

  const reenviarCorreo = async () => {
    setError(null);
    try {
      await reenviarVerificacion();
      setMensaje('Se envió un nuevo correo de verificación.');
    } catch {
      setError('No se pudo reenviar el correo. Intenta nuevamente.');
    }
  };

  const revisarCorreo = async () => {
    setError(null);
    try {
      await verificarCorreo();
    } catch {
      setError('No se pudo comprobar el correo. Intenta nuevamente.');
    }
  };

  return (
    <View style={styles.container}>
      <View style={styles.form}>
        <Text style={styles.title}>Vincular cuenta local</Text>
        <Text style={styles.copy}>
          La cuenta Firebase y el perfil local deben usar el mismo correo. Tus
          tareas no se modifican si el vínculo falla.
        </Text>
        <Text style={styles.email}>{usuario.correo}</Text>
        <TextInput
          accessibilityLabel="Clave local"
          testID="legacy-password"
          style={styles.input}
          value={clave}
          onChangeText={setClave}
          placeholder="Clave de la cuenta local"
          placeholderTextColor={colors.textSecondary}
          secureTextEntry
        />
        {error ? (
          <Text accessibilityRole="alert" style={styles.error}>
            {error}
          </Text>
        ) : null}
        {mensaje ? <Text style={styles.notice}>{mensaje}</Text> : null}
        {!usuario.emailVerified ? (
          <View style={styles.verification}>
            <Text style={styles.copy}>
              Verifica este correo antes de sincronizar tus tareas.
            </Text>
            <ActionButton
              label="Reenviar verificación"
              testID="auth-resend-verification"
              variant="secondary"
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
        <ActionButton
          label="Vincular y sincronizar"
          testID="auth-link-submit"
          onPress={() => void verificarCuentaLocal(true)}
        />
        <ActionButton
          label="Continuar sin vincular"
          testID="auth-link-local"
          variant="secondary"
          onPress={() => void verificarCuentaLocal(false)}
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    padding: spacing.six,
    backgroundColor: colors.background,
  },
  form: {
    width: '100%',
    maxWidth: 420,
    gap: spacing.three,
  },
  title: {
    color: colors.textPrimary,
    fontSize: 22,
    fontWeight: '700',
  },
  copy: {
    color: colors.textSecondary,
    fontSize: 15,
  },
  email: {
    color: colors.textPrimary,
    fontSize: 16,
    fontWeight: '600',
  },
  input: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: spacing.two,
    padding: spacing.three,
    fontSize: 16,
    color: colors.textPrimary,
  },
  verification: {
    gap: spacing.two,
  },
  notice: {
    color: colors.textPrimary,
    fontSize: 14,
  },
  error: {
    color: colors.danger,
    fontSize: 14,
  },
});
