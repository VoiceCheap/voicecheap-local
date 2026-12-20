import { expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const mocks = vi.hoisted(() => {
  const resized = {
    addRepresentation: vi.fn(),
    setTemplateImage: vi.fn(),
    toPNG: vi.fn(() => Buffer.from('retina')),
  };
  const source = { resize: vi.fn(() => resized), toPNG: vi.fn(() => Buffer.from('icon')) };
  return { source, resized, createFromPath: vi.fn(() => source) };
});
vi.mock('electron', () => ({ nativeImage: { createFromPath: mocks.createFromPath } }));
import { createTrayIcon } from './tray-icon';

const icons = resolve(import.meta.dirname, '../../build/icons');

it('keeps the original paths on the app tile and both transparent macOS templates', () => {
  const logo = readFileSync(resolve(import.meta.dirname, '../../public/favicon.svg'), 'utf8');
  const normal = readFileSync(resolve(icons, 'trayTemplate.svg'), 'utf8');
  const recording = readFileSync(resolve(icons, 'trayRecordingTemplate.svg'), 'utf8');
  const paths = (svg: string) =>
    [...svg.matchAll(/<path\b[^>]*\bd="([^"]+)"/g)].map((match) => match[1]);
  const source = readFileSync(resolve(import.meta.dirname, '../../public/brand/emblem-light.svg'), 'utf8');
  const emblem = paths(source);
  expect(emblem).toHaveLength(2);
  for (const template of [logo, normal, recording]) {
    expect(template).toContain('<title>VoiceCheapStudio</title>');
    expect(template).toContain('viewBox="0 0 128 128"');
    expect(paths(template)).toEqual(emblem);
  }
  expect(logo).toContain('<rect');
  expect(logo).toContain('fill="#09090b"');
  expect(logo).toContain('fill="#f7f7f7"');
  for (const template of [normal, recording]) {
    expect(template).not.toContain('<rect');
    expect(template).toContain('fill="#ffffff"');
  }
  expect(normal).not.toContain('<circle');
  expect(recording.match(/<circle\b/g)).toHaveLength(1);
  expect(recording).toContain('<circle cx="110" cy="110" r="16" fill="#ffffff"');
});

it.each([
  ['trayTemplate.png', 'trayRecordingTemplate.png', 40, 40],
  ['32x32.png', 'tray-recording.png', 32, 32],
] as const)('ships distinct RGBA images for %s and %s', (idle, live, idleSize, liveSize) => {
  const image = (name: string, size: number) => {
    const png = readFileSync(resolve(icons, name));
    expect(png.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a');
    expect(png.toString('ascii', 12, 16)).toBe('IHDR');
    expect(png.readUInt32BE(16)).toBe(size);
    expect(png.readUInt32BE(20)).toBe(size);
    expect(png[25]).toBe(6); // Truecolor with alpha for a transparent tray background.
    expect(png.includes('IDAT')).toBe(true);
    expect(png.subarray(-8, -4).toString('ascii')).toBe('IEND');
    return png;
  };
  expect(image(idle, idleSize).equals(image(live, liveSize))).toBe(false);
});

it.each([
  ['32x32.png', 'trayTemplate.png'],
  ['tray-recording.png', 'trayRecordingTemplate.png'],
])('uses a tintable 18-point macOS template for %s', (file, template) => {
  mocks.createFromPath.mockClear();
  mocks.source.resize.mockClear();
  mocks.resized.setTemplateImage.mockClear();
  mocks.resized.addRepresentation.mockClear();
  createTrayIcon(file, 'darwin');
  expect(mocks.createFromPath).toHaveBeenCalledWith(template);
  expect(mocks.source.resize).toHaveBeenCalledWith({ width: 18, height: 18, quality: 'best' });
  expect(mocks.source.resize).toHaveBeenCalledWith({ width: 36, height: 36, quality: 'best' });
  expect(mocks.resized.addRepresentation).toHaveBeenCalledWith({
    scaleFactor: 2,
    buffer: Buffer.from('retina'),
  });
  expect(mocks.resized.setTemplateImage).toHaveBeenCalledWith(true);
});

it('rejects an unknown macOS tray state instead of showing the idle glyph', () => {
  expect(() => createTrayIcon('tray-error.png', 'darwin')).toThrow(
    'Unsupported macOS tray icon: tray-error.png',
  );
});

it.each(['win32', 'linux'] as const)('preserves the existing %s tray image', (platform) => {
  mocks.createFromPath.mockClear();
  mocks.source.resize.mockClear();
  for (const file of ['32x32.png', 'tray-recording.png']) {
    expect(createTrayIcon(file, platform)).toBe(mocks.source);
    expect(mocks.createFromPath).toHaveBeenLastCalledWith(file);
  }
  expect(mocks.source.resize).not.toHaveBeenCalled();
});
