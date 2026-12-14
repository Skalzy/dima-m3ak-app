import { Ionicons } from '@expo/vector-icons';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Animated,
  Easing,
  Linking,
  Modal,
  Platform,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  useWindowDimensions,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { C, needCategory, shadow, shadowSm } from '@/constants/care-theme';
import { api, CareRequest, timeAgo } from '@/lib/api';
import { confirmAsync, notify } from '@/lib/dialog';
import { useSession } from '@/lib/session';

import {
  ageOf,
  Avatar,
  Button,
  Chip,
  doseStats,
  Field,
  HouseSettings,
  Overview,
  playAlert,
  Resident,
  SosResult,
} from './admin-shared';
import ResidentDetail from './resident-detail';

type Tab = 'residents' | 'requests' | 'meds' | 'settings';

const TABS: { key: Tab; label: string; icon: keyof typeof Ionicons.glyphMap }[] = [
  { key: 'residents', label: 'Résidents', icon: 'people' },
  { key: 'requests', label: 'Demandes', icon: 'notifications' },
  { key: 'meds', label: 'Médicaments', icon: 'medkit' },
  { key: 'settings', label: 'Réglages', icon: 'settings' },
];

const POLL_MS = 5000;
const DAYS = ['Dimanche', 'Lundi', 'Mardi', 'Mercredi', 'Jeudi', 'Vendredi', 'Samedi'];
const MONTHS = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];

const smsUrl = (phones: string[], body: string) =>
  Platform.OS === 'ios'
    ? `sms:/open?addresses=${phones.join(',')}&body=${encodeURIComponent(body)}`
    : `sms:${phones.join(',')}?body=${encodeURIComponent(body)}`;

const emptyNew = { name: '', email: '', password: '', room: '', birthYear: '', notes: '', role: 'resident' as 'resident' | 'admin' };

