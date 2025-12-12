// remote-file-drive.ts
import { Contents, ServerConnection } from '@jupyterlab/services';

import { URLExt } from '@jupyterlab/coreutils';
import { ISignal, Signal } from '@lumino/signaling';

export interface IRemoteFileDriveOptions {
  /**
   * Base URL of the Django backend (e.g., 'http://localhost:8000')
   */
  baseUrl: string;

  /**
   * Function to retrieve a valid JWT token.
   */
  getJwtToken: () => Promise<string>;

  /**
   * Optional extra headers.
   */
  headers?: Record<string, string>;
}

interface IFileEntry {
  id: string;
  name: string; // full path used as name, e.g., "notebooks/hello.ipynb"
  file_size: number;
  mime_type: string;
  is_public: boolean;
  storage_backend: string;
  owner: any;
  created_at: string;
  updated_at: string;
  download_url: string;
}

/**
 * A JupyterLab IDrive implementation backed by a Django file management API.
 * Uses flat storage with path-as-filename to simulate hierarchy.
 */
export class RemoteFileDrive implements Contents.IDrive {
  readonly serverSettings: ServerConnection.ISettings;

  private _baseUrl: string;
  private _getJwtToken: () => Promise<string>;
  private _headers: Record<string, string>;
  private _isDisposed = false;
  private _fileChanged = new Signal<this, Contents.IChangedArgs>(this);

  constructor(options: IRemoteFileDriveOptions) {
    this._baseUrl = URLExt.parse(options.baseUrl).host;
    this._getJwtToken = options.getJwtToken;
    this._headers = options.headers ?? {};
    this.serverSettings = ServerConnection.makeSettings({
      baseUrl: this._baseUrl
    });
  }

  /**
   * The name of the drive.
   */
  get name(): string {
    return 'remote-file-drive';
  }

  /**
   * Whether the drive is disposed.
   */
  get isDisposed(): boolean {
    return this._isDisposed;
  }

  /**
   * A signal emitted when a file changes.
   */
  get fileChanged(): ISignal<this, Contents.IChangedArgs> {
    return this._fileChanged;
  }

  /**
   * Dispose the drive.
   */
  dispose(): void {
    if (this.isDisposed) {
      return;
    }
    this._isDisposed = true;
    Signal.clearData(this);
  }
  // --------------------------------------------------------------------------

  // Helper: fetch single file by name (path)

  // --------------------------------------------------------------------------

  private async _fetchFileEntryByName(
    path: string,
    includePublicFallback = true
  ): Promise<IFileEntry> {
    const token = await this._getJwtToken().catch(() => null);
    const authHeaders: Record<string, string> = { ...this._headers };
    if (token) {
      authHeaders.Authorization = `Bearer ${token}`;
    }
    // Try authenticated request first
    const url = `${this._baseUrl}/api/v1/files/get_by_name?name=${encodeURIComponent(path)}`;
    const res = await fetch(url, { headers: authHeaders });

    if (res.ok) {
      return await res.json();
    }
    // Re-throw as ResponseError or generic error
    if (res.status === 404) {
      throw new Error(`File not found: ${path}`);
    }
    throw new ServerConnection.ResponseError(res);
  }

  // --------------------------------------------------------------------------
  // IDrive Methods
  // --------------------------------------------------------------------------

  async get(
    path: string,
    options?: Contents.IFetchOptions
  ): Promise<Contents.IModel> {
    if (this.isDisposed) {
      throw new Error('Drive is disposed.');
    }
    const includeContent = options?.content ?? true;
    const entry = await this._fetchFileEntryByName(path, true);
    return this._toFileModel(entry, includeContent);
  }

