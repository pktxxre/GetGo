import { render, screen, fireEvent, waitFor } from '@testing-library/react-native';

// Compose leans on the picker, auth, the supabase client and createPost — all stubbed so this
// suite proves the screen's wiring (fresh vs redo → what it hands createPost), not the real
// upload/RPC round-trip (that's the e2e script + pgTAP).
let mockParams: { templateId?: string; questTitle?: string };
const mockReplace = jest.fn();
const mockPush = jest.fn();
jest.mock('expo-router', () => ({
  useRouter: () => ({ replace: mockReplace, back: jest.fn(), canGoBack: () => false }),
  router: { replace: (...a: any[]) => mockReplace(...a), push: (...a: any[]) => mockPush(...a) },
  useLocalSearchParams: () => mockParams,
}));

jest.mock('expo-image-picker', () => ({
  requestMediaLibraryPermissionsAsync: jest.fn().mockResolvedValue({ granted: true }),
  requestCameraPermissionsAsync: jest.fn().mockResolvedValue({ granted: true }),
  launchImageLibraryAsync: jest
    .fn()
    .mockResolvedValue({ canceled: false, assets: [{ uri: 'file:///x.jpg', mimeType: 'image/jpeg', width: 800, height: 1000 }] }),
  launchCameraAsync: jest.fn(),
}));

jest.mock('../lib/auth', () => ({ useSession: () => ({ session: { user: { id: 'u1' } } }) }));
jest.mock('../lib/supabase', () => ({
  supabase: { auth: { getSession: jest.fn().mockResolvedValue({ data: { session: { user: { id: 'u1' } } } }) } },
}));

const mockCreatePost = jest.fn().mockResolvedValue({ post: { id: 'new1' }, xp_total: 50, level: 2, leveled_up: true });
jest.mock('../lib/posts', () => ({
  createPost: (...a: any[]) => mockCreatePost(...a),
  // poundsToPence is pure; use the real one so the cost field maps as it does in the app.
  poundsToPence: jest.requireActual('../lib/posts').poundsToPence,
  createPostDraft: jest.requireActual('../lib/posts').createPostDraft,
}));

// captureLocation is thin device glue; stub it so the screen's wiring is what's under test.
const mockCaptureLocation = jest.fn().mockResolvedValue({ lat: 51.5, lon: -0.07, neighbourhood: 'Shoreditch' });
jest.mock('../lib/location', () => ({ captureLocation: (...a: any[]) => mockCaptureLocation(...a) }));

const mockFetchMyHandle = jest.fn();
const mockClaimHandle = jest.fn();
jest.mock('../lib/profile', () => ({
  ...jest.requireActual('../lib/profile'),
  fetchMyHandle: (...a: any[]) => mockFetchMyHandle(...a),
  claimHandle: (...a: any[]) => mockClaimHandle(...a),
}));

import Compose from '../app/compose';

beforeEach(() => {
  mockParams = {};
  mockReplace.mockClear();
  mockPush.mockClear();
  mockCreatePost.mockClear();
  mockCaptureLocation.mockClear();
  mockFetchMyHandle.mockReset().mockResolvedValue('mara');
  mockClaimHandle.mockReset().mockResolvedValue('late_bloomer');
});

async function attachPhotoAndPost() {
  fireEvent.press(screen.getByText('choose a photo'));
  await screen.findByText('replace photo'); // photo landed
  fireEvent.press(screen.getByText('post it'));
  await waitFor(() => expect(mockCreatePost).toHaveBeenCalled());
}

async function renderCompose() {
  render(<Compose />);
  await screen.findByLabelText('caption'); // session + local recovery check finish first
}

