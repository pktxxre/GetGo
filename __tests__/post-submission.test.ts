const mockUser = jest.fn();
const mockRpc = jest.fn();
const mockUpload = jest.fn();
const mockInfo = jest.fn();
const mockRemove = jest.fn();
const mockPrepare = jest.fn();
jest.mock('../lib/supabase', () => ({ supabase: {
  auth: { getUser: (...args: any[]) => mockUser(...args) },
  rpc: (...args: any[]) => mockRpc(...args),
  storage: { from: () => ({ upload: mockUpload, info: mockInfo, remove: mockRemove }) },
} }));
jest.mock('../lib/preparePhoto', () => ({ preparePhoto: (...args: any[]) => mockPrepare(...args) }));
import { createPost, createPostDraft, recoverPost } from '../lib/posts';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { loadPendingPosts } from '../lib/postRecovery';
const storageSet = jest.mocked(AsyncStorage.setItem).getMockImplementation()!;
const storageRemove = jest.mocked(AsyncStorage.removeItem).getMockImplementation()!;

const input = () => ({ photos: [{ uri: 'file:///original.png', width: 4000, height: 3000 }], title: 'quiet corner' });
beforeEach(async () => {
  [mockUser, mockRpc, mockUpload, mockInfo, mockRemove, mockPrepare].forEach((mock) => mock.mockReset());
  jest.clearAllMocks();
  jest.mocked(AsyncStorage.setItem).mockImplementation(storageSet);
  jest.mocked(AsyncStorage.removeItem).mockImplementation(storageRemove);
  await AsyncStorage.clear();
  mockUser.mockResolvedValue({ data: { user: { id: 'u1' } }, error: null });
  mockPrepare.mockResolvedValue({ bytes: new ArrayBuffer(400), width: 1600, height: 1200 });
  mockUpload.mockResolvedValue({ error: null });
  mockRemove.mockResolvedValue({ error: null });
  mockInfo.mockResolvedValue({ data: { size: 400, contentType: 'image/jpeg' }, error: null });
  mockRpc.mockImplementation(async (_name, args) => ({ data: { post: { id: args.p_post_id }, xp_total: 50, level: 2, leveled_up: true }, error: null }));
});

it('uploads normalized ArrayBuffer bytes under an immutable jpg key and stores output dimensions', async () => {
  const draft = createPostDraft();
  await createPost(input(), draft);
  expect(mockUpload).toHaveBeenCalledWith(`u1/${draft.id}/0.jpg`, new ArrayBuffer(400), { contentType: 'image/jpeg', upsert: false });
  expect(mockRpc).toHaveBeenCalledWith('create_post', expect.objectContaining({
    p_post_id: draft.id, p_photo_widths: [1600], p_photo_heights: [1200],
  }));
  await draft.discard();
  expect(mockRemove).not.toHaveBeenCalled();
});

it('a lost post response retries the same ID and frozen intent without uploading again', async () => {
  const draft = createPostDraft();
  const original = input();
  mockRpc.mockResolvedValueOnce({ data: null, error: new Error('lost response') });
  await expect(createPost(original, draft)).rejects.toThrow('lost response');
  expect(draft.locked).toBe(true);
  original.title = 'changed after sending';
  await createPost(original, draft);
  expect(mockUpload).toHaveBeenCalledTimes(1);
  expect(mockPrepare).toHaveBeenCalledTimes(1);
  expect(mockRpc.mock.calls.map(([, args]) => [args.p_post_id, args.p_title])).toEqual([
    [draft.id, 'quiet corner'], [draft.id, 'quiet corner'],
  ]);
});

it('a lost upload acknowledgement accepts a verified existing object on retry', async () => {
  const draft = createPostDraft();
  mockUpload.mockResolvedValueOnce({ error: new Error('network') });
  await expect(createPost(input(), draft)).rejects.toThrow('network');
  expect(draft.locked).toBe(false);
  await createPost(input(), draft);
  expect(mockUpload.mock.calls.map(([key]) => key)).toEqual([`u1/${draft.id}/0.jpg`]);
  expect(mockInfo).toHaveBeenCalledWith(`u1/${draft.id}/0.jpg`);
  expect(mockPrepare).toHaveBeenCalledTimes(1);
  expect(mockRpc).toHaveBeenCalledTimes(1);
});

