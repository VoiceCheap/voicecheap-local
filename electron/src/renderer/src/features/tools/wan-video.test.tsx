import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import {
  WAN_COMFY_GUIDE,
  type WanBridge,
  type WanJob,
  type WanStatus,
  type WanDownload,
} from '@shared/wan';
import { saveNativeData } from '@/lib/native-save';
import { WanVideo } from './wan-video';

vi.mock('@/lib/native-save', () => ({ saveNativeData: vi.fn() }));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'en' } }),
}));

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

const ready: WanStatus = {
  engine: 'ready',
  port: 8188,
  device: 'mps',
  ramGB: 64,
  cancellable: true,
  missing: [],
  downloadBytes: 0,
};

async function mount(
  overrides: Partial<WanStatus> = {},
  active: WanJob | null = null,
  download?: WanDownload,
) {
  const status = { ...ready, ...overrides };
  const idle = { state: 'idle', received: 0, total: 0 } as const;
  const wan = {
    current: vi.fn<WanBridge['current']>().mockResolvedValue(active),
    inspect: vi.fn<WanBridge['inspect']>().mockResolvedValue({ ok: true, value: status }),
    install: vi.fn<WanBridge['install']>().mockResolvedValue({ ok: true, value: idle }),
    download: vi.fn<WanBridge['download']>().mockResolvedValue(download ?? idle),
    cancelDownload: vi.fn<WanBridge['cancelDownload']>().mockResolvedValue(undefined),
    start: vi.fn<WanBridge['start']>().mockResolvedValue({ ok: true, value: 'job-1' }),
    poll: vi.fn<WanBridge['poll']>().mockResolvedValue({ ok: true, value: 'queued' }),
    forget: vi.fn<WanBridge['forget']>().mockResolvedValue(undefined),
    cancel: vi.fn<WanBridge['cancel']>().mockResolvedValue({ ok: true, value: true }),
    video: vi.fn<WanBridge['video']>(),
  } satisfies WanBridge;

  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  vi.stubGlobal('voicestudio', { wan });
  vi.stubGlobal(
    'URL',
    class extends URL {
      static createObjectURL = () => 'blob:wan-preview';
      static revokeObjectURL = vi.fn();
    },
  );
  await act(async () => {
    render(<WanVideo />);
  });
  return wan;
}

const button = (name: string | RegExp) => screen.getByRole('button', { name });
const generate = () => button('wanVideo.generate');
const consent = () => screen.getByRole('checkbox', { name: 'wanVideo.rights' });

async function click(name: string | RegExp) {
  await act(async () => {
    fireEvent.click(button(name));
  });
}

