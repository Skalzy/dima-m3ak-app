import { Ionicons } from '@expo/vector-icons';
import React, { useEffect, useState } from 'react';
import { Linking, Modal, ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';

import { C, needCategory, shadowSm } from '@/constants/care-theme';
import { api, CareRequest, clockTime, Medication, timeAgo } from '@/lib/api';
import { confirmAsync, notify } from '@/lib/dialog';

import { ageOf, Avatar, Button, Chip, doseStats, Field, Resident } from './admin-shared';

interface Props {
  resident: Resident | null;
  requests: CareRequest[];
  token: string | null;
  onClose: () => void;
  onChanged: () => void;
  onSos: (r: Resident) => void;
}

const emptyMed = { name: '', dosage: '', time: '', timesPerDay: '1' };

export default function ResidentDetail({ resident, requests, token, onClose, onChanged, onSos }: Props) {
  const [editing, setEditing] = useState(false);
  const [info, setInfo] = useState({ name: '', room: '', birthYear: '', notes: '', password: '' });
  const [medForm, setMedForm] = useState<typeof emptyMed & { id?: string }>(emptyMed);
  const [showMedForm, setShowMedForm] = useState(false);
  const [contactForm, setContactForm] = useState({ name: '', role: '', phone: '' });
  const [showContactForm, setShowContactForm] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!resident) return;
    setInfo({
      name: resident.name,
      room: resident.room,
      birthYear: resident.birthYear ? String(resident.birthYear) : '',
      notes: resident.notes || '',
      password: '',
    });
    setEditing(false);
    setShowMedForm(false);
    setShowContactForm(false);
  }, [resident?.id]);

  if (!resident) return null;
  const base = `/api/admin/residents/${resident.id}`;
  const stats = doseStats(resident.medications);
  const age = ageOf(resident.birthYear);
  const openEmergency = requests.find(r => r.type === 'emergency' && r.status !== 'resolved');

  const run = async (fn: () => Promise<any>) => {
    setBusy(true);
    try {
      await fn();
      onChanged();
    } catch (e: any) {
      notify('Erreur', e?.message);
    } finally {
      setBusy(false);
    }
  };

  const saveInfo = () =>
    run(async () => {
      await api(base, token, {
        method: 'PUT',
        body: {
          name: info.name.trim(),
          room: info.room.trim(),
          birthYear: info.birthYear ? Number(info.birthYear) : null,
          notes: info.notes,
          password: info.password || undefined,
        },
      });
      setEditing(false);
    });

  const saveMed = () => {
    if (!medForm.name.trim() || !medForm.time.trim()) {
      notify('Champs requis', 'Nom du médicament et horaire obligatoires.');
      return;
    }
    run(async () => {
      await api(`${base}/medications`, token, {
        body: {
          id: medForm.id,
          name: medForm.name.trim(),
          dosage: medForm.dosage.trim(),
          time: medForm.time.trim(),
          timesPerDay: Math.max(1, Math.min(10, Number(medForm.timesPerDay) || 1)),
        },
      });
      setMedForm(emptyMed);
      setShowMedForm(false);
    });
  };

  const editMed = (m: Medication) => {
    setMedForm({ id: m.id, name: m.name, dosage: m.dosage || '', time: m.time, timesPerDay: String(m.timesPerDay) });
    setShowMedForm(true);
  };

  const deleteMed = async (m: Medication) => {
    if (await confirmAsync('Supprimer le médicament', `Retirer ${m.name} du traitement de ${resident.name || resident.email} ?`, 'Supprimer', true)) {
      run(() => api(`${base}/medications/${m.id}`, token, { method: 'DELETE' }));
    }
  };

  const saveContact = () => {
    if (!contactForm.name.trim() || !contactForm.phone.trim()) {
      notify('Champs requis', 'Nom et téléphone obligatoires.');
      return;
    }
    run(async () => {
      await api(`${base}/contacts`, token, {
        body: { id: Date.now().toString(), name: contactForm.name.trim(), role: contactForm.role.trim() || 'Proche', phone: contactForm.phone.trim() },
      });
      setContactForm({ name: '', role: '', phone: '' });
      setShowContactForm(false);
    });
  };

  const deleteContact = async (id: string, name: string) => {
    if (await confirmAsync('Supprimer le contact', `Retirer ${name} des proches de ${resident.name || resident.email} ?`, 'Supprimer', true)) {
      run(() => api(`${base}/contacts/${id}`, token, { method: 'DELETE' }));
    }
  };

  const deleteResident = async () => {
    if (
      await confirmAsync(
        'Supprimer le résident',
        `Supprimer définitivement le compte de ${resident.name || resident.email}, ses médicaments, contacts et demandes ? Cette action est irréversible.`,
        'Supprimer',
        true
      )
    ) {
      await run(() => api(base, token, { method: 'DELETE' }));
      onClose();
    }
  };

  return (
    <Modal visible transparent animationType="slide" onRequestClose={onClose}>
      <View style={s.overlay}>
        <View style={s.sheet}>
          {/* Header */}
          <View style={s.header}>
            <Avatar name={resident.name || resident.email} size={64} />
            <View style={{ flex: 1 }}>
              <Text style={s.name}>{resident.name || resident.email}</Text>
              <Text style={s.meta}>
                {[resident.room && `Chambre ${resident.room}`, age && `${age} ans`, resident.email].filter(Boolean).join(' · ')}
              </Text>
            </View>
            <TouchableOpacity onPress={onClose} style={s.close} hitSlop={10}>
              <Ionicons name="close" size={24} color={C.ink} />
            </TouchableOpacity>
          </View>

          <ScrollView contentContainerStyle={{ paddingBottom: 30 }}>
            {/* SOS */}
            <TouchableOpacity style={[s.sosBar, openEmergency && s.sosBarHot]} onPress={() => onSos(resident)} activeOpacity={0.85} testID="btn-detail-sos">
              <Ionicons name="warning" size={26} color="#fff" />
              <View style={{ flex: 1 }}>
                <Text style={s.sosTitle}>Déclencher le SOS</Text>
                <Text style={s.sosSub}>
                  Prévient {resident.contacts.length} proche{resident.contacts.length > 1 ? 's' : ''} avec la position et appelle l'hôpital
                </Text>
              </View>
              <Ionicons name="chevron-forward" size={24} color="#fff" />
            </TouchableOpacity>

            {!!resident.notes && !editing && (
              <View style={s.notes}>
                <Ionicons name="information-circle" size={20} color={C.violet} />
                <Text style={s.notesText}>{resident.notes}</Text>
              </View>
            )}

            {/* Medications */}
            <View style={s.section}>
              <View style={s.sectionHead}>
                <Text style={s.sectionTitle}>💊 Traitement du jour</Text>
                <Chip
                  label={stats.total ? `${stats.taken}/${stats.total} doses` : 'Aucun'}
                  color={stats.remaining === 0 ? C.success : C.needDark}
                  bg={stats.remaining === 0 ? C.successSoft : C.needSoft}
                />
              </View>
              {resident.medications.length === 0 && <Text style={s.empty}>Aucun médicament enregistré.</Text>}
              {resident.medications.map(m => {
                const done = m.timesTakenToday >= m.timesPerDay;
                return (
                  <View key={m.id} style={s.medRow}>
                    <View style={{ flex: 1 }}>
                      <Text style={s.medName}>{m.name}</Text>
                      <Text style={s.medMeta}>
                        {[m.dosage, `🕒 ${m.time}`, `${m.timesPerDay}×/jour`].filter(Boolean).join(' · ')}
                      </Text>
                      <View style={s.dots}>
                        {Array.from({ length: m.timesPerDay }).map((_, i) => (
                          <View key={i} style={[s.dot, i < m.timesTakenToday && s.dotOn]} />
                        ))}
                      </View>
                      {!!m.takenLog?.length && (
                        <Text style={s.log}>
                          {m.takenLog.map(l => `${clockTime(l.at)} (${l.by === 'resident' ? 'résident' : l.by})`).join(' · ')}
                        </Text>
                      )}
                    </View>
                    <View style={s.medActions}>
                      {done ? (
                        <Chip label="Complet" color={C.success} bg={C.successSoft} icon="✓" />
                      ) : (
                        <Button
                          small
                          kind="success"
                          label="Donné"
                          icon={<Ionicons name="checkmark" size={16} color="#fff" />}
                          onPress={() => run(() => api(`${base}/medications/${m.id}/take`, token, { method: 'POST' }))}
                          disabled={busy}
                        />
                      )}
                      <View style={{ flexDirection: 'row', gap: 6 }}>
                        <TouchableOpacity style={s.iconBtn} onPress={() => editMed(m)}>
                          <Ionicons name="create-outline" size={18} color={C.inkSoft} />
                        </TouchableOpacity>
                        <TouchableOpacity style={s.iconBtn} onPress={() => run(() => api(`${base}/medications/${m.id}/reset`, token, { method: 'POST' }))}>
                          <Ionicons name="refresh" size={18} color={C.inkSoft} />
                        </TouchableOpacity>
                        <TouchableOpacity style={s.iconBtn} onPress={() => deleteMed(m)}>
                          <Ionicons name="trash-outline" size={18} color={C.danger} />
                        </TouchableOpacity>
                      </View>
                    </View>
                  </View>
                );
              })}

              {showMedForm ? (
                <View style={s.form}>
                  <View style={s.formRow}>
                    <Field label="Médicament" value={medForm.name} onChangeText={v => setMedForm(f => ({ ...f, name: v }))} placeholder="Ex: Doliprane" />
                    <Field label="Dose" value={medForm.dosage} onChangeText={v => setMedForm(f => ({ ...f, dosage: v }))} placeholder="Ex: 1 comprimé 1 g" />
                  </View>
                  <View style={s.formRow}>
                    <Field label="Horaires" value={medForm.time} onChangeText={v => setMedForm(f => ({ ...f, time: v }))} placeholder="Ex: 08:00, 20:00" />
                    <Field
                      label="Prises / jour"
                      value={medForm.timesPerDay}
                      onChangeText={v => setMedForm(f => ({ ...f, timesPerDay: v.replace(/[^0-9]/g, '') }))}
                      keyboardType="number-pad"
                    />
                  </View>
                  <View style={s.formButtons}>
                    <Button kind="ghost" label="Annuler" onPress={() => { setShowMedForm(false); setMedForm(emptyMed); }} />
                    <Button label={medForm.id ? 'Mettre à jour' : 'Ajouter'} onPress={saveMed} disabled={busy} />
                  </View>
                </View>
              ) : (
                <TouchableOpacity style={s.addBtn} onPress={() => setShowMedForm(true)}>
                  <Ionicons name="add-circle-outline" size={20} color={C.primary} />
                  <Text style={s.addBtnText}>Ajouter un médicament</Text>
                </TouchableOpacity>
              )}
            </View>

            {/* Contacts */}
            <View style={s.section}>
              <View style={s.sectionHead}>
                <Text style={s.sectionTitle}>👨‍👩‍👧 Proches à prévenir</Text>
              </View>
              {resident.contacts.length === 0 && (
                <Text style={s.empty}>Aucun proche enregistré : le SOS ne pourra prévenir personne.</Text>
              )}
              {resident.contacts.map(c => (
                <View key={c.id} style={s.contactRow}>
                  <Avatar name={c.name} size={42} />
                  <View style={{ flex: 1 }}>
                    <Text style={s.medName}>{c.name}</Text>
                    <Text style={s.medMeta}>{c.role} · {c.phone}</Text>
                  </View>
                  <TouchableOpacity style={[s.iconBtn, { backgroundColor: C.successSoft }]} onPress={() => Linking.openURL(`tel:${c.phone}`)}>
                    <Ionicons name="call" size={18} color={C.success} />
                  </TouchableOpacity>
                  <TouchableOpacity style={s.iconBtn} onPress={() => deleteContact(c.id, c.name)}>
                    <Ionicons name="trash-outline" size={18} color={C.danger} />
                  </TouchableOpacity>
                </View>
              ))}
              {showContactForm ? (
                <View style={s.form}>
                  <View style={s.formRow}>
                    <Field label="Nom" value={contactForm.name} onChangeText={v => setContactForm(f => ({ ...f, name: v }))} placeholder="Ex: Ahmed" />
                    <Field label="Lien" value={contactForm.role} onChangeText={v => setContactForm(f => ({ ...f, role: v }))} placeholder="Ex: Fils" />
                  </View>
                  <Field
                    label="Téléphone"
                    value={contactForm.phone}
                    onChangeText={v => setContactForm(f => ({ ...f, phone: v }))}
                    placeholder="Ex: +212 6 12 34 56 78"
                    keyboardType="phone-pad"
                  />
                  <View style={s.formButtons}>
                    <Button kind="ghost" label="Annuler" onPress={() => setShowContactForm(false)} />
                    <Button label="Ajouter" onPress={saveContact} disabled={busy} />
                  </View>
                </View>
              ) : (
                <TouchableOpacity style={s.addBtn} onPress={() => setShowContactForm(true)}>
                  <Ionicons name="person-add-outline" size={20} color={C.primary} />
                  <Text style={s.addBtnText}>Ajouter un proche</Text>
                </TouchableOpacity>
              )}
            </View>

            {/* Requests history */}
            <View style={s.section}>
              <Text style={s.sectionTitle}>🔔 Demandes récentes</Text>
              {requests.length === 0 && <Text style={s.empty}>Aucune demande ces dernières 48 h.</Text>}
              {requests.slice(0, 12).map(r => {
                const cat = r.type === 'emergency' ? { emoji: '🚨', label: 'Urgence' } : needCategory(r.category);
                return (
                  <View key={r.id} style={s.reqRow}>
                    <Text style={{ fontSize: 20 }}>{cat.emoji}</Text>
                    <Text style={[s.medMeta, { flex: 1, color: C.ink }]}>
                      {cat.label}
                      {r.message ? ` — « ${r.message} »` : ''}
                    </Text>
                    <Text style={s.medMeta}>{timeAgo(r.createdAt)}</Text>
                  </View>
                );
              })}
            </View>

            {/* Profile */}
            <View style={s.section}>
              <View style={s.sectionHead}>
                <Text style={s.sectionTitle}>🪪 Fiche du résident</Text>
                {!editing && <Button small kind="ghost" label="Modifier" onPress={() => setEditing(true)} />}
              </View>
              {editing ? (
                <View>
                  <View style={s.formRow}>
                    <Field label="Nom complet" value={info.name} onChangeText={v => setInfo(f => ({ ...f, name: v }))} />
                    <Field label="Chambre" value={info.room} onChangeText={v => setInfo(f => ({ ...f, room: v }))} />
                  </View>
                  <View style={s.formRow}>
                    <Field
                      label="Année de naissance"
                      value={info.birthYear}
                      onChangeText={v => setInfo(f => ({ ...f, birthYear: v.replace(/[^0-9]/g, '') }))}
                      keyboardType="number-pad"
                    />
                    <Field
                      label="Nouveau mot de passe"
                      value={info.password}
                      onChangeText={v => setInfo(f => ({ ...f, password: v }))}
                      placeholder="Laisser vide pour garder"
                      secureTextEntry
                    />
                  </View>
                  <Field
                    label="Notes médicales / allergies"
                    value={info.notes}
                    onChangeText={v => setInfo(f => ({ ...f, notes: v }))}
                    multiline
                  />
                  <View style={s.formButtons}>
                    <Button kind="ghost" label="Annuler" onPress={() => setEditing(false)} />
                    <Button label="Enregistrer" onPress={saveInfo} disabled={busy} />
                  </View>
                </View>
              ) : (
                <Text style={s.medMeta}>Compte : {resident.email}</Text>
              )}
              <TouchableOpacity style={s.deleteLink} onPress={deleteResident}>
                <Ionicons name="trash-outline" size={16} color={C.danger} />
                <Text style={{ color: C.danger, fontWeight: '700' }}>Supprimer ce résident</Text>
              </TouchableOpacity>
            </View>
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

const s = StyleSheet.create({
  overlay: { flex: 1, backgroundColor: 'rgba(20,33,61,0.5)', justifyContent: 'flex-end', alignItems: 'center' },
  sheet: {
    backgroundColor: C.bg,
    width: '100%',
    maxWidth: 820,
    maxHeight: '94%',
    borderTopLeftRadius: 28,
    borderTopRightRadius: 28,
    paddingHorizontal: 18,
    paddingTop: 18,
  },
  header: { flexDirection: 'row', alignItems: 'center', gap: 14, marginBottom: 14 },
  name: { fontSize: 24, fontWeight: '900', color: C.ink },
  meta: { fontSize: 14, color: C.inkSoft, marginTop: 2 },
  close: { width: 42, height: 42, borderRadius: 21, backgroundColor: C.surface, alignItems: 'center', justifyContent: 'center' },
  sosBar: { flexDirection: 'row', alignItems: 'center', gap: 12, backgroundColor: C.danger, borderRadius: 20, padding: 16, marginBottom: 14 },
  sosBarHot: { backgroundColor: C.dangerDark, borderWidth: 3, borderColor: '#FFB4AB' },
  sosTitle: { color: '#fff', fontSize: 18, fontWeight: '900' },
  sosSub: { color: '#FFE1DD', fontSize: 13, marginTop: 2 },
  notes: { flexDirection: 'row', gap: 8, backgroundColor: C.violetSoft, borderRadius: 16, padding: 12, marginBottom: 14 },
  notesText: { flex: 1, color: '#3B2F8F', fontSize: 14, lineHeight: 20 },
  section: { backgroundColor: C.surface, borderRadius: 22, padding: 16, marginBottom: 14, ...shadowSm },
  sectionHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 6, gap: 8 },
  sectionTitle: { fontSize: 17, fontWeight: '900', color: C.ink, marginBottom: 4 },
  empty: { color: C.inkMuted, fontSize: 14, paddingVertical: 6 },
  medRow: { flexDirection: 'row', gap: 10, paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: '#F1ECE4' },
  medName: { fontSize: 16, fontWeight: '800', color: C.ink },
  medMeta: { fontSize: 13, color: C.inkSoft, marginTop: 2 },
  dots: { flexDirection: 'row', gap: 5, marginTop: 6 },
  dot: { width: 12, height: 12, borderRadius: 6, backgroundColor: '#E5DFD5' },
  dotOn: { backgroundColor: C.success },
  log: { fontSize: 12, color: C.inkMuted, marginTop: 4 },
  medActions: { alignItems: 'flex-end', gap: 8, justifyContent: 'center' },
  iconBtn: { width: 34, height: 34, borderRadius: 10, backgroundColor: '#F4F1EC', alignItems: 'center', justifyContent: 'center' },
  form: { marginTop: 12, backgroundColor: C.surfaceAlt, borderRadius: 16, padding: 12, borderWidth: 1, borderColor: C.border },
  formRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  formButtons: { flexDirection: 'row', justifyContent: 'flex-end', gap: 10, marginTop: 4 },
  addBtn: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 12, alignSelf: 'flex-start' },
  addBtnText: { color: C.primary, fontWeight: '800', fontSize: 15 },
  contactRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 8 },
  reqRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 6 },
  deleteLink: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 16, alignSelf: 'flex-start' },
});
