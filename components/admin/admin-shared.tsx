import React from 'react';
import { Platform, StyleSheet, Text, TextInput, TextInputProps, TouchableOpacity, Vibration, View, ViewStyle } from 'react-native';

import { C } from '@/constants/care-theme';
import { CareRequest, Contact, Medication, SessionUser } from '@/lib/api';

export interface Resident extends SessionUser {
  contacts: Contact[];
  medications: Medication[];
}

export interface HouseSettings {
  houseName: string;
  houseAddress: string;
  houseLatitude: string;
  houseLongitude: string;
  hospitalName: string;
  hospitalPhone: string;
}

export interface Overview {
  residents: Resident[];
  staff: SessionUser[];
  requests: CareRequest[];
  settings: HouseSettings;
  serverTime: string;
}

export interface SosResult {
  message: string;
  mapsUrl: string;
  recipients: { name: string; role: string; phone: string; status: 'sent' | 'failed' | 'device' | 'pending' }[];
  hospitalCall: 'called' | 'failed' | 'device';
  hospitalPhone: string;
  hospitalName: string;
}

const AVATAR_COLORS = [
  { fg: '#0F766E', bg: '#DDF3EF' },
  { fg: '#2563EB', bg: '#E4EDFF' },
  { fg: '#7C3AED', bg: '#EFE7FF' },
  { fg: '#DB2777', bg: '#FDE6F1' },
  { fg: '#C2410C', bg: '#FFEBDD' },
  { fg: '#4D7C0F', bg: '#EAF5D8' },
];

export function colorFor(key: string) {
  let h = 0;
  for (let i = 0; i < key.length; i++) h = (h * 31 + key.charCodeAt(i)) >>> 0;
  return AVATAR_COLORS[h % AVATAR_COLORS.length];
}

export const initialsOf = (name: string) =>
  (name || '?')
    .split(/\s+/)
    .filter(Boolean)
    .map(p => p[0])
    .join('')
    .slice(0, 2)
    .toUpperCase();

export const ageOf = (birthYear?: number | null) => (birthYear ? new Date().getFullYear() - birthYear : null);

export function doseStats(meds: Medication[]) {
  const total = meds.reduce((a, m) => a + m.timesPerDay, 0);
  const taken = meds.reduce((a, m) => a + Math.min(m.timesPerDay, m.timesTakenToday), 0);
  return { total, taken, remaining: total - taken };
}

/** Audible + haptic cue for new requests. Emergencies get a longer, insistent pattern. */
export function playAlert(kind: 'emergency' | 'need') {
  if (Platform.OS !== 'web') {
    Vibration.vibrate(kind === 'emergency' ? [0, 600, 250, 600, 250, 600] : 250);
    return;
  }
  try {
    const Ctx = (window as any).AudioContext || (window as any).webkitAudioContext;
    if (!Ctx) return;
    const ctx = new Ctx();
    const beeps = kind === 'emergency' ? 6 : 2;
    for (let i = 0; i < beeps; i++) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = kind === 'emergency' ? 'square' : 'sine';
      osc.frequency.value = kind === 'emergency' ? (i % 2 ? 660 : 880) : 740;
      const t = ctx.currentTime + i * 0.3;
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.exponentialRampToValueAtTime(kind === 'emergency' ? 0.25 : 0.12, t + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.25);
      osc.connect(gain).connect(ctx.destination);
      osc.start(t);
      osc.stop(t + 0.27);
    }
    setTimeout(() => ctx.close(), beeps * 300 + 500);
  } catch {}
}

// ---------------------------------------------------------------------------
// Small UI building blocks
// ---------------------------------------------------------------------------
export function Avatar({ name, size = 52, style }: { name: string; size?: number; style?: ViewStyle }) {
  const col = colorFor(name || '?');
  return (
    <View style={[{ width: size, height: size, borderRadius: size / 2, backgroundColor: col.bg, alignItems: 'center', justifyContent: 'center' }, style]}>
      <Text style={{ color: col.fg, fontWeight: '900', fontSize: size * 0.36 }}>{initialsOf(name)}</Text>
    </View>
  );
}

export function Chip({ label, color, bg, icon }: { label: string; color: string; bg: string; icon?: string }) {
  return (
    <View style={[ui.chip, { backgroundColor: bg }]}>
      {icon ? <Text style={{ fontSize: 12 }}>{icon}</Text> : null}
      <Text style={[ui.chipText, { color }]}>{label}</Text>
    </View>
  );
}

export function Field({ label, ...props }: TextInputProps & { label: string }) {
  return (
    <View style={{ marginBottom: 12, flexGrow: 1, flexBasis: 200 }}>
      <Text style={ui.fieldLabel}>{label}</Text>
      <TextInput placeholderTextColor={C.inkMuted} {...props} style={[ui.fieldInput, props.multiline && { height: 84, paddingTop: 12, textAlignVertical: 'top' }]} />
    </View>
  );
}

export function Button({
  label,
  onPress,
  kind = 'primary',
  icon,
  disabled,
  small,
  testID,
}: {
  label: string;
  onPress: () => void;
  kind?: 'primary' | 'danger' | 'need' | 'ghost' | 'success';
  icon?: React.ReactNode;
  disabled?: boolean;
  small?: boolean;
  testID?: string;
}) {
  const palette = {
    primary: { bg: C.primary, fg: '#fff', border: C.primary },
    danger: { bg: C.danger, fg: '#fff', border: C.danger },
    need: { bg: C.need, fg: '#fff', border: C.need },
    success: { bg: C.success, fg: '#fff', border: C.success },
    ghost: { bg: C.surface, fg: C.ink, border: C.border },
  }[kind];
  return (
    <TouchableOpacity
      onPress={onPress}
      disabled={disabled}
      activeOpacity={0.85}
      testID={testID}
      style={[
        ui.button,
        small && ui.buttonSmall,
        { backgroundColor: palette.bg, borderColor: palette.border, opacity: disabled ? 0.5 : 1 },
      ]}
    >
      {icon}
      <Text style={[ui.buttonText, small && { fontSize: 13 }, { color: palette.fg }]}>{label}</Text>
    </TouchableOpacity>
  );
}

export const ui = StyleSheet.create({
  chip: { flexDirection: 'row', alignItems: 'center', gap: 4, borderRadius: 999, paddingVertical: 4, paddingHorizontal: 10, alignSelf: 'flex-start' },
  chipText: { fontSize: 12, fontWeight: '800' },
  fieldLabel: { fontSize: 13, fontWeight: '800', color: C.inkSoft, marginBottom: 6, textTransform: 'uppercase', letterSpacing: 0.4 },
  fieldInput: {
    backgroundColor: C.surfaceAlt,
    borderWidth: 1.5,
    borderColor: C.border,
    borderRadius: 14,
    paddingHorizontal: 14,
    height: 48,
    fontSize: 16,
    color: C.ink,
  },
  button: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    borderRadius: 14,
    borderWidth: 1.5,
    paddingVertical: 12,
    paddingHorizontal: 16,
  },
  buttonSmall: { paddingVertical: 8, paddingHorizontal: 12, borderRadius: 12 },
  buttonText: { fontSize: 15, fontWeight: '800' },
});
