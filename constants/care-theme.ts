// Shared palette for the resident and admin experiences.
export const C = {
  bg: '#F6F3EE',
  surface: '#FFFFFF',
  surfaceAlt: '#FBF9F6',
  border: '#E9E4DC',
  ink: '#1E2A3A',
  inkSoft: '#56627A',
  inkMuted: '#8A93A6',

  primary: '#0F766E',
  primaryDark: '#0B5A54',
  primarySoft: '#DDF3EF',

  need: '#E8840C',
  needDark: '#B4650A',
  needSoft: '#FFF1DE',

  danger: '#D92D20',
  dangerDark: '#A91F15',
  dangerSoft: '#FDE8E6',

  success: '#16A34A',
  successSoft: '#E3F6EA',

  violet: '#6D5BD0',
  violetSoft: '#ECE9FB',

  navy: '#14213D',
};

export const shadow = {
  shadowColor: '#1E2A3A',
  shadowOffset: { width: 0, height: 6 },
  shadowOpacity: 0.08,
  shadowRadius: 16,
  elevation: 3,
};

export const shadowSm = {
  shadowColor: '#1E2A3A',
  shadowOffset: { width: 0, height: 2 },
  shadowOpacity: 0.06,
  shadowRadius: 6,
  elevation: 2,
};

// Things a resident can ask for with one tap.
export const NEED_CATEGORIES = [
  { key: 'water', label: "De l'eau", emoji: '💧', color: '#2563EB', bg: '#E4EDFF' },
  { key: 'food', label: 'À manger', emoji: '🍽️', color: '#C2410C', bg: '#FFEBDD' },
  { key: 'bathroom', label: 'Toilettes', emoji: '🚻', color: '#7C3AED', bg: '#EFE7FF' },
  { key: 'medicine', label: 'Douleur / médicament', emoji: '💊', color: '#DB2777', bg: '#FDE6F1' },
  { key: 'blanket', label: 'Couverture', emoji: '🛏️', color: '#0E7490', bg: '#DDF4F9' },
  { key: 'help_move', label: "Aide pour bouger", emoji: '🦯', color: '#4D7C0F', bg: '#EAF5D8' },
  { key: 'company', label: 'Parler à quelqu’un', emoji: '🤝', color: '#B45309', bg: '#FEF0D7' },
  { key: 'other', label: 'Autre chose', emoji: '🔔', color: '#475569', bg: '#EDF0F4' },
] as const;

export const needCategory = (key: string) =>
  NEED_CATEGORIES.find(c => c.key === key) || { key, label: 'Demande', emoji: '🔔', color: '#475569', bg: '#EDF0F4' };
