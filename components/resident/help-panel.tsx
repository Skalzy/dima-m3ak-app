import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import * as Location from 'expo-location';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Animated,
  Easing,
  Modal,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';

import { C, NEED_CATEGORIES, needCategory, shadow, shadowSm } from '@/constants/care-theme';
import { api, CareRequest, clockTime } from '@/lib/api';
import { notify } from '@/lib/dialog';

const EMERGENCY_COUNTDOWN = 5;

/** Best-effort position, never blocks the alert for more than ~3 s. */
async function quickPosition(): Promise<{ latitude: number; longitude: number } | null> {
  const attempt = (async () => {
    try {
      const { status } = await Location.requestForegroundPermissionsAsync();
      if (status !== 'granted') return null;
      const last = await Location.getLastKnownPositionAsync();
      if (last) return { latitude: last.coords.latitude, longitude: last.coords.longitude };
      const cur = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
      return { latitude: cur.coords.latitude, longitude: cur.coords.longitude };
    } catch {
      return null;
    }
  })();
  const timeout = new Promise<null>(resolve => setTimeout(() => resolve(null), 3000));
  return Promise.race([attempt, timeout]);
}

const buzz = (kind: 'light' | 'heavy') => {
  if (Platform.OS === 'web') return;
  if (kind === 'heavy') Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning).catch(() => {});
  else Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
};

interface Props {
  token: string | null;
  /** Lets the voice companion raise an emergency. */
  registerEmergencyTrigger?: (fn: () => void) => void;
}