it('resends the cached bytes to the same key only when metadata confirms it is missing', async () => {
  const draft = createPostDraft();
  mockUpload.mockRejectedValueOnce(new Error('offline'));
  await expect(createPost(input(), draft)).rejects.toThrow('offline');
  mockInfo.mockResolvedValueOnce({ data: null, error: { statusCode: '404' } });
  await createPost(input(), draft);
  expect(mockUpload.mock.calls.map(([key]) => key)).toEqual([`u1/${draft.id}/0.jpg`, `u1/${draft.id}/0.jpg`]);
  expect(mockUpload.mock.calls[0][1]).toBe(mockUpload.mock.calls[1][1]);
  expect(mockPrepare).toHaveBeenCalledTimes(1);
  expect(mockRpc).toHaveBeenCalledTimes(1);
});

it.each([
  { data: null, error: { statusCode: '503' } },
  { data: { size: 999, contentType: 'image/jpeg' }, error: null },
  { data: { size: 400, contentType: 'image/png' }, error: null },
])('does not resend or commit when existing upload metadata is unconfirmed: %j', async (info) => {
  const draft = createPostDraft();
  mockUpload.mockRejectedValueOnce(new Error('offline'));
  await expect(createPost(input(), draft)).rejects.toThrow('offline');
  mockInfo.mockResolvedValueOnce(info);
  await expect(createPost(input(), draft)).rejects.toBeDefined();
  expect(mockUpload).toHaveBeenCalledTimes(1);
  expect(mockRpc).not.toHaveBeenCalled();
  expect(draft.locked).toBe(false);
  await createPost(input(), draft);
  expect(mockUpload).toHaveBeenCalledTimes(1);
  expect(mockRpc).toHaveBeenCalledTimes(1);
});

it('cancels a metadata check before the RPC when the draft is discarded', async () => {
  const draft = createPostDraft();
  mockUpload.mockRejectedValueOnce(new Error('offline'));
  await expect(createPost(input(), draft)).rejects.toThrow('offline');
  let finish!: (value: any) => void;
  let entered!: () => void;
  const checking = new Promise<void>((resolve) => { entered = resolve; });
  mockInfo.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; entered(); }));
  const sending = createPost(input(), draft);
  await checking;
  const discarded = draft.discard();
  finish({ data: { size: 400, contentType: 'image/jpeg' }, error: null });
  await expect(sending).rejects.toThrow('discarded');
  await discarded;
  expect(mockUpload).toHaveBeenCalledTimes(1);
  expect(mockRpc).not.toHaveBeenCalled();
  expect(mockRemove).toHaveBeenCalledWith([`u1/${draft.id}/0.jpg`]);
});

it('still reconciles a duplicate if an object appears after the missing-object check', async () => {
  const draft = createPostDraft();
  mockUpload.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce({ error: { statusCode: '409' } });
  await expect(createPost(input(), draft)).rejects.toThrow('offline');
  mockInfo.mockResolvedValueOnce({ data: null, error: { statusCode: '404' } });
  await createPost(input(), draft);
  expect(mockInfo).toHaveBeenCalledTimes(2);
  expect(mockRpc).toHaveBeenCalledTimes(1);
});

it('does not accept an unverifiable duplicate object', async () => {
  const draft = createPostDraft();
  mockUpload.mockResolvedValue({ error: { statusCode: '409' } });
  mockInfo.mockResolvedValue({ data: { size: 999, contentType: 'image/jpeg' }, error: null });
  await expect(createPost(input(), draft)).rejects.toEqual({ statusCode: '409' });
  expect(mockRpc).not.toHaveBeenCalled();
});

it('partial failure retains successful photos and retries only the missing upload', async () => {
  const draft = createPostDraft();
  const many = { photos: [{ uri: 'file:///1.jpg' }, { uri: 'file:///2.jpg' }] };
  mockUpload.mockResolvedValueOnce({ error: null }).mockResolvedValueOnce({ error: new Error('offline') });
  await expect(createPost(many, draft)).rejects.toThrow('offline');
  mockInfo.mockResolvedValueOnce({ data: null, error: { statusCode: '404' } });
  await createPost(many, draft);
  expect(mockUpload.mock.calls.map(([key]) => key)).toEqual([
    `u1/${draft.id}/0.jpg`, `u1/${draft.id}/1.jpg`, `u1/${draft.id}/1.jpg`,
  ]);
  expect(mockPrepare).toHaveBeenCalledTimes(2);
});

it('double submissions share one flight', async () => {
  const draft = createPostDraft();
  const first = createPost(input(), draft);
  expect(createPost(input(), draft)).toBe(first);
  await first;
  expect(mockRpc).toHaveBeenCalledTimes(1);
});

