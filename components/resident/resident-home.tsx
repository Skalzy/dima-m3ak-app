import AsyncStorage from '@react-native-async-storage/async-storage';
import * as ImagePicker from 'expo-image-picker';
import * as Location from 'expo-location';
import * as MediaLibrary from 'expo-media-library';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Ionicons } from '@expo/vector-icons';
import {
  Animated,
  Image,
  Linking,
  Modal,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import HelpPanel from '@/components/resident/help-panel';
import { C, shadow, shadowSm } from '@/constants/care-theme';
import { api, API_URL, Contact, fetchWithTimeout, Medication } from '@/lib/api';
import { confirmAsync, notify } from '@/lib/dialog';
import { useSession } from '@/lib/session';

// Fallback images if phone gallery permissions are denied or empty
const FALLBACK_PHOTOS = [
  'https://images.unsplash.com/photo-1507525428034-b723cf961d3e?w=500&auto=format&fit=crop&q=60',
  'https://images.unsplash.com/photo-1447752875215-b2761acb3c5d?w=500&auto=format&fit=crop&q=60',
  'https://images.unsplash.com/photo-1470071459604-3b5ec3a7fe05?w=500&auto=format&fit=crop&q=60',
  'https://images.unsplash.com/photo-1501854140801-50d01698950b?w=500&auto=format&fit=crop&q=60',
  'https://images.unsplash.com/photo-1469474968028-56623f02e42e?w=500&auto=format&fit=crop&q=60',
];

const PASTEL_COLORS = [
  { color: '#2563EB', bg: '#E4EDFF' },
  { color: '#16A34A', bg: '#E3F6EA' },
  { color: '#E8840C', bg: '#FFF1DE' },
  { color: '#7C3AED', bg: '#EFE7FF' },
  { color: '#DB2777', bg: '#FDE6F1' },
  { color: '#0F766E', bg: '#DDF3EF' },
];

const DAYS_FR = ['Dimanche', 'Lundi', 'Mardi', 'Mercredi', 'Jeudi', 'Vendredi', 'Samedi'];
const MONTHS_FR = [
  'Janvier', 'Février', 'Mars', 'Avril', 'Mai', 'Juin',
  'Juillet', 'Août', 'Septembre', 'Octobre', 'Novembre', 'Décembre',
];

const isArabicText = (text: string) => /[؀-ۿ]/.test(text);
const guessLatinLang = (text: string) =>
  /[éèêàâçùûôî]|\b(je|vous|bonjour|est|les|une|merci|avec)\b/i.test(text) ? 'fr' : 'en';

export default function ResidentHome() {
  const insets = useSafeAreaInsets();
  const { token, user, logout } = useSession();

  // Voice Companion State
  const [isCompanionVisible, setIsCompanionVisible] = useState(false);
  const [isListening, setIsListening] = useState(false);
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [companionText, setCompanionText] = useState('');
  const [userTranscript, setUserTranscript] = useState('');
  const [companionHistory, setCompanionHistory] = useState<Array<{ sender: 'bot' | 'user'; text: string }>>([]);
  const [companionContext, setCompanionContext] = useState<string | null>(null);
  const [companionLang, setCompanionLang] = useState('fr'); // 'fr', 'en', 'ar'
  const [companionVoiceGender, setCompanionVoiceGender] = useState<'female' | 'male'>('female');
  const [isThinking, setIsThinking] = useState(false);
  const [typedMessage, setTypedMessage] = useState('');

  // User Profile (name comes from the account the residence created)
  const [userName, setUserName] = useState(user?.name || '');
  const [userGender, setUserGender] = useState<'male' | 'female' | null>(null);
  const [isNameModalVisible, setIsNameModalVisible] = useState(false);
  const [nameInput, setNameInput] = useState('');
  const [genderInput, setGenderInput] = useState<'male' | 'female'>('female');

  const [contacts, setContacts] = useState<Contact[]>([]);
  const [medications, setMedications] = useState<Medication[]>([]);
  const [houseName, setHouseName] = useState('');

  // Dynamic Time and Date state
  const [time, setTime] = useState('');
  const [dateStr, setDateStr] = useState('');

  // Image Swiper state
  const [assets, setAssets] = useState<MediaLibrary.Asset[]>([]);
  const [currentPhoto, setCurrentPhoto] = useState<string | null>(null);
  const fadeAnim = useRef(new Animated.Value(1)).current;

  // Weather state
  const [weather, setWeather] = useState({
    place: 'Chargement...',
    temp: '--',
    day: '',
    icon: '☀️',
    condition: 'Clair',
  });

  // Contact Modal form state
  const [modalVisible, setModalVisible] = useState(false);
  const [formName, setFormName] = useState('');
  const [formPhone, setFormPhone] = useState('');
  const [formRole, setFormRole] = useState('');
  const [formPhoto, setFormPhoto] = useState<string | null>(null);

  // The help panel hands us its "open emergency" function so the companion can raise an alert.
  const emergencyTriggerRef = useRef<(() => void) | null>(null);
  const registerEmergencyTrigger = useCallback((fn: () => void) => {
    emergencyTriggerRef.current = fn;
  }, []);

  // --- Contacts: cached on the device, pushed to the server -----------------
  const pushContacts = async (currentContacts: Contact[]) => {
    if (!token) return false;
    try {
      const res = await fetchWithTimeout(`${API_URL}/api/sync`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ contacts: currentContacts }),
      });
      return res.ok;
    } catch (err) {
      console.log('Error syncing contacts to server:', err);
      return false;
    }
  };

  const cacheContacts = (list: Contact[]) => {
    setContacts(list);
    AsyncStorage.setItem('cached_contacts', JSON.stringify(list)).catch(() => {});
  };

  // One contact at a time, so contacts the care staff add are never overwritten.
  const addContact = async (c: Contact) => {
    try {
      await api('/api/contacts', token, { body: c });
      cacheContacts([...contacts, c]);
    } catch (e: any) {
      notify("Le contact n'a pas été enregistré", e?.message);
    }
  };

  const removeContact = async (id: string) => {
    try {
      await api(`/api/contacts/${id}`, token, { method: 'DELETE' });
      cacheContacts(contacts.filter(c => c.id !== id));
    } catch (e: any) {
      notify("Le contact n'a pas été supprimé", e?.message);
    }
  };

  // --- Medications: the server is the source of truth (care staff edit them too) ---
  const applyMedications = (meds: Medication[]) => {
    setMedications(meds);
    AsyncStorage.setItem('cached_medications', JSON.stringify(meds)).catch(() => {});
  };

  const replaceMedication = (med: Medication) => {
    setMedications(prev => {
      const next = prev.some(m => m.id === med.id) ? prev.map(m => (m.id === med.id ? med : m)) : [...prev, med];
      AsyncStorage.setItem('cached_medications', JSON.stringify(next)).catch(() => {});
      return next;
    });
  };

  const fetchLatestData = async () => {
    if (!token) return;
    try {
      const data = await api<{ contacts: Contact[]; medications: Medication[]; profile: any; house: { name: string } }>(
        '/api/sync',
        token
      );
      applyMedications(data.medications);
      setHouseName(data.house?.name || '');
      if (data.profile?.name) setUserName(data.profile.name);
      // One-time migration: contacts saved on this phone by the old version, before the server had any.
      const migrated = await AsyncStorage.getItem(`contacts_migrated_${user?.id}`);
      const cached = await AsyncStorage.getItem('cached_contacts');
      if (!migrated && data.contacts.length === 0 && cached && JSON.parse(cached).length) {
        if (await pushContacts(JSON.parse(cached))) {
          await AsyncStorage.setItem(`contacts_migrated_${user?.id}`, '1');
        }
        return;
      }
      await AsyncStorage.setItem(`contacts_migrated_${user?.id}`, '1');
      cacheContacts(data.contacts);
    } catch (err) {
      console.log('Error fetching latest data from server:', err);
    }
  };

  const doLogout = async () => {
    if (Platform.OS === 'web' && 'speechSynthesis' in window) window.speechSynthesis.cancel();
    await logout();
  };

  // Init session effect
  useEffect(() => {
    const initSession = async () => {
      try {
        const cachedContacts = await AsyncStorage.getItem('cached_contacts');
        const cachedMeds = await AsyncStorage.getItem('cached_medications');
        if (cachedContacts) setContacts(JSON.parse(cachedContacts));
        if (cachedMeds) setMedications(JSON.parse(cachedMeds));

        const storedLang = await AsyncStorage.getItem('companion_lang');
        const storedGender = await AsyncStorage.getItem('companion_gender');
        const storedName = await AsyncStorage.getItem('user_name');
        const storedUserGender = await AsyncStorage.getItem('user_gender');
        if (storedLang) setCompanionLang(storedLang);
        if (storedGender) setCompanionVoiceGender(storedGender as 'female' | 'male');
        if (storedName && !user?.name) setUserName(storedName);
        if (storedUserGender) setUserGender(storedUserGender as 'female' | 'male');

        // Ask for a first name only if the residence didn't set one.
        if (!user?.name && !storedName) setIsNameModalVisible(true);

        await fetchLatestData();
      } catch (e) {
        console.error('Failed to load session:', e);
      }
    };
    initSession();
  }, []);

  // Pick up changes made by the care staff (new medication, doses given by a nurse…).
  useEffect(() => {
    const t = setInterval(fetchLatestData, 30000);
    return () => clearInterval(t);
  }, [token]);

  // Voice Companion Speech & Brain Engine
  const recognitionRef = useRef<any>(null);

  const getBestVoice = (lang: string, gender: 'male' | 'female') => {
    if (typeof window === 'undefined' || !window.speechSynthesis) return null;
    const voices = window.speechSynthesis.getVoices();
    if (!voices.length) return null;

    // --- English Female: warm, calm, wise American woman ---
    if (lang === 'en' && gender === 'female') {
      const preferredNames = [
        'aria',        // Microsoft Aria Natural
        'jenny',       // Microsoft Jenny Natural
        'sonia',       
        'ana',         
        'samantha',    
        'google us english', 
        'zira',        
        'susan',
        'hazel',
        'moira',
        'tessa',
        'karen',
        'victoria',
        'allison',
        'ava',
        'nova',
      ];

      for (const preferred of preferredNames) {
        const found = voices.find(v => v.name.toLowerCase().includes(preferred));
        if (found) return found;
      }

      const femaleKeywords = ['female', 'woman', 'girl', 'aria', 'jenny', 'samantha', 'susan', 'zira', 'hazel', 'karen', 'moira', 'tessa', 'victoria', 'allison', 'ava'];
      const enVoices = voices.filter(v => v.lang.toLowerCase().startsWith('en'));
      const female = enVoices.find(v => femaleKeywords.some(kw => v.name.toLowerCase().includes(kw)));
      return female || enVoices[0] || null;
    }

    // --- English Male: calm, clear, warm ---
    if (lang === 'en' && gender === 'male') {
      const preferredMale = ['guy', 'ryan', 'daniel', 'mark', 'richard', 'alex', 'eric', 'grant'];
      const enVoices = voices.filter(v => v.lang.toLowerCase().startsWith('en'));
      for (const preferred of preferredMale) {
        const found = enVoices.find(v => v.name.toLowerCase().includes(preferred));
        if (found) return found;
      }
      return enVoices[0] || null;
    }

    // --- French Female ---
    if (lang === 'fr' && gender === 'female') {
      const preferredFr = ['hortense', 'eloise', 'denise', 'brigitte', 'amelie', 'julie', 'jessica'];
      const frVoices = voices.filter(v => v.lang.toLowerCase().startsWith('fr'));
      for (const preferred of preferredFr) {
        const found = frVoices.find(v => v.name.toLowerCase().includes(preferred));
        if (found) return found;
      }
      return frVoices[0] || null;
    }

    // --- French Male ---
    if (lang === 'fr' && gender === 'male') {
      const preferredFrM = ['henri', 'jean', 'paul', 'claude', 'remy', 'guy'];
      const frVoices = voices.filter(v => v.lang.toLowerCase().startsWith('fr'));
      for (const preferred of preferredFrM) {
        const found = frVoices.find(v => v.name.toLowerCase().includes(preferred));
        if (found) return found;
      }
      return frVoices[0] || null;
    }

    // --- Arabic ---
    if (lang === 'ar') {
      const preferredAr = gender === 'female'
        ? ['hoda', 'leila', 'salma', 'nora', 'rana', 'laila', 'zariyah', 'amina', 'yasmin', 'arabic']
        : ['naayf', 'maged', 'naim', 'tarik', 'hamed', 'shakir', 'moustafa', 'arabic'];
      const arVoices = voices.filter(v => v.lang.toLowerCase().startsWith('ar'));
      for (const preferred of preferredAr) {
        const found = arVoices.find(v => v.name.toLowerCase().includes(preferred));
        if (found) return found;
      }
      return arVoices[0] || null;
    }

    const langVoices = voices.filter(v => v.lang.toLowerCase().startsWith(lang.toLowerCase()));
    return langVoices[0] || null;
  };

  const getCompanionGreeting = (lang: string) => {
    const name = getUserName();
    if (lang === 'en') {
      return name ? `Hey ${name}, how was your day?` : 'Hey, how was your day?';
    } else if (lang === 'ar') {
      return name ? `أهلاً يا ${name}، كيف كان يومك اليوم؟` : 'أهلاً بك، كيف كان يومك اليوم؟';
    } else {
      return name ? `Bonjour ${name}, comment s'est passée votre journée ?` : "Bonjour, comment s'est passée votre journée ?";
    }
  };

  const speakTextWithSettings = (text: string, lang: string, gender: 'male' | 'female') => {
    if (Platform.OS !== 'web' || !('speechSynthesis' in window)) {
      console.log('Speech synthesis not supported:', text);
      return;
    }

    window.speechSynthesis.cancel();

    let locale = 'fr-FR';
    if (lang === 'en') locale = 'en-US';
    else if (lang === 'ar') locale = 'ar-SA';

    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = locale;

    let spoken = false;
    const setVoiceAndSpeak = () => {
      if (spoken) return;
      spoken = true;

      const bestVoice = getBestVoice(lang, gender);
      if (bestVoice) {
        utterance.voice = bestVoice;
      }

      // --- Voice character tuning ---
      if (lang === 'en' && gender === 'female') {
        utterance.rate = 0.82;
        utterance.pitch = 0.92;
        utterance.volume = 1.0;
      } else if (lang === 'en' && gender === 'male') {
        utterance.rate = 0.88;
        utterance.pitch = 0.85;
        utterance.volume = 1.0;
      } else if (lang === 'fr' && gender === 'female') {
        utterance.rate = 0.86;
        utterance.pitch = 1.0;
        utterance.volume = 1.0;
      } else if (lang === 'fr' && gender === 'male') {
        utterance.rate = 0.88;
        utterance.pitch = 0.85;
        utterance.volume = 1.0;
      } else {
        utterance.rate = 0.88;
        utterance.pitch = 1.0;
        utterance.volume = 1.0;
      }

      utterance.onstart = () => {
        setIsSpeaking(true);
      };

      utterance.onend = () => {
        setIsSpeaking(false);
        setTimeout(() => {
          startListening();
        }, 600);
      };

      utterance.onerror = (e) => {
        console.error('Speech synthesis error:', e);
        setIsSpeaking(false);
      };

      window.speechSynthesis.speak(utterance);
    };

    const voicesList = window.speechSynthesis.getVoices();
    const hasArabicVoice = voicesList.some(v => v.lang.toLowerCase().startsWith('ar'));

    if (voicesList.length > 0 && (lang !== 'ar' || hasArabicVoice)) {
      setVoiceAndSpeak();
    } else {
      // 300ms timeout prevents hangs if the browser doesn't have an Arabic voice installed
      const timeoutId = setTimeout(() => {
        window.speechSynthesis.onvoiceschanged = null;
        setVoiceAndSpeak();
      }, 300);

      window.speechSynthesis.onvoiceschanged = () => {
        clearTimeout(timeoutId);
        window.speechSynthesis.onvoiceschanged = null;
        setVoiceAndSpeak();
      };
    }
  };

  // The companion answers in whatever language the resident used, so pick the voice from the text itself.
  const speakText = (text: string) => {
    const lang = isArabicText(text) ? 'ar' : companionLang === 'ar' ? guessLatinLang(text) : companionLang;
    speakTextWithSettings(text, lang, companionVoiceGender);
  };

  const changeCompanionLang = async (lang: string) => {
    setCompanionLang(lang);
    await AsyncStorage.setItem('companion_lang', lang);
    if (isCompanionVisible) {
      setTimeout(() => {
        const greeting = getCompanionGreeting(lang);
        setCompanionText(greeting);
        setCompanionHistory([{ sender: 'bot', text: greeting }]);
        speakTextWithSettings(greeting, lang, companionVoiceGender);
      }, 200);
    }
  };

  const changeCompanionGender = async (gender: 'male' | 'female') => {
    setCompanionVoiceGender(gender);
    await AsyncStorage.setItem('companion_gender', gender);
    if (isCompanionVisible && companionText) {
      speakTextWithSettings(companionText, companionLang, gender);
    }
  };

  // The recognizer is created once per language; results go through a ref so they always use
  // the latest state without tearing the recognizer down (which used to cut the companion off).
  const handleUserSpeechRef = useRef<(text: string) => void>(() => {});

  useEffect(() => {
    return () => {
      if (Platform.OS === 'web' && 'speechSynthesis' in window) window.speechSynthesis.cancel();
    };
  }, []);

  useEffect(() => {
    if (Platform.OS === 'web') {
      const SpeechRecognition = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
      if (SpeechRecognition) {
        const rec = new SpeechRecognition();
        rec.continuous = false;
        rec.interimResults = false;

        let locale = 'fr-FR';
        if (companionLang === 'en') locale = 'en-US';
        else if (companionLang === 'ar') locale = 'ar-SA';
        rec.lang = locale;

        rec.onstart = () => {
          setIsListening(true);
        };

        rec.onresult = (event: any) => {
          const transcript = event.results[0][0].transcript;
          setUserTranscript(transcript);
          handleUserSpeechRef.current(transcript);
        };

        rec.onend = () => {
          setIsListening(false);
        };

        rec.onerror = (event: any) => {
          console.error('Speech recognition error:', event.error);
          setIsListening(false);
        };

        recognitionRef.current = rec;
      }
    }

    return () => {
      if (recognitionRef.current) {
        recognitionRef.current.abort();
      }
    };
  }, [companionLang]);

  const startListening = () => {
    if (recognitionRef.current) {
      try {
        recognitionRef.current.start();
      } catch (e) {
        console.log('SpeechRecognition already started or error:', e);
      }
    }
  };

  const stopListening = () => {
    if (recognitionRef.current) {
      recognitionRef.current.stop();
    }
  };

  const getUserName = () => {
    if (userName) return userName;
    if (user && user.email) {
      const prefix = user.email.split('@')[0];
      return prefix.charAt(0).toUpperCase() + prefix.slice(1);
    }
    return '';
  };

  const startCompanion = async () => {
    setIsCompanionVisible(true);
    setUserTranscript('');
    let greeting = getCompanionGreeting(companionLang);
    let earlier: { sender: 'user' | 'bot'; text: string }[] = [];
    try {
      // Pick the conversation up where it was left: the companion remembers.
      const data = await api<{ messages: { sender: 'user' | 'bot'; text: string }[] }>('/api/chat/history', token);
      earlier = (data.messages || []).slice(-12).map(m => ({ sender: m.sender, text: m.text }));
      if (earlier.length) {
        const name = getUserName();
        greeting = companionLang === 'en'
          ? `Welcome back${name ? `, ${name}` : ''}! How are you feeling now?`
          : companionLang === 'ar'
            ? `أهلاً بعودتك${name ? ` يا ${name}` : ''}! كيف حالك الآن؟`
            : `Rebonjour${name ? ` ${name}` : ''} ! Comment vous sentez-vous maintenant ?`;
      }
    } catch {
      // Offline or no server: start a fresh conversation.
    }
    setCompanionText(greeting);
    setCompanionHistory([...earlier, { sender: 'bot', text: greeting }]);
    setTimeout(() => {
      speakText(greeting);
    }, 100);
  };

  const closeCompanion = () => {
    setIsCompanionVisible(false);
    setCompanionContext(null);
    if (Platform.OS === 'web' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
    if (recognitionRef.current) {
      recognitionRef.current.abort();
    }
  };

  const getCompanionResponse = (text: string): { reply: string; context: string | null; action?: () => void } => {
    const cleanText = text.toLowerCase().trim();
    const lang = companionLang;

    // --- ENGLISH ---
    if (lang === 'en') {
      if (companionContext === 'ask_emergency_call') {
        if (cleanText.includes('yes') || cleanText.includes('yeah') || cleanText.includes('call') || cleanText.includes('ok') || cleanText.includes('please')) {
          const emergencyContact = contacts.find(c => c.role.toLowerCase().includes('doctor') || c.role.toLowerCase().includes('son') || c.role.toLowerCase().includes('daughter')) || contacts[0];
          if (emergencyContact) {
            return {
              reply: `Alright, I am starting the emergency call to ${emergencyContact.name}. Stay calm.`,
              context: null,
              action: () => handleCall(emergencyContact.phone)
            };
          } else {
            return {
              reply: "I couldn't find an emergency number in your contacts. Please call 911 immediately.",
              context: null
            };
          }
        } else {
          return {
            reply: "Alright, I will not call anyone. Tell me if you need anything else.",
            context: null
          };
        }
      }

      if (companionContext === 'ask_take_medication') {
        if (cleanText.includes('yes') || cleanText.includes('yeah') || cleanText.includes('taken') || cleanText.includes('done') || cleanText.includes('record') || cleanText.includes('took')) {
          const pendingMed = medications.find(m => m.timesTakenToday < m.timesPerDay);
          if (pendingMed) {
            return {
              reply: `Perfect! I have recorded your intake of ${pendingMed.name}. Keep taking good care of yourself!`,
              context: null,
              action: () => handleTakeMedication(pendingMed.id)
            };
          }
        } else {
          return {
            reply: "Alright, remember to take it a bit later. It is important for your health.",
            context: null
          };
        }
      }

      if (cleanText.includes('fall') || cleanText.includes('hurt') || cleanText.includes('pain') || cleanText.includes('emergency') || cleanText.includes('help') || cleanText.includes('danger') || cleanText.includes('sick')) {
        return {
          reply: "Oh, I hope you are okay. Would you like me to call your son Ahmed or your doctor to help you? Please answer with 'yes' or 'no'.",
          context: 'ask_emergency_call'
        };
      }

      if (cleanText.includes('lonely') || cleanText.includes('sad') || cleanText.includes('bored') || cleanText.includes('down') || cleanText.includes('unhappy')) {
        const name = getUserName();
        return {
          reply: `I completely understand, ${name}. Please know that I am here for you and you mean a lot to your loved ones. Sometimes, listening to a nice song or sitting comfortably with a glass of fresh water can comfort the heart. What would you like to talk about today?`,
          context: null
        };
      }

      if (cleanText.includes('medication') || cleanText.includes('pill') || cleanText.includes('meds') || cleanText.includes('treatment') || cleanText.includes('medicine') || cleanText.includes('take')) {
        const pendingMeds = medications.filter(m => m.timesTakenToday < m.timesPerDay);
        if (pendingMeds.length === 0) {
          return {
            reply: "Congratulations! You have already taken all your scheduled medications for today. That is excellent.",
            context: null
          };
        } else {
          const medNames = pendingMeds.map(m => `${m.name} (scheduled at ${m.time})`).join(', ');
          return {
            reply: `You have medications left to take today: ${medNames}. Would you like me to record that you've taken one of them?`,
            context: 'ask_take_medication'
          };
        }
      }

      if (cleanText.includes('weather') || cleanText.includes('outside') || cleanText.includes('sun') || cleanText.includes('rain') || cleanText.includes('walk')) {
        const tempVal = parseInt(weather.temp) || 20;
        let weatherAdvice = "";
        if (weather.temp.includes('--')) {
          weatherAdvice = "The sky looks peaceful. It's a good time to rest or take a few steps around the house.";
        } else if (tempVal < 15) {
          weatherAdvice = `It is a bit cold outside (${weather.temp}). I advise you to dress warmly if you go out, or stay cozy inside with a hot drink.`;
        } else if (tempVal > 30) {
          weatherAdvice = `It is very hot outside (${weather.temp}). Stay in the shade, close the blinds, and drink water regularly.`;
        } else {
          weatherAdvice = `It is a pleasant ${weather.temp} outside. It is a wonderful day to get some fresh air or go for a ten-minute walk.`;
        }
        return {
          reply: `Today in ${weather.place}, it is ${weather.temp} with ${weather.icon} skies. ${weatherAdvice}`,
          context: null
        };
      }

      if (cleanText.includes('hello') || cleanText.includes('hi') || cleanText.includes('hey') || cleanText.includes('how are you') || cleanText.includes('morning')) {
        const name = getUserName();
        return {
          reply: `Hello again, ${name}! I hope you are doing well. What would you like to talk about?`,
          context: null
        };
      }

      if (cleanText.includes('thank') || cleanText.includes('thanks') || cleanText.includes('nice') || cleanText.includes('good')) {
        return {
          reply: "You are very welcome! I am here to keep you company, listen to you, and make sure you are safe. Having you chat with me is a real pleasure.",
          context: null
        };
      }

      if (cleanText.includes('story') || cleanText.includes('poem') || cleanText.includes('tell me') || cleanText.includes('joke')) {
        return {
          reply: "Here is a comforting thought: 'The sun rises every morning to remind us that each day is a new chance to enjoy the beauty of life.' Take a moment to enjoy this present moment.",
          context: null
        };
      }

      return {
        reply: "I am listening closely. Tell me about your day, ask about your medications, or let me know if you want me to call a loved one.",
        context: null
      };
    }

    // --- ARABIC ---
    if (lang === 'ar') {
      if (companionContext === 'ask_emergency_call') {
        if (cleanText.includes('نعم') || cleanText.includes('موافق') || cleanText.includes('اتصل') || cleanText.includes('يلا') || cleanText.includes('طبعا') || cleanText.includes('كلم')) {
          const emergencyContact = contacts.find(c => c.role.toLowerCase().includes('طبيب') || c.role.toLowerCase().includes('ابن') || c.role.toLowerCase().includes('ابنة') || c.role.toLowerCase().includes('doctor') || c.role.toLowerCase().includes('fils')) || contacts[0];
          if (emergencyContact) {
            return {
              reply: `حسناً، سأقوم بالاتصال بالطوارئ بـ ${emergencyContact.name} الآن. يرجى البقاء هادئاً.`,
              context: null,
              action: () => handleCall(emergencyContact.phone)
            };
          } else {
            return {
              reply: "لم أجد رقم طوارئ في جهات الاتصال الخاصة بك. يرجى الاتصال برقم الطوارئ المحلي فوراً.",
              context: null
            };
          }
        } else {
          return {
            reply: "حسناً، لن اتصل بأحد. أخبرني إذا كنت بحاجة إلى أي شيء آخر.",
            context: null
          };
        }
      }

      if (companionContext === 'ask_take_medication') {
        if (cleanText.includes('نعم') || cleanText.includes('موافق') || cleanText.includes('سجل') || cleanText.includes('أخذت') || cleanText.includes('نعم فعلت') || cleanText.includes('شربت')) {
          const pendingMed = medications.find(m => m.timesTakenToday < m.timesPerDay);
          if (pendingMed) {
            return {
              reply: `رائع! لقد قمت بتسجيل تناولك لدواء ${pendingMed.name}. من الممتاز الاهتمام بصحتك واتباع علاجك!`,
              context: null,
              action: () => handleTakeMedication(pendingMed.id)
            };
          }
        } else {
          return {
            reply: "حسناً، تذكر أن تتناوله في وقت لاحق. هذا مهم جداً لصحتك.",
            context: null
          };
        }
      }

      if (cleanText.includes('سقط') || cleanText.includes('وقعت') || cleanText.includes('ألم') || cleanText.includes('يوجعني') || cleanText.includes('طوارئ') || cleanText.includes('مساعدة') || cleanText.includes('مريض') || cleanText.includes('خطر') || cleanText.includes('تعبان')) {
        return {
          reply: "أوه، أتمنى أن تكون بخير. هل تريد مني الاتصال بابنك أحمد أو بطبيبك لمساعدتك؟ أجب بـ 'نعم' أو 'لا'.",
          context: 'ask_emergency_call'
        };
      }

      if (cleanText.includes('وحيد') || cleanText.includes('حزين') || cleanText.includes('ملل') || cleanText.includes('ضيق') || cleanText.includes('وحدة') || cleanText.includes('طفشان')) {
        const name = getUserName();
        return {
          reply: `أنا أتفهم ذلك تماماً يا ${name}. اعلم أنني هنا لأجلك وأنك تهم عائلتك كثيراً. في بعض الأحيان، قد يؤدي الاستماع إلى أغنية جميلة أو الجلوس بشكل مريح مع كوب من الماء البارد إلى إراحة القلب. ما الذي تود التحدث عنه اليوم؟`,
          context: null
        };
      }

      if (cleanText.includes('دواء') || cleanText.includes('أدوية') || cleanText.includes('حبة') || cleanText.includes('علاج') || cleanText.includes('حبوب')) {
        const pendingMeds = medications.filter(m => m.timesTakenToday < m.timesPerDay);
        if (pendingMeds.length === 0) {
          return {
            reply: "تهانينا! لقد تناولت بالفعل جميع أدويتك المجدولة لهذا اليوم. هذا ممتاز.",
            context: null
          };
        } else {
          const medNames = pendingMeds.map(m => `${m.name} (الموعد: ${m.time})`).join('، ');
          return {
            reply: `يتبقى لديك بعض الأدوية لتناولها اليوم: ${medNames}. هل تريد مني تسجيل تناولك لأحدها؟`,
            context: 'ask_take_medication'
          };
        }
      }

      if (cleanText.includes('طقس') || cleanText.includes('خارج') || cleanText.includes('شمس') || cleanText.includes('مطر') || cleanText.includes('جو') || cleanText.includes('مشي') || cleanText.includes('حر') || cleanText.includes('برد')) {
        const tempVal = parseInt(weather.temp) || 20;
        let weatherAdvice = "";
        if (weather.temp.includes('--')) {
          weatherAdvice = "تبدو السماء هادئة. إنه وقت جيد للاسترخاء أو المشي قليلاً في المنزل.";
        } else if (tempVal < 15) {
          weatherAdvice = `الطقس بارد قليلاً في الخارج (${weather.temp}). أنصحك بارتداء ملابس دافئة إذا خرجت، أو البقاء في الداخل مع مشروب دافئ.`;
        } else if (tempVal > 30) {
          weatherAdvice = `الطقس حار جداً في الخارج (${weather.temp}). ابق في الظل، وأغلق النوافذ، واشرب الماء بانتظام.`;
        } else {
          weatherAdvice = `الطقس جميل ولطيف (${weather.temp}). إنه يوم ممتاز للحصول على بعض الهواء النقي أو المشي لمدة عشر دقائق.`;
        }
        return {
          reply: `اليوم في ${weather.place}، درجة الحرارة هي ${weather.temp} والطقس ${weather.icon}. ${weatherAdvice}`,
          context: null
        };
      }

      if (cleanText.includes('مرحبا') || cleanText.includes('أهلاً') || cleanText.includes('السلام') || cleanText.includes('كيف حالك') || cleanText.includes('صباح') || cleanText.includes('هلا')) {
        const name = getUserName();
        return {
          reply: `أهلاً بك مجدداً يا ${name}! أتمنى أن تكون بصحة جيدة. ما الذي تود التحدث عنه؟`,
          context: null
        };
      }

      if (cleanText.includes('شكرا') || cleanText.includes('شكراً') || cleanText.includes('جميل') || cleanText.includes('لطيف')) {
        return {
          reply: "على الرحب والسعة! أنا هنا لأؤنس وحدتك، وأستمع إليك، وأتأكد من سلامتك. التحدث معك يسعدني كثيراً.",
          context: null
        };
      }

      if (cleanText.includes('قصة') || cleanText.includes('شعر') || cleanText.includes('قصيدة') || cleanText.includes('نكته') || cleanText.includes('نكتة') || cleanText.includes('حكاية')) {
        return {
          reply: "إليك فكرة مهدئة ومريحة: تشرق الشمس كل صباح لتذكرنا بأن كل يوم هو فرصة جديدة لتقدير جمال الحياة. خذ لحظة للاستمتاع بهذا اليوم.",
          context: null
        };
      }

      return {
        reply: "أنا أستمع إليك باهتمام. أخبرني عن يومك، أو اسألني عن أدويتك، أو أخبرني إذا كنت تريد الاتصال بأحد الأقرباء.",
        context: null
      };
    }

    // --- FRENCH (DEFAULT) ---
    if (companionContext === 'ask_emergency_call') {
      if (cleanText.includes('oui') || cleanText.includes('d\'accord') || cleanText.includes('appelle') || cleanText.includes('vas-y') || cleanText.includes('plaît')) {
        const emergencyContact = contacts.find(c => c.role.toLowerCase().includes('médecin') || c.role.toLowerCase().includes('fils') || c.role.toLowerCase().includes('fille')) || contacts[0];
        if (emergencyContact) {
          return {
            reply: `Très bien, je lance l'appel d'urgence vers ${emergencyContact.name}. Restez calme.`,
            context: null,
            action: () => handleCall(emergencyContact.phone)
          };
        } else {
          return {
            reply: "Je n'ai pas trouvé de numéro d'urgence dans vos contacts. S'il vous plaît, appelez le 15 ou le 112.",
            context: null
          };
        }
      } else {
        return {
          reply: "D'accord, je n'appelle personne. Dites-moi si vous avez besoin de quoi que ce soit d'autre.",
          context: null
        };
      }
    }

    if (companionContext === 'ask_take_medication') {
      if (cleanText.includes('oui') || cleanText.includes('d\'accord') || cleanText.includes('enregistre') || cleanText.includes('fait') || cleanText.includes('pris')) {
        const pendingMed = medications.find(m => m.timesTakenToday < m.timesPerDay);
        if (pendingMed) {
          return {
            reply: `C'est parfait ! J'ai enregistré votre prise de ${pendingMed.name}. C'est très bien de suivre votre traitement.`,
            context: null,
            action: () => handleTakeMedication(pendingMed.id)
          };
        }
      } else {
        return {
          reply: "D'accord, n'oubliez pas de le prendre un peu plus tard. C'est important pour votre santé.",
          context: null
        };
      }
    }

    if (cleanText.includes('tombé') || cleanText.includes('tombée') || cleanText.includes('mal') || cleanText.includes('douleur') || cleanText.includes('urgence') || cleanText.includes('secours') || cleanText.includes('blessé') || cleanText.includes('aidez') || cleanText.includes('danger') || cleanText.includes('aide')) {
      return {
        reply: "Oh, j'espère que ce n'est rien de grave. Voulez-vous que j'appelle votre fils Ahmed ou votre médecin pour vous aider ? Répondez par 'oui' ou 'non'.",
        context: 'ask_emergency_call'
      };
    }

    if (cleanText.includes('seul') || cleanText.includes('triste') || cleanText.includes('cafard') || cleanText.includes('annui') || cleanText.includes('annuie') || cleanText.includes('solitude') || cleanText.includes('pas bien') || cleanText.includes('déprimé')) {
      const name = getUserName();
      return {
        reply: `Je comprends tout à fait, ${name}. Sachez que je suis là pour vous et que vous comptez beaucoup pour vos proches. Parfois, écouter une jolie chanson, regarder par la fenêtre ou s'installer confortablement avec un verre d'eau fraîche peut apaiser le cœur. De quoi aimeriez-vous parler aujourd'hui ?`,
        context: null
      };
    }

    if (cleanText.includes('médicament') || cleanText.includes('pilule') || cleanText.includes('médicaments') || cleanText.includes('cachet') || cleanText.includes('traitement') || cleanText.includes('ordonnance') || cleanText.includes('prendre')) {
      const pendingMeds = medications.filter(m => m.timesTakenToday < m.timesPerDay);
      if (pendingMeds.length === 0) {
        return {
          reply: "Félicitations ! Vous avez déjà pris tous vos médicaments programmés pour aujourd'hui. C'est excellent.",
          context: null
        };
      } else {
        const medNames = pendingMeds.map(m => `${m.name} (prévu à ${m.time})`).join(', ');
        return {
          reply: `Il vous reste des médicaments à prendre aujourd'hui : ${medNames}. Voulez-vous que j'enregistre votre prise pour l'un d'eux ?`,
          context: 'ask_take_medication'
        };
      }
    }

    if (cleanText.includes('météo') || cleanText.includes('temps') || cleanText.includes('dehors') || cleanText.includes('soleil') || cleanText.includes('pluie') || cleanText.includes('promenade') || cleanText.includes('marcher')) {
      const tempVal = parseInt(weather.temp) || 20;
      let weatherAdvice = "";
      if (weather.temp.includes('--')) {
        weatherAdvice = "Le ciel a l'air paisible. C'est une bonne occasion de se reposer ou de faire quelques pas chez vous.";
      } else if (tempVal < 15) {
        weatherAdvice = `Il fait un peu frais dehors (${weather.temp}). Je vous conseille de bien vous couvrir si vous sortez, ou de rester bien au chaud avec une boisson chaude.`;
      } else if (tempVal > 30) {
        weatherAdvice = `Il fait très chaud dehors (${weather.temp}). Restez bien à l'ombre, fermez les volets et buvez de l'eau régulièrement.`;
      } else {
        weatherAdvice = `Il fait un temps agréable dehors de ${weather.temp}. C'est une excellente journée pour prendre l'air ou faire une petite marche de dix minutes.`;
      }
      return {
        reply: `Aujourd'hui à ${weather.place}, il fait ${weather.temp} avec un ciel ${weather.icon}. ${weatherAdvice}`,
        context: null
      };
    }

    if (cleanText.includes('bonjour') || cleanText.includes('salut') || cleanText.includes('coucou') || cleanText.includes('hello') || cleanText.includes('ça va')) {
      const name = getUserName();
      return {
        reply: `Bonjour de nouveau, ${name} ! J'espère que vous vous sentez bien. De quoi aimeriez-vous parler ?`,
        context: null
      };
    }

    if (cleanText.includes('merci') || cleanText.includes('gentil') || cleanText.includes('sympa')) {
      return {
        reply: "C'est tout naturel ! Je suis là pour vous accompagner, vous écouter et m'assurer que vous allez bien. Votre présence me fait grand plaisir.",
        context: null
      };
    }

    if (cleanText.includes('histoire') || cleanText.includes('conte') || cleanText.includes('raconte') || cleanText.includes('poème') || cleanText.includes('blague')) {
      return {
        reply: "Voici une petite pensée réconfortante : 'Le soleil se lève chaque matin pour nous rappeler que chaque jour est une nouvelle chance d'apprécier la beauté de la vie.' Prenez le temps de savourer ce moment présent.",
        context: null
      };
    }

    return {
      reply: "Je vous écoute attentivement. N'hésitez pas à me parler de votre journée, de me demander si vous devez prendre vos médicaments, ou si vous souhaitez que j'appelle un proche.",
      context: null
    };
  };

  const executeLocalResponseFallback = (text: string) => {
    const { reply, context, action } = getCompanionResponse(text);
    setCompanionContext(context);
    setCompanionHistory(prev => [...prev, { sender: 'bot', text: reply }]);
    setCompanionText(reply);
    speakText(reply);

    if (action) {
      setTimeout(() => {
        action();
      }, 2500);
    }
  };

  const handleUserSpeech = async (text: string) => {
    if (!text.trim()) return;
    setCompanionHistory(prev => [...prev, { sender: 'user', text }]);
    setIsThinking(true);

    // The Gemini key stays on the server; if it is missing or offline, use the built-in replies.
    try {
      const data = await api<{ reply: string }>('/api/chat', token, {
        body: {
          message: text,
          language: companionLang,
          userName: userName || getUserName(),
          weather,
          medications: medications.map(({ photo, ...m }) => m),
          contacts: contacts.map(({ photo, ...c }) => c),
        },
      });
      const geminiReply = data.reply || '';
      let cleanReply = geminiReply;
      let actionToExecute: (() => void) | undefined;

      const callMatch = geminiReply.match(/\[TRIGGER_CALL:(.+?)\]/);
      if (callMatch) {
        const phone = callMatch[1].trim();
        actionToExecute = () => handleCall(phone);
      }

      const takeMatch = geminiReply.match(/\[TRIGGER_TAKE_MEDICATION:(.+?)\]/);
      if (takeMatch) {
        const medNameOrId = takeMatch[1].trim().toLowerCase();
        const foundMed = medications.find(m => m.name.toLowerCase().includes(medNameOrId) || m.id === medNameOrId);
        if (foundMed) actionToExecute = () => handleTakeMedication(foundMed.id);
      }

      if (geminiReply.includes('[TRIGGER_ALERT_STAFF]')) {
        actionToExecute = () => {
          closeCompanion();
          setTimeout(() => emergencyTriggerRef.current?.(), 400);
        };
      }

      cleanReply = cleanReply.replace(/\[TRIGGER_[A-Z_]+(:.+?)?\]/g, '').trim();

      setIsThinking(false);
      setCompanionHistory(prev => [...prev, { sender: 'bot', text: cleanReply }]);
      setCompanionText(cleanReply);
      speakText(cleanReply);

      if (actionToExecute) setTimeout(() => actionToExecute?.(), 2500);
    } catch (err) {
      console.log('AI chat unavailable, using local replies:', err);
      setIsThinking(false);
      executeLocalResponseFallback(text);
    }
  };
  handleUserSpeechRef.current = handleUserSpeech;

  // Time effect
  useEffect(() => {
    const updateDateTime = () => {
      const now = new Date();
      const hours = String(now.getHours()).padStart(2, '0');
      const minutes = String(now.getMinutes()).padStart(2, '0');
      setTime(`${hours}:${minutes}`);

      const dayName = DAYS_FR[now.getDay()];
      const dayNum = now.getDate();
      const monthName = MONTHS_FR[now.getMonth()];
      const year = now.getFullYear();
      setDateStr(`${dayName}, ${dayNum} ${monthName} ${year}`);
    };

    updateDateTime();
    const interval = setInterval(updateDateTime, 1000);
    return () => clearInterval(interval);
  }, []);

  // Gallery Photos effect (Random Swiper)
  useEffect(() => {
    let active = true;
    const requestAndFetchPhotos = async () => {
      try {
        const { status } = await MediaLibrary.requestPermissionsAsync();
        if (status === 'granted') {
          const fetchedAssets = await MediaLibrary.getAssetsAsync({
            mediaType: 'photo',
            sortBy: 'creationTime',
            first: 50,
          });
          if (active && fetchedAssets.assets && fetchedAssets.assets.length > 0) {
            setAssets(fetchedAssets.assets);
            // Resolve first photo localUri to avoid iOS ph:// rendering crash
            const randIndex = Math.floor(Math.random() * fetchedAssets.assets.length);
            const firstAsset = fetchedAssets.assets[randIndex];
            try {
              const info = await MediaLibrary.getAssetInfoAsync(firstAsset.id);
              setCurrentPhoto(info.localUri || info.uri);
            } catch {
              setCurrentPhoto(firstAsset.uri);
            }
            return;
          }
        }
      } catch (err) {
        console.warn('Failed to read gallery photos: ', err);
      }

      if (active) {
        setAssets([]);
        const randIndex = Math.floor(Math.random() * FALLBACK_PHOTOS.length);
        setCurrentPhoto(FALLBACK_PHOTOS[randIndex]);
      }
    };

    requestAndFetchPhotos();
    return () => {
      active = false;
    };
  }, []);

  // Swiping interval effect
  useEffect(() => {
    const interval = setInterval(async () => {
      if (assets.length > 0) {
        const randIndex = Math.floor(Math.random() * assets.length);
        const asset = assets[randIndex];

        // Fetch asset localUri in the background before fading
        let targetUri = asset.uri;
        try {
          const info = await MediaLibrary.getAssetInfoAsync(asset.id);
          targetUri = info.localUri || info.uri;
        } catch (err) {
          console.warn('Failed to get asset info: ', err);
        }

        Animated.timing(fadeAnim, {
          toValue: 0.1,
          duration: 500,
          useNativeDriver: true,
        }).start(() => {
          setCurrentPhoto(targetUri);
          Animated.timing(fadeAnim, {
            toValue: 1,
            duration: 500,
            useNativeDriver: true,
          }).start();
        });
      } else {
        // Fallback photos
        Animated.timing(fadeAnim, {
          toValue: 0.1,
          duration: 500,
          useNativeDriver: true,
        }).start(() => {
          const randIndex = Math.floor(Math.random() * FALLBACK_PHOTOS.length);
          setCurrentPhoto(FALLBACK_PHOTOS[randIndex]);
          Animated.timing(fadeAnim, {
            toValue: 1,
            duration: 500,
            useNativeDriver: true,
          }).start();
        });
      }
    }, 5000);

    return () => clearInterval(interval);
  }, [assets, fadeAnim]);

  // Weather & Location effect
  useEffect(() => {
    let active = true;
    const fetchWeather = async () => {
      let latitude = 48.8566; // default Paris
      let longitude = 2.3522;
      let placeName = 'Paris';
      let locationFound = false;

      try {
        // 1. Try Expo location request & retrieval
        try {
          const { status } = await Location.requestForegroundPermissionsAsync();
          if (status === 'granted') {
            const location = await Location.getCurrentPositionAsync({
              accuracy: Location.Accuracy.Balanced,
            });
            latitude = location.coords.latitude;
            longitude = location.coords.longitude;
            locationFound = true;

            try {
              const address = await Location.reverseGeocodeAsync({ latitude, longitude });
              if (address && address.length > 0) {
                placeName = address[0].city || address[0].subregion || address[0].name || 'Localisation';
              }
            } catch (geoErr) {
              console.warn('Reverse geocode failed: ', geoErr);
            }
          }
        } catch (expoLocErr) {
          console.warn('Expo location retrieval failed: ', expoLocErr);
        }

        // 2. Try Web HTML5 Geolocation API as a fallback if on Web and Expo Location failed
        if (!locationFound && Platform.OS === 'web' && navigator.geolocation) {
          try {
            const pos = await new Promise<any>((resolve, reject) => {
              navigator.geolocation.getCurrentPosition(resolve, reject, { timeout: 5000 });
            });
            latitude = pos.coords.latitude;
            longitude = pos.coords.longitude;
            locationFound = true;
          } catch (webLocErr) {
            console.warn('Web Geolocation failed: ', webLocErr);
          }
        }

        // 3. Try IP-based Geolocation if geolocation permissions were denied or failed,
        // or if we couldn't resolve a city name other than the default.
        if (!locationFound || placeName === 'Paris') {
          try {
            const ipResponse = await fetch('https://ipapi.co/json/');
            if (ipResponse.ok) {
              const ipData = await ipResponse.json();
              if (ipData && ipData.latitude && ipData.longitude) {
                latitude = ipData.latitude;
                longitude = ipData.longitude;
                placeName = ipData.city || ipData.region || 'Localisation';
                locationFound = true;
              }
            }
          } catch (ipErr) {
            console.warn('Primary IP Geolocation API failed: ', ipErr);
            // Backup IP Geolocation API
            try {
              const ipResponse2 = await fetch('https://ipwho.is/');
              if (ipResponse2.ok) {
                const ipData2 = await ipResponse2.json();
                if (ipData2 && ipData2.success && ipData2.latitude && ipData2.longitude) {
                  latitude = ipData2.latitude;
                  longitude = ipData2.longitude;
                  placeName = ipData2.city || ipData2.region || 'Localisation';
                  locationFound = true;
                }
              }
            } catch (ipErr2) {
              console.warn('Backup IP Geolocation API failed: ', ipErr2);
            }
          }
        }

        // 4. Fetch the actual weather forecast for the final lat/lon
        const weatherUrl = `https://api.open-meteo.com/v1/forecast?latitude=${latitude}&longitude=${longitude}&current=temperature_2m,weather_code`;
        const response = await fetch(weatherUrl);
        const data = await response.json();

        if (active && data.current) {
          const tempVal = Math.round(data.current.temperature_2m);
          const code = data.current.weather_code;

          let emoji = '☀️';
          let condition = 'Clair';
          if (code === 0) {
            emoji = '☀️';
            condition = 'Ensoleillé';
          } else if (code >= 1 && code <= 3) {
            emoji = '🌤️';
            condition = 'Nuageux';
          } else if (code === 45 || code === 48) {
            emoji = '🌫️';
            condition = 'Brouillard';
          } else if (code >= 51 && code <= 55) {
            emoji = '🌧️';
            condition = 'Bruine';
          } else if (code >= 61 && code <= 65) {
            emoji = '🌧️';
            condition = 'Pluvieux';
          } else if (code >= 71 && code <= 75) {
            emoji = '❄️';
            condition = 'Neige';
          } else if (code >= 80 && code <= 82) {
            emoji = '🌦️';
            condition = 'Averses';
          } else if (code >= 95 && code <= 99) {
            emoji = '⛈️';
            condition = 'Orageux';
          }

          const todayFr = DAYS_FR[new Date().getDay()];

          setWeather({
            place: placeName,
            temp: `${tempVal}°C`,
            day: todayFr,
            icon: emoji,
            condition: condition,
          });
        }
      } catch (error) {
        console.warn('Failed to fetch weather: ', error);
        if (active) {
          setWeather({
            place: placeName || 'Paris',
            temp: '18°C',
            day: DAYS_FR[new Date().getDay()],
            icon: '☀️',
            condition: 'Ensoleillé',
          });
        }
      }
    };

    fetchWeather();
    return () => {
      active = false;
    };
  }, []);

  // Phone call action
  const handleCall = (phone: string) => {
    if (!phone) {
      notify('Erreur', 'Aucun numéro de téléphone pour ce contact.');
      return;
    }
    Linking.openURL(`tel:${phone}`).catch(() => {
      notify('Erreur', "Impossible de passer l'appel sur cet appareil.");
    });
  };

  // Delete contact (long press option)
  const handleLongPress = async (id: string, name: string) => {
    if (await confirmAsync('Supprimer le contact', `Voulez-vous supprimer ${name} de votre liste ?`, 'Supprimer', true)) {
      removeContact(id);
    }
  };

  // Choose photo for contact form
  const pickImage = async () => {
    const { status } = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (status !== 'granted') {
      notify('Permission refusée', "Permission d'accès à la galerie requise pour choisir une photo.");
      return;
    }

    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images'],
      allowsEditing: true,
      aspect: [1, 1],
      quality: 0.6,
      base64: true,
    });

    if (!result.canceled && result.assets && result.assets.length > 0) {
      const asset = result.assets[0];
      const base64Uri = asset.base64 ? `data:image/jpeg;base64,${asset.base64}` : asset.uri;
      setFormPhoto(base64Uri);
    }
  };

  // Save new contact
  const handleSaveContact = () => {
    if (!formName.trim()) {
      notify('Champs requis', 'Veuillez saisir un nom.');
      return;
    }
    if (!formPhone.trim()) {
      notify('Champs requis', 'Veuillez saisir un numéro de téléphone.');
      return;
    }

    // Pick random colors for layout consistency
    const colorTheme = PASTEL_COLORS[Math.floor(Math.random() * PASTEL_COLORS.length)];

    const newContact: Contact = {
      id: Date.now().toString(),
      name: formName.trim(),
      role: formRole.trim() || 'Contact',
      phone: formPhone.trim(),
      color: colorTheme.color,
      bg: colorTheme.bg,
      photo: formPhoto,
    };

    addContact(newContact);
    closeAndResetForm();
  };

  const closeAndResetForm = () => {
    setModalVisible(false);
    setFormName('');
    setFormPhone('');
    setFormRole('');
    setFormPhoto(null);
  };

  // Take medication action (recorded on the server so the care staff see it)
  const handleTakeMedication = async (id: string) => {
    // Optimistic update so the big button reacts instantly.
    setMedications(prev =>
      prev.map(m => (m.id === id ? { ...m, timesTakenToday: Math.min(m.timesPerDay, m.timesTakenToday + 1) } : m))
    );
    try {
      const data = await api<{ medication: Medication }>(`/api/medications/${id}/take`, token, { method: 'POST' });
      replaceMedication(data.medication);
    } catch (e: any) {
      notify('Pas de connexion', "La prise n'a pas pu être enregistrée. Réessayez.");
      fetchLatestData();
    }
  };

  // Adding, changing or deleting a medication is done by the care team from their dashboard.

  const remainingMedsCount = medications.reduce(
    (acc, med) => acc + Math.max(0, med.timesPerDay - med.timesTakenToday),
    0
  );
  const totalDoses = medications.reduce((acc, m) => acc + m.timesPerDay, 0);
  const takenDoses = medications.reduce((acc, m) => acc + Math.min(m.timesPerDay, m.timesTakenToday), 0);

  const handleProfilePress = async () => {
    if (await confirmAsync('Mon compte', `Connecté en tant que ${user?.email}. Voulez-vous vous déconnecter ?`, 'Se déconnecter', true)) {
      doLogout();
    }
  };

  const displayName = userName || getUserName();
  const firstName = displayName.split(' ')[0];
  const initials = displayName ? displayName.split(' ').map(p => p[0]).join('').slice(0, 2).toUpperCase() : '🙂';
  const doseProgress = totalDoses ? takenDoses / totalDoses : 1;

  return (
    <View style={{ flex: 1, backgroundColor: C.bg }}>
      <ScrollView style={{ flex: 1 }} contentContainerStyle={{ paddingBottom: insets.bottom + 40 }}>
        <View style={rs.page}>
          {/* ---- Hero header ---- */}
          <View style={[rs.hero, { paddingTop: insets.top + 18 }]}>
            <View style={rs.heroBlobA} />
            <View style={rs.heroBlobB} />
            <View style={rs.heroTop}>
              <View style={rs.housePill}>
                <Ionicons name="home" size={15} color="#fff" />
                <Text style={rs.housePillText} numberOfLines={1}>
                  {(houseName || 'Ma résidence') + (user?.room ? ` · Chambre ${user.room}` : '')}
                </Text>
              </View>
              <TouchableOpacity onPress={handleProfilePress} style={rs.avatarBtn} testID="btn-disconnect" activeOpacity={0.8}>
                <Text style={rs.avatarBtnText}>{initials}</Text>
              </TouchableOpacity>
            </View>

            <Text style={rs.greeting}>{firstName ? `Bonjour ${firstName} 👋` : 'Bonjour 👋'}</Text>

            <View style={rs.heroBottom}>
              <View>
                <Text style={rs.clock}>{time || '00:00'}</Text>
                <Text style={rs.date}>{dateStr}</Text>
              </View>
              <View style={rs.weather}>
                <Text style={rs.weatherIcon}>{weather.icon}</Text>
                <View>
                  <Text style={rs.weatherTemp}>{weather.temp}</Text>
                  <Text style={rs.weatherPlace} numberOfLines={1}>{weather.place}</Text>
                </View>
              </View>
            </View>
          </View>

          {/* ---- Need / Emergency ---- */}
          <View style={{ marginTop: -44 }}>
            <HelpPanel token={token} registerEmergencyTrigger={registerEmergencyTrigger} />
          </View>

          {/* ---- Medications of the day ---- */}
          <View style={rs.card}>
            <View style={rs.cardHeader}>
              <View style={[rs.cardIcon, { backgroundColor: C.needSoft }]}>
                <Text style={{ fontSize: 24 }}>💊</Text>
              </View>
              <View style={{ flex: 1 }}>
                <Text style={rs.cardTitle}>Mes médicaments</Text>
                <Text style={rs.cardSub}>
                  {medications.length === 0
                    ? "Rien de prévu aujourd'hui"
                    : remainingMedsCount === 0
                      ? 'Tout est pris, bravo ! 🎉'
                      : `Encore ${remainingMedsCount} prise${remainingMedsCount > 1 ? 's' : ''} aujourd'hui`}
                </Text>
              </View>
              {medications.length > 0 && (
                <Text style={[rs.doseCounter, remainingMedsCount === 0 && { color: C.success }]}>
                  {takenDoses}/{totalDoses}
                </Text>
              )}
            </View>

            {medications.length > 0 && (
              <View style={rs.progressTrack}>
                <View
                  style={[
                    rs.progressFill,
                    { width: `${Math.round(doseProgress * 100)}%`, backgroundColor: remainingMedsCount === 0 ? C.success : C.need },
                  ]}
                />
              </View>
            )}

            {medications.map(med => {
              const remaining = Math.max(0, med.timesPerDay - med.timesTakenToday);
              const done = remaining === 0;
              return (
                <View key={med.id} style={[rs.medRow, done && rs.medRowDone]} testID={`med-card-${med.id}`}>
                  <View style={rs.medTop}>
                    {med.photo ? (
                      <Image source={{ uri: med.photo }} style={rs.medPhoto} />
                    ) : (
                      <View style={[rs.medPhoto, { alignItems: 'center', justifyContent: 'center', backgroundColor: done ? C.successSoft : C.needSoft }]}>
                        <Text style={{ fontSize: 26 }}>{done ? '✅' : '💊'}</Text>
                      </View>
                    )}
                    <View style={{ flex: 1 }}>
                      <Text style={[rs.medName, done && { color: C.inkSoft }]}>{med.name}</Text>
                      <Text style={rs.medMeta}>{[med.dosage, `🕒 ${med.time}`].filter(Boolean).join(' · ')}</Text>
                      <View style={rs.doseDots}>
                        {Array.from({ length: med.timesPerDay }).map((_, i) => (
                          <View key={i} style={[rs.doseDot, i < med.timesTakenToday && rs.doseDotOn]} />
                        ))}
                      </View>
                    </View>
                    {done && (
                      <View style={rs.doneBadge}>
                        <Ionicons name="checkmark" size={18} color={C.success} />
                        <Text style={rs.doneBadgeText}>Fait</Text>
                      </View>
                    )}
                  </View>
                  {!done && (
                    <TouchableOpacity
                      style={rs.takeBtn}
                      onPress={() => handleTakeMedication(med.id)}
                      activeOpacity={0.8}
                      testID={`btn-taken-${med.id}`}
                    >
                      <Ionicons name="checkmark-circle" size={24} color="#fff" />
                      <Text style={rs.takeBtnText}>{"J'ai pris ce médicament"}</Text>
                    </TouchableOpacity>
                  )}
                </View>
              );
            })}

            <Text style={rs.emptyText}>{"Vos médicaments sont gérés par l'équipe soignante."}</Text>
          </View>

          {/* ---- Voice companion ---- */}
          <TouchableOpacity style={rs.companion} onPress={startCompanion} activeOpacity={0.88}>
            <View style={rs.companionBlob} />
            <View style={rs.companionMic}>
              <Ionicons name="mic" size={34} color={C.violet} />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={rs.companionTitle}>Discuter avec mon compagnon</Text>
              <Text style={rs.companionSub}>Une voix amie pour parler, se souvenir et se sentir bien entouré.</Text>
            </View>
            <Ionicons name="chevron-forward" size={26} color="#fff" />
          </TouchableOpacity>

          {/* ---- Photos ---- */}
          <View style={rs.photoCard}>
            {currentPhoto && (
              <Animated.View style={{ opacity: fadeAnim, width: '100%', height: '100%' }}>
                <Image source={{ uri: currentPhoto }} style={{ width: '100%', height: '100%' }} resizeMode="cover" />
              </Animated.View>
            )}
            <View style={rs.photoBadge}>
              <Ionicons name="images" size={16} color="#fff" />
              <Text style={rs.photoBadgeText}>Mes souvenirs</Text>
            </View>
          </View>

          {/* ---- Family ---- */}
          <View style={rs.card}>
            <View style={rs.cardHeader}>
              <View style={[rs.cardIcon, { backgroundColor: C.primarySoft }]}>
                <Text style={{ fontSize: 24 }}>👨‍👩‍👧</Text>
              </View>
              <View style={{ flex: 1 }}>
                <Text style={rs.cardTitle}>Ma famille</Text>
                <Text style={rs.cardSub}>Touchez une photo pour appeler</Text>
              </View>
            </View>

            {contacts.length === 0 ? (
              <Text style={rs.emptyText}>Ajoutez vos proches pour les appeler en un seul geste.</Text>
            ) : (
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={rs.contactsScroll}>
                {contacts.map(c => (
                  <TouchableOpacity
                    key={c.id}
                    style={rs.contact}
                    onPress={() => handleCall(c.phone)}
                    onLongPress={() => handleLongPress(c.id, c.name)}
                    activeOpacity={0.75}
                    testID={`contact-card-${c.id}`}
                  >
                    {c.photo ? (
                      <Image source={{ uri: c.photo }} style={[rs.contactAvatar, { borderColor: c.color }]} />
                    ) : (
                      <View style={[rs.contactAvatar, { backgroundColor: c.bg, borderColor: c.color }]}>
                        <Text style={[rs.contactInitial, { color: c.color }]}>{c.name[0]?.toUpperCase()}</Text>
                      </View>
                    )}
                    <View style={rs.contactCallDot}>
                      <Ionicons name="call" size={14} color="#fff" />
                    </View>
                    <Text style={rs.contactName} numberOfLines={1}>{c.name}</Text>
                    <Text style={rs.contactRole} numberOfLines={1}>{c.role}</Text>
                  </TouchableOpacity>
                ))}
              </ScrollView>
            )}

            <TouchableOpacity style={rs.ghostBtn} onPress={() => setModalVisible(true)} activeOpacity={0.8} testID="btn-add-contact">
              <Ionicons name="person-add-outline" size={20} color={C.primary} />
              <Text style={rs.ghostBtnText}>Ajouter un proche</Text>
            </TouchableOpacity>
          </View>
        </View>
      </ScrollView>

    {/* Add Contact Modal overlay */}
      <Modal
        animationType="slide"
        transparent={true}
        visible={modalVisible}
        onRequestClose={closeAndResetForm}
      >
        <View style={styles.modalOverlay}>
          <View style={styles.modalContent}>
            <Text style={styles.modalTitle}>Nouveau Contact</Text>

            <TouchableOpacity style={styles.photoPicker} onPress={pickImage} activeOpacity={0.8}>
              {formPhoto ? (
                <Image source={{ uri: formPhoto }} style={styles.photoPickerPreview} />
              ) : (
                <View style={styles.photoPickerPlaceholder}>
                  <Text style={styles.photoPickerPlaceholderIcon}>📸</Text>
                  <Text style={styles.photoPickerPlaceholderText}>Ajouter photo</Text>
                </View>
              )}
            </TouchableOpacity>

            {formPhoto && (
              <TouchableOpacity style={styles.removePhotoBtn} onPress={() => setFormPhoto(null)}>
                <Text style={styles.removePhotoBtnText}>Supprimer la photo</Text>
              </TouchableOpacity>
            )}

            <Text style={styles.inputLabel}>Nom *</Text>
            <TextInput
              style={styles.input}
              placeholder="Ex: Ahmed"
              value={formName}
              onChangeText={setFormName}
              placeholderTextColor="#999"
              testID="input-contact-name"
            />

            <Text style={styles.inputLabel}>Numéro de téléphone *</Text>
            <TextInput
              style={styles.input}
              placeholder="Ex: 0612345678"
              value={formPhone}
              onChangeText={setFormPhone}
              keyboardType="phone-pad"
              placeholderTextColor="#999"
              testID="input-contact-phone"
            />

            <Text style={styles.inputLabel}>Rôle / Relation</Text>
            <TextInput
              style={styles.input}
              placeholder="Ex: Fils, Médecin, Voisin"
              value={formRole}
              onChangeText={setFormRole}
              placeholderTextColor="#999"
              testID="input-contact-role"
            />

            <View style={styles.modalButtons}>
              <TouchableOpacity
                style={[styles.modalBtn, styles.cancelBtn]}
                onPress={closeAndResetForm}
                activeOpacity={0.8}
                testID="btn-cancel-contact"
              >
                <Text style={styles.cancelBtnText}>Annuler</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.modalBtn, styles.saveBtn]}
                onPress={handleSaveContact}
                activeOpacity={0.8}
                testID="btn-save-contact"
              >
                <Text style={styles.saveBtnText}>Enregistrer</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* Name Capture Modal — shown after registration */}
      <Modal
        animationType="slide"
        transparent={true}
        visible={isNameModalVisible}
        onRequestClose={() => {}}
      >
        <View style={styles.modalOverlay}>
          <View style={styles.authModalContent}>
            <Text style={styles.authTitle}>Quel est votre profil ?</Text>
            <Text style={styles.authSubtitle}>
              Ces informations permettent de personnaliser votre compagnon.
            </Text>

            <Text style={styles.inputLabel}>Prénom</Text>
            <TextInput
              style={styles.input}
              placeholder="Ex: Ahmed"
              placeholderTextColor="#999"
              value={nameInput}
              onChangeText={setNameInput}
              autoCapitalize="words"
              autoFocus={true}
              maxLength={30}
            />

            <Text style={styles.inputLabel}>Genre</Text>
            <View style={[styles.companionSettingsRow, { marginTop: 4, marginBottom: 20 }]}>
              <Text style={{ fontSize: 15, color: '#333', fontWeight: '500' }}>Je suis :</Text>
              <View style={styles.companionSettingsGroup}>
                <TouchableOpacity
                  style={[styles.settingChip, genderInput === 'female' && styles.settingChipActive]}
                  onPress={() => setGenderInput('female')}
                >
                  <Text style={[styles.settingChipText, genderInput === 'female' && styles.settingChipTextActive]}>👩 Femme</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[styles.settingChip, genderInput === 'male' && styles.settingChipActive]}
                  onPress={() => setGenderInput('male')}
                >
                  <Text style={[styles.settingChipText, genderInput === 'male' && styles.settingChipTextActive]}>👨 Homme</Text>
                </TouchableOpacity>
              </View>
            </View>

            <TouchableOpacity
              style={[styles.authSubmitBtn, !nameInput.trim() && { backgroundColor: '#c5d9f7' }]}
              disabled={!nameInput.trim()}
              onPress={async () => {
                const trimmed = nameInput.trim();
                setUserName(trimmed);
                setUserGender(genderInput);
                setCompanionVoiceGender(genderInput);
                await AsyncStorage.setItem('user_name', trimmed);
                await AsyncStorage.setItem('user_gender', genderInput);
                await AsyncStorage.setItem('companion_gender', genderInput);
                setIsNameModalVisible(false);
              }}
              activeOpacity={0.8}
            >
              <Text style={styles.authSubmitBtnText}>✅ Confirmer</Text>
            </TouchableOpacity>

            {/* Skip button removed */}
          </View>
        </View>
      </Modal>

      {/* Voice Companion Modal */}
      <Modal
        animationType="fade"
        transparent={true}
        visible={isCompanionVisible}
        onRequestClose={closeCompanion}
      >
        <View style={styles.modalOverlay}>
          <View style={styles.companionModalContent}>
            {/* Header */}
            <View style={styles.companionModalHeader}>
              <Text style={styles.companionModalTitle}>🎙️ Mon Compagnon</Text>
              <TouchableOpacity onPress={closeCompanion} style={styles.companionCloseBtn}>
                <Text style={styles.companionCloseText}>✕</Text>
              </TouchableOpacity>
            </View>

            {/* Language & Voice Gender Settings */}
            <View style={styles.companionSettingsRow}>
              <View style={styles.companionSettingsGroup}>
                <Text style={styles.companionSettingsLabel}>🌐</Text>
                {[{ code: 'fr', flag: '🇫🇷' }, { code: 'en', flag: '🇬🇧' }, { code: 'ar', flag: '🇲🇦' }].map(({ code, flag }) => (
                  <TouchableOpacity
                    key={code}
                    style={[styles.settingChip, companionLang === code && styles.settingChipActive]}
                    onPress={() => changeCompanionLang(code)}
                  >
                    <Text style={[styles.settingChipText, companionLang === code && styles.settingChipTextActive]}>
                      {flag} {code.toUpperCase()}
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>
              <View style={styles.companionSettingsGroup}>
                <TouchableOpacity
                  style={[styles.settingChip, companionVoiceGender === 'female' && styles.settingChipActive]}
                  onPress={() => changeCompanionGender('female')}
                >
                  <Text style={[styles.settingChipText, companionVoiceGender === 'female' && styles.settingChipTextActive]}>👩 F</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[styles.settingChip, companionVoiceGender === 'male' && styles.settingChipActive]}
                  onPress={() => changeCompanionGender('male')}
                >
                  <Text style={[styles.settingChipText, companionVoiceGender === 'male' && styles.settingChipTextActive]}>👨 M</Text>
                </TouchableOpacity>
              </View>
            </View>

            {/* Conversation Box */}
            <ScrollView
              style={styles.companionChatContainer}
              contentContainerStyle={styles.companionChatContent}
            >
              {companionHistory.map((msg, index) => (
                <View
                  key={index}
                  style={[
                    styles.chatBubble,
                    msg.sender === 'bot' ? styles.botBubble : styles.userBubble,
                  ]}
                >
                  <Text
                    style={[
                      styles.chatText,
                      msg.sender === 'bot' ? styles.botChatText : styles.userChatText,
                      isArabicText(msg.text) && { writingDirection: 'rtl', textAlign: 'right' },
                    ]}
                  >
                    {msg.text}
                  </Text>
                </View>
              ))}
              {isThinking && (
                <View style={[styles.chatBubble, styles.botBubble, { opacity: 0.8 }]}>
                  <Text style={[styles.chatText, styles.botChatText, { fontStyle: 'italic', color: '#666' }]}>
                    💭 Réflexion...
                  </Text>
                </View>
              )}
              {isListening && (
                <View style={[styles.chatBubble, styles.userBubble, styles.listeningBubble]}>
                  <Text style={styles.listeningText}>🎙️ Écoute en cours...</Text>
                </View>
              )}
            </ScrollView>

            {/* Animation wave or status display */}
            <View style={styles.companionStatusContainer}>
              {isSpeaking ? (
                <View style={styles.speakingWaveContainer}>
                  <Text style={styles.statusEmoji}>🔊</Text>
                  <Text style={styles.statusLabelText}>Le compagnon vous parle...</Text>
                </View>
              ) : isListening ? (
                <View style={styles.listeningWaveContainer}>
                  <Text style={styles.statusEmoji}>🎙️</Text>
                  <Text style={styles.statusLabelText}>À vous de parler !</Text>
                </View>
              ) : (
                <View style={styles.idleWaveContainer}>
                  <Text style={styles.statusEmoji}>💤</Text>
                  <Text style={styles.statusLabelText}>Prêt à discuter.</Text>
                </View>
              )}
            </View>

            {/* Interaction controls */}
            <View style={styles.companionFooter}>
              {/* Voice push-to-talk button */}
              <TouchableOpacity
                style={[
                  styles.micBtn,
                  isListening ? styles.micBtnListening : isSpeaking ? styles.micBtnSpeaking : null,
                ]}
                onPress={isListening ? stopListening : startListening}
                activeOpacity={0.8}
              >
                <Text style={styles.micBtnEmoji}>{isListening ? '⏹️' : '🎙️'}</Text>
              </TouchableOpacity>
              <Text style={styles.micInstructionText}>
                {isListening
                  ? "Appuyez sur le bouton carré pour arrêter d'écouter"
                  : isSpeaking
                    ? "Attendez que le compagnon termine pour lui répondre"
                    : "Appuyez sur le micro pour commencer à parler"}
              </Text>
            </View>

            {/* Text input fallback for accessibility */}
            <View style={styles.textFallbackContainer}>
              <TextInput
                style={styles.textFallbackInput}
                placeholder="Tapez un message si vous préférez..."
                placeholderTextColor="#999"
                value={typedMessage}
                onChangeText={setTypedMessage}
                onSubmitEditing={() => {
                  if (typedMessage.trim()) {
                    handleUserSpeech(typedMessage);
                    setTypedMessage('');
                  }
                }}
              />
            </View>

            {/* Safety & Comfort Shortcuts */}
            <View style={styles.shortcutsContainer}>
              <TouchableOpacity
                style={[styles.shortcutBtn, styles.emergencyShortcut]}
                onPress={() => handleUserSpeech(
                  companionLang === 'en' ? "I need help, I am hurt" :
                  companionLang === 'ar' ? 'أحتاج مساعدة، أنا مريض' :
                  "J'ai mal, j'ai besoin d'aide"
                )}
              >
                <Text style={styles.shortcutText}>🚨 {companionLang === 'en' ? 'Need Help' : companionLang === 'ar' ? 'طلب مساعدة' : 'Besoin d\'aide'}</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={styles.shortcutBtn}
                onPress={() => handleUserSpeech(
                  companionLang === 'en' ? 'I feel lonely and sad' :
                  companionLang === 'ar' ? 'أشعر بالوحدة والحزن' :
                  'Je me sens seul'
                )}
              >
                <Text style={styles.shortcutText}>❤️ {companionLang === 'en' ? 'Lonely' : companionLang === 'ar' ? 'وحدة' : 'Solitude'}</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={styles.shortcutBtn}
                onPress={() => handleUserSpeech(
                  companionLang === 'en' ? 'What are my medications for today?' :
                  companionLang === 'ar' ? 'ما هي أدويتي لهذا اليوم؟' :
                  'Quels sont mes médicaments ?'
                )}
              >
                <Text style={styles.shortcutText}>💊 {companionLang === 'en' ? 'Meds' : companionLang === 'ar' ? 'أدوية' : 'Médicaments'}</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={styles.shortcutBtn}
                onPress={() => handleUserSpeech(
                  companionLang === 'en' ? 'What is the weather like outside?' :
                  companionLang === 'ar' ? 'كيف هو الطقس اليوم؟' :
                  'Quel temps fait-il dehors ?'
                )}
              >
                <Text style={styles.shortcutText}>☀️ {companionLang === 'en' ? 'Weather' : companionLang === 'ar' ? 'الطقس' : 'Météo'}</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#f2f4ea' },
  header: {
    backgroundColor: 'transparent',
    paddingBottom: 16,
    paddingHorizontal: 16,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 12,
  },
  headerLeft: {
    flex: 1,
  },
  greeting: {
    fontSize: 24,
    fontWeight: 'bold',
    color: '#1a1a2e',
  },
  timeText: {
    fontSize: 16,
    color: '#333',
    marginTop: 4,
    fontWeight: '500',
  },
  dateText: {
    fontSize: 12,
    color: '#666',
    marginTop: 2,
  },
  headerRight: {
    alignItems: 'flex-end',
    gap: 8,
  },
  headerUserRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  headerProfileBtn: {
    backgroundColor: 'rgba(0,0,0,0.05)',
    borderRadius: 16,
    paddingVertical: 4,
    paddingHorizontal: 10,
    borderWidth: 1,
    borderColor: 'rgba(0,0,0,0.1)',
  },
  headerProfileText: {
    color: '#333',
    fontSize: 13,
    fontWeight: '600',
  },
  headerDisconnectBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#fce8e6',
    borderRadius: 16,
    paddingVertical: 4,
    paddingHorizontal: 10,
    borderWidth: 1,
    borderColor: 'rgba(197, 34, 31, 0.2)',
    gap: 4,
  },
  headerDisconnectText: {
    color: '#c5221f',
    fontSize: 13,
    fontWeight: '600',
  },
  // Weather
  weatherCard: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#fff',
    paddingVertical: 8,
    paddingHorizontal: 12,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#e0e0d8',
    gap: 8,
    maxWidth: 160,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.05,
    shadowRadius: 2,
    elevation: 1,
  },
  weatherIcon: {
    fontSize: 24,
  },
  weatherInfo: {
    justifyContent: 'center',
  },
  weatherPlace: {
    color: '#111',
    fontSize: 12,
    fontWeight: 'bold',
  },
  weatherCondition: {
    color: '#666',
    fontSize: 10,
  },
  weatherTemp: {
    color: '#111',
    fontSize: 11,
    fontWeight: 'bold',
  },
  // Medication Banner (Success)
  medicationBannerSuccess: {
    marginHorizontal: 12,
    marginTop: 8,
    marginBottom: 12,
    backgroundColor: '#e6f4ea',
    borderRadius: 20,
    paddingVertical: 12,
    paddingHorizontal: 16,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  medicationBannerSuccessIconCircle: {
    width: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: '#137333',
    alignItems: 'center',
    justifyContent: 'center',
  },
  medicationBannerSuccessCheck: {
    color: '#fff',
    fontSize: 13,
    fontWeight: 'bold',
  },
  medicationBannerSuccessText: {
    color: '#137333',
    fontSize: 14,
    fontWeight: 'bold',
    flex: 1,
  },
  // Medication Banner (Warning)
  medicationBannerWarning: {
    marginHorizontal: 12,
    marginTop: 8,
    marginBottom: 12,
    backgroundColor: '#fef3e2',
    borderRadius: 20,
    paddingVertical: 12,
    paddingHorizontal: 16,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    borderWidth: 1,
    borderColor: '#ffe0b2',
  },
  medicationBannerWarningIconCircle: {
    width: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: '#b26a00',
    alignItems: 'center',
    justifyContent: 'center',
  },
  medicationBannerWarningIcon: {
    color: '#fff',
    fontSize: 12,
  },
  medicationBannerWarningText: {
    color: '#b26a00',
    fontSize: 14,
    fontWeight: 'bold',
    flex: 1,
  },
  // Voice Companion Card
  companionTriggerCard: {
    marginHorizontal: 12,
    marginBottom: 12,
    backgroundColor: '#fff',
    borderRadius: 20,
    padding: 16,
    flexDirection: 'row',
    alignItems: 'center',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.05,
    shadowRadius: 2,
    elevation: 1,
    borderWidth: 1,
    borderColor: '#e0e0d8',
  },
  companionTriggerLeft: {
    marginRight: 14,
  },
  companionMicIconContainer: {
    width: 54,
    height: 54,
    borderRadius: 27,
    backgroundColor: '#f5f5f0',
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
  },
  companionMicIcon: {},
  companionChatIcon: {
    position: 'absolute',
    top: 8,
    right: 8,
  },
  companionTriggerRight: {
    flex: 1,
  },
  companionTriggerTitle: {
    fontSize: 17,
    fontWeight: 'bold',
    color: '#1a1a2e',
    marginBottom: 4,
  },
  companionTriggerSubtitle: {
    fontSize: 12.5,
    color: '#555',
    lineHeight: 17,
  },
  // Large Photo Swiper
  largeSwiperContainer: {
    marginHorizontal: 12,
    marginTop: 4,
    marginBottom: 16,
    height: 180,
    borderRadius: 20,
    borderWidth: 2,
    borderColor: '#fff',
    overflow: 'hidden',
    backgroundColor: '#333',
    position: 'relative',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.1,
    shadowRadius: 3,
    elevation: 2,
  },
  largeSwiperImage: {
    width: '100%',
    height: '100%',
  },
  largeSwiperBadge: {
    position: 'absolute',
    bottom: 12,
    right: 12,
    backgroundColor: 'rgba(0, 0, 0, 0.6)',
    borderRadius: 12,
    paddingVertical: 4,
    paddingHorizontal: 8,
  },
  largeSwiperBadgeText: {
    fontSize: 11,
    color: '#fff',
    fontWeight: '600',
  },
  // Medications list container
  medicationsListContainer: {
    marginHorizontal: 12,
    marginBottom: 12,
  },
  sectionTitle: {
    fontSize: 16,
    fontWeight: 'bold',
    color: '#333',
    marginBottom: 8,
    marginLeft: 4,
  },
  reminderCard: {
    backgroundColor: '#fff',
    borderRadius: 20,
    padding: 14,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    borderWidth: 1,
    borderColor: '#e0e0d8',
    marginBottom: 8,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.05,
    shadowRadius: 2,
    elevation: 1,
  },
  medicationPhoto: {
    width: 50,
    height: 50,
    borderRadius: 10,
    marginRight: 4,
  },
  reminderIcon: { fontSize: 28 },
  reminderTitle: { fontSize: 14, fontWeight: '600', color: '#1a1a2e' },
  reminderSub: { fontSize: 12, color: '#666' },
  reminderSubDetail: {
    fontSize: 11,
    color: '#666',
    marginTop: 2,
    fontWeight: '500',
  },
  takenBtn: {
    backgroundColor: '#2e7d32',
    paddingVertical: 8,
    paddingHorizontal: 16,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  takenBtnText: {
    color: '#fff',
    fontSize: 14,
    fontWeight: 'bold',
  },
  completedBadge: {
    backgroundColor: '#e8f5e9',
    paddingVertical: 8,
    paddingHorizontal: 12,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#a5d6a7',
  },
  completedBadgeText: {
    color: '#2e7d32',
    fontSize: 12,
    fontWeight: '600',
  },
  // Quick Contacts Section
  contactsSection: {
    marginHorizontal: 12,
    marginBottom: 16,
  },
  contactsScroll: {
    gap: 12,
    paddingVertical: 4,
  },
  contactCircleCard: {
    width: 80,
    alignItems: 'center',
    gap: 4,
  },
  avatarCircle: {
    width: 56,
    height: 56,
    borderRadius: 28,
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.1,
    shadowRadius: 2,
    elevation: 1,
  },
  avatarImage: {
    width: 56,
    height: 56,
    borderRadius: 28,
  },
  avatarText: {
    fontSize: 20,
    color: '#fff',
    fontWeight: 'bold',
  },
  contactCircleName: {
    fontSize: 12,
    fontWeight: 'bold',
    color: '#111',
    textAlign: 'center',
  },
  contactCircleRole: {
    fontSize: 10,
    color: '#666',
    textAlign: 'center',
  },
  // 2x2 Grid Layout
  gridContainer: {
    flexDirection: 'row',
    paddingHorizontal: 12,
    gap: 12,
    marginBottom: 20,
  },
  gridColumn: {
    flex: 1,
    gap: 12,
  },
  gridCard: {
    backgroundColor: '#fff',
    borderRadius: 20,
    padding: 16,
    borderLeftWidth: 6,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.05,
    shadowRadius: 2,
    elevation: 1,
    height: 85,
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: '#e0e0d8',
  },
  gridCardContent: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  gridCardIcon: {
    fontSize: 22,
  },
  gridCardText: {
    fontSize: 13,
    fontWeight: 'bold',
    color: '#111',
    flex: 1,
    flexWrap: 'wrap',
    lineHeight: 16,
  },
  sosCard: {
    backgroundColor: '#b71c1c',
    borderRadius: 20,
    padding: 16,
    height: 85,
    justifyContent: 'center',
    alignItems: 'center',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.1,
    shadowRadius: 2,
    elevation: 1,
  },
  sosCardText: {
    color: '#fff',
    fontSize: 14.5,
    fontWeight: 'bold',
    textAlign: 'center',
  },
  // Modal layout
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.54)',
    justifyContent: 'center',
    alignItems: 'center',
  },
  modalContent: {
    width: '88%',
    backgroundColor: '#fff',
    borderRadius: 24,
    padding: 24,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.3,
    shadowRadius: 10,
    elevation: 8,
  },
  modalTitle: {
    fontSize: 22,
    fontWeight: 'bold',
    color: '#1a1a2e',
    marginBottom: 20,
    textAlign: 'center',
  },
  photoPicker: {
    alignSelf: 'center',
    width: 100,
    height: 100,
    borderRadius: 50,
    backgroundColor: '#f0f0f5',
    borderWidth: 2,
    borderColor: '#e0e0e0',
    justifyContent: 'center',
    alignItems: 'center',
    marginBottom: 12,
    overflow: 'hidden',
  },
  photoPickerPreview: {
    width: '100%',
    height: '100%',
  },
  photoPickerPlaceholder: {
    alignItems: 'center',
  },
  photoPickerPlaceholderIcon: {
    fontSize: 28,
    color: '#777',
  },
  photoPickerPlaceholderText: {
    fontSize: 11,
    color: '#777',
    marginTop: 4,
  },
  removePhotoBtn: {
    alignSelf: 'center',
    marginBottom: 16,
  },
  removePhotoBtnText: {
    fontSize: 13,
    color: '#d32f2f',
    fontWeight: '500',
  },
  inputLabel: {
    fontSize: 14,
    fontWeight: '600',
    color: '#555',
    marginBottom: 6,
    marginLeft: 4,
  },
  input: {
    borderWidth: 1,
    borderColor: '#ddd',
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 10,
    fontSize: 16,
    color: '#000',
    marginBottom: 16,
    backgroundColor: '#fafafa',
  },
  modalButtons: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: 12,
    marginTop: 8,
  },
  modalBtn: {
    flex: 1,
    paddingVertical: 14,
    borderRadius: 12,
    alignItems: 'center',
  },
  cancelBtn: {
    backgroundColor: '#f5f5f5',
    borderWidth: 1,
    borderColor: '#ddd',
  },
  cancelBtnText: {
    fontSize: 16,
    color: '#555',
    fontWeight: '600',
  },
  saveBtn: {
    backgroundColor: '#1a73e8',
  },
  saveBtnText: {
    fontSize: 16,
    color: '#fff',
    fontWeight: '600',
  },
  // Medication specific
  noMedication: {
    margin: 12,
    backgroundColor: '#e8f5e9',
    borderRadius: 12,
    padding: 16,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#a5d6a7',
  },
  noMedicationText: {
    color: '#2e7d32',
    fontSize: 15,
    fontWeight: '600',
  },
  // Scanner styles
  scannerPhotoContainer: {
    width: '100%',
    height: 180,
    borderRadius: 16,
    overflow: 'hidden',
    backgroundColor: '#000',
    position: 'relative',
    marginBottom: 16,
  },
  scannerPhotoPreview: {
    width: '100%',
    height: '100%',
    opacity: 0.8,
  },
  scannerLine: {
    position: 'absolute',
    left: 0,
    right: 0,
    height: 4,
    backgroundColor: '#00e5ff',
    shadowColor: '#00e5ff',
    shadowOffset: { width: 0, height: 0 },
    shadowOpacity: 0.8,
    shadowRadius: 8,
    elevation: 5,
  },
  scannerProcessingContainer: {
    alignItems: 'center',
    paddingVertical: 12,
    marginBottom: 16,
  },
  scannerProgressText: {
    fontSize: 18,
    fontWeight: 'bold',
    color: '#00838f',
    marginBottom: 6,
  },
  scannerProgressSubtext: {
    fontSize: 13,
    color: '#666',
    textAlign: 'center',
  },
  scanResultContainer: {
    width: '100%',
    marginBottom: 16,
  },
  scanResultHeading: {
    fontSize: 18,
    fontWeight: 'bold',
    color: '#2e7d32',
    textAlign: 'center',
    marginBottom: 12,
  },
  scanResultMedName: {
    fontSize: 22,
    fontWeight: 'bold',
    color: '#1a1a2e',
    textAlign: 'center',
    marginBottom: 16,
  },
  scanInfoBox: {
    backgroundColor: '#f5f5f7',
    borderRadius: 12,
    padding: 12,
    marginBottom: 10,
    borderLeftWidth: 4,
    borderLeftColor: '#00838f',
  },
  scanInfoLabel: {
    fontSize: 13,
    fontWeight: 'bold',
    color: '#555',
    marginBottom: 4,
  },
  scanInfoValue: {
    fontSize: 14,
    color: '#333',
    lineHeight: 18,
  },
  // Stepper styles
  stepperContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 20,
    marginBottom: 20,
    backgroundColor: '#f5f5f7',
    padding: 10,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#e0e0e0',
  },
  stepperBtn: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: '#1a73e8',
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepperBtnText: {
    fontSize: 22,
    color: '#fff',
    fontWeight: 'bold',
  },
  stepperValue: {
    fontSize: 20,
    fontWeight: 'bold',
    color: '#333',
    minWidth: 30,
    textAlign: 'center',
  },
  // Auth modal specific styles
  authModalContent: {
    width: '88%',
    backgroundColor: '#fff',
    borderRadius: 24,
    padding: 24,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.3,
    shadowRadius: 10,
    elevation: 8,
    alignSelf: 'center',
  },
  authTitle: {
    fontSize: 24,
    fontWeight: 'bold',
    color: '#1a1a2e',
    marginBottom: 8,
    textAlign: 'center',
  },
  authSubtitle: {
    fontSize: 14,
    color: '#666',
    marginBottom: 20,
    textAlign: 'center',
    lineHeight: 20,
  },
  authSubmitBtn: {
    backgroundColor: '#1a73e8',
    borderRadius: 16,
    paddingVertical: 14,
    alignItems: 'center',
    marginTop: 16,
    shadowColor: '#1a73e8',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.2,
    shadowRadius: 6,
    elevation: 4,
  },
  authSubmitBtnText: {
    fontSize: 16,
    color: '#fff',
    fontWeight: '600',
  },
  authSwitchBtn: {
    alignItems: 'center',
    marginTop: 16,
    paddingVertical: 8,
  },
  authSwitchText: {
    fontSize: 14,
    color: '#1a73e8',
    fontWeight: '500',
  },
  authModalDivider: {
    height: 1,
    backgroundColor: '#e0e0e0',
    marginVertical: 20,
  },
  authSkipBtn: {
    alignItems: 'center',
    paddingVertical: 8,
  },
  authSkipText: {
    fontSize: 14,
    color: '#666',
    fontWeight: '500',
    textDecorationLine: 'underline',
  },
  // Companion styles
  companionModalContent: {
    width: '92%',
    height: '85%',
    backgroundColor: '#fff',
    borderRadius: 28,
    padding: 20,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.3,
    shadowRadius: 12,
    elevation: 10,
    alignSelf: 'center',
  },
  companionModalHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    borderBottomWidth: 1,
    borderBottomColor: '#f1f3f4',
    paddingBottom: 12,
    marginBottom: 12,
  },
  companionModalTitle: {
    fontSize: 20,
    fontWeight: 'bold',
    color: '#202124',
  },
  companionCloseBtn: {
    paddingVertical: 6,
    paddingHorizontal: 12,
    borderRadius: 12,
    backgroundColor: '#f1f3f4',
  },
  companionCloseText: {
    fontSize: 14,
    color: '#5f6368',
    fontWeight: '600',
  },
  companionChatContainer: {
    flex: 1,
    backgroundColor: '#f8f9fa',
    borderRadius: 16,
    padding: 12,
    marginBottom: 12,
    borderWidth: 1,
    borderColor: '#f1f3f4',
  },
  companionChatContent: {
    paddingBottom: 20,
    gap: 12,
  },
  chatBubble: {
    maxWidth: '85%',
    borderRadius: 18,
    paddingVertical: 10,
    paddingHorizontal: 16,
    elevation: 0.5,
  },
  botBubble: {
    alignSelf: 'flex-start',
    backgroundColor: '#fff',
    borderWidth: 1,
    borderColor: '#e8eaed',
    borderBottomLeftRadius: 4,
  },
  userBubble: {
    alignSelf: 'flex-end',
    backgroundColor: '#1a73e8',
    borderBottomRightRadius: 4,
  },
  listeningBubble: {
    backgroundColor: '#e8f0fe',
    borderWidth: 1,
    borderColor: '#d2e3fc',
    alignSelf: 'flex-end',
    borderBottomRightRadius: 4,
  },
  chatText: {
    fontSize: 16,
    lineHeight: 22,
  },
  botChatText: {
    color: '#202124',
  },
  userChatText: {
    color: '#fff',
  },
  listeningText: {
    color: '#1a73e8',
    fontSize: 15,
    fontStyle: 'italic',
  },
  companionStatusContainer: {
    alignItems: 'center',
    paddingVertical: 8,
    marginBottom: 12,
  },
  speakingWaveContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  listeningWaveContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  idleWaveContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  statusEmoji: {
    fontSize: 20,
  },
  statusLabelText: {
    fontSize: 14,
    color: '#5f6368',
    fontWeight: '500',
  },
  companionFooter: {
    alignItems: 'center',
    marginBottom: 12,
    gap: 6,
  },
  micBtn: {
    width: 68,
    height: 68,
    borderRadius: 34,
    backgroundColor: '#1a73e8',
    justifyContent: 'center',
    alignItems: 'center',
    shadowColor: '#1a73e8',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.3,
    shadowRadius: 8,
    elevation: 5,
  },
  micBtnListening: {
    backgroundColor: '#c5221f',
    shadowColor: '#c5221f',
  },
  micBtnSpeaking: {
    backgroundColor: '#9aa0a6',
    shadowColor: '#9aa0a6',
  },
  micBtnEmoji: {
    fontSize: 30,
    color: '#fff',
  },
  micInstructionText: {
    fontSize: 12,
    color: '#80868b',
    textAlign: 'center',
    marginTop: 4,
  },
  textFallbackContainer: {
    marginBottom: 12,
  },
  textFallbackInput: {
    backgroundColor: '#f1f3f4',
    borderRadius: 16,
    paddingVertical: 12,
    paddingHorizontal: 16,
    fontSize: 15,
    color: '#202124',
    borderWidth: 1,
    borderColor: '#e8eaed',
  },
  shortcutsContainer: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    justifyContent: 'center',
  },
  shortcutBtn: {
    backgroundColor: '#f1f3f4',
    borderRadius: 12,
    paddingVertical: 8,
    paddingHorizontal: 12,
    borderWidth: 1,
    borderColor: '#e8eaed',
  },
  emergencyShortcut: {
    backgroundColor: '#fce8e6',
    borderColor: '#fad2cf',
  },
  shortcutText: {
    fontSize: 13,
    color: '#3c4043',
    fontWeight: '600',
  },
  companionSettingsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#f8f9fa',
    borderRadius: 14,
    paddingVertical: 8,
    paddingHorizontal: 12,
    marginBottom: 10,
    borderWidth: 1,
    borderColor: '#e8eaed',
    gap: 8,
  },
  companionSettingsGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  companionSettingsLabel: {
    fontSize: 16,
    marginRight: 2,
  },
  settingChip: {
    paddingVertical: 5,
    paddingHorizontal: 10,
    borderRadius: 20,
    backgroundColor: '#fff',
    borderWidth: 1.5,
    borderColor: '#e8eaed',
  },
  settingChipActive: {
    backgroundColor: '#1a73e8',
    borderColor: '#1a73e8',
  },
  settingChipText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#5f6368',
  },
  settingChipTextActive: {
    color: '#fff',
  },
  // Name Modal
  nameModalContent: {
    width: '88%',
    backgroundColor: '#fff',
    borderRadius: 28,
    padding: 28,
    alignItems: 'center',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.25,
    shadowRadius: 16,
    elevation: 10,
    alignSelf: 'center',
  },
  nameModalEmoji: {
    fontSize: 52,
    marginBottom: 12,
  },
  nameModalTitle: {
    fontSize: 22,
    fontWeight: 'bold',
    color: '#202124',
    marginBottom: 8,
    textAlign: 'center',
  },
  nameModalSubtitle: {
    fontSize: 14,
    color: '#5f6368',
    marginBottom: 24,
    textAlign: 'center',
    lineHeight: 20,
  },
  nameModalInput: {
    width: '100%',
    backgroundColor: '#f1f3f4',
    borderRadius: 16,
    paddingVertical: 14,
    paddingHorizontal: 18,
    fontSize: 18,
    color: '#202124',
    borderWidth: 1.5,
    borderColor: '#e8eaed',
    marginBottom: 20,
    textAlign: 'center',
    fontWeight: '500',
  },
  nameModalBtn: {
    width: '100%',
    backgroundColor: '#1a73e8',
    borderRadius: 16,
    paddingVertical: 14,
    alignItems: 'center',
    marginBottom: 12,
    shadowColor: '#1a73e8',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.25,
    shadowRadius: 8,
    elevation: 4,
  },
  nameModalBtnDisabled: {
    backgroundColor: '#c5d9f7',
    shadowOpacity: 0,
    elevation: 0,
  },
  nameModalBtnText: {
    color: '#fff',
    fontSize: 16,
    fontWeight: '700',
  },
  nameModalSkip: {
    paddingVertical: 8,
  },
  nameModalSkipText: {
    fontSize: 13,
    color: '#9aa0a6',
    textDecorationLine: 'underline',
  },
});

