import { describe, expect, it, vi } from 'vitest';
// @ts-expect-error The Node launcher is plain JavaScript.
import { checkDevPorts, devInstancePorts } from '../../scripts/dev.mjs';

describe('VoiceCheap Local dev preflight', () => {
  it('checks the proxy and renderer, never the installed backend', () => {
    expect(devInstancePorts({})).toEqual([49373, 49372]);
    expect(
      devInstancePorts({
        VOICECHEAP_LOCAL_UI_PORT: '4100',
        VOICECHEAP_LOCAL_ELECTRON_PROXY_PORT: '4200',
      }),
    ).toEqual([4200, 4100]);
    expect(devInstancePorts({ VOICECHEAP_LOCAL_ELECTRON_PROXY_PORT: '0' })).toEqual([49372]);
  });

  it('ignores legacy routing, even an inherited multiple-instance flag', async () => {
    const check = vi.fn();
    await checkDevPorts(
      [],
      {
        VOICESTUDIO_UI_PORT: '3902',
        OMNIVOICE_UI_PORT: '3902',
        VOICESTUDIO_ELECTRON_PROXY_PORT: '3903',
        VOICESTUDIO_ALLOW_MULTIPLE_INSTANCES: '1',
      },
      check,
    );
    expect(check).toHaveBeenCalledExactlyOnceWith([49373, 49372]);
  });

  it('checks only the proxy in preview and allows a dynamic proxy', async () => {
    const check = vi.fn();
    await checkDevPorts(['preview'], {}, check);
    await checkDevPorts(['preview'], { VOICECHEAP_LOCAL_ELECTRON_PROXY_PORT: '0' }, check);
    expect(check).toHaveBeenCalledExactlyOnceWith([49373]);
  });

  it.each(['darwin', 'linux', 'win32'])(
    'propagates a port conflict without stopping apps on %s',
    async (platform) => {
      vi.spyOn(process, 'platform', 'get').mockReturnValue(platform as NodeJS.Platform);
      const signal = vi.spyOn(process, 'kill').mockImplementation(() => {
        throw new Error('unexpected signal');
      });
      try {
        const probe = vi.fn().mockRejectedValue(new Error('port occupied'));
        await expect(checkDevPorts([], {}, probe)).rejects.toThrow('port occupied');
        expect(probe).toHaveBeenCalledOnce();
        expect(signal).not.toHaveBeenCalled();
      } finally {
        vi.restoreAllMocks();
      }
    },
  );
});

it('web dev checks its renderer port only, as dev:api can already be running', async () => {
  const check = vi.fn();
  await checkDevPorts(['web'], { OMNIVOICE_UI_PORT: '3901' }, check);
  expect(check).toHaveBeenCalledExactlyOnceWith([49371]);
});
