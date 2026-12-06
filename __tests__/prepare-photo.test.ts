import { encode } from 'base64-arraybuffer';

const mockSave = jest.fn();
const mockRelease = jest.fn();
const mockContextRelease = jest.fn();
const mockResize = jest.fn();
const mockReset = jest.fn();
const mockRender = jest.fn();
const mockManipulate = jest.fn();
jest.mock('expo-image-manipulator', () => ({
  ImageManipulator: { manipulate: (...args: any[]) => mockManipulate(...args) },
  SaveFormat: { JPEG: 'jpeg' },
}));
import { preparePhoto, MAX_PHOTO_BYTES } from '../lib/preparePhoto';

const encoded = (size = 400, width = 1600, height = 1200) => ({
  uri: 'file:///cache/encoded.jpg', width, height, base64: encode(new ArrayBuffer(size)),
});

beforeEach(() => {
  jest.clearAllMocks();
  mockSave.mockReset().mockResolvedValue(encoded());
  mockRender.mockReset().mockResolvedValue({ width: 4000, height: 3000, saveAsync: mockSave, release: mockRelease });
  const context = { renderAsync: mockRender, resize: mockResize, reset: mockReset, release: mockContextRelease };
  mockManipulate.mockReturnValue(context);
});

it('uses decoded dimensions (not picker metadata), preserves aspect and returns JPEG bytes', async () => {
  const result = await preparePhoto({ uri: 'file:///12mb.heic', width: 300, height: 400 });
  expect(mockResize).toHaveBeenCalledWith({ width: 1600, height: 1200 });
  expect(mockSave).toHaveBeenCalledWith({ base64: true, format: 'jpeg', compress: 0.82 });
  expect(result).toEqual({ bytes: new ArrayBuffer(400), width: 1600, height: 1200 });
  expect(mockRelease).toHaveBeenCalledTimes(2);
  expect(mockContextRelease).toHaveBeenCalledTimes(1);
});

it('lowers quality, then resolution, measuring actual encoded bytes at each step', async () => {
  mockSave.mockResolvedValueOnce(encoded(MAX_PHOTO_BYTES))
    .mockResolvedValueOnce(encoded(MAX_PHOTO_BYTES + 100))
    .mockResolvedValueOnce(encoded(400_000, 1200, 900));
  const result = await preparePhoto({ uri: 'file:///noise.png' });
  expect(mockResize.mock.calls).toEqual([[{ width: 1600, height: 1200 }], [{ width: 1200, height: 900 }]]);
  expect(mockSave.mock.calls.map(([options]) => options.compress)).toEqual([0.82, 0.6, 0.82]);
  expect(result.bytes.byteLength).toBe(400_000);
});

it('does not upscale a small portrait and keeps its actual dimensions', async () => {
  mockRender.mockResolvedValue({ width: 200, height: 300, saveAsync: mockSave, release: mockRelease });
  mockSave.mockResolvedValue(encoded(400, 200, 300));
  expect(await preparePhoto({ uri: 'file:///small.png' })).toMatchObject({ width: 200, height: 300 });
  expect(mockResize).not.toHaveBeenCalled();
});

it('fails closed if no bounded result can be produced and releases every bitmap', async () => {
  mockSave.mockResolvedValue(encoded(MAX_PHOTO_BYTES + 1));
  await expect(preparePhoto({ uri: 'file:///noise.png' })).rejects.toThrow('upload budget');
  expect(mockSave).toHaveBeenCalledTimes(8);
  expect(mockRelease).toHaveBeenCalledTimes(5);
  expect(mockContextRelease).toHaveBeenCalledTimes(1);
});

it.each(['dimensions', 'encode'])('releases resources after a %s failure', async (failure) => {
  if (failure === 'dimensions') mockRender.mockResolvedValueOnce({ width: 0, height: 1, release: mockRelease });
  else mockSave.mockRejectedValueOnce(new Error('encode'));
  await expect(preparePhoto({ uri: 'file:///bad.jpg' })).rejects.toThrow();
  expect(mockContextRelease).toHaveBeenCalledTimes(1);
  expect(mockRelease).toHaveBeenCalled();
});