it('discards confirmed-unused keys after upload failure, even a lost acknowledgement', async () => {
  const draft = createPostDraft();
  mockUpload.mockRejectedValueOnce(new Error('offline'));
  await expect(createPost(input(), draft)).rejects.toThrow('offline');
  await draft.discard();
  expect(mockRemove).toHaveBeenCalledWith([`u1/${draft.id}/0.jpg`]);
  await expect(createPost(input(), draft)).rejects.toThrow('discarded');
});

it('never deletes uploads after an uncertain post commit, even if the draft is abandoned', async () => {
  const draft = createPostDraft();
  mockRpc.mockRejectedValue(new Error('network'));
  await expect(createPost(input(), draft)).rejects.toThrow('network');
  await draft.discard();
  expect(mockRemove).not.toHaveBeenCalled();
});

it('discarding an in-flight upload waits, cancels before the RPC and cleans unused bytes', async () => {
  const draft = createPostDraft();
  let finish!: (value: any) => void;
  let entered!: () => void;
  const uploading = new Promise<void>((resolve) => { entered = resolve; });
  mockUpload.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; entered(); }));
  const sending = createPost(input(), draft);
  // Wait until preparation/auth have completed and the upload is actually in flight.
  await Promise.race([uploading, sending]);
  const discarded = draft.discard();
  finish({ error: null });
  await expect(sending).rejects.toThrow('discarded');
  await discarded;
  expect(mockRpc).not.toHaveBeenCalled();
  expect(mockRemove).toHaveBeenCalledTimes(1);
});

it('cannot move a retry to another account', async () => {
  const draft = createPostDraft();
  mockRpc.mockRejectedValueOnce(new Error('lost response'));
  await expect(createPost(input(), draft)).rejects.toThrow();
  mockUser.mockResolvedValue({ data: { user: { id: 'u2' } }, error: null });
  await expect(createPost(input(), draft)).rejects.toThrow('another account');
  expect(mockUpload).toHaveBeenCalledTimes(1);
  expect(mockRpc).toHaveBeenCalledTimes(1);
});

it('catches an account change during preparation before sending the post RPC', async () => {
  const draft = createPostDraft();
  mockUser.mockResolvedValueOnce({ data: { user: { id: 'u1' } }, error: null })
    .mockResolvedValueOnce({ data: { user: { id: 'u2' } }, error: null });
  await expect(createPost(input(), draft)).rejects.toThrow('account changed');
  expect(mockRpc).not.toHaveBeenCalled();
  expect(draft.locked).toBe(false);
});

it('preparation failure uploads nothing and leaves the draft editable', async () => {
  const draft = createPostDraft();
  mockPrepare.mockRejectedValueOnce(new Error('decode'));
  await expect(createPost(input(), draft)).rejects.toThrow('decode');
  expect(mockUpload).not.toHaveBeenCalled();
  expect(mockRpc).not.toHaveBeenCalled();
  expect(draft.locked).toBe(false);
  await createPost(input(), draft);
  expect(mockRpc).toHaveBeenCalledTimes(1);
});

it('does not trust an unconfirmed RPC result and retains its photo on discard', async () => {
  const draft = createPostDraft();
  mockRpc.mockResolvedValueOnce({ data: null, error: null });
  await expect(createPost(input(), draft)).rejects.toThrow('confirm');
  await draft.discard();
  expect(mockRemove).not.toHaveBeenCalled();
});

it('empty or signed-out submissions cannot upload anything', async () => {
  await expect(createPost({ photos: [] }, createPostDraft())).rejects.toThrow('photo');
  mockUser.mockResolvedValue({ data: { user: null }, error: null });
  await expect(createPost(input(), createPostDraft())).rejects.toThrow('signed in');
  expect(mockUpload).not.toHaveBeenCalled();
});

it('a confirmed success is returned without creating the post again', async () => {
  const draft = createPostDraft();
  const first = await createPost(input(), draft);
  expect(await createPost(input(), draft)).toBe(first);
  expect(mockRpc).toHaveBeenCalledTimes(1);
  expect(mockUpload).toHaveBeenCalledTimes(1);
});

it('journals the exact request before the RPC, without local photo data or credentials', async () => {
  const draft = createPostDraft();
  mockRpc.mockImplementationOnce(async (_name, request) => {
    const records = await loadPendingPosts('u1');
    expect(records).toHaveLength(1);
    expect(records[0].request).toEqual(request);
    expect(JSON.stringify(records)).not.toMatch(/file:|original.png|bytes|token/);
    return { data: { post: { id: draft.id } }, error: null };
  });
  await createPost(input(), draft);
  expect(await loadPendingPosts('u1')).toEqual([]);
});

