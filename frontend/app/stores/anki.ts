import { firstNonBlank } from '~/utils/strings';
import { trackActivity } from '~/utils/userActivity';
import { fieldDigest, type LeechUndoRecord } from '~/utils/leechUndoStore';

export interface AnkiRenderedCard {
  cardId: number;
  ord: number;
  question: string;
  answer: string;
  css?: string;
}

export interface AnkiNoteSnapshot {
  renderedCards?: AnkiRenderedCard[];
  noteId: number;
  modelName: string;
  fields: Record<string, string>;
  tags: string[];
  cards: number[];
  suspendedCardIds: number[];
}

const SENTENCE_FIELD_PLACEHOLDERS = [
  'sentence-jp',
  'content_jp_highlight',
  'sentence-furigana',
  'sentence-es',
  'sentence-en',
  'sentence-audio',
  'sentence-info',
  'image',
] as const;

const SENTENCE_ONLY_PATTERN = new RegExp(`\\{(?:${SENTENCE_FIELD_PLACEHOLDERS.join('|')})\\}`);
const ANY_WORD_PATTERN =
  /\{(?:definition|definition:[^}]+|definition-first|word|word-reading|word-reading-hiragana|word-reading-katakana|word-furigana|word-audio|word-pitch|word-pitch-num|word-pitch-categories|word-frequency|word-jlpt|word-info|word-surface|word-dictionary)\}/;

const ANKI_MEDIA_MIME: Record<string, string> = {
  webp: 'image/webp',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  avif: 'image/avif',
  ttf: 'font/ttf',
  otf: 'font/otf',
  woff: 'font/woff',
  woff2: 'font/woff2',
  mp3: 'audio/mpeg',
  m4a: 'audio/mp4',
  ogg: 'audio/ogg',
  opus: 'audio/ogg',
  wav: 'audio/wav',
};

function ankiMediaMimeType(filename: string): string {
  const ext = filename.split('.').pop()?.toLowerCase() ?? '';
  return ANKI_MEDIA_MIME[ext] ?? 'application/octet-stream';
}

/** Returns the profile's field mappings that populate sentence/media context without touching word/glossary fields. */
export function getSentenceMappedFields(profile: AnkiProfile | null | undefined): IField[] {
  if (!profile?.fields?.length) return [];
  return profile.fields.filter(
    (field) =>
      Boolean(field.key?.trim()) &&
      Boolean(field.value?.trim()) &&
      SENTENCE_ONLY_PATTERN.test(field.value) &&
      !ANY_WORD_PATTERN.test(field.value),
  );
}

export function rescueFields(
  original: Record<string, string>,
  targetFields: readonly IField[],
  sentence: SearchResult,
  mediaResults: { image: { result?: string | null } | null; audio: { result?: string | null } | null },
  mediaTitle: string,
) {
  const PLACEHOLDER = new RegExp(`\\{(?:${SENTENCE_FIELD_PLACEHOLDERS.join('|')})\\}`, 'g');
  const resolvePlaceholder = (token: string): string | undefined => {
    const key = token.slice(1, -1);
    switch (key) {
      case 'sentence-jp':
      case 'content_jp_highlight':
        return `<div>${escapeHtml(sentence.segment.textJa.content)}</div>`;
      case 'sentence-furigana':
        return escapeHtml(tokensToAnkiFurigana(sentence.segment.textJa.content, sentence.segment.textJa.tokens ?? []));
      case 'sentence-es': {
        const text = sentence.segment.textEs?.content;
        return text ? `<div>${escapeHtml(text)}</div>` : undefined;
      }
      case 'sentence-en': {
        const text = sentence.segment.textEn?.content;
        return text ? `<div>${escapeHtml(text)}</div>` : undefined;
      }
      case 'image':
        return mediaResults.image?.result ? `<img src="${escapeHtml(mediaResults.image.result)}">` : undefined;
      case 'sentence-audio':
        return mediaResults.audio?.result ? `[sound:${mediaResults.audio.result}]` : undefined;
      case 'sentence-info': {
        const isMovie = sentence.media.airingFormat === 'MOVIE';
        const unit = episodeUnitName(sentence.media);
        const episodePart = isMovie
          ? 'Movie'
          : withChapterTitle(`${unit} ${sentence.segment.episode}`, sentence.media, sentence.segment.episodeTitle);
        const sentenceUrl = `${window.location.origin}${buildSentencePath(sentence.segment.publicId)}`;
        return (
          `<hr><small>${escapeHtml(mediaTitle)}・${escapeHtml(episodePart)}, Timestamp: ${formatMs(sentence.segment.startTimeMs)}` +
          `<br><a href="${escapeHtml(sentenceUrl)}">View on Nadeshiko</a></small>`
        );
      }
      default:
        return undefined;
    }
  };

  const fieldsNew: Record<string, string> = {};
  const previousFields: Record<string, string> = {};
  for (const field of targetFields) {
    let resolvedAny = false;
    const next = field.value.replace(PLACEHOLDER, (token) => {
      const val = resolvePlaceholder(token);
      if (val === undefined) return '';
      resolvedAny = true;
      return val;
    });
    if (resolvedAny) {
      fieldsNew[field.key] = next;
      previousFields[field.key] = original[field.key] ?? '';
    }
  }

  return { fieldsNew, previousFields };
}

interface AnkiNote {
  cards: number[];
  fields: Record<string, { value: string; order?: number }>;
  mod: number;
  modelName: string;
  noteId: number;
  profile: string;
  tags: string[];
}

/**
 * Closed failure labels shared by analytics and setup tips. Permission denial means Anki
 * answered; unreachable fetch failures cannot distinguish closed Anki, a missing add-on, CORS,
 * or extensions. Only a recorded CSP violation justifies blocked_by_csp.
 */
export const ANKI_CONNECT_FAILURES = [
  'unreachable',
  'blocked_by_csp',
  'permission_denied',
  'connect_error',
  'http_error',
  'no_decks',
] as const;

export type AnkiConnectFailure = (typeof ANKI_CONNECT_FAILURES)[number];

/**
 * Expected setup failures show the setup panel, not an application exception. Carry the reason
 * on the error because store state may already describe a later call.
 */
export class AnkiUnavailableError extends Error {
  readonly reason: AnkiConnectFailure;

  constructor(message: string, reason: AnkiConnectFailure) {
    super(message);
    this.name = 'AnkiUnavailableError';
    this.reason = reason;
  }
}

/** Match by name: duplicated bundles can have different class identities; see ~/utils/apiError. */
export function isAnkiUnavailable(error: unknown): error is AnkiUnavailableError {
  return (error as { name?: unknown } | null | undefined)?.name === 'AnkiUnavailableError';
}

interface IAnkiState {
  availableDecks: string[];
  availableModels: string[];
  activeProfileId: string | null;
  /**
   * Last observed reachability; null means untested, not offline. Updated by executeAction so
   * callers share one answer.
   */
  connectReachable: boolean | null;
  /**
   * Reachability does not imply export readiness: permission_denied and no_decks can occur
   * after Anki answers.
   */
  connectFailure: AnkiConnectFailure | null;
}

interface IField {
  key: string;
  value: string;
}

/** Which kana placeholder the profile's fields use for the word's reading, for analytics. */
function readingScriptOf(fields: IField[]): 'hiragana' | 'katakana' | 'source' | null {
  const values = fields.map((field) => field.value ?? '').join(' ');
  if (values.includes('{word-reading-hiragana}')) return 'hiragana';
  if (values.includes('{word-reading-katakana}')) return 'katakana';
  if (values.includes('{word-reading}')) return 'source';
  return null;
}