// Styles for the redesigned resident home.
const rs = StyleSheet.create({
  page: { width: '100%', maxWidth: 760, alignSelf: 'center' },

  hero: {
    backgroundColor: C.primary,
    paddingHorizontal: 20,
    paddingBottom: 64,
    borderBottomLeftRadius: 34,
    borderBottomRightRadius: 34,
    overflow: 'hidden',
  },
  heroBlobA: { position: 'absolute', width: 260, height: 260, borderRadius: 130, backgroundColor: '#14958B', top: -90, right: -70 },
  heroBlobB: { position: 'absolute', width: 160, height: 160, borderRadius: 80, backgroundColor: '#0B5A54', bottom: -40, left: -50 },
  heroTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
  housePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: 'rgba(255,255,255,0.18)',
    borderRadius: 20,
    paddingVertical: 7,
    paddingHorizontal: 12,
    flexShrink: 1,
  },
  housePillText: { color: '#fff', fontWeight: '700', fontSize: 14 },
  avatarBtn: { width: 48, height: 48, borderRadius: 24, backgroundColor: '#fff', alignItems: 'center', justifyContent: 'center' },
  avatarBtnText: { color: C.primary, fontWeight: '900', fontSize: 17 },
  greeting: { color: '#fff', fontSize: 32, fontWeight: '900', marginTop: 20 },
  heroBottom: { flexDirection: 'row', alignItems: 'flex-end', justifyContent: 'space-between', marginTop: 8, gap: 12 },
  clock: { color: '#fff', fontSize: 54, fontWeight: '300', letterSpacing: 1 },
  date: { color: '#CFEDE8', fontSize: 16, fontWeight: '600' },
  weather: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: 'rgba(255,255,255,0.16)',
    borderRadius: 20,
    paddingVertical: 10,
    paddingHorizontal: 14,
    maxWidth: 170,
  },
  weatherIcon: { fontSize: 32 },
  weatherTemp: { color: '#fff', fontSize: 22, fontWeight: '800' },
  weatherPlace: { color: '#CFEDE8', fontSize: 13, fontWeight: '600' },

  card: { backgroundColor: C.surface, borderRadius: 26, padding: 18, marginHorizontal: 16, marginBottom: 18, ...shadowSm },
  cardHeader: { flexDirection: 'row', alignItems: 'center', gap: 12, marginBottom: 12 },
  cardIcon: { width: 50, height: 50, borderRadius: 16, alignItems: 'center', justifyContent: 'center' },
  cardTitle: { fontSize: 21, fontWeight: '800', color: C.ink },
  cardSub: { fontSize: 15, color: C.inkSoft, marginTop: 2 },
  doseCounter: { fontSize: 22, fontWeight: '900', color: C.need },
  progressTrack: { height: 10, borderRadius: 5, backgroundColor: '#F1ECE4', overflow: 'hidden', marginBottom: 10 },
  progressFill: { height: '100%', borderRadius: 5 },

  medTop: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  medRow: {
    gap: 12,
    padding: 12,
    borderRadius: 20,
    backgroundColor: C.surfaceAlt,
    borderWidth: 1,
    borderColor: C.border,
    marginTop: 10,
  },
  medRowDone: { backgroundColor: '#F6FBF7', borderColor: '#D5EEDC' },
  medPhoto: { width: 56, height: 56, borderRadius: 16 },
  medName: { fontSize: 19, fontWeight: '800', color: C.ink },
  medMeta: { fontSize: 15, color: C.inkSoft, marginTop: 2 },
  doseDots: { flexDirection: 'row', gap: 6, marginTop: 8 },
  doseDot: { width: 14, height: 14, borderRadius: 7, backgroundColor: '#E5DFD5' },
  doseDotOn: { backgroundColor: C.success },
  takeBtn: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, backgroundColor: C.primary, borderRadius: 16, paddingVertical: 15 },
  takeBtnText: { color: '#fff', fontSize: 18, fontWeight: '800' },
  doneBadge: { flexDirection: 'row', alignItems: 'center', gap: 4, backgroundColor: C.successSoft, borderRadius: 14, paddingVertical: 8, paddingHorizontal: 12 },
  doneBadgeText: { color: C.success, fontWeight: '800', fontSize: 15 },

  ghostBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    marginTop: 14,
    paddingVertical: 14,
    borderRadius: 16,
    borderWidth: 1.5,
    borderStyle: 'dashed',
    borderColor: '#A7D8D1',
    backgroundColor: '#F3FBF9',
  },
  ghostBtnText: { color: C.primary, fontSize: 16, fontWeight: '800' },

  companion: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    backgroundColor: C.violet,
    borderRadius: 26,
    padding: 18,
    marginHorizontal: 16,
    marginBottom: 18,
    overflow: 'hidden',
    ...shadow,
  },
  companionBlob: { position: 'absolute', width: 180, height: 180, borderRadius: 90, backgroundColor: '#8172E0', right: -50, top: -70 },
  companionMic: { width: 64, height: 64, borderRadius: 32, backgroundColor: '#fff', alignItems: 'center', justifyContent: 'center' },
  companionTitle: { color: '#fff', fontSize: 20, fontWeight: '800' },
  companionSub: { color: '#E6E2FB', fontSize: 15, marginTop: 4, lineHeight: 20 },

  photoCard: { height: 300, borderRadius: 26, overflow: 'hidden', marginHorizontal: 16, marginBottom: 18, backgroundColor: '#E8E2D8', ...shadowSm },
  photoBadge: {
    position: 'absolute',
    left: 14,
    bottom: 14,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: 'rgba(20,33,61,0.55)',
    borderRadius: 16,
    paddingVertical: 7,
    paddingHorizontal: 12,
  },
  photoBadgeText: { color: '#fff', fontWeight: '700', fontSize: 14 },

  emptyText: { fontSize: 16, color: C.inkSoft, paddingVertical: 6 },
  contactsScroll: { gap: 14, paddingVertical: 4, paddingRight: 8 },
  contact: { width: 92, alignItems: 'center' },
  contactAvatar: { width: 80, height: 80, borderRadius: 40, borderWidth: 3, alignItems: 'center', justifyContent: 'center' },
  contactInitial: { fontSize: 30, fontWeight: '900' },
  contactCallDot: {
    position: 'absolute',
    top: 56,
    right: 8,
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: C.success,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 2,
    borderColor: '#fff',
  },
  contactName: { fontSize: 16, fontWeight: '800', color: C.ink, marginTop: 8 },
  contactRole: { fontSize: 13, color: C.inkSoft },
});
