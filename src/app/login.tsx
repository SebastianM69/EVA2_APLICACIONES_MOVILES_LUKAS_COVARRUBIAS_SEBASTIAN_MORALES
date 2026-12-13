import { router } from 'expo-router';
import { useState } from 'react';
import {
  Alert,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';

import { ActionButton } from '@/components/ActionButton';
import { useAuth } from '@/features/auth/auth-context';
import { colors, spacing } from '@/theme/tokens';

export default function LoginScreen() {
  const {
    error: errorAuth,
    iniciarSesion,
    iniciarSesionLegacy,
    restablecerClave,
  } = useAuth();
  const [correo, setCorreo] = useState('');
  const [clave, setClave] = useState('');
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async () => {
    setError(await iniciarSesion({ correo, clave }));
  };

  const handleLegacyLogin = async () => {
    setError(await iniciarSesionLegacy({ correo, clave }));
  };

  const handleReset = async () => {
    const resultado = await restablecerClave(correo);
    if (resultado) {
      setError(resultado);
      return;
    }
    Alert.alert(
      'Restablecimiento de clave',
      'Si la cuenta existe, recibirás instrucciones por correo.',
    );
  };

  return (
    <KeyboardAvoidingView
      style={styles.screen}
      behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
    >
      <ScrollView
        contentContainerStyle={styles.container}
        keyboardShouldPersistTaps="handled"
      >
        <View style={styles.form}>
          <TextInput
            accessibilityLabel="Correo"
            testID="auth-email"
            style={styles.input}
            value={correo}
            onChangeText={setCorreo}
            placeholder="Correo"
            placeholderTextColor={colors.textSecondary}
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="email-address"
          />
          <TextInput
            accessibilityLabel="Clave"
            testID="auth-password"
            style={styles.input}
            value={clave}
            onChangeText={setClave}
            placeholder="Clave"
            placeholderTextColor={colors.textSecondary}
            secureTextEntry
          />
          {(error ?? errorAuth) ? (
            <Text accessibilityRole="alert" style={styles.error}>
              {error ?? errorAuth}
            </Text>
          ) : null}
          <ActionButton
            label="Entrar"
            testID="auth-login-submit"
            onPress={handleSubmit}
          />
          <ActionButton
            label="Usar cuenta local"
            testID="auth-legacy-login"
            variant="secondary"
            onPress={handleLegacyLogin}
          />
          <ActionButton
            label="Olvidé mi clave"
            testID="auth-reset-password"
            variant="secondary"
            onPress={handleReset}
          />
          <ActionButton
            label="Crear cuenta"
            testID="auth-register-link"
            variant="secondary"
            onPress={() => router.push('/register')}
          />
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: colors.background,
  },
  container: {
    flexGrow: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: spacing.six,
    paddingVertical: spacing.four,
  },
  form: {
    width: '100%',
    maxWidth: 420,
    gap: spacing.three,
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
  error: {
    color: colors.danger,
    fontSize: 14,
  },
});
