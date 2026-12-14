import { Ionicons } from '@expo/vector-icons';
import React, { useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { C, shadow } from '@/constants/care-theme';
import { useSession } from '@/lib/session';

export default function LoginScreen() {
  const insets = useSafeAreaInsets();
  const { login } = useSession();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const submit = async () => {
    setError('');
    if (!email.trim() || !password) {
      setError('Saisissez votre email et votre mot de passe.');
      return;
    }
    setLoading(true);
    try {
      await login(email, password);
    } catch (e: any) {
      setError(e?.message || 'Connexion impossible.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: C.primary }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScrollView contentContainerStyle={[styles.scroll, { paddingTop: insets.top + 40, paddingBottom: insets.bottom + 40 }]}>
        <View style={styles.blobA} />
        <View style={styles.blobB} />

        <View style={styles.brand}>
          <View style={styles.logo}>
            <Ionicons name="heart" size={40} color={C.primary} />
          </View>
          <Text style={styles.brandName}>Dima M3ak</Text>
          <Text style={styles.brandTag}>La résidence connectée, toujours à vos côtés</Text>
        </View>

        <View style={styles.card}>
          <Text style={styles.title}>Bienvenue</Text>
          <Text style={styles.subtitle}>Connectez-vous avec les identifiants donnés par la résidence.</Text>

          <Text style={styles.label}>Adresse email</Text>
          <View style={styles.inputRow}>
            <Ionicons name="mail-outline" size={22} color={C.inkMuted} />
            <TextInput
              style={styles.input}
              placeholder="exemple@email.com"
              placeholderTextColor={C.inkMuted}
              value={email}
              onChangeText={setEmail}
              autoCapitalize="none"
              keyboardType="email-address"
              autoComplete="email"
              testID="input-login-email"
            />
          </View>

          <Text style={styles.label}>Mot de passe</Text>
          <View style={styles.inputRow}>
            <Ionicons name="lock-closed-outline" size={22} color={C.inkMuted} />
            <TextInput
              style={styles.input}
              placeholder="Votre mot de passe"
              placeholderTextColor={C.inkMuted}
              value={password}
              onChangeText={setPassword}
              secureTextEntry={!showPassword}
              autoCapitalize="none"
              onSubmitEditing={submit}
              testID="input-login-password"
            />
            <TouchableOpacity onPress={() => setShowPassword(s => !s)} hitSlop={10}>
              <Ionicons name={showPassword ? 'eye-off-outline' : 'eye-outline'} size={22} color={C.inkMuted} />
            </TouchableOpacity>
          </View>

          {!!error && (
            <View style={styles.errorBox}>
              <Ionicons name="alert-circle" size={20} color={C.danger} />
              <Text style={styles.errorText}>{error}</Text>
            </View>
          )}

          <TouchableOpacity style={[styles.button, loading && { opacity: 0.7 }]} onPress={submit} disabled={loading} activeOpacity={0.85} testID="btn-login">
            {loading ? <ActivityIndicator color="#fff" /> : <Text style={styles.buttonText}>Se connecter</Text>}
          </TouchableOpacity>

          <View style={styles.roles}>
            <View style={styles.roleItem}>
              <Text style={styles.roleEmoji}>👵</Text>
              <Text style={styles.roleText}>Résidents : votre espace personnel</Text>
            </View>
            <View style={styles.roleItem}>
              <Text style={styles.roleEmoji}>🩺</Text>
              <Text style={styles.roleText}>Équipe : tableau de bord de la résidence</Text>
            </View>
          </View>
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  scroll: { flexGrow: 1, alignItems: 'center', paddingHorizontal: 20, overflow: 'hidden' },
  blobA: { position: 'absolute', width: 380, height: 380, borderRadius: 190, backgroundColor: '#14958B', top: -120, right: -140 },
  blobB: { position: 'absolute', width: 300, height: 300, borderRadius: 150, backgroundColor: '#0B5A54', bottom: -80, left: -120 },
  brand: { alignItems: 'center', marginBottom: 28 },
  logo: { width: 84, height: 84, borderRadius: 28, backgroundColor: '#fff', alignItems: 'center', justifyContent: 'center', ...shadow },
  brandName: { fontSize: 34, fontWeight: '800', color: '#fff', marginTop: 16, letterSpacing: 0.5 },
  brandTag: { fontSize: 16, color: '#CFEDE8', marginTop: 6, textAlign: 'center' },
  card: { width: '100%', maxWidth: 440, backgroundColor: C.surface, borderRadius: 28, padding: 26, ...shadow },
  title: { fontSize: 28, fontWeight: '800', color: C.ink },
  subtitle: { fontSize: 16, color: C.inkSoft, marginTop: 6, marginBottom: 18, lineHeight: 22 },
  label: { fontSize: 15, fontWeight: '700', color: C.ink, marginBottom: 8, marginTop: 10 },
  inputRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: C.surfaceAlt,
    borderWidth: 1.5,
    borderColor: C.border,
    borderRadius: 16,
    paddingHorizontal: 14,
    height: 58,
  },
  input: { flex: 1, fontSize: 18, color: C.ink, height: '100%' },
  errorBox: { flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: C.dangerSoft, borderRadius: 12, padding: 12, marginTop: 14 },
  errorText: { color: C.dangerDark, fontSize: 15, flex: 1 },
  button: { backgroundColor: C.primary, height: 60, borderRadius: 18, alignItems: 'center', justifyContent: 'center', marginTop: 22 },
  buttonText: { color: '#fff', fontSize: 20, fontWeight: '800' },
  roles: { marginTop: 22, gap: 10, borderTopWidth: 1, borderTopColor: C.border, paddingTop: 18 },
  roleItem: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  roleEmoji: { fontSize: 22 },
  roleText: { fontSize: 15, color: C.inkSoft, flex: 1 },
});
