/**
 * StorageService — registry of storage devices → providers.
 *
 * Built once from `config.storageDevices[]` at app init. Owns the device
 * list (safe, public shape) and routes `browse`/provider access by device id.
 */
import { createHash } from 'node:crypto';
import { assertSafeRelativePath, StorageError, type StorageDeviceConfig, type StorageEntry, type StorageProvider } from './types.js';
import { createStorageProvider } from './createStorageProvider.js';

/**
 * The device shape we expose to the UI / API. Crucially this NEVER includes
 * secret-bearing fields (accessKeyEnv/secretKeyEnv are env var NAMES, but we
 * still keep them internal-only and return the safe subset here).
 */
export interface PublicStorageDevice {
  id: string;
  label: string;
  kind: StorageDeviceConfig['kind'];
  default: boolean;
}

export type { StorageEntry };

const paperRoot = '.cl-private-papers';

function sharedPath(path: string): string {
  assertSafeRelativePath(path);
  const first = path.replaceAll('\\', '/').split('/').find(Boolean);
  if (first === paperRoot) throw new StorageError('ACCESS_DENIED', 'Private paper storage.');
  return path;
}

export class StorageService {
  private readonly providers = new Map<string, StorageProvider>();
  private readonly devices: StorageDeviceConfig[];

  constructor(
    devices: StorageDeviceConfig[],
    factory: (device: StorageDeviceConfig) => StorageProvider = createStorageProvider,
  ) {
    this.devices = devices;
    for (const device of devices) {
      this.providers.set(device.id, factory(device));
    }
  }

  /** Safe, public description of every configured device. */
  listDevices(): PublicStorageDevice[] {
    return this.devices.map((d) => ({
      id: d.id,
      label: d.label,
      kind: d.kind,
      default: d.default ?? false,
    }));
  }

  has(id: string): boolean {
    return this.providers.has(id);
  }

  /** The device that large/emitted artifacts are written to by default. */
  defaultDeviceId(): string {
    const def = this.devices.find((d) => d.default === true);
    const fallback = this.devices[0];
    const id = def?.id ?? fallback?.id;
    if (!id) {
      throw new StorageError('MISSING_CONFIG', 'no storage device configured for analysis artifact persistence');
    }
    return id;
  }

  /** Full device configs (for writing artifacts to a device). */
  allDeviceConfigs(): StorageDeviceConfig[] {
    return this.devices;
  }

  private device(id: string): StorageProvider {
    const provider = this.providers.get(id);
    if (!provider) {
      throw new StorageError('NOT_FOUND', `storage device not found: ${id}`);
    }
    return provider;
  }

  /** Raw device operations available to general storage callers. */
  getProvider(id: string): StorageProvider {
    const device = this.device(id);
    return {
      kind: device.kind,
      list: async path => (await device.list(sharedPath(path))).filter(e => e.name !== paperRoot),
      stat: async path => device.stat(sharedPath(path)),
      read: async path => device.read(sharedPath(path)),
      write: async (path, stream) => device.write(sharedPath(path), stream),
      delete: async path => {
        if (!path.replace(/[/\\]/g, '')) throw new StorageError('ACCESS_DENIED', 'Cannot delete a device root.');
        return device.delete(sharedPath(path));
      },
    };
  }

  /** A single actor-scoped immutable PDF. Callers must authorize its source revision first. */
  paperFile(deviceId: string, owner: string, digest: string) {
    if (!owner || !/^[a-f0-9]{64}$/.test(digest)) throw new Error('Invalid paper storage key.');
    const userKey = createHash('sha256').update(owner).digest('hex');
    const key = [paperRoot, userKey, digest + '.pdf'].join('/');
    const device = this.device(deviceId);
    return {
      read: () => device.read(key),
      write: (bytes: NodeJS.ReadableStream) => device.write(key, bytes),
    };
  }

  async browse(id: string, path = ''): Promise<StorageEntry[]> {
    return this.getProvider(id).list(path);
  }
}