it('recovers a lost response from disk after discarding the in-memory draft, without upload or encoding', async () => {
  const draft = createPostDraft();
  mockRpc.mockRejectedValueOnce(new Error('lost response'));
  await expect(createPost(input(), draft)).rejects.toThrow();
  await draft.discard();
  const [record] = await loadPendingPosts('u1');
  expect(record.request.p_post_id).toBe(draft.id);
  expect((await recoverPost(record)).post.id).toBe(draft.id);
  expect(mockRpc.mock.calls[0][1]).toEqual(mockRpc.mock.calls[1][1]);
  expect(mockUpload).toHaveBeenCalledTimes(1);
  expect(mockPrepare).toHaveBeenCalledTimes(1);
  expect(mockRemove).not.toHaveBeenCalled();
  expect(await loadPendingPosts('u1')).toEqual([]);
});

it('does not send a post request when the recovery record cannot be saved', async () => {
  const write = jest.spyOn(AsyncStorage, 'setItem').mockRejectedValueOnce(new Error('disk full'));
  const draft = createPostDraft();
  await expect(createPost(input(), draft)).rejects.toThrow('disk full');
  expect(mockRpc).not.toHaveBeenCalled();
  expect(draft.locked).toBe(false);
  await draft.discard();
  expect(mockRemove).toHaveBeenCalledTimes(1);
  write.mockRestore();
});

it('cancels safely when leaving during the journal write', async () => {
  const original = jest.mocked(AsyncStorage.setItem).getMockImplementation()!;
  let finish!: () => void;
  let entered!: () => void;
  const writing = new Promise<void>((resolve) => { entered = resolve; });
  const write = jest.spyOn(AsyncStorage, 'setItem').mockImplementationOnce(async (...args) => {
    await new Promise<void>((resolve) => { finish = resolve; entered(); });
    return original(...args);
  });
  const draft = createPostDraft();
  const sending = createPost(input(), draft);
  await writing;
  const discard = draft.discard();
  finish();
  await expect(sending).rejects.toThrow('discarded');
  await discard;
  expect(mockRpc).not.toHaveBeenCalled();
  expect(await loadPendingPosts('u1')).toEqual([]);
  expect(mockRemove).toHaveBeenCalledTimes(1);
  write.mockRestore();
});

it('retains bytes if an abandoned pre-commit journal cannot be removed', async () => {
  const draft = createPostDraft();
  // First two checks pass; signing out while the journal is written prevents the commit.
  mockUser.mockResolvedValueOnce({ data: { user: { id: 'u1' } } })
    .mockResolvedValueOnce({ data: { user: { id: 'u1' } } })
    .mockResolvedValueOnce({ data: { user: null } });
  await expect(createPost(input(), draft)).rejects.toThrow('account changed');
  const remove = jest.spyOn(AsyncStorage, 'removeItem').mockRejectedValueOnce(new Error('disk'));
  await draft.discard();
  expect(mockRemove).not.toHaveBeenCalled();
  expect(await loadPendingPosts('u1')).toHaveLength(1);
  remove.mockRestore();
});

it('returns a confirmed success even when removing its reminder fails', async () => {
  const remove = jest.spyOn(AsyncStorage, 'removeItem').mockRejectedValueOnce(new Error('disk'));
  const draft = createPostDraft();
  expect((await createPost(input(), draft)).post.id).toBe(draft.id);
  expect(await loadPendingPosts('u1')).toHaveLength(1);
  remove.mockRestore();
  jest.mocked(AsyncStorage.removeItem).mockImplementation(storageRemove);
  const [record] = await loadPendingPosts('u1');
  await recoverPost(record);
  expect(await loadPendingPosts('u1')).toEqual([]);
});

it('cannot replay a persisted attempt under a different account', async () => {
  const draft = createPostDraft();
  mockRpc.mockRejectedValueOnce(new Error('lost response'));
  await expect(createPost(input(), draft)).rejects.toThrow();
  const [record] = await loadPendingPosts('u1');
  mockUser.mockResolvedValue({ data: { user: { id: 'u2' } } });
  await expect(recoverPost(record)).rejects.toThrow('another account');
  expect(mockRpc).toHaveBeenCalledTimes(1);
  expect(await loadPendingPosts('u1')).toHaveLength(1);
});