export default function AdminDashboard() {
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const wide = width >= 960;
  const cardWidth = width >= 1200 ? '32%' : width >= 680 ? '48.8%' : '100%';

  const { token, user, logout } = useSession();
  const [data, setData] = useState<Overview | null>(null);
  const [error, setError] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  const [tab, setTab] = useState<Tab>('residents');
  const [search, setSearch] = useState('');
  const [requestFilter, setRequestFilter] = useState<'active' | 'all'>('active');
  const [medsFilter, setMedsFilter] = useState<'pending' | 'all'>('pending');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [newUser, setNewUser] = useState(emptyNew);
  const [creating, setCreating] = useState(false);
  const [settingsForm, setSettingsForm] = useState<HouseSettings | null>(null);
  const [sos, setSos] = useState<(SosResult & { resident: Resident }) | null>(null);
  const [sosBusy, setSosBusy] = useState<string | null>(null);
  const [now, setNow] = useState(new Date());

  const seenRequests = useRef<Set<string> | null>(null);
  const pulse = useRef(new Animated.Value(0)).current;

  // ------------------------------------------------------------------ data
  const load = useCallback(async () => {
    if (!token) return;
    try {
      const d = await api<Overview>('/api/admin/overview', token);
      // Sound for anything new since the last poll (not on the very first load).
      const active = d.requests.filter(r => r.status === 'open');
      if (seenRequests.current) {
        const fresh = active.filter(r => !seenRequests.current!.has(r.id));
        if (fresh.some(r => r.type === 'emergency')) playAlert('emergency');
        else if (fresh.length) playAlert('need');
      } else {
        seenRequests.current = new Set();
      }
      d.requests.forEach(r => seenRequests.current!.add(r.id));
      setData(d);
      setSettingsForm(prev => prev || d.settings);
      setError('');
    } catch (e: any) {
      if (e?.status === 401 || e?.status === 403) logout();
      setError(e?.message || 'Connexion au serveur perdue.');
    }
  }, [token, logout]);

  useEffect(() => {
    load();
    const t = setInterval(load, POLL_MS);
    return () => clearInterval(t);
  }, [load]);

  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 30000);
    return () => clearInterval(t);
  }, []);

  useEffect(() => {
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulse, { toValue: 1, duration: 700, easing: Easing.inOut(Easing.quad), useNativeDriver: true }),
        Animated.timing(pulse, { toValue: 0, duration: 700, easing: Easing.inOut(Easing.quad), useNativeDriver: true }),
      ])
    );
    loop.start();
    return () => loop.stop();
  }, [pulse]);

  const onRefresh = async () => {
    setRefreshing(true);
    await load();
    setRefreshing(false);
  };

  // ------------------------------------------------------------------ derived
  const residents = data?.residents || [];
  const requests = data?.requests || [];
  const byId = useMemo(() => Object.fromEntries(residents.map(r => [r.id, r])), [residents]);
  const emergencies = requests.filter(r => r.type === 'emergency' && r.status !== 'resolved');
  const pendingNeeds = requests.filter(r => r.type === 'need' && r.status !== 'resolved');
  const allDoses = doseStats(residents.flatMap(r => r.medications));
  const selected = selectedId ? byId[selectedId] || null : null;

  const openNeeds = pendingNeeds.filter(r => r.status === 'open').length;
  useEffect(() => {
    if (Platform.OS !== 'web') return;
    document.title = emergencies.length
      ? `🚨 (${emergencies.length}) URGENCE — Dima M3ak`
      : openNeeds
        ? `(${openNeeds}) Demandes — Dima M3ak`
        : 'Tableau de bord — Dima M3ak';
  }, [emergencies.length, openNeeds]);

  const filteredResidents = residents
    .filter(r => {
      const q = search.trim().toLowerCase();
      return !q || r.name.toLowerCase().includes(q) || (r.room || '').toLowerCase().includes(q);
    })
    // Residents in trouble first.
    .sort((a, b) => {
      const score = (r: Resident) =>
        (emergencies.some(e => e.userId === r.id) ? 100 : 0) + pendingNeeds.filter(n => n.userId === r.id).length;
      return score(b) - score(a);
    });

  // ------------------------------------------------------------------ actions
  const ack = async (id: string) => {
    try {
      await api(`/api/admin/requests/${id}/acknowledge`, token, { method: 'POST' });
      load();
    } catch (e: any) {
      notify('Erreur', e?.message);
    }
  };

  const resolve = async (id: string) => {
    try {
      await api(`/api/admin/requests/${id}/resolve`, token, { method: 'POST' });
      load();
    } catch (e: any) {
      notify('Erreur', e?.message);
    }
  };

  const giveDose = async (residentId: string, medId: string) => {
    try {
      await api(`/api/admin/residents/${residentId}/medications/${medId}/take`, token, { method: 'POST' });
      load();
    } catch (e: any) {
      notify('Erreur', e?.message);
    }
  };

  const triggerSos = async (r: Resident) => {
    const s = data?.settings;
    const ok = await confirmAsync(
      `🚨 SOS — ${r.name || r.email}`,
      `• ${r.contacts.length} proche(s) vont recevoir un message d'urgence avec la position.\n` +
        `• ${s?.hospitalName || "L'hôpital"} (${s?.hospitalPhone || '112'}) va être appelé pour une ambulance.\n\nConfirmer ?`,
      'Déclencher le SOS',
      true
    );
    if (!ok) return;
    setSosBusy(r.id);
    try {
      const res = await api<SosResult>(`/api/admin/residents/${r.id}/sos`, token, { method: 'POST' });
      // iOS can't show two modals at once: close the resident's file before showing the SOS result.
      setSelectedId(null);
      setTimeout(() => setSos({ ...res, resident: r }), Platform.OS === 'ios' ? 450 : 0);
      // No telephony provider on the server: place the ambulance call from this device right away.
      if (res.hospitalCall !== 'called') Linking.openURL(`tel:${res.hospitalPhone}`).catch(() => {});
      load();
    } catch (e: any) {
      notify('Le SOS a échoué', e?.message);
    } finally {
      setSosBusy(null);
    }
  };

  const createUser = async () => {
    if (!newUser.name.trim() || !newUser.email.trim() || newUser.password.length < 6) {
      notify('Champs requis', 'Nom, email et mot de passe (6 caractères minimum) sont obligatoires.');
      return;
    }
    setCreating(true);
    try {
      await api('/api/admin/residents', token, {
        body: { ...newUser, birthYear: newUser.birthYear ? Number(newUser.birthYear) : null },
      });
      notify(
        'Compte créé',
        `${newUser.name} peut se connecter avec :\n${newUser.email.trim().toLowerCase()}\n(mot de passe choisi à l'instant)`
      );
      setCreateOpen(false);
      setNewUser(emptyNew);
      load();
    } catch (e: any) {
      notify('Erreur', e?.message);
    } finally {
      setCreating(false);
    }
  };

  const saveSettings = async () => {
    if (!settingsForm) return;
    try {
      const d = await api<{ settings: HouseSettings }>('/api/admin/settings', token, { method: 'PUT', body: settingsForm });
      setSettingsForm(d.settings);
      notify('Réglages enregistrés');
      load();
    } catch (e: any) {
      notify('Erreur', e?.message);
    }
  };

  // ------------------------------------------------------------------ render pieces
  const bannerScale = pulse.interpolate({ inputRange: [0, 1], outputRange: [1, 1.015] });
  const dotOpacity = pulse.interpolate({ inputRange: [0, 1], outputRange: [1, 0.25] });

  const renderEmergencies = () =>
    emergencies.map(e => {
      const r = byId[e.userId];
      const name = r?.name || r?.email || 'Résident';
      return (
        <Animated.View key={e.id} style={[st.emergency, { transform: [{ scale: e.status === 'open' ? bannerScale : 1 }] }]}>
          <View style={st.emergencyLeft}>
            <Animated.View style={[st.emergencyDot, { opacity: dotOpacity }]} />
            <View style={{ flex: 1 }}>
              <Text style={st.emergencyKicker}>{e.status === 'open' ? 'ALERTE URGENCE' : 'URGENCE EN COURS'}</Text>
              <Text style={st.emergencyName}>{name}</Text>
              <Text style={st.emergencyMeta}>
                {[r?.room && `Chambre ${r.room}`, timeAgo(e.createdAt), e.acknowledgedBy && `pris en charge par ${e.acknowledgedBy}`]
                  .filter(Boolean)
                  .join(' · ')}
              </Text>
            </View>
          </View>
          <View style={st.emergencyActions}>
            {r && (
              <TouchableOpacity style={st.sosBig} onPress={() => triggerSos(r)} disabled={sosBusy === r.id} testID={`btn-banner-sos-${r.id}`}>
                {sosBusy === r.id ? <ActivityIndicator color={C.danger} /> : <Text style={st.sosBigText}>SOS</Text>}
              </TouchableOpacity>
            )}
            {e.status === 'open' ? (
              <TouchableOpacity style={st.emergencyBtn} onPress={() => ack(e.id)}>
                <Ionicons name="walk" size={18} color="#fff" />
                <Text style={st.emergencyBtnText}>{"J'y vais"}</Text>
              </TouchableOpacity>
            ) : (
              <TouchableOpacity style={st.emergencyBtn} onPress={() => resolve(e.id)}>
                <Ionicons name="checkmark-done" size={18} color="#fff" />
                <Text style={st.emergencyBtnText}>Résolu</Text>
              </TouchableOpacity>
            )}
          </View>
        </Animated.View>
      );
    });

  const stat = (label: string, value: string | number, icon: keyof typeof Ionicons.glyphMap, color: string, bg: string, onPress?: () => void) => (
    <TouchableOpacity style={st.stat} onPress={onPress} activeOpacity={onPress ? 0.8 : 1} disabled={!onPress}>
      <View style={[st.statIcon, { backgroundColor: bg }]}>
        <Ionicons name={icon} size={22} color={color} />
      </View>
      <Text style={st.statValue}>{value}</Text>
      <Text style={st.statLabel}>{label}</Text>
    </TouchableOpacity>
  );

  const renderRequest = (rq: CareRequest) => {
    const r = byId[rq.userId];
    const isEm = rq.type === 'emergency';
    const cat = isEm ? { emoji: '🚨', label: 'Urgence', color: C.danger, bg: C.dangerSoft } : needCategory(rq.category);
    return (
      <View key={rq.id} style={[st.reqCard, rq.status === 'resolved' && { opacity: 0.6 }, isEm && rq.status !== 'resolved' && st.reqCardEm]}>
        <View style={[st.reqEmoji, { backgroundColor: cat.bg }]}>
          <Text style={{ fontSize: 26 }}>{cat.emoji}</Text>
        </View>
        <View style={{ flexGrow: 1, flexShrink: 1, flexBasis: 180 }}>
          <Text style={st.reqTitle}>
            {r?.name || r?.email || 'Résident'} <Text style={st.reqRoom}>{r?.room ? `· ch. ${r.room}` : ''}</Text>
          </Text>
          <Text style={[st.reqLabel, { color: cat.color }]}>
            {cat.label}
            {rq.message ? <Text style={{ color: C.inkSoft, fontWeight: '500' }}>{` — « ${rq.message} »`}</Text> : null}
          </Text>
          <View style={{ flexDirection: 'row', gap: 6, marginTop: 6, flexWrap: 'wrap', alignItems: 'center' }}>
            {rq.status === 'open' && <Chip label="En attente" color={C.needDark} bg={C.needSoft} />}
            {rq.status === 'acknowledged' && <Chip label={`En cours · ${rq.acknowledgedBy || ''}`} color={C.primary} bg={C.primarySoft} />}
            {rq.status === 'resolved' && <Chip label={`Terminé${rq.resolvedBy ? ` · ${rq.resolvedBy}` : ''}`} color={C.success} bg={C.successSoft} />}
            <Text style={st.reqTime}>{timeAgo(rq.createdAt)}</Text>
          </View>
        </View>
        <View style={st.reqActions}>
          {rq.status === 'open' && <Button small kind={isEm ? 'danger' : 'need'} label="Je m'en occupe" onPress={() => ack(rq.id)} />}
          {rq.status !== 'resolved' && <Button small kind="ghost" label="Terminé" onPress={() => resolve(rq.id)} />}
        </View>
      </View>
    );
  };

  const renderResidentCard = (r: Resident) => {
    const em = emergencies.find(e => e.userId === r.id);
    const needs = pendingNeeds.filter(n => n.userId === r.id);
    const ds = doseStats(r.medications);
    const age = ageOf(r.birthYear);
    return (
      <TouchableOpacity
        key={r.id}
        style={[st.resCard, { width: cardWidth as any }, em && st.resCardEm]}
        onPress={() => setSelectedId(r.id)}
        activeOpacity={0.9}
        testID={`resident-card-${r.id}`}
      >
        <View style={st.resTop}>
          <Avatar name={r.name || r.email} size={56} />
          <View style={{ flex: 1 }}>
            <Text style={st.resName} numberOfLines={1}>{r.name || r.email}</Text>
            <Text style={st.resMeta}>{[r.room && `Chambre ${r.room}`, age && `${age} ans`].filter(Boolean).join(' · ') || '—'}</Text>
          </View>
          <TouchableOpacity
            style={[st.sosPill, em && st.sosPillHot]}
            onPress={() => triggerSos(r)}
            disabled={sosBusy === r.id}
            testID={`btn-sos-${r.id}`}
          >
            {sosBusy === r.id ? <ActivityIndicator color="#fff" size="small" /> : <Text style={st.sosPillText}>SOS</Text>}
          </TouchableOpacity>
        </View>

        {(em || needs.length > 0) && (
          <View style={{ flexDirection: 'row', gap: 6, flexWrap: 'wrap', marginTop: 10 }}>
            {em && <Chip label={em.status === 'open' ? 'URGENCE !' : 'Urgence en cours'} color="#fff" bg={C.danger} icon="🚨" />}
            {needs.map(n => {
              const cat = needCategory(n.category);
              return <Chip key={n.id} label={cat.label} color={cat.color} bg={cat.bg} icon={cat.emoji} />;
            })}
          </View>
        )}

        <View style={st.resDoses}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginBottom: 6 }}>
            <Text style={st.resDoseLabel}>💊 Doses du jour</Text>
            <Text style={[st.resDoseValue, { color: ds.total && ds.remaining === 0 ? C.success : C.ink }]}>
              {ds.total ? `${ds.taken}/${ds.total}` : 'Aucun traitement'}
            </Text>
          </View>
          {ds.total > 0 && (
            <View style={st.track}>
              <View
                style={[
                  st.fill,
                  { width: `${Math.round((ds.taken / ds.total) * 100)}%`, backgroundColor: ds.remaining === 0 ? C.success : C.need },
                ]}
              />
            </View>
          )}
          {r.medications.slice(0, 3).map(m => (
            <View key={m.id} style={st.resMedLine}>
              <View style={[st.miniDot, { backgroundColor: m.timesTakenToday >= m.timesPerDay ? C.success : m.timesTakenToday > 0 ? C.need : '#D9D3C8' }]} />
              <Text style={st.resMedText} numberOfLines={1}>
                {m.name}
                {m.dosage ? ` · ${m.dosage}` : ''}
              </Text>
              <Text style={st.resMedCount}>
                {Math.min(m.timesTakenToday, m.timesPerDay)}/{m.timesPerDay}
              </Text>
            </View>
          ))}
          {r.medications.length > 3 && <Text style={st.more}>+ {r.medications.length - 3} autre(s)</Text>}
        </View>

        <View style={st.resFooter}>
          <Text style={st.resFooterText}>
            👨‍👩‍👧 {r.contacts.length} proche{r.contacts.length > 1 ? 's' : ''}
          </Text>
          <Text style={[st.resFooterText, { color: C.primary, fontWeight: '800' }]}>Voir la fiche →</Text>
        </View>
      </TouchableOpacity>
    );
  };

  const renderTab = () => {
    if (tab === 'residents') {
      return (
        <>
          <View style={st.toolbar}>
            <View style={st.search}>
              <Ionicons name="search" size={20} color={C.inkMuted} />
              <TextInput
                value={search}
                onChangeText={setSearch}
                placeholder="Rechercher un résident ou une chambre"
                placeholderTextColor={C.inkMuted}
                style={st.searchInput}
              />
            </View>
            <Button
              label="Nouveau résident"
              icon={<Ionicons name="person-add" size={18} color="#fff" />}
              onPress={() => {
                setNewUser(emptyNew);
                setCreateOpen(true);
              }}
              testID="btn-new-resident"
            />
          </View>
          {filteredResidents.length === 0 ? (
            <View style={st.emptyBox}>
              <Text style={{ fontSize: 46 }}>🏡</Text>
              <Text style={st.emptyTitle}>{residents.length ? 'Aucun résultat' : 'Aucun résident pour le moment'}</Text>
              <Text style={st.emptyText}>
                {residents.length ? 'Essayez un autre nom.' : 'Créez le premier compte résident pour commencer le suivi.'}
              </Text>
            </View>
          ) : (
            <View style={st.grid}>{filteredResidents.map(renderResidentCard)}</View>
          )}
        </>
      );
    }

    if (tab === 'requests') {
      const list = requests.filter(r => (requestFilter === 'active' ? r.status !== 'resolved' : true));
      return (
        <>
          <View style={st.segment}>
            {(['active', 'all'] as const).map(k => (
              <TouchableOpacity key={k} style={[st.segBtn, requestFilter === k && st.segBtnOn]} onPress={() => setRequestFilter(k)}>
                <Text style={[st.segText, requestFilter === k && st.segTextOn]}>{k === 'active' ? 'À traiter' : 'Dernières 48 h'}</Text>
              </TouchableOpacity>
            ))}
          </View>
          {list.length === 0 ? (
            <View style={st.emptyBox}>
              <Text style={{ fontSize: 46 }}>☕</Text>
              <Text style={st.emptyTitle}>Tout est calme</Text>
              <Text style={st.emptyText}>Aucune demande en attente.</Text>
            </View>
          ) : (
            list.map(renderRequest)
          )}
        </>
      );
    }

    if (tab === 'meds') {
      const rows = residents.filter(r => r.medications.length > 0);
      return (
        <>
          <View style={st.segment}>
            {(['pending', 'all'] as const).map(k => (
              <TouchableOpacity key={k} style={[st.segBtn, medsFilter === k && st.segBtnOn]} onPress={() => setMedsFilter(k)}>
                <Text style={[st.segText, medsFilter === k && st.segTextOn]}>{k === 'pending' ? 'À donner' : 'Tous les traitements'}</Text>
              </TouchableOpacity>
            ))}
          </View>
          {rows.length === 0 && (
            <View style={st.emptyBox}>
              <Text style={{ fontSize: 46 }}>💊</Text>
              <Text style={st.emptyTitle}>Aucun traitement enregistré</Text>
              <Text style={st.emptyText}>Ajoutez les médicaments depuis la fiche de chaque résident.</Text>
            </View>
          )}
          {rows.map(r => {
            const meds = r.medications.filter(m => medsFilter === 'all' || m.timesTakenToday < m.timesPerDay);
            if (!meds.length) return null;
            const ds = doseStats(r.medications);
            return (
              <View key={r.id} style={st.medGroup}>
                <TouchableOpacity style={st.medGroupHead} onPress={() => setSelectedId(r.id)}>
                  <Avatar name={r.name || r.email} size={40} />
                  <View style={{ flex: 1 }}>
                    <Text style={st.resName} numberOfLines={1}>{r.name || r.email}</Text>
                    <Text style={st.resMeta}>{r.room ? `Chambre ${r.room}` : ''}</Text>
                  </View>
                  <Chip
                    label={`${ds.taken}/${ds.total}`}
                    color={ds.remaining === 0 ? C.success : C.needDark}
                    bg={ds.remaining === 0 ? C.successSoft : C.needSoft}
                  />
                </TouchableOpacity>
                {meds.map(m => {
                  const done = m.timesTakenToday >= m.timesPerDay;
                  return (
                    <View key={m.id} style={st.medLine}>
                      <View style={{ flexGrow: 1, flexBasis: 220 }}>
                        <Text style={st.medName}>{m.name}</Text>
                        <Text style={st.resMeta}>{[m.dosage, `🕒 ${m.time}`].filter(Boolean).join(' · ')}</Text>
                      </View>
                      <View style={st.dots}>
                        {Array.from({ length: m.timesPerDay }).map((_, i) => (
                          <View key={i} style={[st.dot, i < m.timesTakenToday && st.dotOn]} />
                        ))}
                      </View>
                      {done ? (
                        <Chip label="Pris" color={C.success} bg={C.successSoft} icon="✓" />
                      ) : (
                        <Chip
                          label={m.timesTakenToday === 0 ? 'Non pris' : `${m.timesPerDay - m.timesTakenToday} restante(s)`}
                          color={m.timesTakenToday === 0 ? C.dangerDark : C.needDark}
                          bg={m.timesTakenToday === 0 ? C.dangerSoft : C.needSoft}
                        />
                      )}
                      <View style={{ flexGrow: 1, alignItems: 'flex-end' }}>
                        {!done && (
                          <Button small kind="success" label="Donné" icon={<Ionicons name="checkmark" size={14} color="#fff" />} onPress={() => giveDose(r.id, m.id)} />
                        )}
                      </View>
                    </View>
                  );
                })}
              </View>
            );
          })}
        </>
      );
    }

    // settings
    return (
      <>
        <View style={st.panel}>
          <Text style={st.panelTitle}>🏡 La résidence</Text>
          {settingsForm && (
            <>
              <View style={st.formRow}>
                <Field label="Nom de la résidence" value={settingsForm.houseName} onChangeText={v => setSettingsForm(f => f && { ...f, houseName: v })} />
                <Field label="Adresse" value={settingsForm.houseAddress} onChangeText={v => setSettingsForm(f => f && { ...f, houseAddress: v })} placeholder="Rue, ville" />
              </View>
              <View style={st.formRow}>
                <Field label="Latitude (facultatif)" value={settingsForm.houseLatitude} onChangeText={v => setSettingsForm(f => f && { ...f, houseLatitude: v })} placeholder="Ex: 33.5731" />
                <Field label="Longitude (facultatif)" value={settingsForm.houseLongitude} onChangeText={v => setSettingsForm(f => f && { ...f, houseLongitude: v })} placeholder="Ex: -7.5898" />
              </View>
              <Text style={[st.panelTitle, { marginTop: 8 }]}>🚑 Urgences</Text>
              <View style={st.formRow}>
                <Field label="Hôpital / service" value={settingsForm.hospitalName} onChangeText={v => setSettingsForm(f => f && { ...f, hospitalName: v })} />
                <Field label="Numéro appelé par le SOS" value={settingsForm.hospitalPhone} onChangeText={v => setSettingsForm(f => f && { ...f, hospitalPhone: v })} keyboardType="phone-pad" />
              </View>
              <Text style={st.hint}>
                Sans service d'envoi configuré sur le serveur, le SOS ouvre l'appel vers ce numéro et un SMS prêt à envoyer aux proches
                sur ce téléphone. Pour des SMS et un appel 100 % automatiques, ajoutez vos identifiants Twilio dans le fichier .env (voir README).
              </Text>
              <View style={{ alignItems: 'flex-end', marginTop: 10 }}>
                <Button label="Enregistrer" onPress={saveSettings} />
              </View>
            </>
          )}
        </View>

        <View style={st.panel}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
            <Text style={st.panelTitle}>🩺 Équipe</Text>
            <Button
              small
              kind="ghost"
              label="Ajouter un membre"
              onPress={() => {
                setNewUser({ ...emptyNew, role: 'admin' });
                setCreateOpen(true);
              }}
            />
          </View>
          {(data?.staff || []).map(sf => (
            <View key={sf.id} style={st.staffRow}>
              <Avatar name={sf.name || sf.email} size={40} />
              <View style={{ flex: 1 }}>
                <Text style={st.medName}>{sf.name || 'Administrateur'}</Text>
                <Text style={st.resMeta}>{sf.email}</Text>
              </View>
              {sf.id === user?.id && <Chip label="Vous" color={C.primary} bg={C.primarySoft} />}
            </View>
          ))}
        </View>
      </>
    );
  };

  // ------------------------------------------------------------------ layout
  const dateLabel = `${DAYS[now.getDay()]} ${now.getDate()} ${MONTHS[now.getMonth()]} · ${String(now.getHours()).padStart(2, '0')}:${String(
    now.getMinutes()
  ).padStart(2, '0')}`;

  const badgeFor = (k: Tab) =>
    k === 'requests' ? emergencies.length + pendingNeeds.length : k === 'meds' ? allDoses.remaining : 0;

  const nav = (
    <View style={wide ? st.sideNav : st.topNav}>
      {TABS.map(t => {
        const on = tab === t.key;
        const badge = badgeFor(t.key);
        return (
          <TouchableOpacity key={t.key} style={[wide ? st.sideItem : st.topItem, on && (wide ? st.sideItemOn : st.topItemOn)]} onPress={() => setTab(t.key)} testID={`tab-${t.key}`}>
            <Ionicons name={t.icon} size={20} color={on ? (wide ? '#fff' : C.primary) : wide ? '#A9C7C2' : C.inkSoft} />
            <Text style={[wide ? st.sideText : st.topText, on && (wide ? { color: '#fff' } : { color: C.primary })]}>{t.label}</Text>
            {badge > 0 && (
              <View
                style={[
                  st.badge,
                  wide && { position: 'relative', top: 0, right: 0 },
                  t.key === 'requests' && emergencies.length > 0 && { backgroundColor: C.danger },
                ]}
              >
                <Text style={st.badgeText}>{badge}</Text>
              </View>
            )}
          </TouchableOpacity>
        );
      })}
    </View>
  );

  return (
    <View style={{ flex: 1, backgroundColor: C.bg, flexDirection: wide ? 'row' : 'column' }}>
      {wide && (
        <View style={[st.sidebar, { paddingTop: insets.top + 24 }]}>
          <View style={st.brandRow}>
            <View style={st.brandLogo}>
              <Ionicons name="heart" size={22} color={C.primary} />
            </View>
            <View>
              <Text style={st.brandName}>Dima M3ak</Text>
              <Text style={st.brandSub}>Espace équipe</Text>
            </View>
          </View>
          {nav}
          <View style={{ flex: 1 }} />
          <TouchableOpacity style={st.logout} onPress={logout} testID="btn-admin-logout">
            <Avatar name={user?.name || user?.email || 'A'} size={38} />
            <View style={{ flex: 1 }}>
              <Text style={{ color: '#fff', fontWeight: '800' }} numberOfLines={1}>{user?.name || 'Administration'}</Text>
              <Text style={{ color: '#A9C7C2', fontSize: 12 }}>Se déconnecter</Text>
            </View>
            <Ionicons name="log-out-outline" size={20} color="#A9C7C2" />
          </TouchableOpacity>
        </View>
      )}

      <ScrollView
        style={{ flex: 1 }}
        contentContainerStyle={{ paddingBottom: insets.bottom + 40 }}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={C.primary} />}
      >
        <View style={[st.main, { paddingTop: insets.top + (wide ? 28 : 16) }]}>
          {/* Header */}
          <View style={st.header}>
            <View style={{ flex: 1 }}>
              <Text style={st.kicker}>{data?.settings.houseName || 'Résidence'}</Text>
              <Text style={st.title}>Tableau de bord</Text>
              <Text style={st.date}>{dateLabel}</Text>
            </View>
            {!wide && (
              <TouchableOpacity onPress={logout} style={st.logoutSmall} testID="btn-admin-logout">
                <Ionicons name="log-out-outline" size={20} color={C.danger} />
              </TouchableOpacity>
            )}
          </View>

          {!!error && (
            <View style={st.errorBar}>
              <Ionicons name="cloud-offline" size={18} color={C.dangerDark} />
              <Text style={{ color: C.dangerDark, flex: 1 }}>{error}</Text>
            </View>
          )}

          {!data && !error && <ActivityIndicator size="large" color={C.primary} style={{ marginTop: 60 }} />}

          {data && (
            <>
              {renderEmergencies()}

              <View style={st.stats}>
                {stat('Résidents', residents.length, 'people', C.primary, C.primarySoft, () => setTab('residents'))}
                {stat('Demandes', pendingNeeds.length, 'hand-left', C.need, C.needSoft, () => setTab('requests'))}
                {stat('Urgences', emergencies.length, 'warning', C.danger, C.dangerSoft, () => setTab('requests'))}
                {stat('Doses données', allDoses.total ? `${allDoses.taken}/${allDoses.total}` : '—', 'medkit', C.success, C.successSoft, () => setTab('meds'))}
              </View>

              {!wide && nav}
              {renderTab()}
            </>
          )}
        </View>
      </ScrollView>

      {/* Resident detail */}
      <ResidentDetail
        resident={selected}
        requests={selected ? requests.filter(r => r.userId === selected.id) : []}
        token={token}
        onClose={() => setSelectedId(null)}
        onChanged={load}
        onSos={triggerSos}
      />

      {/* Create account */}
      <Modal visible={createOpen} transparent animationType="fade" onRequestClose={() => setCreateOpen(false)}>
        <View style={st.overlay}>
          <View style={st.dialog}>
            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 14 }}>
              <Text style={st.dialogTitle}>{newUser.role === 'admin' ? 'Nouveau membre de l’équipe' : 'Nouveau résident'}</Text>
              <TouchableOpacity onPress={() => setCreateOpen(false)} hitSlop={10}>
                <Ionicons name="close" size={24} color={C.ink} />
              </TouchableOpacity>
            </View>
            <ScrollView>
              <View style={st.segment}>
                {(['resident', 'admin'] as const).map(k => (
                  <TouchableOpacity key={k} style={[st.segBtn, newUser.role === k && st.segBtnOn]} onPress={() => setNewUser(u => ({ ...u, role: k }))}>
                    <Text style={[st.segText, newUser.role === k && st.segTextOn]}>{k === 'resident' ? '👵 Résident' : '🩺 Équipe'}</Text>
                  </TouchableOpacity>
                ))}
              </View>
              <View style={st.formRow}>
                <Field label="Nom complet" value={newUser.name} onChangeText={v => setNewUser(u => ({ ...u, name: v }))} placeholder="Ex: Fatima Benali" />
                {newUser.role === 'resident' && (
                  <Field label="Chambre" value={newUser.room} onChangeText={v => setNewUser(u => ({ ...u, room: v }))} placeholder="Ex: 12" />
                )}
              </View>
              <View style={st.formRow}>
                <Field
                  label="Email de connexion"
                  value={newUser.email}
                  onChangeText={v => setNewUser(u => ({ ...u, email: v }))}
                  autoCapitalize="none"
                  keyboardType="email-address"
                />
                <Field
                  label="Mot de passe"
                  value={newUser.password}
                  onChangeText={v => setNewUser(u => ({ ...u, password: v }))}
                  placeholder="6 caractères minimum"
                  secureTextEntry
                  autoCapitalize="none"
                />
              </View>
              {newUser.role === 'resident' && (
                <>
                  <Field
                    label="Année de naissance"
                    value={newUser.birthYear}
                    onChangeText={v => setNewUser(u => ({ ...u, birthYear: v.replace(/[^0-9]/g, '') }))}
                    keyboardType="number-pad"
                    placeholder="Ex: 1942"
                  />
                  <Field
                    label="Notes médicales / allergies"
                    value={newUser.notes}
                    onChangeText={v => setNewUser(u => ({ ...u, notes: v }))}
                    multiline
                  />
                </>
              )}
              <View style={{ flexDirection: 'row', justifyContent: 'flex-end', gap: 10, marginTop: 6 }}>
                <Button kind="ghost" label="Annuler" onPress={() => setCreateOpen(false)} />
                <Button label={creating ? 'Création…' : 'Créer le compte'} onPress={createUser} disabled={creating} testID="btn-create-user" />
              </View>
            </ScrollView>
          </View>
        </View>
      </Modal>

      {/* SOS result */}
      <Modal visible={!!sos} transparent animationType="fade" onRequestClose={() => setSos(null)}>
        <View style={st.overlay}>
          {sos && (
            <View style={[st.dialog, { borderTopWidth: 8, borderTopColor: C.danger }]}>
              <Text style={[st.dialogTitle, { color: C.danger }]}>🚨 SOS déclenché — {sos.resident.name || sos.resident.email}</Text>

              <View style={st.sosStep}>
                <Ionicons name={sos.hospitalCall === 'called' ? 'checkmark-circle' : 'call'} size={26} color={sos.hospitalCall === 'called' ? C.success : C.danger} />
                <View style={{ flex: 1 }}>
                  <Text style={st.sosStepTitle}>
                    {sos.hospitalCall === 'called' ? `${sos.hospitalName} appelé automatiquement` : `Appel de ${sos.hospitalName}`}
                  </Text>
                  <Text style={st.resMeta}>{sos.hospitalPhone}</Text>
                </View>
                {sos.hospitalCall !== 'called' && (
                  <Button small kind="danger" label="Appeler" onPress={() => Linking.openURL(`tel:${sos.hospitalPhone}`)} />
                )}
              </View>

              <View style={st.sosStep}>
                <Ionicons
                  name={sos.recipients.every(r => r.status === 'sent') && sos.recipients.length ? 'checkmark-circle' : 'chatbubbles'}
                  size={26}
                  color={sos.recipients.every(r => r.status === 'sent') && sos.recipients.length ? C.success : C.need}
                />
                <View style={{ flex: 1 }}>
                  <Text style={st.sosStepTitle}>
                    {sos.recipients.length === 0 ? 'Aucun proche enregistré' : `Message aux proches (${sos.recipients.length})`}
                  </Text>
                  {sos.recipients.map((r, i) => (
                    <Text key={i} style={st.resMeta}>
                      {r.status === 'sent' ? '✓' : r.status === 'failed' ? '✗' : '•'} {r.name} ({r.role}) · {r.phone}
                    </Text>
                  ))}
                </View>
                {sos.recipients.length > 0 && sos.recipients.some(r => r.status !== 'sent') && (
                  <Button
                    small
                    kind="need"
                    label="Envoyer SMS"
                    onPress={() =>
                      Linking.openURL(smsUrl(sos.recipients.filter(r => r.status !== 'sent').map(r => r.phone), sos.message)).catch(() =>
                        notify('SMS indisponible', "Cet appareil ne peut pas envoyer de SMS. Copiez le message ci-dessous.")
                      )
                    }
                  />
                )}
              </View>

              <View style={st.sosMessage}>
                <Text selectable style={{ color: C.ink, fontSize: 14, lineHeight: 20 }}>
                  {sos.message}
                </Text>
              </View>
              {!!sos.mapsUrl && (
                <TouchableOpacity onPress={() => Linking.openURL(sos.mapsUrl)} style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 8 }}>
                  <Ionicons name="location" size={18} color={C.primary} />
                  <Text style={{ color: C.primary, fontWeight: '800' }}>Voir la position sur la carte</Text>
                </TouchableOpacity>
              )}
              <View style={{ alignItems: 'flex-end', marginTop: 16 }}>
                <Button label="Fermer" onPress={() => setSos(null)} />
              </View>
            </View>
          )}
        </View>
      </Modal>
    </View>
  );
}

