import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/** Pins the daily re-check: every linked membership is refreshed against Patreon, one at a time, and one failing
 * connection neither stops the rest nor fails the job. Patreon itself is mocked; the order and the tolerance are what
 * is under test. */

const mocks = vi.hoisted(() => ({
  find: vi.fn(),
  getPatreonConnection: vi.fn(),
  isPatreonConfigured: vi.fn(),
  isPatreonCreatorConfigured: vi.fn(),
  fetchCampaignMembers: vi.fn(),
  syncAutoLinkedFromCampaignMember: vi.fn(),
  syncPatreonMember: vi.fn(),
  warn: vi.fn(),
  info: vi.fn(),
}));

vi.mock('@app/models', () => ({ PatreonConnection: { find: mocks.find } }));
vi.mock('@app/services/patreon/connection', () => ({
  getPatreonConnection: mocks.getPatreonConnection,
  isPatreonConfigured: mocks.isPatreonConfigured,
}));
vi.mock('@app/services/patreon/campaign', () => ({
  fetchCampaignMembers: mocks.fetchCampaignMembers,
  isPatreonCreatorConfigured: mocks.isPatreonCreatorConfigured,
}));
vi.mock('@app/services/patreon/autoLink', () => ({
  syncAutoLinkedFromCampaignMember: mocks.syncAutoLinkedFromCampaignMember,
  syncPatreonMember: mocks.syncPatreonMember,
  campaignMemberToSyncInput: (m: { patreonUserId: string; email: string | null }) => ({
    patreonUserId: m.patreonUserId,
    email: m.email,
  }),
}));
vi.mock('@config/log', () => ({ logger: { warn: mocks.warn, info: mocks.info, error: vi.fn(), debug: vi.fn() } }));
vi.mock('@app/workers/workerInstrumentation', () => ({
  instrumentedHandler: (_queue: string, handler: unknown) => handler,
}));

import {
  refreshPatreonMemberships,
  registerPatreonMembershipRefreshWorker,
} from '@app/workers/patreonMembershipRefreshWorker';
import { PATREON_MEMBERSHIP_REFRESH_QUEUE } from '@app/workers/queueNames';

type JobHandler = (jobs: unknown[]) => Promise<void>;

function fakeBoss() {
  const handlers = new Map<string, JobHandler>();
  const work = vi.fn(async (queue: string, handler: JobHandler) => {
    handlers.set(queue, handler);
  });
  return {
    boss: { work } as never,
    work,
    run: (queue: string) => handlers.get(queue)?.([{ id: 'job-1', name: queue, data: {} }]),
  };
}