export interface AnkiProfile {
  id: string;
  name: string;
  deck?: string;
  model?: string;
  fields: IField[];
  key?: string;
  serverAddress: string;
  openBrowserOnExport?: boolean;
  /** Extra Anki tags for this profile's exports, besides `nadeshiko`. */
  tags?: string[];
  /** Sentence audio volume for exports and downloads, in percent; unset is the original file. */
  exportVolume?: 25 | 50 | 75 | 100;
}

/** Anki tags have no spaces: split what the reader typed into tags, dropping repeats. */
export function parseAnkiTags(input: string): string[] {
  return [...new Set(input.split(/\s+/).filter(Boolean))].slice(0, 20).map((tag) => tag.slice(0, 100));
}

interface PermissionResponse {
  result: {
    permission: string;
    requireApiKey: boolean;
    version: number;
  };
  error: string;
}

interface DeckNamesResponse {
  result: string[];
  error: string;
}

interface ModelNamesResponse {
  result: string[];
  error: string;
}

interface ModelFieldNamesResponse {
  result: string[];
  error: string;
}

interface GuiBrowseResponse {
  result: number[];
  error: string;
}

interface FindNotesResponse {
  result: number[];
  error: string;
}

interface NotesInfoResponse {
  result: AnkiNote[];
  error: string;
}

import type { SearchResult } from '~/types/search';
import { escapeHtml, type MinedWord } from '~/utils/ankiWord';
import { deckNotesQuery, mostCommonModel } from '~/utils/ankiMining';
import { defineStore } from 'pinia';
import { tokensToAnkiFurigana } from '~/utils/tokenEnrichment';
import { userStore } from '@/stores/auth';
import { apiErrorStatus, handleApiError } from '~/utils/apiError';
import { attenuatedFilename, episodeUnitName, exportGain, fetchAttenuatedAudio, withChapterTitle } from '~/utils/media';
import { reportError, reportEvent } from '~/utils/reportError';
import { cspViolationLog, installCspViolationLog } from '~/utils/cspViolations';
import { classifyAnkiAddress, isMobileBrowser } from '~/utils/ankiAddress';
import { buildSentencePath } from '~/utils/routes';

/** Sample enough recent notes to tolerate strays without fetching every note's full card HTML. */
const MODEL_SAMPLE_SIZE = 100;

const DEFAULT_ANKI_EXPORTS_COLLECTION = 'Anki Exports';
const DEFAULT_SERVER_ADDRESS = 'http://127.0.0.1:8765';

function isProfileConfigured(profile: AnkiProfile): boolean {
  return Boolean(profile.deck && profile.model && profile.fields.length > 0);
}

function createDefaultProfile(name = 'Default'): AnkiProfile {
  return {
    id: crypto.randomUUID(),
    name,
    deck: undefined,
    model: undefined,
    fields: [],
    key: undefined,
    serverAddress: DEFAULT_SERVER_ADDRESS,
  };
}