describe('Compose', () => {
  it('announces the selected privacy choice and submits that same private intent', async () => {
    await renderCompose();
    expect(screen.getByRole('button', { name: 'PUBLIC', selected: true })).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { name: 'PRIVATE', selected: false }));
    expect(screen.getByRole('button', { name: 'PRIVATE', selected: true })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'PUBLIC', selected: false })).toBeTruthy();
    await attachPhotoAndPost();
    expect(mockCreatePost.mock.calls[0][0].visibility).toBe('private');
    expect(screen.getByRole('button', { name: 'PRIVATE', selected: true, disabled: true })).toBeTruthy();
  });

  it('a fresh post sends the typed quest name and no template', async () => {
    mockParams = {};
    await renderCompose();
    fireEvent.changeText(screen.getByLabelText('quest name'), 'swim the ponds at dawn');
    await attachPhotoAndPost();

    expect(mockCreatePost).toHaveBeenCalledTimes(1);
    const arg = mockCreatePost.mock.calls[0][0];
    expect(arg.title).toBe('swim the ponds at dawn');
    expect(arg.templateId).toBeNull();
    expect(mockReplace).toHaveBeenCalledWith('/quest/new1');
  });

  it("a fresh post sends the author's classification (016), and leaves unset axes null", async () => {
    mockParams = {};
    await renderCompose();
    fireEvent.press(screen.getByLabelText('effort high')); // effort → 3
    fireEvent.press(screen.getByLabelText('nerve low')); // nerve → 1
    fireEvent.changeText(screen.getByLabelText('cost in pounds'), '4.50');
    await attachPhotoAndPost();

    const arg = mockCreatePost.mock.calls[0][0];
    expect(arg.effort).toBe(3);
    expect(arg.nerve).toBe(1);
    expect(arg.costPence).toBe(450);
  });

  it('a fresh post attaches captured location when the author adds it (019)', async () => {
    mockParams = {};
    await renderCompose();
    fireEvent.press(screen.getByLabelText('add location'));
    await screen.findByText('SHOREDITCH'); // the captured neighbourhood shows in the WHERE row
    await attachPhotoAndPost();

    const arg = mockCreatePost.mock.calls[0][0];
    expect(arg.neighbourhood).toBe('Shoreditch');
    expect(arg.lat).toBe(51.5);
    expect(arg.lon).toBe(-0.07);
  });

  it('a fresh post with no location added sends null location', async () => {
    mockParams = {};
    await renderCompose();
    await attachPhotoAndPost();

    const arg = mockCreatePost.mock.calls[0][0];
    expect(arg.neighbourhood).toBeNull();
    expect(arg.lat).toBeNull();
    expect(mockCaptureLocation).not.toHaveBeenCalled();
  });

  it('a location denial still allows posting without coordinates or a label', async () => {
    mockCaptureLocation.mockResolvedValueOnce(null);
    await renderCompose();
    fireEvent.press(screen.getByLabelText('add location'));
    await screen.findByText('location is off — turn it on in settings, or post without it.');
    await attachPhotoAndPost();
    expect(mockCreatePost.mock.calls[0][0]).toMatchObject({ lon: null, lat: null, neighbourhood: null });
  });

  it('a reverse-geocode miss shows located and posts the coordinates without a label', async () => {
    mockCaptureLocation.mockResolvedValueOnce({ lat: 51.5, lon: -0.07, neighbourhood: null });
    await renderCompose();
    fireEvent.press(screen.getByLabelText('add location'));
    await screen.findByText('LOCATED');
    await attachPhotoAndPost();
    expect(mockCreatePost.mock.calls[0][0]).toMatchObject({ lon: -0.07, lat: 51.5, neighbourhood: null });
  });

  it('clearing a captured location removes both coordinates and label from the post', async () => {
    await renderCompose();
    fireEvent.press(screen.getByLabelText('add location'));
    await screen.findByText('SHOREDITCH');
    fireEvent.press(screen.getByLabelText('clear location'));
    expect(screen.queryByText('SHOREDITCH')).toBeNull();
    await attachPhotoAndPost();
    expect(mockCreatePost.mock.calls[0][0]).toMatchObject({ lon: null, lat: null, neighbourhood: null });
  });

  it('a redo classifies nothing — the quest already has its axes', async () => {
    mockParams = { templateId: 't7', questTitle: 'night market crawl' };
    await renderCompose();

    // no classify UI in redo mode (axes and location both come from the template)
    expect(screen.queryByLabelText('effort high')).toBeNull();
    expect(screen.queryByLabelText('cost in pounds')).toBeNull();
    expect(screen.queryByLabelText('add location')).toBeNull();

    await attachPhotoAndPost();
    const arg = mockCreatePost.mock.calls[0][0];
    expect(arg.effort).toBeNull();
    expect(arg.nerve).toBeNull();
    expect(arg.costPence).toBeNull();
    expect(arg.neighbourhood).toBeNull();
    expect(arg.lat).toBeNull();
  });

  it('shows the content-policy agreement and links to the guidelines (Guideline 1.2)', async () => {
    mockParams = {};
    await renderCompose();
    expect(screen.getByText(/zero tolerance for objectionable content/)).toBeTruthy();
    fireEvent.press(screen.getByText('community guidelines'));
    expect(mockPush).toHaveBeenCalledWith('/guidelines');
  });

  it('a redo carries the template and drops the name (the template already names it)', async () => {
    mockParams = { templateId: 't7', questTitle: 'night market crawl' };
    await renderCompose();

    expect(screen.getByText('you did this too')).toBeTruthy();
    expect(screen.getByText('night market crawl')).toBeTruthy();
    expect(screen.queryByLabelText('quest name')).toBeNull(); // no naming in redo mode

    await attachPhotoAndPost();
    const arg = mockCreatePost.mock.calls[0][0];
    expect(arg.templateId).toBe('t7');
    expect(arg.title).toBeNull();
  });
});

