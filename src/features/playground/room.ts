/**
 * Shared study rooms over serverless WebRTC (Trystero + public Nostr relays for signaling).
 * There is no backend server or database: peers exchange encrypted WebRTC offers over public
 * relays using the room code as the password, then sync the board directly peer-to-peer.
 *
 * Conflicts are settled by a revision counter: a change carries `rev`; a client accepts a
 * state whose rev is higher than its own. Ties go to the board with more moves (so a restored
 * game beats an empty board), then to the higher client id, so everyone converges.
 */
import type { BoardState } from './gameState';

/**
 * Curated subset of Trystero's default public Nostr relays used purely for WebRTC signaling.
 * Every origin here MUST also be listed in `connect-src` in both `vercel.json` and
 * `src-tauri/tauri.conf.json`.
 */
export const RELAY_URLS: readonly string[] = [
  'wss://relay.primal.net',
  'wss://relay.snort.social',
  'wss://relay.ditto.pub',
  'wss://relay.nostr.net',
  'wss://nostr-pub.wellorder.net',
  'wss://bucket.coracle.social',
  'wss://yabu.me',
  'wss://no.str.cr',
];

const APP_ID = 'knightforge-chess-v1';

export const roomsConfigured = (): boolean => typeof RTCPeerConnection !== 'undefined';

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
  /** Someone joined: send them our current board state so both peers converge. */
  getState: () => SyncedState;
}

export interface RoomConnection {
  send: (state: SyncedState) => void;
  leave: () => Promise<void>;
}

const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // no 0/O, 1/I/L

export function newRoomCode(): string {
  // Rejection sampling avoids modulo bias across the 31-character alphabet; 8 chars = ~39.6 bits.
  const limit = 256 - (256 % CODE_ALPHABET.length);
  const chars: string[] = [];
  while (chars.length < 8) {
    const bytes = crypto.getRandomValues(new Uint8Array(16));
    for (const b of bytes) {
      if (b < limit) {
        chars.push(CODE_ALPHABET[b % CODE_ALPHABET.length]);
        if (chars.length === 8) break;
      }
    }
  }
  return chars.join('');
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

/** Batch rapid bursts (e.g. holding an arrow key to scrub through moves). */
const SEND_INTERVAL_MS = 100;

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

const MAX_REV = 1_000_000_000;

function isSyncedState(x: unknown): x is SyncedState {
  if (!x || typeof x !== 'object' || Array.isArray(x)) return false;
  const s = x as SyncedState;
  return (
    typeof s.startFen === 'string' &&
    s.startFen.length > 0 &&
    s.startFen.length <= 128 &&
    !/[\r\n]/.test(s.startFen) &&
    Array.isArray(s.moves) &&
    s.moves.length <= 600 &&
    s.moves.every((m) => typeof m === 'string' && /^[a-h][1-8][a-h][1-8][qrbn]?$/.test(m)) &&
    Number.isInteger(s.cursor) &&
    s.cursor >= 0 &&
    s.cursor <= s.moves.length &&
    Number.isSafeInteger(s.rev) &&
    s.rev >= 0 &&
    s.rev <= MAX_REV &&
    typeof s.by === 'string' &&
    s.by.length <= 64
  );
}

interface ProfilePayload {
  clientId: string;
  name: string;
}

function sanitizeMemberName(raw: unknown): string {
  if (typeof raw !== 'string') return 'Guest';
  const cleaned = raw.trim().slice(0, 30);
  return cleaned || 'Guest';
}

export async function joinRoom(
  code: string,
  me: RoomMember,
  handlers: RoomHandlers
): Promise<RoomConnection> {
  handlers.onStatus('connecting');

  const { joinRoom: trysteroJoin } = await import('trystero');
  const room = trysteroJoin(
    {
      appId: APP_ID,
      password: code,
      identity: 'none',
      maxUsers: 16,
      maxReceiveBytes: 64 * 1024,
      relayConfig: {
        urls: [...RELAY_URLS],
        redundancy: 5,
      },
    },
    code
  );

  const selfMember: RoomMember = {
    clientId: me.clientId,
    name: sanitizeMemberName(me.name),
  };

  let closed = false;
  const peers = new Map<string, RoomMember>();

  const emitMembers = () => {
    if (closed) return;
    handlers.onMembers([selfMember, ...peers.values()]);
  };

  const stateAction = room.makeAction<SyncedState>('state');
  const profileAction = room.makeAction<ProfilePayload>('profile');

  const unsubs: Array<() => void> = [];

  unsubs.push(
    stateAction.onMessage((payload) => {
      if (!closed && isSyncedState(payload)) {
        handlers.onState(payload);
      }
    })
  );

  unsubs.push(
    profileAction.onMessage((payload, { peerId }) => {
      if (closed || !payload || typeof payload !== 'object') return;
      const clientId =
        typeof payload.clientId === 'string' && payload.clientId.length > 0 && payload.clientId.length <= 64
          ? payload.clientId
          : peerId;
      peers.set(peerId, {
        clientId,
        name: sanitizeMemberName(payload.name),
      });
      emitMembers();
    })
  );

  unsubs.push(
    room.onPeerJoin(({ peerId }) => {
      if (closed) return;
      if (!peers.has(peerId)) {
        peers.set(peerId, { clientId: peerId, name: 'Guest' });
        emitMembers();
      }
      // Share our display name and current board directly with the newly joined peer.
      void profileAction.send(selfMember, { target: peerId }).catch(() => {});
      void stateAction.send(handlers.getState(), { target: peerId }).catch(() => {});
    })
  );

  unsubs.push(
    room.onPeerLeave(({ peerId }) => {
      if (closed) return;
      if (peers.delete(peerId)) {
        emitMembers();
      }
    })
  );

  unsubs.push(
    room.onError((err) => {
      if (closed) return;
      if (err.code === 'relay-failed') {
        handlers.onStatus('error', 'Could not reach signaling relays. Check your internet connection.');
      } else if (err.code === 'room-full') {
        handlers.onStatus('error', 'This study room is full.');
      }
    })
  );

  void room.ready
    .then(() => {
      if (closed) return;
      handlers.onStatus('connected');
      emitMembers();
    })
    .catch(() => {
      if (closed) return;
      handlers.onStatus('error', 'Could not connect to study room relays.');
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
    if (closed || peers.size === 0) return;
    lastSent = Date.now();
    void stateAction.send(payload).catch(() => {});
  };

  return {
    send: (state) => {
      if (closed) return;
      pending = state;
      if (timer !== null) return;
      const wait = Math.max(0, SEND_INTERVAL_MS - (Date.now() - lastSent));
      if (wait === 0) flush();
      else timer = window.setTimeout(flush, wait);
    },
    leave: async () => {
      if (closed) return;
      if (timer !== null) {
        window.clearTimeout(timer);
        timer = null;
      }
      flush();
      closed = true;
      for (const unsub of unsubs) {
        try {
          unsub();
        } catch {
          /* ignore */
        }
      }
      peers.clear();
      try {
        await room.leave();
      } catch {
        /* ignore */
      }
      handlers.onStatus('closed');
    },
  };
}