export const ankiStore = defineStore('anki', {
  state: (): IAnkiState => ({
    availableDecks: [],
    availableModels: [],
    activeProfileId: import.meta.client ? localStorage.getItem('anki-active-profile') : null,
    connectReachable: null,
    connectFailure: null,
  }),
  getters: {
    profiles(): AnkiProfile[] {
      // Narrow app-owned preferences to the local profile shape: the generated schema makes
      // fields optional.
      return (userStore().preferences?.ankiProfiles ?? []) as AnkiProfile[];
    },
    activeProfile(): AnkiProfile | null {
      const profiles = this.profiles;
      if (profiles.length === 0) return null;
      if (this.activeProfileId) {
        const found = profiles.find((p: AnkiProfile) => p.id === this.activeProfileId);
        if (found) return found;
      }
      return profiles[0] ?? null;
    },
  },
  actions: {
    async saveProfiles(profiles: AnkiProfile[]) {
      const store = userStore();
      const sdk = useNadeshikoSdk();
      await sdk.updateUserPreferences({ ankiProfiles: profiles });
      const wasConfiguredCount = this.profiles.filter(isProfileConfigured).length;
      store.preferences = { ...store.preferences, ankiProfiles: profiles };
      const nowConfiguredCount = profiles.filter(isProfileConfigured).length;
      if (nowConfiguredCount > wasConfiguredCount) {
        const posthog = usePostHog();
        posthog?.capture('anki_profile_configured', { profile_count: profiles.length });
      }
    },

    async createProfile(name: string): Promise<AnkiProfile> {
      const profile = createDefaultProfile(name);
      const updated = [...this.profiles, profile];
      await this.saveProfiles(updated);
      return profile;
    },

    async updateActiveProfile(data: Partial<AnkiProfile>) {
      const active = this.activeProfile;
      if (!active) return;
      const updated = this.profiles.map((p: AnkiProfile) => (p.id === active.id ? { ...p, ...data } : p));
      await this.saveProfiles(updated);
    },

    async deleteProfile(id: string) {
      const updated = this.profiles.filter((p: AnkiProfile) => p.id !== id);
      await this.saveProfiles(updated);
      if (this.activeProfileId === id) {
        const newId = updated.length > 0 && updated[0] ? updated[0].id : null;
        this.activeProfileId = newId;
        if (import.meta.client) {
          if (newId) {
            localStorage.setItem('anki-active-profile', newId);
          } else {
            localStorage.removeItem('anki-active-profile');
          }
        }
      }
    },

    setActiveProfileId(id: string) {
      this.activeProfileId = id;
      if (import.meta.client) {
        localStorage.setItem('anki-active-profile', id);
      }
    },

    /**
     * Background word-card probes use silent to avoid reporting ordinary local setup failures;
     * CSP refusals remain reportable.
     */
    async executeAction(action: string, params = {}, options: { silent?: boolean; signal?: AbortSignal } = {}) {
      if (!import.meta.client) return null;
      const serverAddress = this.activeProfile?.serverAddress ?? DEFAULT_SERVER_ADDRESS;
      // Install before fetch so violations emitted during failure are captured. Installation is
      // idempotent.
      installCspViolationLog();
      const startedAt = Date.now();
      try {
        const response = await fetch(serverAddress, {
          ...(options.signal ? { signal: options.signal } : {}),
          method: 'POST',
          mode: 'cors',
          headers: {
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            action: action,
            params: params,
            version: 6,
          }),
        });

        if (!response.ok) {
          this.connectFailure = 'http_error';
          throw new Error(`Failed to fetch ${action}.`);
        }

        // Recorded on the way through rather than probed for. Anki running is
        // exactly "the last call reached it", and the word card already asks on
        // every open, so the controls get a live answer at no extra request.
        this.connectReachable = true;

        const body = await response.json();

        // AnkiConnect can return HTTP 200 with {result: null, error}; record the failure before
        // handing the body to callers.
        if (body?.error) {
          this.connectFailure = 'connect_error';
        } else {
          this.connectFailure = null;
        }

        return body;
        // Fetch rejection details cannot distinguish local setup failures; classification below
        // uses the evidence available.
      } catch {
        this.connectReachable = false;
        // Yield once: fetch rejection and securitypolicyviolation are separate tasks with no
        // guaranteed dispatch order.
        await new Promise((resolve) => setTimeout(resolve, 0));
        const refusedByPolicy = cspViolationLog.refusedSince(serverAddress, startedAt);
        // Preserve the more specific http_error; otherwise distinguish CSP refusal on evidence
        // and leave opaque fetch failures unreachable.
        if (this.connectFailure !== 'http_error') {
          this.connectFailure = refusedByPolicy ? 'blocked_by_csp' : 'unreachable';
        }
        // Count local setup failures rather than filing application exceptions. CSP refusals
        // are app-actionable and are counted even for silent probes.
        if (!options.silent || this.connectFailure === 'blocked_by_csp') {
          reportEvent('anki_connect_request_failed', {
            'anki.action': action,
            'anki.reason': this.connectFailure ?? 'unreachable',
            // Report only the address category, never the reader's address; see
            // utils/ankiAddress.
            'anki.address_kind': classifyAnkiAddress(serverAddress),
          });
        }
        // AnkiConnect is unreachable (Anki closed, add-on disabled, CORS refused).
        // Returning null explicitly -- every caller must treat this as "no answer"
        // rather than dereferencing `.result` off undefined.
        return null;
      }
    },

    async loadAnkiData() {
      if (!import.meta.client) return;
      try {
        const permission = await this.requestPermission();
        if (permission === null) {
          // `connectFailure` is already whatever `executeAction` decided --
          // `unreachable`, `http_error` or `connect_error`. Left alone rather than
          // overwritten, because it is the more specific answer.
          throw new AnkiUnavailableError(
            'AnkiConnect did not respond. Is Anki running with the AnkiConnect add-on enabled?',
            this.connectFailure ?? 'unreachable',
          );
        }

        // Denied permission is not an empty deck list: Anki is running and the reader must
        // allow this origin.
        if (permission !== 'granted') {
          this.connectFailure = 'permission_denied';
          throw new AnkiUnavailableError(
            `AnkiConnect refused this site (permission: ${permission}).`,
            'permission_denied',
          );
        }

        // Check each lookup before the next call: a successful executeAction clears
        // connectFailure and would erase the cause.
        const decks = await this.getAllDeckNames();
        if (decks === null) throw this.stoppedAnswering();

        const models = await this.getAllModels();
        if (models === null) throw this.stoppedAnswering();

        // Publish decks and models only after both lookups succeed, preserving the existing
        // choices on connection failure.
        this.availableDecks = decks;
        this.availableModels = models;

        // Granted, reachable, and nothing to export into. Rare, but it is a
        // different fix from every other branch (make a deck) and it used to be
        // counted as a success that the reader could not act on.
        if (this.availableDecks.length === 0) {
          this.connectFailure = 'no_decks';
          throw new AnkiUnavailableError('AnkiConnect returned no decks.', 'no_decks');
        }

        this.connectFailure = null;
        const posthog = usePostHog();
        posthog?.capture('anki_connection_tested', {
          success: true,
          deck_count: this.availableDecks.length,
          model_count: this.availableModels.length,
        });
      } catch (error) {
        const posthog = usePostHog();

        posthog?.capture('anki_connection_tested', {
          success: false,
          reason: isAnkiUnavailable(error) ? error.reason : (this.connectFailure ?? 'unreachable'),
        });

        // Preserve AnkiUnavailableError so callers can distinguish setup failures from
        // application faults.
        if (isAnkiUnavailable(error)) throw error;

        const message = error instanceof Error ? error.message : String(error);
        throw new Error(`Failed to load Anki data: ${message}`);
      }
    },

    /** The failure raised when Anki answered the permission probe and then went
     *  quiet. Carries whatever reason `executeAction` established rather than a
     *  guess, which is why callers must raise it before the next request. */
    stoppedAnswering(): AnkiUnavailableError {
      return new AnkiUnavailableError(
        'AnkiConnect stopped answering while loading decks and note types.',
        this.connectFailure ?? 'unreachable',
      );
    },

    async requestPermission(signal?: AbortSignal): Promise<string | null> {
      const response = (await this.executeAction('requestPermission', {}, { signal })) as PermissionResponse | null;
      return response?.result?.permission ?? null;
    },

    /** The reader's decks, or `null` when Anki did not answer -- see
     *  `getAllModelFieldNames` for why the two must not look the same. An empty
     *  list is a real answer here and a meaningful one: it means make a deck. */
    async getAllDeckNames(): Promise<string[] | null> {
      const response = (await this.executeAction('deckNames')) as DeckNamesResponse | null;
      return response?.result ?? null;
    },

    /** Every tag in the reader's collection, or `null` when Anki did not answer. */
    async getAllTags(): Promise<string[] | null> {
      const response = (await this.executeAction('getTags', {}, { silent: true })) as { result?: string[] } | null;
      return response?.result ?? null;
    },

    /** The reader's note types, or `null` when Anki did not answer. */
    async getAllModels(): Promise<string[] | null> {
      const response = (await this.executeAction('modelNames')) as ModelNamesResponse | null;
      return response?.result ?? null;
    },

    /**
     * Return null for an unanswered or refused lookup, not []. An empty list would let AnkiSync
     * overwrite the saved field mapping.
     */
    async getAllModelFieldNames(modelName: string): Promise<string[] | null> {
      const response = (await this.executeAction('modelFieldNames', {
        modelName: modelName,
      })) as ModelFieldNamesResponse | null;

      return response?.result ?? null;
    },

    async getNotesWithCurrentKey(query: string, n: number = 5): Promise<Array<{ noteId: number; value: string }>> {
      if (!import.meta.client) return [];

      try {
        const currentKey = this.activeProfile?.key ?? '';

        const response = (await this.executeAction('findNotes', { query: query })) as FindNotesResponse | null;

        if (!response?.result?.length) {
          return [];
        }

        const notesRes = (await this.executeAction('notesInfo', {
          notes: response.result.slice(0, n),
        })) as NotesInfoResponse | null;

        const notesInfo = (notesRes?.result ?? []).map((note) => {
          if (!note.fields[currentKey]) {
            return { noteId: note.noteId, value: 'None' };
          }
          return { noteId: note.noteId, value: note.fields[currentKey].value };
        });

        return notesInfo;
      } catch (error) {
        reportError('anki:fetch-notes-failed', error);
      }

      return [];
    },

    /**
     * Suggest the most common type among recent notes, not the whole deck: notesInfo includes
     * full card HTML. Failure returns null so the reader can still choose manually.
     */
    async mostCommonModelInDeck(deck: string): Promise<string | null> {
      if (!import.meta.client || !deck) return null;

      try {
        const query = deckNotesQuery(deck);
        if (!query) return null;

        const found = (await this.executeAction('findNotes', { query })) as FindNotesResponse | null;

        const ids = found?.result ?? [];
        if (ids.length === 0) return null;

        // `findNotes` returns ids in creation order, so the tail is the newest.
        const sample = ids.slice(-MODEL_SAMPLE_SIZE);
        const notesRes = (await this.executeAction('notesInfo', { notes: sample })) as NotesInfoResponse | null;

        return mostCommonModel(notesRes?.result ?? []);
      } catch (error) {
        reportError('anki:deck-model-probe-failed', error, { 'anki.deck': deck });
        return null;
      }
    },

    async getOrCreateAnkiExportsCollectionId(): Promise<string | null> {
      if (!import.meta.client) return null;

      try {
        const sdk = useNadeshikoSdk();
        const listData = await sdk.listCollections({ take: 100 });
        const existing = listData.collections.find((collection) => collection.type === 'ANKI_EXPORT');
        if (existing) return existing.publicId;

        const created = await sdk.createCollection({
          name: DEFAULT_ANKI_EXPORTS_COLLECTION,
          visibility: 'PRIVATE',
        });

        return created.publicId;
      } catch (error) {
        // Persisted login state may outlive its session. Only a 401 resets auth; network
        // failures, 5xx, and rate limits must not.
        const status = apiErrorStatus(error);
        if (status === 401) {
          userStore().resetAuthState();
          return null;
        }

        // Best-effort bookkeeping alongside the export the user actually asked for.
        // The caller aborts the sync quietly; the Anki card itself still lands.
        handleApiError('anki:exports-collection-resolve-failed', error, { toastKey: false });
        return null;
      }
    },

    async addSegmentToAnkiExportsCollection(sentence: SearchResult): Promise<void> {
      if (!import.meta.client) return;
      if (!userStore().isLoggedIn) return;

      try {
        const collectionPublicId = await this.getOrCreateAnkiExportsCollectionId();
        if (!collectionPublicId) return;

        const sdk = useNadeshikoSdk();
        await sdk.addSegmentToCollection({
          collectionPublicId,
          segmentPublicId: sentence.segment.publicId,
        });
      } catch (error: unknown) {
        // 409 means the segment is already in the collection -- the desired end state.
        const err = error as { statusCode?: number };
        if (err.statusCode !== 409) {
          handleApiError('anki:exports-collection-sync-failed', error, {
            toastKey: false,
            context: { 'segment.publicId': sentence.segment.publicId },
          });
        }
      }
    },

    /**
     * Sentence exports remain positional and do not require a key field: the picker supplies an
     * id, and last-card lookup uses deck, note type, and recency.
     */
    async addSentenceToAnki(sentence: SearchResult, id?: number, method?: string): Promise<boolean> {
      return this.addResultToAnki(sentence, { noteId: id, method });
    },

    /**
     * method identifies the export surface for telemetry; absent values keep the note-id-based
     * fallback. word is supplied only by word cards. create requires a negative collection
     * probe, not merely an absent note id, to avoid duplicate notes.
     */
    async addResultToAnki(
      sentence: SearchResult,
      options: {
        noteId?: number;
        method?: string;
        word?: MinedWord;
        create?: boolean;
        wordFields?: boolean;
        /** Batch sends report their own progress: no "adding" and "added" toasts per card. Errors still show. */
        quiet?: boolean;
      } = {},
    ): Promise<boolean> {
      const { noteId: id, method, word: minedWord } = options;
      /**
       * wordFields=false adds sentence context without replacing the reader's glossary.
       * Sentence highlighting is not gated by it.
       */
      const withWordFields = options.wordFields !== false;
      const creating = !id && options.create === true;
      if (!import.meta.client) return false;
      const { $i18n } = useNuxtApp();
      const locale = $i18n.locale.value;
      const user = userStore();
      const mediaLang =
        user.isLoggedIn && user.preferences?.mediaNameLanguage
          ? user.preferences.mediaNameLanguage
          : locale === 'ja'
            ? 'JAPANESE'
            : 'ENGLISH';
      // Falls through all three names in every branch, matching `useMediaName`:
      // media without a title in the preferred language would otherwise put an
      // empty name on the Anki card and store an empty one on the activity.
      const mediaName = (media: { nameEn: string; nameJa: string; nameRomaji: string }) => {
        if (mediaLang === 'JAPANESE') return firstNonBlank(media.nameJa, media.nameEn, media.nameRomaji) ?? '';
        if (mediaLang === 'ROMAJI') return firstNonBlank(media.nameRomaji, media.nameEn, media.nameJa) ?? '';
        return firstNonBlank(media.nameEn, media.nameRomaji, media.nameJa) ?? '';
      };

      // Resolved before the first `await`, and shared with every failure branch
      // below so they all carry the same dimensions as the success event.
      const posthog = usePostHog();
      const exportMethod = method ?? (id ? 'search_by_id' : 'last_card');

      // Count ordinary early-return failures too, so attempted exports are not missing from the
      // failure rate.
      const trackExportFailed = (reason: string, extra: Record<string, unknown> = {}) => {
        posthog?.capture('anki_export_failed', {
          reason,
          media_name: mediaName(sentence.media),
          media_id: sentence.media.publicId,
          export_method: exportMethod,
          ...extra,
        });
      };

      // A phone or tablet cannot reach AnkiConnect on the reader's computer: say that instead of "Anki did not
      // answer", which sends them looking for a problem with Anki.
      const unavailableMessage = (reason: string) =>
        (reason === 'unreachable' || reason === 'connect_error') && isMobileBrowser(navigator.userAgent)
          ? $i18n.t('anki.mobileUnreachable')
          : $i18n.t(`accountSettings.anki.connectFailure.${reason}.title`);

      const profile = this.activeProfile;
      if (!profile) {
        trackExportFailed('no_profile');
        useToastError($i18n.t('anki.toast.noSettings'));
        return false;
      }

      try {
        if (!options.quiet) useToastInfo($i18n.t('anki.toast.miningCard'));

        let cardID = id;

        if (!id && !creating) {
          const queryParts = [];
          let queryString = '';
          queryParts.push(`"deck:${profile.deck}"`);
          queryParts.push(`"note:${profile.model}"`);
          queryParts.push('added:2 is:new');
          queryString = queryParts.join(' ');

          const response = (await this.executeAction('findNotes', { query: queryString })) as FindNotesResponse | null;

          // No answer is not an empty search: null or result:null means Anki is unavailable,
          // while result:[] means no matching card.
          if (!response?.result) {
            const reason = this.connectFailure ?? 'unreachable';
            trackExportFailed('anki_unavailable', { 'anki.reason': reason });
            useToastError(unavailableMessage(reason));
            return false;
          }

          const noteIDs = response.result;

          const latestCard = noteIDs.reduce((a: number, b: number) => Math.max(a, b), -1);

          if (!latestCard || latestCard === -1) {
            const globalQuery = `"note:${profile.model}" added:2 is:new`;
            const globalResponse = (await this.executeAction('findNotes', {
              query: globalQuery,
            })) as FindNotesResponse | null;
            if (!globalResponse?.result) {
              const reason = this.connectFailure ?? 'unreachable';
              trackExportFailed('anki_unavailable', { 'anki.reason': reason });
              useToastError(unavailableMessage(reason));
              return false;
            }
            if (globalResponse.result.length > 0) {
              trackExportFailed('card_in_other_deck');
              useToastError($i18n.t('anki.toast.cardFoundInOtherDeck', { deck: profile.deck }));
            } else {
              const deckQuery = `"deck:${profile.deck}" added:2 is:new`;
              const deckResponse = (await this.executeAction('findNotes', {
                query: deckQuery,
              })) as FindNotesResponse | null;
              if (!deckResponse?.result) {
                const reason = this.connectFailure ?? 'unreachable';
                trackExportFailed('anki_unavailable', { 'anki.reason': reason });
                useToastError(unavailableMessage(reason));
                return false;
              }
              if (deckResponse.result.length > 0) {
                trackExportFailed('card_wrong_model');
                useToastError($i18n.t('anki.toast.cardFoundWithOtherModel', { model: profile.model }));
              } else {
                trackExportFailed('no_card_found');
                useToastError($i18n.t('anki.toast.noCardToExport'));
              }
            }
            return false;
          }

          cardID = latestCard;
        }

        // Skipped when creating: there is no note to read yet, and the only thing
        // this answer is used for is the id to write back to.
        let infoCard: AnkiNote[] = [];
        if (!creating) {
          const infoResponse = (await this.executeAction('notesInfo', { notes: [cardID] })) as NotesInfoResponse | null;
          if (!infoResponse?.result) {
            throw new Error('AnkiConnect did not respond. Is Anki running with the AnkiConnect add-on enabled?');
          }
          infoCard = infoResponse.result;
        }

        const needsImage = profile.fields.some((f) => f.value?.includes('{image}'));
        const needsAudio = profile.fields.some((f) => f.value?.includes('{sentence-audio}'));
        // Both halves have to be true: the reader mapped a field to it, AND this
        // word has a recording. Coverage is per clip, so asking for one that was
        // never generated would spend a round trip to be told nothing.
        const needsWordAudio =
          withWordFields && profile.fields.some((f) => f.value?.includes('{word-audio}')) && !!minedWord?.audioUrl;

        // A lowered volume is converted before anything is written, so a failed conversion stops the export
        // instead of sending the louder original or a card without its audio.
        const gain = exportGain(profile.exportVolume);
        let loweredAudio: Blob | null = null;
        if (needsAudio && gain < 1) {
          try {
            loweredAudio = await fetchAttenuatedAudio(
              sentence.blobAudioUrl && sentence.blobAudio ? sentence.blobAudio : sentence.segment.urls.audioUrl,
              gain,
            );
          } catch (error) {
            reportError('anki:lower-audio-failed', error, { 'segment.publicId': sentence.segment.publicId });
            trackExportFailed('audio_volume_failed');
            useToastError($i18n.t('anki.toast.cardAddError', { error: 'could not lower the audio volume' }));
            return false;
          }
        }

        type StoreMediaResult = { result?: string | null } | null;
        const mediaResults: {
          image: StoreMediaResult;
          audio: StoreMediaResult;
          wordAudio: StoreMediaResult;
        } = {
          image: null,
          audio: null,
          wordAudio: null,
        };

        const mediaRequests: Promise<void>[] = [];

        // A failed still or clip must not abort the rest of the note: the
        // sentence text can still land, and a missing file is the same
        // situation as a field the reader never mapped.
        const ignoreMediaFailure = (error: unknown, kind: string) => {
          reportError(`anki:store-${kind}-failed`, error, { 'segment.publicId': sentence.segment.publicId });
        };

        if (needsImage) {
          const req = this.executeAction('storeMediaFile', {
            filename: `${sentence.segment.publicId}.webp`,
            url: sentence.segment.urls.imageUrl,
          }).then((r) => {
            mediaResults.image = r as StoreMediaResult;
          });
          mediaRequests.push(req.catch((error: unknown) => ignoreMediaFailure(error, 'image')));
        }

        if (needsAudio) {
          let req;
          if (loweredAudio) {
            const blob64 = await blobToBase64(loweredAudio);
            const expanded = sentence.blobAudioUrl && sentence.blobAudio ? '.expanded' : '';
            req = this.executeAction('storeMediaFile', {
              filename: attenuatedFilename(`${sentence.segment.publicId}${expanded}.mp3`, gain),
              data: blob64.substring(blob64.indexOf(',') + 1),
            });
          } else if (sentence.blobAudioUrl && sentence.blobAudio) {
            const blob64 = await blobToBase64(sentence.blobAudio);
            const raw = blob64.substring(blob64.indexOf(',') + 1);
            req = this.executeAction('storeMediaFile', {
              filename: `${sentence.segment.publicId}.wav`,
              data: raw,
            });
          } else {
            req = this.executeAction('storeMediaFile', {
              filename: `${sentence.segment.publicId}.mp3`,
              url: sentence.segment.urls.audioUrl,
            });
          }
          mediaRequests.push(
            req
              .then((r) => {
                mediaResults.audio = r as StoreMediaResult;
              })
              .catch((error: unknown) => ignoreMediaFailure(error, 'audio')),
          );
        }

        if (needsWordAudio && minedWord?.audioUrl && minedWord.audioFilename) {
          // By URL, like the still: the clip is at a public URL and
          // AnkiConnect fetches it itself, so nothing has to come through the
          // page and there is no CORS to satisfy.
          mediaRequests.push(
            this.executeAction('storeMediaFile', {
              filename: minedWord.audioFilename,
              url: minedWord.audioUrl,
            })
              .then((r) => {
                mediaResults.wordAudio = r as StoreMediaResult;
              })
              .catch((error: unknown) => ignoreMediaFailure(error, 'word-audio')),
          );
        }

        await Promise.all(mediaRequests);

        if (profile.openBrowserOnExport !== false) {
          await this.guiBrowse('nid:1 nid:2');
        }

        // Keep word after the longer word-* alternatives to avoid prefix ambiguity if the
        // placeholder pattern changes.
        const allowedFields = [
          'sentence-jp',
          'content_jp_highlight',
          'sentence-es',
          'sentence-en',
          'sentence-audio',
          'sentence-info',
          'word-furigana',
          'word-reading-hiragana',
          'word-reading-katakana',
          'word-reading',
          'word-audio',
          'word-pitch-num',
          'word-pitch',
          'word-info',
          'word-frequency',
          'word-jlpt',
          'word-pitch-categories',
          'word-surface',
          'word-dictionary',
          'sentence-furigana',
          'definition',
          'definition-first',
          'image',
          'empty',
          'word',
        ];
        const fieldsNew: Record<string, string> = {};

        /**
         * Sentence furigana and highlighting are line context, not word fields, so they remain
         * eligible for context-only exports.
         */
        const WORD_PLACEHOLDER =
          /^\{(?:definition|definition:[^}]+|definition-first|word|word-reading|word-reading-hiragana|word-reading-katakana|word-furigana|word-audio|word-pitch|word-pitch-num|word-pitch-categories|word-frequency|word-jlpt|word-info|word-surface|word-dictionary)\}$/;

        /**
         * undefined supplies no replacement; an empty string deliberately clears. Missing word
         * content or media uploads must not erase existing fields. Only named definitions and
         * {empty} explicitly clear.
         */
        const resolvePlaceholder = (token: string): string | undefined => {
          /**
           * Match dynamic dictionary slugs before fixed placeholders. A missing or deselected
           * named dictionary clears its definition to avoid retaining another word's text;
           * context-only exports leave it untouched.
           */
          const named = /^\{definition:([^}]+)\}$/.exec(token);
          if (named) {
            if (!withWordFields) return undefined;
            return minedWord?.definitionsByDictionary?.[named[1] as string] ?? '';
          }

          const key = token.slice(1, -1);
          /** A word-level value: absent unless the word card supplied one, and
           *  never written by the paths that have no word. */
          const word = (value: string | undefined) => (withWordFields ? value || undefined : undefined);
          /** MinedWord's plain-text fields, which reach an HTML field unescaped otherwise. */
          const plain = (value: string | undefined) => (value === undefined ? undefined : escapeHtml(value));

          switch (key) {
            case 'empty':
              return '';
            // Anki renders fields as HTML, so plain corpus text and titles are escaped here; fields that
            // already carry markup (definitions, pitch, info, highlight) were escaped where they were built.
            case 'sentence-jp':
              return `<div>${escapeHtml(sentence.segment.textJa.content)}</div>`;
            /*
             * Sentence furigana comes from the line's tokens and is not gated by wordFields,
             * including on context-only exports.
             */
            case 'sentence-furigana':
              // Escape after: token offsets index the raw text, and the notation adds only brackets and spaces.
              return escapeHtml(
                tokensToAnkiFurigana(sentence.segment.textJa.content, sentence.segment.textJa.tokens ?? []),
              );
            case 'sentence-es': {
              const text = sentence.segment.textEs.content;
              return text ? `<div>${escapeHtml(text)}</div>` : undefined;
            }
            case 'sentence-en': {
              const text = sentence.segment.textEn.content;
              return text ? `<div>${escapeHtml(text)}</div>` : undefined;
            }
            case 'image':
              return mediaResults.image?.result ? `<img src="${escapeHtml(mediaResults.image.result)}">` : undefined;
            case 'sentence-audio':
              return mediaResults.audio?.result ? `[sound:${mediaResults.audio.result}]` : undefined;
            case 'word-audio':
              return mediaResults.wordAudio?.result ? `[sound:${mediaResults.wordAudio.result}]` : undefined;
            case 'sentence-info': {
              const isMovie = sentence.media.airingFormat === 'MOVIE';
              const unit = episodeUnitName(sentence.media);
              const episodePart = isMovie
                ? 'Movie'
                : withChapterTitle(
                    `${unit} ${sentence.segment.episode}`,
                    sentence.media,
                    sentence.segment.episodeTitle,
                  );
              const sentenceUrl = `${window.location.origin}${buildSentencePath(sentence.segment.publicId)}`;
              return (
                `<hr><small>${escapeHtml(mediaName(sentence.media))}・${escapeHtml(episodePart)}, Timestamp: ${formatMs(sentence.segment.startTimeMs)}` +
                `<br><a href="${escapeHtml(sentenceUrl)}">View on Nadeshiko</a></small>`
              );
            }
            case 'word':
              return word(plain(minedWord?.word));
            case 'word-reading':
              return word(plain(minedWord?.reading));
            case 'word-reading-hiragana':
              return word(plain(minedWord?.readingHiragana));
            case 'word-reading-katakana':
              return word(plain(minedWord?.readingKatakana));
            case 'word-surface':
              return word(plain(minedWord?.surface));
            case 'word-dictionary':
              return word(plain(minedWord?.dictionaryForm));
            case 'word-furigana':
              return word(plain(minedWord?.furigana));
            case 'definition':
              return word(minedWord?.definition);
            /**
             * Use the first definition from the selected dictionaries. Absent content leaves
             * the field untouched, unlike a missing named-dictionary definition.
             */
            case 'definition-first':
              return word(minedWord?.definitionFirst);
            case 'word-pitch':
              return word(minedWord?.pitch);
            case 'word-pitch-num':
              return word(plain(minedWord?.pitchPositions));
            case 'word-frequency':
              return word(plain(minedWord?.frequency));
            case 'word-jlpt':
              return word(plain(minedWord?.jlpt));
            case 'word-pitch-categories':
              return word(plain(minedWord?.pitchCategories));
            case 'word-info':
              return word(minedWord?.info);
            /**
             * Keep highlighting separate from sentence-jp so existing plain sentence mappings
             * retain their format.
             */
            case 'content_jp_highlight':
              return minedWord?.sentenceHighlight || undefined;
            default:
              return undefined;
          }
        };

        /**
         * Replace every placeholder. Dynamic definitions lead the alternation, and word follows
         * its longer word-* variants.
         */
        const PLACEHOLDER = new RegExp(`\\{(?:definition:[^}]+|${allowedFields.join('|')})\\}`, 'g');

        /** Whether this export has word content to write at all: the word card
         *  supplied some, and the reader did not ask for the sentence alone. */
        const wordFieldsUsable = withWordFields && !!minedWord;

        profile.fields.forEach((field) => {
          if (!field.value) return;

          /**
           * Write only if at least one placeholder resolves; unresolved parts become empty. A
           * wholly unresolved field stays untouched.
           */
          let resolvedAny = false;
          /**
           * Without usable word content, any word placeholder blocks the entire field,
           * including composites. Otherwise sentence-only exports could blank a Yomitan
           * glossary.
           */
          let blockedWordField = false;

          const next = field.value.replace(PLACEHOLDER, (token) => {
            if (!wordFieldsUsable && WORD_PLACEHOLDER.test(token)) {
              blockedWordField = true;
              return '';
            }
            const value = resolvePlaceholder(token);
            if (value === undefined) return '';
            resolvedAny = true;
            return value;
          });

          if (resolvedAny && !blockedWordField) fieldsNew[field.key] = next;
        });

        let writtenNoteId: number;

        if (creating) {
          /**
           * Create only after a negative probe; callers unable to check the collection keep the
           * last-card fallback rather than guessing.
           */
          const added = (await this.executeAction('addNote', {
            note: {
              deckName: profile.deck,
              modelName: profile.model,
              fields: fieldsNew,
              // Findable as a group later, and the thing that tells a reader
              // months from now where a card came from.
              tags: [...new Set(['nadeshiko', ...(profile.tags ?? [])])],
              // Keep Anki's duplicate check as a backstop: it scopes by note type rather than
              // the probe's deck. Refusing is safer than duplicating.
              options: { allowDuplicate: false },
            },
          })) as { result?: number | null; error?: string | null } | null;

          if (!added?.result) {
            trackExportFailed('create_failed', { error_message: added?.error ?? 'addNote returned no id' });
            useToastError($i18n.t('anki.toast.cardAddError', { error: added?.error ?? 'could not create the note' }));
            return false;
          }
          writtenNoteId = added.result;
        } else {
          const noteInfo = infoCard[0];
          if (!noteInfo) {
            trackExportFailed('no_note_info');
            useToastError($i18n.t('anki.toast.cardAddError', { error: 'No note info found' }));
            return false;
          }

          await this.executeAction('updateNoteFields', {
            note: {
              fields: fieldsNew,
              id: noteInfo.noteId,
            },
          });
          // The reader's own tags go on the card they filled in too; `nadeshiko` stays a mark of cards we created.
          if (profile.tags?.length) {
            await this.executeAction('addTags', { notes: [noteInfo.noteId], tags: profile.tags.join(' ') });
          }
          writtenNoteId = noteInfo.noteId;
        }

        if (profile.openBrowserOnExport !== false) {
          await this.guiBrowse(`nid:${writtenNoteId}`);
        }
        await this.addSegmentToAnkiExportsCollection(sentence);

        if (user.isLoggedIn) {
          const sdk = useNadeshikoSdk();
          // Activity tracking is fire-and-forget telemetry: never let it interrupt
          // or warn about an export that already succeeded.
          void trackActivity(sdk, {
            activityType: 'ANKI_EXPORT',
            segmentPublicId: sentence.segment.publicId,
            mediaPublicId: sentence.media.publicId,
            mediaName: mediaName(sentence.media),
            japaneseText: sentence.segment.textJa.content,
          });
        }

        posthog?.capture('anki_export_completed', {
          media_name: mediaName(sentence.media),
          media_id: sentence.media.publicId,
          media_category: sentence.media.category ?? null,
          export_method: exportMethod,
          // Measure dictionary-pick usage separately from context-only exports.
          picked_dictionaries: withWordFields ? (minedWord?.pickedDictionaries ?? 0) : 0,
          // Which word-card button made it (#541): the dictionary form or the
          // sentence's own form. Null when no word fields were written.
          word_form: withWordFields ? (minedWord?.form ?? null) : null,
          has_pitch_audio: Boolean(mediaResults.wordAudio?.result),
          // Profile options from 3.1.0, read at export time so adoption shows where it matters.
          custom_tag_count: profile.tags?.length ?? 0,
          export_volume: profile.exportVolume ?? 100,
          reading_script: readingScriptOf(profile.fields),
        });

        if (!options.quiet) useToastSuccess($i18n.t('anki.toast.cardAdded'));
        // After the toast, not instead of it. A throw here must not report the export as failed.
        try {
          useFeatureNudges().afterAnkiExport();
        } catch {
          // Discovery is optional.
        }
        return true;
      } catch (error) {
        reportError('anki:export-failed', error, { 'segment.publicId': sentence.segment.publicId });
        trackExportFailed('error', {
          error_message: error instanceof Error ? error.message : String(error),
        });
        useToastError($i18n.t('anki.toast.cardAddError', { error: error }));
        return false;
      }
    },

    async guiBrowse(query: string): Promise<number[]> {
      const response = (await this.executeAction('guiBrowse', { query: query })) as GuiBrowseResponse | null;
      return response?.result ?? [];
    },

    /** Reads a file from the reader's Anki media folder as a data URL, so a note's current image or audio can be previewed. */
    async retrieveMediaDataUrl(filename: string, signal?: AbortSignal): Promise<string | null> {
      const resp = (await this.executeAction('retrieveMediaFile', { filename }, { silent: true, signal })) as {
        result?: string | false | null;
      } | null;
      const base64 = resp?.result;
      if (!base64) return null;
      return `data:${ankiMediaMimeType(filename)};base64,${base64}`;
    },

    /** Reads a single note's fields, tags, and suspended cards from AnkiConnect. */
    async getNoteSnapshot(
      noteId: number,
      signal?: AbortSignal,
      includePreview = false,
    ): Promise<AnkiNoteSnapshot | null> {
      const notesResp = (await this.executeAction(
        'notesInfo',
        { notes: [noteId] },
        { signal },
      )) as NotesInfoResponse | null;
      const note = notesResp?.result?.[0];
      if (!note?.noteId) return null;

      const fields: Record<string, string> = {};
      for (const [key, entry] of Object.entries(note.fields ?? {})) {
        fields[key] = entry?.value ?? '';
      }

      // Only the open preview should retain the (often very large) rendered HTML.
      let renderedCards: AnkiRenderedCard[] | undefined;
      let suspendedCardIds: number[] = [];
      if (Array.isArray(note.cards) && note.cards.length > 0) {
        try {
          const cardsResp = (await this.executeAction('cardsInfo', { cards: note.cards }, { signal })) as {
            result?: Array<{ cardId: number; queue: number; note?: number } & Partial<AnkiRenderedCard>>;
          } | null;
          if (includePreview) {
            renderedCards = [];
            const ids = new Set(note.cards);
            for (const card of cardsResp?.result ?? []) {
              const { cardId, ord, question, answer, css } = card;
              if (!ids.has(cardId) || (card.note != null && card.note !== noteId)) continue;
              if (typeof ord !== 'number' || !Number.isSafeInteger(ord) || ord < 0) continue;
              if (typeof question !== 'string' || typeof answer !== 'string') continue;
              renderedCards.push({ cardId, ord, question, answer, css });
            }
            renderedCards.sort((a, b) => a.ord - b.ord);
          }
          suspendedCardIds = (cardsResp?.result ?? []).filter((c) => c.queue === -1).map((c) => c.cardId);
        } catch {
          suspendedCardIds = [];
        }
      }

      return {
        ...(renderedCards?.length ? { renderedCards } : {}),
        noteId: note.noteId,
        modelName: note.modelName,
        fields,
        tags: Array.isArray(note.tags) ? [...note.tags] : [],
        cards: Array.isArray(note.cards) ? [...note.cards] : [],
        suspendedCardIds,
      };
    },

    /** Fallback locator for readers whose leech word was imported before `note_ids` were stored. */
    async findNoteForLeech(
      headword: string,
      options?: { preferredField?: string | null; decksQuery?: string | null },
    ): Promise<number | null> {
      const term = headword.trim();
      if (!term) return null;
      const escaped = term.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
      const scope = options?.decksQuery?.trim() ? `(${options.decksQuery.trim()}) ` : '';
      const field = options?.preferredField?.trim() || this.activeProfile?.key?.trim() || '';

      const queries: string[] = [];
      if (field) {
        queries.push(`${scope}"${field}:${escaped}" tag:leech`);
        queries.push(`${scope}"${field}:${escaped}"`);
      }
      queries.push(`${scope}"${escaped}" tag:leech`);
      queries.push(`${scope}"${escaped}"`);

      for (const query of queries) {
        try {
          const resp = (await this.executeAction('findNotes', { query })) as FindNotesResponse | null;
          const first = resp?.result?.[0];
          if (typeof first === 'number' && first > 0) return first;
        } catch {
          // Try next fallback query.
        }
      }
      return null;
    },

    /**
     * Replaces only the selected sentence/media fields of an existing Anki note with a fresh clip,
     * returning a complete before-snapshot for 1-click Undo. Never alters SRS scheduling.
     */
    async updateLeechNote(options: {
      noteId: number;
      wordId: number;
      headword: string;
      mediaTitle: string;
      sentence: SearchResult;
      allowedFieldKeys?: readonly string[];
      removeLeechTag?: boolean;
      unsuspendCards?: boolean;
      /** Replace the word's audio too: the field mapped to `{word-audio}` gets this recording. */
      wordAudio?: { fieldKey: string; url: string; filename: string };
    }): Promise<LeechUndoRecord | null> {
      const profile = this.activeProfile;
      if (!profile) return null;

      const snapshot = await this.getNoteSnapshot(options.noteId);
      if (!snapshot) return null;

      const sentenceFields = getSentenceMappedFields(profile);
      const allowedSet = options.allowedFieldKeys ? new Set(options.allowedFieldKeys) : null;
      // Only update fields that exist on this note's model and are selected by the reader.
      const targetFields = sentenceFields.filter(
        (f) => f.key in snapshot.fields && (!allowedSet || allowedSet.has(f.key)),
      );
      const wordAudio = options.wordAudio && options.wordAudio.fieldKey in snapshot.fields ? options.wordAudio : null;
      if (targetFields.length === 0 && !wordAudio) return null;

      const needsImage = targetFields.some((f) => f.value.includes('{image}'));
      const needsAudio = targetFields.some((f) => f.value.includes('{sentence-audio}'));
      const gain = exportGain(profile.exportVolume);
      // An expanded sentence (picked with "expand left/right") carries its built audio; saving the
      // single clip would put audio on the card that no longer matches its text.
      const expandedAudio =
        options.sentence.blobAudioUrl && options.sentence.blobAudio ? options.sentence.blobAudio : null;

      const loweredAudio =
        needsAudio && gain < 1
          ? await fetchAttenuatedAudio(expandedAudio ?? options.sentence.segment.urls.audioUrl, gain).catch(
              (error: unknown) => {
                reportError('anki:lower-audio-failed', error, {
                  'segment.publicId': options.sentence.segment.publicId,
                });
                return null;
              },
            )
          : null;

      type StoreMediaResult = { result?: string | null } | null;
      const mediaResults: { image: StoreMediaResult; audio: StoreMediaResult } = {
        image: null,
        audio: null,
      };
      const mediaRequests: Promise<void>[] = [];
      let storedWordAudio: string | null = null;
      if (wordAudio) {
        // By URL, like an export: AnkiConnect fetches the public recording itself.
        mediaRequests.push(
          this.executeAction('storeMediaFile', { filename: wordAudio.filename, url: wordAudio.url })
            .then((r) => {
              storedWordAudio = (r as StoreMediaResult)?.result ?? null;
            })
            .catch((error: unknown) => {
              reportError('anki:store-word-audio-failed', error, { headword: options.headword });
            }),
        );
      }

      if (needsImage && options.sentence.segment.urls.imageUrl) {
        mediaRequests.push(
          this.executeAction('storeMediaFile', {
            filename: `${options.sentence.segment.publicId}.webp`,
            url: options.sentence.segment.urls.imageUrl,
          })
            .then((r) => {
              mediaResults.image = r as StoreMediaResult;
            })
            .catch((error: unknown) => {
              reportError('anki:store-image-failed', error, {
                'segment.publicId': options.sentence.segment.publicId,
              });
            }),
        );
      }

      if (needsAudio && options.sentence.segment.urls.audioUrl) {
        let req: Promise<unknown>;
        if (loweredAudio) {
          const blob64 = await blobToBase64(loweredAudio);
          req = this.executeAction('storeMediaFile', {
            filename: attenuatedFilename(
              `${options.sentence.segment.publicId}${expandedAudio ? '.expanded' : ''}.mp3`,
              gain,
            ),
            data: blob64.substring(blob64.indexOf(',') + 1),
          });
        } else if (expandedAudio) {
          const blob64 = await blobToBase64(expandedAudio);
          req = this.executeAction('storeMediaFile', {
            filename: `${options.sentence.segment.publicId}.wav`,
            data: blob64.substring(blob64.indexOf(',') + 1),
          });
        } else {
          req = this.executeAction('storeMediaFile', {
            filename: `${options.sentence.segment.publicId}.mp3`,
            url: options.sentence.segment.urls.audioUrl,
          });
        }
        mediaRequests.push(
          req
            .then((r) => {
              mediaResults.audio = r as StoreMediaResult;
            })
            .catch((error: unknown) => {
              reportError('anki:store-audio-failed', error, {
                'segment.publicId': options.sentence.segment.publicId,
              });
            }),
        );
      }

      await Promise.all(mediaRequests);

      const { fieldsNew, previousFields } = rescueFields(
        snapshot.fields,
        targetFields,
        options.sentence,
        mediaResults,
        options.mediaTitle,
      );
      if (wordAudio && storedWordAudio) {
        fieldsNew[wordAudio.fieldKey] = `[sound:${storedWordAudio}]`;
        previousFields[wordAudio.fieldKey] = snapshot.fields[wordAudio.fieldKey] ?? '';
      }
      if (Object.keys(fieldsNew).length === 0) return null;
      const expectedDigest = globalThis.crypto?.subtle ? await fieldDigest(fieldsNew) : undefined;

      const write = await this.executeAction('updateNoteFields', {
        note: { id: options.noteId, fields: fieldsNew },
      });

      if (!write || write.error) return null;

      let removedLeechTag = false;
      if (options.removeLeechTag && snapshot.tags.some((tag) => tag.toLowerCase() === 'leech')) {
        const removed = await this.executeAction('removeTags', { notes: [options.noteId], tags: 'leech' });
        removedLeechTag = !!removed && !removed.error;
      }

      let unsuspendedCardIds: number[] = [];
      if (options.unsuspendCards && snapshot.suspendedCardIds.length > 0) {
        const restored = await this.executeAction('unsuspend', { cards: snapshot.suspendedCardIds });
        if (restored?.result && !restored.error) unsuspendedCardIds = [...snapshot.suspendedCardIds];
      }

      return {
        noteId: options.noteId,
        wordId: options.wordId,
        headword: options.headword,
        previousFields,
        expectedDigest,
        removedLeechTag,
        unsuspendedCardIds,
        segmentPublicId: options.sentence.segment.publicId,
        updatedAt: Date.now(),
      };
    },

    /** Refuse to overwrite intervening edits or a different note on another device. */
    async revertLeechNote(record: LeechUndoRecord): Promise<boolean> {
      if (record.scope || record.expectedDigest) {
        const profile = this.activeProfile;
        const current = await this.getNoteSnapshot(record.noteId);
        const keys = Object.keys(record.previousFields);
        if (
          !profile ||
          profile !== this.activeProfile ||
          current?.noteId !== record.noteId ||
          !keys.length ||
          !keys.every((key) => Object.hasOwn(current.fields, key)) ||
          !record.unsuspendedCardIds.every((id) => current.cards.includes(id))
        )
          return false;
        if (record.expectedDigest) {
          if ((await fieldDigest(current.fields, keys)) !== record.expectedDigest) return false;
        } else if (!profile.key || !current.fields[profile.key]?.includes(record.headword)) return false;
      }
      const write = await this.executeAction('updateNoteFields', {
        note: { id: record.noteId, fields: record.previousFields },
      });
      if (!write || write.error) return false;
      if (record.removedLeechTag) {
        const tagged = await this.executeAction('addTags', { notes: [record.noteId], tags: 'leech' });
        if (!tagged || tagged.error) return false;
      }
      if (record.unsuspendedCardIds.length > 0) {
        const suspended = await this.executeAction('suspend', { cards: record.unsuspendedCardIds });
        if (!suspended?.result || suspended.error) return false;
      }
      return true;
    },

    /**
     * Put back the fields a note had before its first rescue. Leaves tags and suspension alone, and
     * reports how many media files the original uses that Anki no longer has.
     */
    async restoreOriginalNote(noteId: number, fields: Record<string, string>): Promise<{ missing: number } | null> {
      const profile = this.activeProfile;
      const current = await this.getNoteSnapshot(noteId);
      const keys = Object.keys(fields);
      if (!profile || profile !== this.activeProfile || current?.noteId !== noteId || !keys.length) return null;
      if (!keys.every((key) => Object.hasOwn(current.fields, key))) return null;
      const write = await this.executeAction('updateNoteFields', { note: { id: noteId, fields } });
      if (!write || write.error) return null;
      const files = new Set<string>();
      for (const value of Object.values(fields)) {
        for (const match of value.matchAll(/\[sound:([^\]]+)\]/g)) files.add(match[1]!);
        for (const match of value.matchAll(/<img[^>]*\ssrc=["']?([^"'\s>]+)/gi)) files.add(match[1]!);
      }
      let missing = 0;
      for (const file of files) {
        // getMediaFilesNames misses files Anki has not indexed yet; retrieveMediaFile answers false only when it is gone.
        const found = await this.executeAction('retrieveMediaFile', { filename: file }, { silent: true }).catch(
          () => null,
        );
        if (found && !found.error && found.result === false) missing++;
      }
      return { missing };
    },

    async migrateFromLocalStorage() {
      if (!import.meta.client) return;
      if (!userStore().isLoggedIn) return;
      if (localStorage.getItem('anki-migrated')) return;

      if (this.profiles.length > 0) {
        localStorage.setItem('anki-migrated', 'true');
        localStorage.removeItem('settings');
        return;
      }

      try {
        const raw = localStorage.getItem('settings');
        if (!raw) {
          localStorage.setItem('anki-migrated', 'true');
          return;
        }

        const parsed = JSON.parse(raw);
        const oldPrefs = parsed?.ankiPreferences;
        if (!oldPrefs) {
          localStorage.setItem('anki-migrated', 'true');
          return;
        }

        const profile: AnkiProfile = {
          id: crypto.randomUUID(),
          name: 'Default',
          deck: oldPrefs.settings?.current?.deck ?? undefined,
          model: oldPrefs.settings?.current?.model ?? undefined,
          fields: oldPrefs.settings?.current?.fields ?? [],
          key: oldPrefs.settings?.current?.key ?? undefined,
          serverAddress: oldPrefs.serverAddress ?? DEFAULT_SERVER_ADDRESS,
        };

        await this.saveProfiles([profile]);
        localStorage.setItem('anki-active-profile', profile.id);
        localStorage.setItem('anki-migrated', 'true');
        localStorage.removeItem('settings');
      } catch (error) {
        reportError('anki:localstorage-migration-failed', error);
      }
    },
  },
});

async function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, _) => {
    const reader = new FileReader();
    reader.onloadend = () => resolve(reader.result as string);
    reader.readAsDataURL(blob);
  });
}