describe('Compose — a signed-in author without a handle', () => {
  async function attachPhoto() {
    await renderCompose();
    fireEvent.press(screen.getByText('choose a photo'));
    await screen.findByText('replace photo');
  }

  it('resumes handle onboarding before uploading anything, then posts the same intent', async () => {
    mockFetchMyHandle.mockResolvedValue(null);
    await attachPhoto();
    fireEvent.press(screen.getByText('post it'));
    const field = await screen.findByLabelText('your handle');
    expect(mockCreatePost).not.toHaveBeenCalled();
    expect(mockFetchMyHandle).toHaveBeenCalledWith('u1');
    fireEvent.changeText(field, 'late_bloomer');
    fireEvent.press(screen.getByText('claim it'));
    await waitFor(() => expect(mockCreatePost).toHaveBeenCalledTimes(1));
    expect(mockClaimHandle).toHaveBeenCalledWith('late_bloomer', 'u1');
    await waitFor(() => expect(mockReplace).toHaveBeenCalledWith('/quest/new1'));
  });

  it('a failed profile read is an inline retry, not a missing handle or a post', async () => {
    mockFetchMyHandle.mockRejectedValueOnce(new Error('500'));
    await attachPhoto();
    fireEvent.press(screen.getByText('post it'));
    expect(await screen.findByText('couldn’t check your profile — give it another go.')).toBeTruthy();
    expect(screen.queryByLabelText('your handle')).toBeNull();
    expect(mockCreatePost).not.toHaveBeenCalled();
    fireEvent.press(screen.getByText('post it'));
    await waitFor(() => expect(mockCreatePost).toHaveBeenCalledTimes(1));
  });

  it('checks the handle once per account, not before every retry', async () => {
    mockCreatePost.mockRejectedValueOnce(new Error('offline'));
    await attachPhoto();
    fireEvent.press(screen.getByText('post it'));
    await screen.findByText('couldn’t post that — give it another go.');
    fireEvent.press(screen.getByText('post it'));
    await waitFor(() => expect(mockCreatePost).toHaveBeenCalledTimes(2));
    expect(mockFetchMyHandle).toHaveBeenCalledTimes(1);
  });

  it('a server handle refusal (GG001) opens the resume sheet and replays the same draft', async () => {
    mockCreatePost.mockRejectedValueOnce({ code: 'GG001', message: 'pick a handle before posting' });
    await attachPhoto();
    fireEvent.press(screen.getByText('post it'));
    // The pre-check saw a handle, so the server's refusal is what routes to onboarding.
    mockFetchMyHandle.mockResolvedValue(null);
    const field = await screen.findByLabelText('your handle');
    expect(screen.queryByText(/may have gone through/)).toBeNull();
    fireEvent.changeText(field, 'late_bloomer');
    fireEvent.press(screen.getByText('claim it'));
    await waitFor(() => expect(mockCreatePost).toHaveBeenCalledTimes(2));
    expect(mockCreatePost.mock.calls[1][1]).toBe(mockCreatePost.mock.calls[0][1]); // same draft identity
  });

  it('a refusal right after a completed resume is an error, never a sheet → post loop', async () => {
    const refusal = { code: 'GG001', message: 'pick a handle before posting' };
    mockCreatePost.mockRejectedValueOnce(refusal).mockRejectedValueOnce(refusal);
    await attachPhoto();
    fireEvent.press(screen.getByText('post it'));
    // The resume sheet's own read disagrees with the server and completes immediately.
    await waitFor(() => expect(mockCreatePost).toHaveBeenCalledTimes(2));
    expect(await screen.findByText('couldn’t post that — give it another go.')).toBeTruthy();
    expect(screen.queryByLabelText('your handle')).toBeNull();
    await new Promise((r) => setTimeout(r, 50));
    expect(mockCreatePost).toHaveBeenCalledTimes(2);
    expect(mockClaimHandle).not.toHaveBeenCalled();
  });
});