async function advance(ms: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

function setPrompt(value: string) {
  fireEvent.change(screen.getByRole('textbox'), { target: { value } });
}

function media(name: string, type: string, byte: number) {
  const data = Uint8Array.of(byte);
  const file = new File([data], name, { type });
  // jsdom's File does not always implement arrayBuffer().
  file.arrayBuffer = async () => data.buffer;
  return file;
}

function select(kind: 'image' | 'audio', file?: File) {
  const input = screen.getByLabelText(`wanVideo.${kind}`, { selector: 'input' });
  fireEvent.change(input, { target: { files: file ? [file] : [] } });
}

it('restores dimensions, quality and duration without retaining private inputs', async () => {
  const wan = await mount(
    {},
    {
      id: 'existing',
      mode: 'portrait',
      settings: { ratio: 'portrait', seconds: 2, quality: true },
      cancellable: true,
    },
  );
  expect(wan.poll).toHaveBeenCalledExactlyOnceWith('existing');
  expect(screen.getByLabelText('wanVideo.format')).toHaveValue('portrait');
  expect(screen.getByLabelText('wanVideo.duration')).toHaveValue('2');
  expect(button(/performanceProfile.quality/)).toHaveAttribute('aria-pressed', 'true');
  expect(consent()).not.toBeChecked();
});

it('warns even on a 48 GB Mac and resets the duration for a first portrait', async () => {
  await mount({ ramGB: 48 });
  expect(screen.queryByText('wanVideo.warning')).toBeNull();
  fireEvent.change(screen.getByLabelText('wanVideo.duration'), { target: { value: '4' } });
  await click('wanVideo.portrait');
  expect(screen.getByText('wanVideo.warning')).toBeInTheDocument();
  expect(screen.getByLabelText('wanVideo.duration')).toHaveValue('1');
});

it('restores a download failure that happened while away', async () => {
  const wan = await mount({ missing: ['test'], downloadBytes: 8 }, null, {
    state: 'error',
    mode: 'clip',
    received: 0,
    total: 8,
    error: 'disk',
  });
  expect(screen.getByRole('alert')).toHaveTextContent('wanVideo.disk');
  await click('wanVideo.portrait');
  expect(screen.queryByRole('alert')).toBeNull();
  await click('wanVideo.clip');
  wan.inspect.mockResolvedValue({ ok: true, value: ready });
  await click('common.refresh');
  expect(screen.queryByRole('alert')).toBeNull();
  wan.inspect.mockResolvedValue({
    ok: true,
    value: { ...ready, missing: ['test'], downloadBytes: 8 },
  });
  await click('common.refresh');
  expect(screen.queryByRole('alert')).toBeNull();
  expect(button('wanVideo.download')).toBeEnabled();
});

it('does not restore a stale disk error on a ready installation', async () => {
  await mount({}, null, { state: 'error', mode: 'clip', received: 0, total: 8, error: 'disk' });
  expect(screen.queryByRole('alert')).toBeNull();
});

it('defaults to a text clip and rejects a blank prompt without an image', async () => {
  const wan = await mount();
  expect(wan.inspect).toHaveBeenCalledExactlyOnceWith('clip');
  expect(button('wanVideo.clip')).toHaveAttribute('aria-pressed', 'true');
  expect(screen.queryByLabelText('wanVideo.audio')).toBeNull();
  expect(screen.queryByRole('checkbox')).toBeNull();
  expect(generate()).toBeDisabled();
  setPrompt('   ');
  expect(generate()).toBeDisabled();
  expect(wan.start).not.toHaveBeenCalled();
  expect(wan.install).not.toHaveBeenCalled();
});

it('keeps 5B as default and picks the Max pair from the actual input', async () => {
  const wan = await mount();
  setPrompt('A red balloon');
  fireEvent.change(screen.getByLabelText('wanVideo.duration'), { target: { value: '4' } });
  await click(/performanceProfile.max/);
  expect(wan.inspect).toHaveBeenLastCalledWith('max-text');
  expect(screen.getByLabelText('wanVideo.duration')).toHaveValue('1');
  expect(button('wanVideo.clip')).toHaveAttribute('aria-pressed', 'true');
  expect(screen.getByText('wanVideo.warning')).toBeInTheDocument();
  expect(screen.getByText(/T2V A14B/)).toBeInTheDocument();
  expect(wan.install).not.toHaveBeenCalled();
  await act(async () => select('image', media('start.png', 'image/png', 1)));
  expect(wan.inspect).toHaveBeenLastCalledWith('max-image');
  expect(screen.getByText(/I2V A14B/)).toBeInTheDocument();
  await click('wanVideo.generate');
  expect(wan.start).toHaveBeenCalledWith(
    expect.objectContaining({
      mode: 'max-image',
      prompt: 'A red balloon',
      image: expect.anything(),
    }),
    8188,
  );
});

it('discards the visible Max file list when an image is added or removed', async () => {
  const wan = await mount();
  wan.inspect.mockImplementation(async (mode) => ({
    ok: true,
    value: { ...ready, missing: [mode + '.safetensors'], downloadBytes: 1234 },
  }));
  await click(/performanceProfile.max/);
  await click('wanVideo.download');
  expect(screen.getByText('max-text.safetensors')).toBeInTheDocument();
  await act(async () => select('image', media('still.png', 'image/png', 2)));
  expect(screen.queryByRole('list')).toBeNull();
  await click('wanVideo.download');
  expect(screen.getByText('max-image.safetensors')).toBeInTheDocument();
  await click(/common.remove/);
  expect(screen.queryByRole('list')).toBeNull();
  expect(wan.inspect).toHaveBeenLastCalledWith('max-text');
  await click(/performanceProfile.quality/);
  expect(wan.inspect).toHaveBeenLastCalledWith('clip');
  expect(wan.install).not.toHaveBeenCalled();
  await click('wanVideo.portrait');
  expect(screen.queryByRole('button', { name: /performanceProfile.max/ })).toBeNull();
});

it('installs only the displayed files after explicit confirmation and allows cancellation', async () => {
  const missing = ['video.safetensors', 'encoder.safetensors'];
  const wan = await mount({ missing: [...missing], downloadBytes: 2_000_000_000 });
  setPrompt('Snow');
  expect(generate()).toBeDisabled();
  expect(wan.install).not.toHaveBeenCalled();
  await click('wanVideo.download');
  await click('common.cancel');
  expect(screen.queryByRole('list')).toBeNull();
  await click('wanVideo.download');
  const displayed = screen.getAllByRole('listitem').map((item) => item.textContent);
  expect(displayed).toEqual(missing);
  expect(wan.install).not.toHaveBeenCalled();

  const transfer = { state: 'downloading', received: 10, total: 2_000_000_000 } as const;
  wan.install.mockResolvedValueOnce({ ok: true, value: transfer });
  wan.download.mockResolvedValueOnce(transfer);
  await click(/^common\.confirm/);
  expect(wan.install).toHaveBeenCalledExactlyOnceWith('clip', displayed);
  expect(screen.getByRole('progressbar')).toBeInTheDocument();
  await click('common.cancel');
  expect(wan.cancelDownload).toHaveBeenCalledOnce();
  await advance(700);
  expect(screen.queryByRole('progressbar')).toBeNull();
  expect(button('wanVideo.download')).toBeEnabled();
});

it('links to the ComfyUI guide and blocks downloads and generation while offline', async () => {
  const wan = await mount({ engine: 'offline', missing: ['video.safetensors'] });
  expect(screen.getByText('wanVideo.offline')).toBeInTheDocument();
  expect(screen.getByRole('link', { name: 'wanVideo.guide' })).toHaveAttribute(
    'href',
    WAN_COMFY_GUIDE,
  );
  setPrompt('Snow');
  expect(generate()).toBeDisabled();
  expect(screen.queryByRole('button', { name: 'wanVideo.download' })).toBeNull();
  expect(wan.install).not.toHaveBeenCalled();
});

it('checks the new mode and discards the previous model confirmation', async () => {
  const wan = await mount({ missing: ['clip.safetensors'], downloadBytes: 1_000_000_000 });
  setPrompt('Snow');
  await click('wanVideo.download');
  expect(screen.getByText('clip.safetensors')).toBeInTheDocument();
  wan.inspect.mockResolvedValueOnce({
    ok: true,
    value: { ...ready, missing: ['portrait.safetensors'], downloadBytes: 3_000_000_000 },
  });
  await click('wanVideo.portrait');
  expect(wan.inspect).toHaveBeenLastCalledWith('portrait');
  expect(button('wanVideo.portrait')).toHaveAttribute('aria-pressed', 'true');
  expect(screen.getByRole('textbox')).toHaveValue('');
  expect(screen.getByLabelText('wanVideo.format')).toHaveValue('square');
  expect(screen.queryByRole('list')).toBeNull();
  await click('wanVideo.download');
  expect(screen.getByRole('listitem')).toHaveTextContent('portrait.safetensors');
  expect(wan.install).not.toHaveBeenCalled();
  await click(/^common\.confirm/);
  expect(wan.install).toHaveBeenCalledExactlyOnceWith('portrait', ['portrait.safetensors']);
});

it('allows an image-only clip, keeps the selection on picker cancel and lets it be removed', async () => {
  await mount();
  select('image', media('still.png', 'image/png', 1));
  expect(generate()).toBeEnabled();
  select('image');
  expect(screen.getByText('still.png')).toBeInTheDocument();
  expect(generate()).toBeEnabled();
  await click('common.remove');
  expect(screen.queryByText('still.png')).toBeNull();
  expect(generate()).toBeDisabled();
});

it('rejects an invalid replacement instead of generating from the previous image', async () => {
  const wan = await mount();
  select('image', media('still.png', 'image/png', 1));
  select('image', media('wrong.gif', 'image/gif', 2));
  expect(screen.getByRole('alert')).toHaveTextContent('wanVideo.invalid');
  expect(screen.queryByText('still.png')).toBeNull();
  expect(generate()).toBeDisabled();
  expect(wan.start).not.toHaveBeenCalled();
  select('image', media('new.jpg', 'image/jpeg', 3));
  expect(screen.queryByRole('alert')).toBeNull();
  expect(generate()).toBeEnabled();
});

it.each([
  ['image', 'face.png', 'image/png'],
  ['audio', 'voice.wav', 'audio/wav'],
] as const)(
  'blocks a portrait with just %s, even with a prompt and consent',
  async (kind, name, type) => {
    await mount();
    await click('wanVideo.portrait');
    setPrompt('Smile');
    select(kind, media(name, type, 1));
    fireEvent.click(consent());
    expect(consent()).toBeChecked();
    expect(generate()).toBeDisabled();
  },
);

it('requires consent for the exact image and audio sent, even after same-name replacements', async () => {
  const wan = await mount();
  await click('wanVideo.portrait');
  select('image', media('face.png', 'image/png', 1));
  select('audio', media('voice.wav', 'audio/wav', 2));
  expect(generate()).toBeDisabled();
  fireEvent.click(consent());
  expect(generate()).toBeEnabled();

  select('image');
  expect(consent()).toBeChecked();
  select('image', media('face.png', 'image/png', 3));
  expect(consent()).not.toBeChecked();
  expect(generate()).toBeDisabled();
  fireEvent.click(consent());
  expect(generate()).toBeEnabled();

  select('audio', media('voice.wav', 'audio/wav', 4));
  expect(consent()).not.toBeChecked();
  expect(generate()).toBeDisabled();
  expect(wan.start).not.toHaveBeenCalled();
  fireEvent.click(consent());
  await click('wanVideo.generate');
  expect(wan.start).toHaveBeenCalledExactlyOnceWith(
    {
      mode: 'portrait',
      prompt: '',
      ratio: 'square',
      seconds: 1,
      quality: false,
      image: { mime: 'image/png', data: Uint8Array.of(3) },
      audio: { mime: 'audio/wav', data: Uint8Array.of(4) },
      consent: true,
    },
    8188,
  );
});

it('polls a prompt-only clip until done and saves the returned MP4 only on request', async () => {
  const wan = await mount();
  const data = Uint8Array.of(7, 8, 9);
  wan.poll
    .mockResolvedValueOnce({ ok: true, value: 'queued' })
    .mockResolvedValueOnce({ ok: true, value: 'running' })
    .mockResolvedValueOnce({ ok: true, value: 'done' });
  wan.video.mockResolvedValueOnce({ ok: true, value: data });
  setPrompt('Snow falls on a lake');
  await click('wanVideo.generate');
  expect(wan.start).toHaveBeenCalledExactlyOnceWith(
    {
      mode: 'clip',
      prompt: 'Snow falls on a lake',
      ratio: 'landscape',
      seconds: 1,
      quality: false,
    },
    8188,
  );
  expect(screen.getByRole('status')).toHaveTextContent('wanVideo.queued');
  expect(button('wanVideo.portrait')).toBeDisabled();
  await advance(2000);
  expect(screen.getByRole('status')).toHaveTextContent('wanVideo.running');
  expect(wan.video).not.toHaveBeenCalled();
  expect(screen.queryByRole('button', { name: 'wanVideo.save' })).toBeNull();
  await advance(2000);
  expect(wan.video).toHaveBeenCalledExactlyOnceWith('job-1');
  expect(saveNativeData).not.toHaveBeenCalled();
  await click('wanVideo.save');
  expect(saveNativeData).toHaveBeenCalledExactlyOnceWith({
    data,
    suggestedName: expect.stringMatching(/\.mp4$/),
  });
  await advance(2000);
  expect(wan.poll.mock.calls).toEqual([['job-1'], ['job-1'], ['job-1']]);
});

it('does not silently condition a text clip on the previous portrait', async () => {
  const wan = await mount();
  await click('wanVideo.portrait');
  select('image', media('portrait.png', 'image/png', 1));
  select('audio', media('voice.wav', 'audio/wav', 2));
  fireEvent.click(consent());
  await click('wanVideo.clip');
  expect(generate()).toBeDisabled();
  setPrompt('A red balloon');
  await click('wanVideo.generate');
  expect(wan.start.mock.calls[0][0]).not.toHaveProperty('image');
  expect(wan.start.mock.calls[0][0]).not.toHaveProperty('audio');
});

it('keeps recovery controls until a legacy job is known to have finished', async () => {
  const wan = await mount({ cancellable: false });
  wan.poll
    .mockResolvedValueOnce({ ok: true, value: 'running' })
    .mockResolvedValueOnce({ ok: false, error: 'offline' })
    .mockResolvedValueOnce({ ok: true, value: 'done' });
  wan.video.mockResolvedValueOnce({ ok: false, error: 'failed' });
  setPrompt('A balloon');
  await click('wanVideo.generate');
  expect(screen.queryByRole('button', { name: 'common.close' })).toBeNull();
  await advance(2000);
  expect(screen.queryByRole('button', { name: 'common.close' })).toBeNull();
  expect(wan.forget).not.toHaveBeenCalled();
  await click('common.retry');
  await click('common.close');
  expect(wan.forget).toHaveBeenCalledExactlyOnceWith('job-1');
  expect(generate()).toBeEnabled();
});

it('stops polling a cancelled generation', async () => {
  const wan = await mount();
  setPrompt('Snow');
  await click('wanVideo.generate');
  await click('common.cancel');
  expect(wan.cancel).toHaveBeenCalledExactlyOnceWith('job-1');
  expect(generate()).toBeEnabled();
  await advance(4000);
  expect(wan.poll).toHaveBeenCalledExactlyOnceWith('job-1');
  expect(wan.video).not.toHaveBeenCalled();
});