const st = StyleSheet.create({
  sidebar: { width: 250, backgroundColor: C.navy, paddingHorizontal: 16, paddingBottom: 20 },
  brandRow: { flexDirection: 'row', alignItems: 'center', gap: 12, marginBottom: 30, paddingHorizontal: 6 },
  brandLogo: { width: 42, height: 42, borderRadius: 14, backgroundColor: '#fff', alignItems: 'center', justifyContent: 'center' },
  brandName: { color: '#fff', fontSize: 19, fontWeight: '900' },
  brandSub: { color: '#A9C7C2', fontSize: 12, fontWeight: '600' },
  sideNav: { gap: 6 },
  sideItem: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 12, paddingHorizontal: 14, borderRadius: 14 },
  sideItemOn: { backgroundColor: C.primary },
  sideText: { color: '#A9C7C2', fontSize: 15, fontWeight: '700', flex: 1 },
  logout: { flexDirection: 'row', alignItems: 'center', gap: 10, padding: 10, borderRadius: 16, backgroundColor: 'rgba(255,255,255,0.06)' },

  topNav: { flexDirection: 'row', backgroundColor: C.surface, borderRadius: 18, padding: 5, marginBottom: 16, gap: 4, ...shadowSm },
  topItem: { flex: 1, alignItems: 'center', paddingVertical: 10, borderRadius: 14, gap: 2 },
  topItemOn: { backgroundColor: C.primarySoft },
  topText: { fontSize: 12, fontWeight: '800', color: C.inkSoft },
  badge: { minWidth: 20, height: 20, borderRadius: 10, backgroundColor: C.need, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 5, position: 'absolute', top: 4, right: 6 },
  badgeText: { color: '#fff', fontSize: 11, fontWeight: '900' },

  main: { paddingHorizontal: 18, width: '100%', maxWidth: 1280, alignSelf: 'center' },
  header: { flexDirection: 'row', alignItems: 'flex-start', marginBottom: 18 },
  kicker: { color: C.primary, fontWeight: '900', fontSize: 13, textTransform: 'uppercase', letterSpacing: 1 },
  title: { fontSize: 32, fontWeight: '900', color: C.ink, marginTop: 2 },
  date: { fontSize: 15, color: C.inkSoft, marginTop: 2 },
  logoutSmall: { width: 44, height: 44, borderRadius: 22, backgroundColor: C.dangerSoft, alignItems: 'center', justifyContent: 'center' },
  errorBar: { flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: C.dangerSoft, padding: 12, borderRadius: 14, marginBottom: 14 },

  emergency: {
    backgroundColor: C.danger,
    borderRadius: 24,
    padding: 18,
    marginBottom: 14,
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 14,
    ...shadow,
    shadowColor: C.danger,
    shadowOpacity: 0.35,
  },
  emergencyLeft: { flexDirection: 'row', alignItems: 'center', gap: 14, flex: 1, minWidth: 240 },
  emergencyDot: { width: 18, height: 18, borderRadius: 9, backgroundColor: '#fff' },
  emergencyKicker: { color: '#FFD3CE', fontWeight: '900', fontSize: 12, letterSpacing: 1.2 },
  emergencyName: { color: '#fff', fontSize: 26, fontWeight: '900' },
  emergencyMeta: { color: '#FFE1DD', fontSize: 14, marginTop: 2 },
  emergencyActions: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  sosBig: { width: 78, height: 78, borderRadius: 39, backgroundColor: '#fff', alignItems: 'center', justifyContent: 'center', borderWidth: 4, borderColor: '#FFB4AB' },
  sosBigText: { color: C.danger, fontWeight: '900', fontSize: 22, letterSpacing: 1 },
  emergencyBtn: { flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: 'rgba(0,0,0,0.2)', borderRadius: 14, paddingVertical: 12, paddingHorizontal: 14 },
  emergencyBtnText: { color: '#fff', fontWeight: '800' },

  stats: { flexDirection: 'row', flexWrap: 'wrap', gap: 12, marginBottom: 18 },
  stat: { flexGrow: 1, flexBasis: 150, backgroundColor: C.surface, borderRadius: 22, padding: 16, ...shadowSm },
  statIcon: { width: 42, height: 42, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
  statValue: { fontSize: 28, fontWeight: '900', color: C.ink, marginTop: 10 },
  statLabel: { fontSize: 14, color: C.inkSoft, fontWeight: '600' },

  toolbar: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginBottom: 14 },
  search: { flex: 1, minWidth: 220, flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: C.surface, borderRadius: 14, paddingHorizontal: 14, height: 48, borderWidth: 1.5, borderColor: C.border },
  searchInput: { flex: 1, fontSize: 15, color: C.ink, height: '100%' },

  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 14 },
  resCard: { backgroundColor: C.surface, borderRadius: 24, padding: 16, borderWidth: 2, borderColor: 'transparent', ...shadowSm },
  resCardEm: { borderColor: C.danger, backgroundColor: '#FFF7F6' },
  resTop: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  resName: { fontSize: 18, fontWeight: '900', color: C.ink },
  resMeta: { fontSize: 13, color: C.inkSoft, marginTop: 2 },
  sosPill: { backgroundColor: C.danger, borderRadius: 16, paddingVertical: 10, paddingHorizontal: 14, minWidth: 64, alignItems: 'center' },
  sosPillHot: { borderWidth: 3, borderColor: '#FFB4AB' },
  sosPillText: { color: '#fff', fontWeight: '900', fontSize: 15, letterSpacing: 1 },
  resDoses: { backgroundColor: C.surfaceAlt, borderRadius: 16, padding: 12, marginTop: 12 },
  resDoseLabel: { fontSize: 13, fontWeight: '800', color: C.inkSoft },
  resDoseValue: { fontSize: 14, fontWeight: '900' },
  track: { height: 8, borderRadius: 4, backgroundColor: '#EDE7DD', overflow: 'hidden', marginBottom: 6 },
  fill: { height: '100%', borderRadius: 4 },
  resMedLine: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 6 },
  miniDot: { width: 10, height: 10, borderRadius: 5 },
  resMedText: { flex: 1, fontSize: 13, color: C.ink },
  resMedCount: { fontSize: 13, fontWeight: '800', color: C.inkSoft },
  more: { fontSize: 12, color: C.inkMuted, marginTop: 6 },
  resFooter: { flexDirection: 'row', justifyContent: 'space-between', marginTop: 12 },
  resFooterText: { fontSize: 13, color: C.inkSoft },

  segment: { flexDirection: 'row', backgroundColor: '#ECE7DF', borderRadius: 14, padding: 4, marginBottom: 14, alignSelf: 'flex-start' },
  segBtn: { paddingVertical: 8, paddingHorizontal: 16, borderRadius: 11 },
  segBtnOn: { backgroundColor: C.surface, ...shadowSm },
  segText: { fontWeight: '800', color: C.inkSoft },
  segTextOn: { color: C.ink },

  reqCard: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 14, backgroundColor: C.surface, borderRadius: 20, padding: 14, marginBottom: 10, ...shadowSm },
  reqCardEm: { borderWidth: 2, borderColor: C.danger },
  reqEmoji: { width: 54, height: 54, borderRadius: 16, alignItems: 'center', justifyContent: 'center' },
  reqTitle: { fontSize: 16, fontWeight: '900', color: C.ink },
  reqRoom: { fontSize: 14, fontWeight: '600', color: C.inkSoft },
  reqLabel: { fontSize: 15, fontWeight: '800', marginTop: 2 },
  reqTime: { fontSize: 12, color: C.inkMuted },
  reqActions: { flexDirection: 'row', gap: 8, flexGrow: 1, justifyContent: 'flex-end' },

  medGroup: { backgroundColor: C.surface, borderRadius: 22, padding: 14, marginBottom: 12, ...shadowSm },
  medGroupHead: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingBottom: 10, borderBottomWidth: 1, borderBottomColor: '#F1ECE4' },
  medLine: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 10, paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: '#F6F2EC' },
  medName: { fontSize: 15, fontWeight: '800', color: C.ink },
  dots: { flexDirection: 'row', gap: 4 },
  dot: { width: 12, height: 12, borderRadius: 6, backgroundColor: '#E5DFD5' },
  dotOn: { backgroundColor: C.success },

  panel: { backgroundColor: C.surface, borderRadius: 22, padding: 18, marginBottom: 14, ...shadowSm },
  panelTitle: { fontSize: 18, fontWeight: '900', color: C.ink, marginBottom: 10 },
  formRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 12 },
  hint: { fontSize: 13, color: C.inkSoft, lineHeight: 19, backgroundColor: C.surfaceAlt, padding: 12, borderRadius: 12 },
  staffRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 8 },

  emptyBox: { alignItems: 'center', padding: 40, backgroundColor: C.surface, borderRadius: 24 },
  emptyTitle: { fontSize: 19, fontWeight: '900', color: C.ink, marginTop: 10 },
  emptyText: { fontSize: 15, color: C.inkSoft, marginTop: 4, textAlign: 'center' },

  overlay: { flex: 1, backgroundColor: 'rgba(20,33,61,0.5)', alignItems: 'center', justifyContent: 'center', padding: 16 },
  dialog: { backgroundColor: C.bg, borderRadius: 26, padding: 22, width: '100%', maxWidth: 620, maxHeight: '92%' },
  dialogTitle: { fontSize: 22, fontWeight: '900', color: C.ink, flex: 1 },
  sosStep: { flexDirection: 'row', alignItems: 'center', gap: 12, backgroundColor: C.surface, borderRadius: 16, padding: 14, marginTop: 12 },
  sosStepTitle: { fontSize: 16, fontWeight: '800', color: C.ink },
  sosMessage: { backgroundColor: C.surface, borderRadius: 14, padding: 12, marginTop: 12, borderLeftWidth: 4, borderLeftColor: C.danger },
});