  async newUntitled(
    options: Contents.ICreateOptions = {}
  ): Promise<Contents.IModel> {
    if (this.isDisposed) {
      throw new Error('Drive is disposed.');
    }
    const parentPath = options.path ?? '';
    const type = options.type ?? 'file';
    const ext = options.ext ?? (type === 'notebook' ? '.ipynb' : '');
    let name = `untitled${ext}`;

    if (!name.endsWith(ext)) {
      name += ext;
    }

    let fullPath = parentPath
      ? `${parentPath}/${name}`.replace(/^\/+/, '')
      : name;

    // Avoid name collision

    let counter = 1;

    while (await this._fileExists(fullPath)) {
      const base = name.slice(0, -ext.length);

      fullPath = parentPath
        ? `${parentPath}/${base}${counter}${ext}`.replace(/^\/+/, '')
        : `${base}${counter}${ext}`;
      counter++;
    }

    let content: any;
    let format: Contents.FileFormat;
    let mimeType = 'text/plain';
    if (type === 'notebook') {
      content = { cells: [], metadata: {}, nbformat: 4, nbformat_minor: 5 };
      format = 'json';
      mimeType = 'application/json';
    } else {
      content = '';
      format = 'text';
    }

    const model: Contents.IModel = {
      type: type as any,
      format,
      name: fullPath.split('/').pop()!,
      path: fullPath,
      content,
      writable: true,
      created: new Date().toISOString(),
      last_modified: new Date().toISOString(),
      mimetype: mimeType
    };
    return this.save(fullPath, model);
  }

  async save(
    path: string,
    model: Partial<Contents.IModel>
  ): Promise<Contents.IModel> {
    if (this.isDisposed) {
      throw new Error('Drive is disposed.');
    }
    const oldValue = await this.get(path, { content: false }).catch(() => null);
    const token = await this._getJwtToken();
    const formData = new FormData();

    let blob: Blob;
    if (model.type === 'notebook') {
      blob = new Blob([JSON.stringify(model.content)], {
        type: 'application/json'
      });
    } else {
      blob = new Blob([String(model.content)], {
        type: model.mimetype || 'text/plain'
      });
    }
    formData.append('file', blob, path);
    formData.append('name', path);
    formData.append('is_public', 'false');

    const res = await fetch(`${this._baseUrl}/api/v1/files/upload/`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      body: formData
    });

    if (!res.ok) {
      throw new ServerConnection.ResponseError(res);
    }

