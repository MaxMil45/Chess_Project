/**
 * Shared study rooms over Supabase Realtime (broadcast + presence). There is no database:
 * the board lives in the players' browsers and every change is broadcast to the room.
 *
 * Conflicts are settled by a revision counter: a change carries `rev`; a client accepts a
 * state whose rev is higher than its own. Ties go to the board with more moves (so a restored
 * game beats an empty board), then to the higher client id, so everyone converges.
 */
import type { RealtimeChannel, SupabaseClient } from '@supabase/supabase-js';
import type { BoardState } from './gameState';

const SUPABASE_URL = (import.meta.env.VITE_SUPABASE_URL as string | undefined)?.trim() ?? '';
const SUPABASE_KEY = (
  (import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string | undefined) ??
  (import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined) ??
  ''
).trim();

export const roomsConfigured = (): boolean => Boolean(SUPABASE_URL && SUPABASE_KEY);

export interface SyncedState extends BoardState {
  rev: number;
  by: string;
}

export interface RoomMember {
  clientId: string;
  name: string;
}

export type RoomStatus = 'connecting' | 'connected' | 'error' | 'closed';

export interface RoomHandlers {
  onState: (state: SyncedState) => void;
  onMembers: (members: RoomMember[]) => void;
  onStatus: (status: RoomStatus, message?: string) => void;
  /** Someone joined and asked for the board: reply with the current state. */
  getState: () => SyncedState;
}

export interface RoomConnection {
  send: (state: SyncedState) => void;
  leave: () => Promise<void>;
}

const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // no 0/O, 1/I/L

export function newRoomCode(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(6));
  return Array.from(bytes, (b) => CODE_ALPHABET[b % CODE_ALPHABET.length]).join('');
}

export const normalizeRoomCode = (raw: string): string =>
  raw.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 12);

export const isValidRoomCode = (code: string): boolean => /^[A-Z0-9]{4,12}$/.test(code);

export function roomLink(code: string): string {
  const url = new URL(import.meta.env.BASE_URL, window.location.origin);
  url.searchParams.set('room', code);
  return url.toString();
}

/** True if `incoming` should replace `current`. */
export function isNewer(incoming: SyncedState, current: SyncedState): boolean {
  if (incoming.rev !== current.rev) return incoming.rev > current.rev;
  if (incoming.moves.length !== current.moves.length) return incoming.moves.length > current.moves.length;
  return incoming.by > current.by;
}

/** Supabase allows ~10 messages a second per client; batch bursts (e.g. holding an arrow key). */
const SEND_INTERVAL_MS = 120;

// ── Remember each room's board on this device, so a room survives everyone leaving. ──
const ROOMS_KEY = 'kf-rooms';
const MAX_SAVED_ROOMS = 12;

type SavedRooms = Record<string, { board: BoardState; at: number }>;

function readSavedRooms(): SavedRooms {
  try {
    const raw = JSON.parse(localStorage.getItem(ROOMS_KEY) ?? '{}');
    return raw && typeof raw === 'object' ? (raw as SavedRooms) : {};
  } catch {
    return {};
  }
}

export function loadRoomBoard(code: string): BoardState | null {
  return readSavedRooms()[code]?.board ?? null;
}

export function saveRoomBoard(code: string, board: BoardState): void {
  try {
    const rooms = readSavedRooms();
    rooms[code] = { board, at: Date.now() };
    const keep = Object.entries(rooms)
      .sort((a, b) => b[1].at - a[1].at)
      .slice(0, MAX_SAVED_ROOMS);
    localStorage.setItem(ROOMS_KEY, JSON.stringify(Object.fromEntries(keep)));
  } catch {
    /* storage full or blocked: the room still works, it just won't be remembered */
  }
}

function isSyncedState(x: unknown): x is SyncedState {
  const s = x as SyncedState;
  return (
    !!s &&
    typeof s.startFen === 'string' &&
    Array.isArray(s.moves) &&
    s.moves.length <= 600 &&
    s.moves.every((m) => typeof m === 'string' && /^[a-h][1-8][a-h][1-8][qrbn]?$/.test(m)) &&
    typeof s.cursor === 'number' &&
    typeof s.rev === 'number' &&
    typeof s.by === 'string'
  );
}

let clientPromise: Promise<SupabaseClient> | null = null;
function getClient(): Promise<SupabaseClient> {
  if (!clientPromise) {
    clientPromise = import('@supabase/supabase-js').then(({ createClient }) =>
      createClient(SUPABASE_URL, SUPABASE_KEY, {
        auth: { persistSession: false, autoRefreshToken: false },
      })
    );
  }
  return clientPromise;
}

export async function joinRoom(
  code: string,
  me: RoomMember,
  handlers: RoomHandlers
): Promise<RoomConnection> {
  handlers.onStatus('connecting');
  const client = await getClient();
  const channel: RealtimeChannel = client.channel(`kf-room-${code}`, {
    config: { broadcast: { self: false }, presence: { key: me.clientId } },
  });

  channel
    .on('broadcast', { event: 'state' }, ({ payload }) => {
      if (isSyncedState(payload)) handlers.onState(payload);
    })
    .on('broadcast', { event: 'hello' }, () => {
      void channel.send({ type: 'broadcast', event: 'state', payload: handlers.getState() });
    })
    .on('presence', { event: 'sync' }, () => {
      const presence = channel.presenceState<{ name?: string }>();
      const members: RoomMember[] = Object.entries(presence).map(([clientId, metas]) => ({
        clientId,
        name: String(metas[0]?.name ?? 'Guest').slice(0, 30),
      }));
      handlers.onMembers(members);
    })
    .subscribe(async (status, err) => {
      if (status === 'SUBSCRIBED') {
        handlers.onStatus('connected');
        await channel.track({ name: me.name });
        // Ask whoever is already here for the board; they answer with a 'state'.
        void channel.send({ type: 'broadcast', event: 'hello', payload: {} });
      } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
        handlers.onStatus('error', err?.message ?? 'Could not reach the room server.');
      } else if (status === 'CLOSED') {
        handlers.onStatus('closed');
      }
    });

  // Send at most one state per interval; the latest one always goes out.
  let pending: SyncedState | null = null;
  let timer: number | null = null;
  let lastSent = 0;
  const flush = () => {
    timer = null;
    if (!pending) return;
    const payload = pending;
    pending = null;
    lastSent = Date.now();
    void channel.send({ type: 'broadcast', event: 'state', payload });
  };

  return {
    send: (state) => {
      pending = state;
      if (timer !== null) return;
      const wait = Math.max(0, SEND_INTERVAL_MS - (Date.now() - lastSent));
      if (wait === 0) flush();
      else timer = window.setTimeout(flush, wait);
    },
    leave: async () => {
      if (timer !== null) window.clearTimeout(timer);
      flush();
      await client.removeChannel(channel);
    },
  };
}