describe('patreonMembershipRefreshWorker', () => {
  beforeEach(() => {
    mocks.isPatreonConfigured.mockReturnValue(true);
    mocks.isPatreonCreatorConfigured.mockReturnValue(false);
    mocks.find.mockResolvedValue([
      { id: 1, userId: 11 },
      { id: 2, userId: 22 },
      { id: 3, userId: 33 },
    ]);
    mocks.getPatreonConnection.mockResolvedValue({});
    mocks.syncAutoLinkedFromCampaignMember.mockResolvedValue({});
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it('registers on the Patreon refresh queue', async () => {
    const { boss, work } = fakeBoss();
    await registerPatreonMembershipRefreshWorker(boss);

    expect(work).toHaveBeenCalledWith(PATREON_MEMBERSHIP_REFRESH_QUEUE, expect.any(Function));
  });

  it('forces a fresh check of every linked membership', async () => {
    const { boss, run } = fakeBoss();
    await registerPatreonMembershipRefreshWorker(boss);
    await run(PATREON_MEMBERSHIP_REFRESH_QUEUE);

    expect(mocks.getPatreonConnection.mock.calls).toEqual([
      [11, true],
      [22, true],
      [33, true],
    ]);
  });

  it('checks one connection at a time', async () => {
    let inFlight = 0;
    let peak = 0;
    mocks.getPatreonConnection.mockImplementation(async () => {
      inFlight += 1;
      peak = Math.max(peak, inFlight);
      await new Promise((resolve) => setTimeout(resolve, 1));
      inFlight -= 1;
      return {};
    });

    await refreshPatreonMemberships();

    expect(peak).toBe(1);
  });

  it('logs a failing connection and carries on with the rest', async () => {
    mocks.getPatreonConnection.mockImplementation(async (userId: number) => {
      if (userId === 22) throw new Error('grant revoked');
      return {};
    });

    await expect(refreshPatreonMemberships()).resolves.toEqual({ checked: 2, failed: 1 });

    expect(mocks.getPatreonConnection).toHaveBeenCalledWith(33, true);
    expect(mocks.warn).toHaveBeenCalledWith(
      expect.objectContaining({ userId: 22, err: expect.any(Error) }),
      expect.any(String),
    );
  });

  it('does not fail the job when every connection fails', async () => {
    mocks.getPatreonConnection.mockRejectedValue(new Error('Patreon is down'));
    const { boss, run } = fakeBoss();
    await registerPatreonMembershipRefreshWorker(boss);

    await expect(run(PATREON_MEMBERSHIP_REFRESH_QUEUE)).resolves.toBeUndefined();
    expect(mocks.warn).toHaveBeenCalledTimes(3);
  });

  it('skips the whole run when Patreon is not configured', async () => {
    mocks.isPatreonConfigured.mockReturnValue(false);
    mocks.isPatreonCreatorConfigured.mockReturnValue(false);

    await expect(refreshPatreonMemberships()).resolves.toEqual({ checked: 0, failed: 0 });

    expect(mocks.find).not.toHaveBeenCalled();
    expect(mocks.getPatreonConnection).not.toHaveBeenCalled();
  });

  it('refreshes email_auto connections in batch using a single campaign fetch alongside OAuth connections', async () => {
    mocks.isPatreonCreatorConfigured.mockReturnValue(true);
    const autoConn1 = {
      id: 1,
      userId: 11,
      patreonUserId: 'p-11',
      linkSource: 'email_auto',
      accessTokenCiphertext: null,
    };
    const autoConn2 = {
      id: 2,
      userId: 22,
      patreonUserId: 'p-22',
      linkSource: 'email_auto',
      accessTokenCiphertext: null,
    };
    const oauthConn = { id: 3, userId: 33, patreonUserId: 'p-33', linkSource: 'oauth', accessTokenCiphertext: 'enc' };
    mocks.find.mockResolvedValue([autoConn1, autoConn2, oauthConn]);
    const member11 = { memberId: 'm-11', patreonUserId: 'p-11', patronStatus: 'active_patron' };
    mocks.fetchCampaignMembers.mockResolvedValue({
      status: 'ok',
      errorMessage: null,
      fetchedAt: null,
      members: [member11],
    });

    await expect(refreshPatreonMemberships()).resolves.toEqual({ checked: 3, failed: 0 });

    expect(mocks.fetchCampaignMembers).toHaveBeenCalledTimes(1);
    expect(mocks.fetchCampaignMembers).toHaveBeenCalledWith(true);
    expect(mocks.syncAutoLinkedFromCampaignMember).toHaveBeenCalledWith(autoConn1, member11);
    expect(mocks.syncAutoLinkedFromCampaignMember).toHaveBeenCalledWith(autoConn2, undefined);
    expect(mocks.getPatreonConnection).toHaveBeenCalledTimes(1);
    expect(mocks.getPatreonConnection).toHaveBeenCalledWith(33, true);
  });

  it('auto-links active campaign members that have no connection yet', async () => {
    mocks.isPatreonCreatorConfigured.mockReturnValue(true);
    mocks.find.mockResolvedValue([
      { id: 1, userId: 11, patreonUserId: 'p-11', linkSource: 'email_auto', accessTokenCiphertext: null },
    ]);
    mocks.syncPatreonMember.mockResolvedValue({ action: 'auto_linked', userId: 99 });
    mocks.fetchCampaignMembers.mockResolvedValue({
      status: 'ok',
      errorMessage: null,
      fetchedAt: null,
      members: [
        { memberId: 'm-11', patreonUserId: 'p-11', email: 'a@x.com', patronStatus: 'active_patron' },
        { memberId: 'm-new', patreonUserId: 'p-new', email: 'new@x.com', patronStatus: 'active_patron' },
        { memberId: 'm-old', patreonUserId: 'p-old', email: 'old@x.com', patronStatus: 'former_patron' },
        { memberId: 'm-anon', patreonUserId: 'p-anon', email: null, patronStatus: 'active_patron' },
      ],
    });

    await expect(refreshPatreonMemberships()).resolves.toEqual({ checked: 1, failed: 0 });

    expect(mocks.fetchCampaignMembers).toHaveBeenCalledTimes(1);
    expect(mocks.syncPatreonMember).toHaveBeenCalledTimes(1);
    expect(mocks.syncPatreonMember).toHaveBeenCalledWith(
      { patreonUserId: 'p-new', email: 'new@x.com' },
      'campaign_refresh',
    );
  });

  it('keeps going when linking a new member throws', async () => {
    mocks.isPatreonCreatorConfigured.mockReturnValue(true);
    mocks.find.mockResolvedValue([]);
    mocks.syncPatreonMember.mockRejectedValueOnce(new Error('db down')).mockResolvedValue({ action: 'unmatched' });
    mocks.fetchCampaignMembers.mockResolvedValue({
      status: 'ok',
      errorMessage: null,
      fetchedAt: null,
      members: [
        { memberId: 'm-1', patreonUserId: 'p-1', email: '1@x.com', patronStatus: 'active_patron' },
        { memberId: 'm-2', patreonUserId: 'p-2', email: '2@x.com', patronStatus: 'active_patron' },
      ],
    });

    await expect(refreshPatreonMemberships()).resolves.toEqual({ checked: 0, failed: 0 });

    expect(mocks.syncPatreonMember).toHaveBeenCalledTimes(2);
    expect(mocks.warn).toHaveBeenCalledWith(expect.objectContaining({ patreonUserId: 'p-1' }), expect.any(String));
  });
});