    const entry: IFileEntry = await res.json();
    const result = this._toFileModel(entry, false);
    this._emitChange(path, oldValue ? 'save' : 'new', oldValue);
    return result;
  }

  async delete(path: string): Promise<void> {
    if (this.isDisposed) {
      throw new Error('Drive is disposed.');
    }
    const entry = await this._fetchFileEntryByName(path, false); // must be owned file
    const oldValue = this._toFileModel(entry, false);
    const token = await this._getJwtToken();
    const authHeaders = { ...this._headers, Authorization: `Bearer ${token}` };
    const delRes = await fetch(`${this._baseUrl}/api/v1/files/${entry.id}/`, {
      method: 'DELETE',
      headers: authHeaders
    });

    if (!delRes.ok) {
      throw new ServerConnection.ResponseError(delRes);
    }
    this._emitChange(path, 'delete', oldValue);
  }

  async rename(oldPath: string, newPath: string): Promise<Contents.IModel> {
    if (this.isDisposed) {
      throw new Error('Drive is disposed.');
    }
    const entry = await this._fetchFileEntryByName(oldPath, false);
    const oldValue = this._toFileModel(entry, false);
    const token = await this._getJwtToken();
    const authHeaders = {
      ...this._headers,
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json'
    };
    const patchRes = await fetch(`${this._baseUrl}/api/v1/files/${entry.id}/`, {
      method: 'PATCH',
      headers: authHeaders,
      body: JSON.stringify({ name: newPath })
    });

    if (!patchRes.ok) {
      throw new ServerConnection.ResponseError(patchRes);
    }

    const updatedEntry: IFileEntry = await patchRes.json();
    const result = this._toFileModel(updatedEntry, false);
    this._emitChange(oldPath, 'delete', oldValue);
    this._emitChange(newPath, 'new');
    return result;
  }

  async copy(fromFile: string, toDir: string): Promise<Contents.IModel> {
    if (this.isDisposed) {
      throw new Error('Drive is disposed.');
    }
    const token = await this._getJwtToken();
    const authHeaders = { ...this._headers, Authorization: `Bearer ${token}` };
    const src = await this._fetchFileEntryByName(fromFile, true);
    const downloadRes = await fetch(
      `${this._baseUrl}/api/v1/files/${src.id}/download/`,
      {
        headers: authHeaders
      }
    );
    if (!downloadRes.ok) {
      throw new ServerConnection.ResponseError(downloadRes);
    }
    const blob = await downloadRes.blob();
    const baseName = fromFile.split('/').pop()!;
    let newName = baseName;
    let counter = 1;
    let destPath = toDir ? `${toDir}/${newName}`.replace(/^\/+/, '') : newName;
    while (await this._fileExists(destPath)) {
      const extIndex = baseName.lastIndexOf('.');
      const namePart = extIndex > 0 ? baseName.slice(0, extIndex) : baseName;
      const extPart = extIndex > 0 ? baseName.slice(extIndex) : '';
      newName = `${namePart}-copy${counter}${extPart}`;
      destPath = toDir ? `${toDir}/${newName}`.replace(/^\/+/, '') : newName;
      counter++;
    }

    const formData = new FormData();
    formData.append('file', blob, destPath);
    formData.append('name', destPath);
    formData.append('is_public', 'false');
    const uploadRes = await fetch(`${this._baseUrl}/api/v1/files/upload/`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      body: formData
    });
    if (!uploadRes.ok) {
      throw new ServerConnection.ResponseError(uploadRes);
    }
    const newEntry: IFileEntry = await uploadRes.json();
    const result = this._toFileModel(newEntry, false);
    this._emitChange(destPath, 'new');
    return result;
  }

  async getDownloadUrl(path: string): Promise<string> {
    if (this.isDisposed) {
      throw new Error('Drive is disposed.');
    }
    const entry = await this._fetchFileEntryByName(path, true);
    return `${this._baseUrl}/api/v1/files/${entry.id}/download/`;
  }

  // --------------------------------------------------------------------------
  // Checkpoint methods (not supported)
  // --------------------------------------------------------------------------

  async createCheckpoint(path: string): Promise<Contents.ICheckpointModel> {
    throw new Error('Checkpoints are not supported by this drive.');
  }

  async deleteCheckpoint(path: string, checkpointId: string): Promise<void> {
    throw new Error('Checkpoints are not supported by this drive.');
  }

  async listCheckpoints(path: string): Promise<Contents.ICheckpointModel[]> {
    return [];
  }

  async restoreCheckpoint(path: string, checkpointId: string): Promise<void> {
    throw new Error('Checkpoints are not supported by this drive.');
  }

  // --------------------------------------------------------------------------
  // Private Helpers
  // --------------------------------------------------------------------------

  private async _fileExists(path: string): Promise<boolean> {
    try {
      await this._fetchFileEntryByName(path, true);
      return true;
    } catch {
      return false;
    }
  }
  private _toFileModel(
    entry: IFileEntry,
    includeContent: boolean
  ): Contents.IModel {
    const isNotebook =
      entry.mime_type === 'application/json' || entry.name.endsWith('.ipynb');
    const type: Contents.ContentType = isNotebook ? 'notebook' : 'file';
    const format: Contents.FileFormat = isNotebook ? 'json' : 'text';

    const model: Contents.IModel = {
      name: entry.name.split('/').pop()!,
      path: entry.name,
      type,
      format,
      writable: true,
      created: entry.created_at,
      last_modified: entry.updated_at,
      mimetype:
        entry.mime_type || (isNotebook ? 'application/json' : 'text/plain'),
      content: includeContent ? null : undefined // Let Jupyter request content separately
    };

    return model;
  }

  private _emitChange(
    path: string,
    type: 'new' | 'delete' | 'rename' | 'save',
    oldValue: Contents.IModel | null = null
  ): void {
    if (this.isDisposed) {
      return;
    }
    this._fileChanged.emit({ type, oldValue, newValue: null });
  }
}
