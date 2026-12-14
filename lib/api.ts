import Constants from 'expo-constants';
import { Platform } from 'react-native';

export type Role = 'admin' | 'resident';

export interface SessionUser {
  id: string;
  email: string;
  role: Role;
  name: string;
  room: string;
  birthYear?: number | null;
  notes?: string;
}

export interface Contact {
  id: string;
  name: string;
  role: string;
  phone: string;
  color: string;
  bg: string;
  photo?: string | null;
}

export interface Medication {
  id: string;
  name: string;
  time: string;
  dosage?: string;
  timesPerDay: number;
  timesTakenToday: number;
  takenLog?: { at: string; by: string }[];
  photo?: string | null;
}

export type RequestType = 'need' | 'emergency';
export type RequestStatus = 'open' | 'acknowledged' | 'resolved';

export interface CareRequest {
  id: string;
  userId: string;
  type: RequestType;
  category: string;
  message: string;
  status: RequestStatus;
  latitude?: number | null;
  longitude?: number | null;
  createdAt: string;
  acknowledgedAt?: string | null;
  acknowledgedBy?: string | null;
  resolvedAt?: string | null;
  resolvedBy?: string | null;
}

const getApiUrl = () => {
  if (Platform.OS === 'web') {
    if (typeof window !== 'undefined') return `http://${window.location.hostname}:3000`;
    return 'http://localhost:3000';
  }
  const hostUri = Constants.expoConfig?.hostUri;
  if (hostUri) return `http://${hostUri.split(':')[0]}:3000`;
  return 'http://localhost:3000';
};

export const API_URL = getApiUrl();

export const fetchWithTimeout = async (url: string, options: any = {}, timeoutMs = 8000) => {
  const controller = new AbortController();
  const id = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(id);
  }
};

export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

/** JSON request against the backend. Throws ApiError with the server's message on failure. */
export async function api<T = any>(path: string, token: string | null, options: { method?: string; body?: any } = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetchWithTimeout(`${API_URL}${path}`, {
      method: options.method || (options.body ? 'POST' : 'GET'),
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: options.body ? JSON.stringify(options.body) : undefined,
    });
  } catch (err: any) {
    throw new ApiError(
      err?.name === 'AbortError'
        ? `Le serveur (${API_URL}) ne répond pas.`
        : `Impossible de joindre le serveur (${API_URL}). Vérifiez qu'il est démarré.`,
      0
    );
  }
  let data: any = {};
  try {
    data = await res.json();
  } catch {}
  if (!res.ok) throw new ApiError(data.error || 'Une erreur est survenue.', res.status);
  return data as T;
}

/** "il y a 3 min" style relative time in French. */
export function timeAgo(iso?: string | null) {
  if (!iso) return '';
  const diff = Math.max(0, Date.now() - new Date(iso).getTime());
  const min = Math.floor(diff / 60000);
  if (min < 1) return "à l'instant";
  if (min < 60) return `il y a ${min} min`;
  const h = Math.floor(min / 60);
  if (h < 24) return `il y a ${h} h`;
  return `il y a ${Math.floor(h / 24)} j`;
}

export function clockTime(iso?: string | null) {
  if (!iso) return '';
  const d = new Date(iso);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}