export default function HelpPanel({ token, registerEmergencyTrigger }: Props) {
  const [requests, setRequests] = useState<CareRequest[]>([]);
  const [needOpen, setNeedOpen] = useState(false);
  const [needNote, setNeedNote] = useState('');
  const [sending, setSending] = useState<string | null>(null);
  const [sentToast, setSentToast] = useState<string | null>(null);

  const [emergencyOpen, setEmergencyOpen] = useState(false);
  const [countdown, setCountdown] = useState(EMERGENCY_COUNTDOWN);
  const [emergencySent, setEmergencySent] = useState(false);
  const [emergencyError, setEmergencyError] = useState('');

  const pulse = useRef(new Animated.Value(0)).current;

  const active = requests.filter(r => r.status !== 'resolved');
  const activeEmergency = active.find(r => r.type === 'emergency');

  const loadMine = useCallback(async () => {
    if (!token) return;
    try {
      const data = await api<{ requests: CareRequest[] }>('/api/requests/mine', token);
      setRequests(data.requests);
    } catch {}
  }, [token]);

  // Poll faster while something is pending so the resident sees "a carer is coming" quickly.
  useEffect(() => {
    loadMine();
    const t = setInterval(loadMine, active.length ? 5000 : 20000);
    return () => clearInterval(t);
  }, [loadMine, active.length]);

  useEffect(() => {
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulse, { toValue: 1, duration: 900, easing: Easing.out(Easing.quad), useNativeDriver: true }),
        Animated.timing(pulse, { toValue: 0, duration: 900, easing: Easing.in(Easing.quad), useNativeDriver: true }),
      ])
    );
    loop.start();
    return () => loop.stop();
  }, [pulse]);

  // --- Need ------------------------------------------------------------------
  const sendNeed = async (category: string) => {
    if (!token || sending) return;
    setSending(category);
    buzz('light');
    try {
      await api('/api/requests', token, { body: { type: 'need', category, message: needNote.trim() } });
      setNeedOpen(false);
      setNeedNote('');
      setSentToast(needCategory(category).label);
      setTimeout(() => setSentToast(null), 4000);
      loadMine();
    } catch (e: any) {
      notify("La demande n'est pas partie", e?.message || 'Réessayez dans un instant.');
    } finally {
      setSending(null);
    }
  };

  // --- Emergency -------------------------------------------------------------
  const sendEmergency = useCallback(async () => {
    if (!token) return;
    setEmergencyError('');
    setEmergencySent(true);
    buzz('heavy');
    try {
      const pos = await quickPosition();
      await api('/api/requests', token, {
        body: { type: 'emergency', category: 'emergency', latitude: pos?.latitude, longitude: pos?.longitude },
      });
      loadMine();
    } catch (e: any) {
      setEmergencySent(false);
      setEmergencyError(e?.message || "L'alerte n'a pas pu être envoyée.");
    }
  }, [token, loadMine]);

  const openEmergency = useCallback(() => {
    setEmergencyError('');
    setEmergencySent(false);
    setCountdown(EMERGENCY_COUNTDOWN);
    setEmergencyOpen(true);
    buzz('heavy');
  }, []);

  useEffect(() => {
    registerEmergencyTrigger?.(openEmergency);
  }, [registerEmergencyTrigger, openEmergency]);

  // Countdown: the alert leaves on its own unless the resident cancels.
  useEffect(() => {
    if (!emergencyOpen || emergencySent || emergencyError) return;
    if (countdown <= 0) {
      sendEmergency();
      return;
    }
    const t = setTimeout(() => setCountdown(c => c - 1), 1000);
    return () => clearTimeout(t);
  }, [emergencyOpen, emergencySent, emergencyError, countdown, sendEmergency]);

  const cancelRequest = async (id: string) => {
    if (!token) return;
    try {
      await api(`/api/requests/${id}/cancel`, token, { method: 'POST' });
      loadMine();
    } catch {}
  };

  const ringScale = pulse.interpolate({ inputRange: [0, 1], outputRange: [1, 1.18] });
  const ringOpacity = pulse.interpolate({ inputRange: [0, 1], outputRange: [0.55, 0] });

  return (
    <View style={styles.wrap}>
      <View style={styles.row}>
        <TouchableOpacity style={[styles.bigBtn, styles.needBtn]} onPress={() => setNeedOpen(true)} activeOpacity={0.85} testID="btn-need">
          <View style={[styles.bigIcon, { backgroundColor: 'rgba(255,255,255,0.25)' }]}>
            <Ionicons name="hand-left" size={34} color="#fff" />
          </View>
          <Text style={styles.bigTitle}>{"J'ai besoin\nde quelque chose"}</Text>
          <Text style={styles.bigSub}>Eau, repas, aide…</Text>
        </TouchableOpacity>

        <TouchableOpacity style={[styles.bigBtn, styles.sosBtn]} onPress={openEmergency} activeOpacity={0.85} testID="btn-emergency">
          <View style={styles.sosIconWrap}>
            <Animated.View style={[styles.sosRing, { transform: [{ scale: ringScale }], opacity: ringOpacity }]} />
            <View style={[styles.bigIcon, { backgroundColor: 'rgba(255,255,255,0.22)' }]}>
              <Ionicons name="medkit" size={34} color="#fff" />
            </View>
          </View>
          <Text style={styles.bigTitle}>{'URGENCE\nJ’ai besoin d’aide'}</Text>
          <Text style={styles.bigSub}>{"L'équipe vient tout de suite"}</Text>
        </TouchableOpacity>
      </View>

      {sentToast && (
        <View style={styles.toast}>
          <Ionicons name="checkmark-circle" size={26} color={C.success} />
          <Text style={styles.toastText}>{`C'est envoyé ! « ${sentToast} » — l'équipe a été prévenue.`}</Text>
        </View>
      )}

      {active.length > 0 && (
        <View style={styles.activeCard}>
          <Text style={styles.activeTitle}>Mes demandes en cours</Text>
          {active.map(r => {
            const cat = r.type === 'emergency' ? { emoji: '🚨', label: 'Urgence', bg: C.dangerSoft } : needCategory(r.category);
            const acknowledged = r.status === 'acknowledged';
            return (
              <View key={r.id} style={styles.activeRow}>
                <View style={[styles.activeEmoji, { backgroundColor: cat.bg }]}>
                  <Text style={{ fontSize: 24 }}>{cat.emoji}</Text>
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.activeLabel}>{cat.label}</Text>
                  <Text style={[styles.activeStatus, { color: acknowledged ? C.success : C.needDark }]}>
                    {acknowledged
                      ? `✓ ${r.acknowledgedBy || 'Un soignant'} arrive`
                      : `Envoyée à ${clockTime(r.createdAt)} · en attente`}
                  </Text>
                </View>
                {r.type === 'need' && (
                  <TouchableOpacity onPress={() => cancelRequest(r.id)} style={styles.cancelChip}>
                    <Text style={styles.cancelChipText}>Annuler</Text>
                  </TouchableOpacity>
                )}
              </View>
            );
          })}
        </View>
      )}

      {/* ---- Need picker ---- */}
      <Modal visible={needOpen} transparent animationType="slide" onRequestClose={() => setNeedOpen(false)}>
        <View style={styles.sheetOverlay}>
          <View style={styles.sheet}>
            <View style={styles.sheetHandle} />
            <View style={styles.sheetHeader}>
              <Text style={styles.sheetTitle}>De quoi avez-vous besoin ?</Text>
              <TouchableOpacity onPress={() => setNeedOpen(false)} style={styles.closeBtn} hitSlop={10}>
                <Ionicons name="close" size={26} color={C.ink} />
              </TouchableOpacity>
            </View>
            <Text style={styles.sheetSub}>Touchez une image : l'équipe reçoit votre demande tout de suite.</Text>
            <ScrollView contentContainerStyle={styles.needGrid}>
              {NEED_CATEGORIES.map(cat => (
                <TouchableOpacity
                  key={cat.key}
                  style={[styles.needTile, { backgroundColor: cat.bg, borderColor: cat.color + '33' }]}
                  onPress={() => sendNeed(cat.key)}
                  activeOpacity={0.8}
                  disabled={!!sending}
                  testID={`need-${cat.key}`}
                >
                  {sending === cat.key ? (
                    <ActivityIndicator color={cat.color} size="large" />
                  ) : (
                    <Text style={styles.needEmoji}>{cat.emoji}</Text>
                  )}
                  <Text style={[styles.needLabel, { color: cat.color }]}>{cat.label}</Text>
                </TouchableOpacity>
              ))}
            </ScrollView>
            <TextInput
              style={styles.noteInput}
              placeholder="Un mot pour l'équipe (facultatif)"
              placeholderTextColor={C.inkMuted}
              value={needNote}
              onChangeText={setNeedNote}
              maxLength={140}
            />
          </View>
        </View>
      </Modal>

      {/* ---- Emergency ---- */}
      <Modal visible={emergencyOpen} transparent={false} animationType="fade" onRequestClose={() => setEmergencyOpen(false)}>
        <View style={styles.emergencyScreen}>
          {!emergencySent ? (
            <>
              <Text style={styles.emTitle}>Alerte urgence</Text>
              <Text style={styles.emSub}>{"L'équipe de la résidence va être prévenue."}</Text>
              <View style={styles.countWrap}>
                <Animated.View style={[styles.countRing, { transform: [{ scale: ringScale }], opacity: ringOpacity }]} />
                <View style={styles.countCircle}>
                  <Text style={styles.countNum}>{countdown}</Text>
                </View>
              </View>
              {!!emergencyError && <Text style={styles.emError}>{emergencyError}</Text>}
              <TouchableOpacity style={styles.emSendBtn} onPress={sendEmergency} activeOpacity={0.85} testID="btn-emergency-send">
                <Ionicons name="alert-circle" size={30} color={C.danger} />
                <Text style={styles.emSendText}>{emergencyError ? 'Réessayer' : 'Envoyer maintenant'}</Text>
              </TouchableOpacity>
              <TouchableOpacity style={styles.emCancelBtn} onPress={() => setEmergencyOpen(false)} activeOpacity={0.85} testID="btn-emergency-cancel">
                <Text style={styles.emCancelText}>Non, annuler</Text>
              </TouchableOpacity>
            </>
          ) : (
            <>
              <View style={styles.countWrap}>
                <Animated.View style={[styles.countRing, { transform: [{ scale: ringScale }], opacity: ringOpacity }]} />
                <View style={styles.countCircle}>
                  <Ionicons name={activeEmergency?.status === 'acknowledged' ? 'walk' : 'checkmark'} size={72} color={C.danger} />
                </View>
              </View>
              <Text style={styles.emTitle}>
                {activeEmergency?.status === 'acknowledged' ? "L'équipe arrive !" : 'Alerte envoyée'}
              </Text>
              <Text style={styles.emSub}>
                {activeEmergency?.status === 'acknowledged'
                  ? `${activeEmergency.acknowledgedBy || 'Un soignant'} s'occupe de vous. Restez calme.`
                  : "Restez où vous êtes et respirez doucement. Quelqu'un arrive."}
              </Text>
              <TouchableOpacity style={styles.emCancelBtn} onPress={() => setEmergencyOpen(false)} activeOpacity={0.85}>
                <Text style={styles.emCancelText}>Fermer</Text>
              </TouchableOpacity>
            </>
          )}
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { marginHorizontal: 16, marginBottom: 18 },
  row: { flexDirection: 'row', gap: 12 },
  bigBtn: { flex: 1, borderRadius: 26, padding: 18, minHeight: 190, justifyContent: 'space-between', ...shadow },
  needBtn: { backgroundColor: C.need },
  sosBtn: { backgroundColor: C.danger },
  bigIcon: { width: 62, height: 62, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
  sosIconWrap: { width: 62, height: 62, alignItems: 'center', justifyContent: 'center' },
  sosRing: { position: 'absolute', width: 62, height: 62, borderRadius: 20, backgroundColor: '#fff' },
  bigTitle: { color: '#fff', fontSize: 21, fontWeight: '800', marginTop: 14, lineHeight: 26 },
  bigSub: { color: 'rgba(255,255,255,0.9)', fontSize: 15, marginTop: 6, fontWeight: '600' },

  toast: { flexDirection: 'row', alignItems: 'center', gap: 10, backgroundColor: C.successSoft, borderRadius: 18, padding: 14, marginTop: 12 },
  toastText: { flex: 1, fontSize: 16, color: '#14532D', fontWeight: '600' },

  activeCard: { backgroundColor: C.surface, borderRadius: 22, padding: 16, marginTop: 12, ...shadowSm },
  activeTitle: { fontSize: 17, fontWeight: '800', color: C.ink, marginBottom: 6 },
  activeRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 8 },
  activeEmoji: { width: 48, height: 48, borderRadius: 16, alignItems: 'center', justifyContent: 'center' },
  activeLabel: { fontSize: 17, fontWeight: '700', color: C.ink },
  activeStatus: { fontSize: 15, marginTop: 2, fontWeight: '600' },
  cancelChip: { paddingHorizontal: 14, paddingVertical: 8, borderRadius: 14, backgroundColor: '#F1EFEA' },
  cancelChipText: { color: C.inkSoft, fontWeight: '700', fontSize: 14 },

  sheetOverlay: { flex: 1, backgroundColor: 'rgba(20,33,61,0.45)', justifyContent: 'flex-end' },
  sheet: { backgroundColor: C.bg, borderTopLeftRadius: 30, borderTopRightRadius: 30, padding: 20, paddingBottom: 34, maxHeight: '92%', width: '100%', maxWidth: 720, alignSelf: 'center' },
  sheetHandle: { width: 48, height: 5, borderRadius: 3, backgroundColor: '#D5CFC4', alignSelf: 'center', marginBottom: 12 },
  sheetHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  sheetTitle: { fontSize: 25, fontWeight: '800', color: C.ink, flex: 1 },
  sheetSub: { fontSize: 16, color: C.inkSoft, marginTop: 6, marginBottom: 14 },
  closeBtn: { width: 44, height: 44, borderRadius: 22, backgroundColor: C.surface, alignItems: 'center', justifyContent: 'center' },
  needGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 12, justifyContent: 'space-between' },
  needTile: { width: '48%', aspectRatio: 1.25, borderRadius: 22, borderWidth: 2, alignItems: 'center', justifyContent: 'center', padding: 10 },
  needEmoji: { fontSize: 48 },
  needLabel: { fontSize: 18, fontWeight: '800', marginTop: 8, textAlign: 'center' },
  noteInput: { marginTop: 14, backgroundColor: C.surface, borderRadius: 16, borderWidth: 1.5, borderColor: C.border, paddingHorizontal: 16, height: 54, fontSize: 17, color: C.ink },

  emergencyScreen: { flex: 1, backgroundColor: C.danger, alignItems: 'center', justifyContent: 'center', padding: 28 },
  emTitle: { color: '#fff', fontSize: 34, fontWeight: '900', textAlign: 'center' },
  emSub: { color: '#FFE4E1', fontSize: 19, textAlign: 'center', marginTop: 10, lineHeight: 26, maxWidth: 420 },
  emError: { color: '#fff', backgroundColor: 'rgba(0,0,0,0.2)', padding: 12, borderRadius: 12, fontSize: 16, marginBottom: 12, textAlign: 'center' },
  countWrap: { width: 190, height: 190, alignItems: 'center', justifyContent: 'center', marginVertical: 34 },
  countRing: { position: 'absolute', width: 190, height: 190, borderRadius: 95, backgroundColor: '#fff' },
  countCircle: { width: 160, height: 160, borderRadius: 80, backgroundColor: '#fff', alignItems: 'center', justifyContent: 'center' },
  countNum: { fontSize: 80, fontWeight: '900', color: C.danger },
  emSendBtn: { flexDirection: 'row', alignItems: 'center', gap: 10, backgroundColor: '#fff', borderRadius: 22, paddingVertical: 18, paddingHorizontal: 28, width: '100%', maxWidth: 420, justifyContent: 'center' },
  emSendText: { color: C.danger, fontSize: 22, fontWeight: '900' },
  emCancelBtn: { marginTop: 14, borderRadius: 22, paddingVertical: 18, paddingHorizontal: 28, width: '100%', maxWidth: 420, alignItems: 'center', borderWidth: 2, borderColor: 'rgba(255,255,255,0.7)' },
  emCancelText: { color: '#fff', fontSize: 20, fontWeight: '800' },
});
