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
   * Optional extra headers.
   */
  headers?: Record<string, string>;
}

// Interfaces matching the new API specification
interface IFileEntry {
  id: string;
  name: string; // filename only (not full path)
  path: string; // full path
  file_size: number;
  formatted_file_size: string;
  mime_type: string;
  is_public: boolean;
  storage_backend: string;
  owner: any;
  folder: string | null; // folder UUID
  folder_name: string;
  created_at: string;
  updated_at: string;
  download_url: string;
}

interface IFolderEntry {
  id: string;
  name: string; // folder name only
  path: string; // full path
  owner: any;
  parent: string | null; // parent folder UUID
  is_public: boolean;
  created_at: string;
  updated_at: string;
  children_count: {
    files: number;
    folders: number;
    total: number;
  };
}

interface IPathApiResponse {
  path: string;
  files: IFileEntry[];
  folders: IFolderEntry[];
}

interface IPathGetResponse {
  type: 'file' | 'folder';
  data: IFileEntry | IFolderEntry;
}

/**
 * A JupyterLab IDrive implementation backed by a Django file management API.
 * Uses path-based operations instead of ID-based operations.
 */
export class RemoteFileDrive implements Contents.IDrive {
  readonly serverSettings: ServerConnection.ISettings;

  private _baseUrl: string;
  private _headers: Record<string, string>;
  private _isDisposed = false;
  private _fileChanged = new Signal<this, Contents.IChangedArgs>(this);

  constructor(options: IRemoteFileDriveOptions) {
    this._baseUrl = options.baseUrl;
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
  // Configuration and Token Management
  // --------------------------------------------------------------------------

  // Store configuration externally set
  private _externalToken: string | null = null;
  private _externalBaseUrl: string | null = null;

  /**
   * Method for external application to set the authentication token
   */
  public setToken(token: string): void {
    this._externalToken = token;
  }

  /**
   * Method for external application to set the base URL
   */
  public setBaseUrl(url: string): void {
    this._externalBaseUrl = url;
  }

  /**
   * Main method to retrieve JWT token
   * Only uses externally set token
   */
  private async _getJwtToken(): Promise<string | null> {
    return this._externalToken;
  }

  /**
   * Get the effective base URL
   * Priority: 1) External set URL, 2) Configured URL
   */
  private _getEffectiveBaseUrl(): string {
    return this._externalBaseUrl || this._baseUrl;
  }

  /**
   * Fetch file or folder by path using the new path-based API.
   */
  private async _fetchByPath(
    path: string,
    includePublicFallback = true
  ): Promise<IPathGetResponse> {
    const token = await this._getJwtToken();
    const authHeaders: Record<string, string> = { ...this._headers };
    if (token) {
      authHeaders.Authorization = `Bearer ${token}`;
    }

    // Normalize the path to match the API expectation
    const normalizedPath = this._normalizePath(path);
    const encodedPath = this._encodePath(normalizedPath);

    // Use the effective base URL which can be overridden externally
    const effectiveBaseUrl = this._getEffectiveBaseUrl();
    // Construct the URL with the encoded path
    const apiUrl = `${effectiveBaseUrl}/api/v1/path/${encodedPath}`;
    const res = await fetch(apiUrl, { headers: authHeaders });

    if (res.ok) {
      const response: IPathGetResponse = await res.json();
      return response;
    }

    // Handle different error statuses
    if (res.status === 404) {
      throw new Error(`Path not found: ${path}`);
    }

    if (res.status === 403) {
      throw new Error(`Access denied to path: ${path}`);
    }

    // For all other errors, throw a response error
    throw new ServerConnection.ResponseError(res, await res.text());
  }

  /**
   * List contents at a given path using the new path-based API.
   */
  private async _listContentsAtPath(path: string): Promise<IPathApiResponse> {
    const token = await this._getJwtToken();
    const authHeaders: Record<string, string> = { ...this._headers };
    if (token) {
      authHeaders.Authorization = `Bearer ${token}`;
    }

    // Normalize the path for the query parameter
    const normalizedPath = this._normalizePath(path);
    const effectiveBaseUrl = this._getEffectiveBaseUrl();
    const url = `${effectiveBaseUrl}/api/v1/path/?path=${encodeURIComponent(normalizedPath)}`;
    const res = await fetch(url, { headers: authHeaders });

    if (res.ok) {
      const response: IPathApiResponse = await res.json();
      return response;
    }

    if (res.status === 404) {
      throw new Error(`Directory not found: ${path}`);
    }

    if (res.status === 403) {
      throw new Error(`Access denied to directory: ${path}`);
    }

    throw new ServerConnection.ResponseError(res, await res.text());
  }

  /**
   * Encode path to handle special characters properly
   */
  private _encodePath(path: string): string {
    // Remove leading slash if present for encoding
    let pathToEncode = path.startsWith('/') ? path.substring(1) : path;
    // Encode the path components separately to preserve path separators
    const components = pathToEncode.split('/');
    return components.map(component => encodeURIComponent(component)).join('/');
  }

  /**
   * Normalize path by ensuring it starts with '/' and doesn't double slash
   */
  private _normalizePath(path: string): string {
    if (!path) {
      return '/';
    }
    let normalized = path.startsWith('/') ? path : `/${path}`;
    // Remove duplicate slashes
    normalized = normalized.replace(/\/+/g, '/');
    return normalized;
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

    const includeContent = options?.content ?? false; // JupyterLab typically gets content separately
    const normalizedPath = this._normalizePath(path);

    try {
      const response = await this._fetchByPath(normalizedPath, true);

      if (response.type === 'folder') {
        // Return folder model
        const folder = response.data as IFolderEntry;
        const contents = options?.content
          ? await this._getFolderContents(folder)
          : undefined;

        return {
          name: folder.name,
          path: folder.path,
          type: 'directory',
          format: 'json',
          content: contents,
          writable: true,
          created: folder.created_at,
          last_modified: folder.updated_at,
          mimetype: ''
        };
      } else {
        // Return file model
        const file = response.data as IFileEntry;
        let content = null;

        if (includeContent) {
          // Only fetch content if explicitly requested
          content = await this._getFileContent(file.download_url);
        }

        return this._toFileModel(file, includeContent ? content : null);
      }
    } catch (error) {
      if (error instanceof Error && error.message.includes('not found')) {
        // If the path doesn't exist, check if it's a directory by listing its parent
        const parentPath =
          normalizedPath.substring(0, normalizedPath.lastIndexOf('/')) || '/';
        if (parentPath === '/') {
          // Root directory always exists conceptually
          return {
            name: '',
            path: '/',
            type: 'directory',
            format: 'json',
            content: [],
            writable: true,
            created: new Date().toISOString(),
            last_modified: new Date().toISOString(),
            mimetype: ''
          };
        }

        try {
          // const parentContents = await this._listContentsAtPath(parentPath);
          // If we reach here, the parent exists but the requested path doesn't
          throw new Error(`Path not found: ${path}`);
        } catch (parentError) {
          // If parent doesn't exist either, throw the original error
          throw error;
        }
      }
      throw error;
    }
  }

  async newUntitled(
    options: Contents.ICreateOptions = {}
  ): Promise<Contents.IModel> {
    if (this.isDisposed) {
      throw new Error('Drive is disposed.');
    }

    const parentPath = this._normalizePath(options.path || '/');
    const type = options.type || 'file';
    const ext = options.ext || (type === 'notebook' ? '.ipynb' : '');
    let name = `untitled${ext}`;

    if (!name.endsWith(ext)) {
      name += ext;
    }

    let fullPath = parentPath === '/' ? `/${name}` : `${parentPath}/${name}`;

    // Avoid name collision
    let counter = 1;
    while (await this._itemExists(fullPath)) {
      const extIndex = name.lastIndexOf('.');
      const base = extIndex > 0 ? name.slice(0, extIndex) : name;
      const extension = extIndex > 0 ? name.slice(extIndex) : '';
      fullPath =
        parentPath === '/'
          ? `/${base}${counter}${extension}`
          : `${parentPath}/${base}${counter}${extension}`;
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

    // If this is a directory type, create folder instead
    if (type === 'directory') {
      return this._createNewFolder(fullPath);
    }

    return this.save(fullPath, model);
  }

  async save(
    path: string,
    model: Partial<Contents.IModel>
  ): Promise<Contents.IModel> {
    if (this.isDisposed) {
      throw new Error('Drive is disposed.');
    }

    const normalizedPath = this._normalizePath(path);
    const oldValue = await this.get(path, { content: false }).catch(() => null);

    const token = await this._getJwtToken();
    const formData = new FormData();

    // Prepare the file content
    let blob: Blob;
    if (model.type === 'notebook') {
      blob = new Blob([JSON.stringify(model.content, null, 2)], {
        type: 'application/json'
      });
    } else if (model.format === 'json') {
      blob = new Blob([JSON.stringify(model.content)], {
        type: 'application/json'
      });
    } else {
      blob = new Blob([String(model.content || '')], {
        type: model.mimetype || 'text/plain'
      });
    }

    formData.append('file', blob, path.split('/').pop() || 'file');
    formData.append('name', path.split('/').pop() || 'file');
    formData.append(
      'path',
      normalizedPath.substring(0, normalizedPath.lastIndexOf('/')) || '/'
    );

    // Construct upload URL with path query parameter
    const effectiveBaseUrl = this._getEffectiveBaseUrl();
    const uploadUrl = `${effectiveBaseUrl}/api/v1/path/upload/`;

    // Create headers with authorization if token exists
    const headers: Record<string, string> = { ...this._headers };
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }

    const res = await fetch(uploadUrl, {
      method: 'POST',
      headers: headers,
      body: formData
    });

    if (!res.ok) {
      const errorText = await res.text();
      throw new ServerConnection.ResponseError(res, errorText);
    }

    const entry: IFileEntry = await res.json();
    const result = this._toFileModel(entry, model.content); // Pass content if we have it
    this._emitChange(path, oldValue ? 'save' : 'new', oldValue);
    return result;
  }

  async delete(path: string): Promise<void> {
    if (this.isDisposed) {
      throw new Error('Drive is disposed.');
    }

    const normalizedPath = this._normalizePath(path);

    // Get the current model to emit change event
    const oldValue = await this.get(path, { content: false }).catch(() => null);

    // Perform the delete operation using the correct API endpoint
    const token = await this._getJwtToken();
    const authHeaders: Record<string, string> = { ...this._headers };
    if (token) {
      authHeaders.Authorization = `Bearer ${token}`;
    }

    // Use the proper DELETE endpoint with the delete=1 parameter
    const encodedPath = this._encodePath(normalizedPath);
    const effectiveBaseUrl = this._getEffectiveBaseUrl();
    const deleteUrl = `${effectiveBaseUrl}/api/v1/path/${encodedPath}?delete=1`;

    const res = await fetch(deleteUrl, {
      method: 'DELETE',
      headers: authHeaders
    });

    if (!res.ok) {
      const errorText = await res.text();
      throw new ServerConnection.ResponseError(res, errorText);
    }

    this._emitChange(path, 'delete', oldValue);
  }

  async rename(oldPath: string, newPath: string): Promise<Contents.IModel> {
    if (this.isDisposed) {
      throw new Error('Drive is disposed.');
    }

    const normalizedOldPath = this._normalizePath(oldPath);
    const normalizedNewPath = this._normalizePath(newPath);

    const oldValue = await this.get(oldPath, { content: false }).catch(
      () => null
    );

    // Use the move/copy endpoint to rename
    const token = await this._getJwtToken();
    const authHeaders: Record<string, string> = { ...this._headers };
    if (token) {
      authHeaders.Authorization = `Bearer ${token}`;
    }
    authHeaders['Content-Type'] = 'application/json';

    const effectiveBaseUrl = this._getEffectiveBaseUrl();
    const moveCopyUrl = `${effectiveBaseUrl}/api/v1/path/move_copy/`;
    const moveBody = {
      source_path: normalizedOldPath,
      destination_path: normalizedNewPath,
      operation: 'move'
    };

    const res = await fetch(moveCopyUrl, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify(moveBody)
    });

    if (!res.ok) {
      const errorText = await res.text();
      throw new ServerConnection.ResponseError(res, errorText);
    }

    const result = await res.json();

    // Determine what was renamed and return appropriate model
    if (result.file) {
      // File was renamed
      const fileEntry: IFileEntry = result.file;
      const newModel = this._toFileModel(fileEntry, null); // No content for rename
      this._emitChange(oldPath, 'delete', oldValue);
      this._emitChange(newPath, 'new');
      return newModel;
    } else if (result.result && result.result.copied_folder) {
      // Folder was renamed - note that for a true rename/move, the response would be different
      const folderEntry: IFolderEntry = result.result.copied_folder;
      const newModel: Contents.IModel = {
        name: folderEntry.name,
        path: folderEntry.path,
        type: 'directory',
        format: 'json',
        content: undefined, // Don't load content for rename
        writable: true,
        created: folderEntry.created_at,
        last_modified: folderEntry.updated_at,
        mimetype: ''
      };
      this._emitChange(oldPath, 'delete', oldValue);
      this._emitChange(newPath, 'new');
      return newModel;
    }

    throw new Error('Rename operation did not return expected result');
  }

  async copy(fromFile: string, toDir: string): Promise<Contents.IModel> {
    if (this.isDisposed) {
      throw new Error('Drive is disposed.');
    }

    const normalizedFromPath = this._normalizePath(fromFile);
    const normalizedToDir = this._normalizePath(toDir);

    // Use the move/copy endpoint to copy
    const token = await this._getJwtToken();
    const authHeaders: Record<string, string> = { ...this._headers };
    if (token) {
      authHeaders.Authorization = `Bearer ${token}`;
    }
    authHeaders['Content-Type'] = 'application/json';

    const effectiveBaseUrl = this._getEffectiveBaseUrl();
    const moveCopyUrl = `${effectiveBaseUrl}/api/v1/path/move_copy/`;
    const moveBody = {
      source_path: normalizedFromPath,
      destination_path: normalizedToDir, // Will copy INTO this directory
      operation: 'copy'
    };

    const res = await fetch(moveCopyUrl, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify(moveBody)
    });

    if (!res.ok) {
      const errorText = await res.text();
      throw new ServerConnection.ResponseError(res, errorText);
    }

    const result = await res.json();

    // Return the model of the newly copied file/folder
    if (result.file) {
      // File was copied
      const fileEntry: IFileEntry = result.file;
      const newModel = this._toFileModel(fileEntry, null); // No content for copy
      this._emitChange(fileEntry.path, 'new');
      return newModel;
    } else if (result.result && result.result.copied_folder) {
      // Folder was copied
      const folderEntry: IFolderEntry = result.result.copied_folder;
      const newModel: Contents.IModel = {
        name: folderEntry.name,
        path: folderEntry.path,
        type: 'directory',
        format: 'json',
        content: undefined, // Don't load content for copy
        writable: true,
        created: folderEntry.created_at,
        last_modified: folderEntry.updated_at,
        mimetype: ''
      };
      this._emitChange(folderEntry.path, 'new');
      return newModel;
    }

    throw new Error('Copy operation did not return expected result');
  }

  async getDownloadUrl(path: string): Promise<string> {
    if (this.isDisposed) {
      throw new Error('Drive is disposed.');
    }

    const normalizedPath = this._normalizePath(path);

    // For files, construct the download URL using the path-based API
    const encodedPath = this._encodePath(normalizedPath);
    const token = await this._getJwtToken();

    // Add authentication if available
    const params = new URLSearchParams({ download: '1' });
    if (token) {
      // For private files, include the token in the URL (though it's better to handle
      // authentication via headers in a real implementation)
      params.append('access_token', token);
      const effectiveBaseUrl = this._getEffectiveBaseUrl();
      return `${effectiveBaseUrl}/api/v1/path/${encodedPath}?${params.toString()}`;
    } else {
      // For public files, authentication is not required
      const effectiveBaseUrl = this._getEffectiveBaseUrl();
      return `${effectiveBaseUrl}/api/v1/path/${encodedPath}?${params.toString()}`;
    }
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

  private async _itemExists(path: string): Promise<boolean> {
    try {
      await this._fetchByPath(path, true);
      return true;
    } catch (error) {
      if (error instanceof Error && error.message.includes('not found')) {
        return false;
      }
      // If it's an auth error or other error, re-throw
      throw error;
    }
  }

  private async _createNewFolder(path: string): Promise<Contents.IModel> {
    const token = await this._getJwtToken();
    const authHeaders: Record<string, string> = { ...this._headers };
    if (token) {
      authHeaders.Authorization = `Bearer ${token}`;
    }
    authHeaders['Content-Type'] = 'application/json';

    const effectiveBaseUrl = this._getEffectiveBaseUrl();
    const createFolderUrl = `${effectiveBaseUrl}/api/v1/path/create-folder/`;
    const requestBody = {
      path: this._normalizePath(path)
    };

    const res = await fetch(createFolderUrl, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify(requestBody)
    });

    if (!res.ok) {
      const errorText = await res.text();
      throw new ServerConnection.ResponseError(res, errorText);
    }

    const folderEntry: IFolderEntry = await res.json();

    const model: Contents.IModel = {
      name: folderEntry.name,
      path: folderEntry.path,
      type: 'directory',
      format: 'json',
      content: undefined, // Don't load content initially
      writable: true,
      created: folderEntry.created_at,
      last_modified: folderEntry.updated_at,
      mimetype: ''
    };

    this._emitChange(path, 'new');
    return model;
  }

  private async _getFolderContents(
    folder: IFolderEntry
  ): Promise<Contents.IModel[]> {
    try {
      const contentsResponse = await this._listContentsAtPath(folder.path);
      const items: Contents.IModel[] = [];

      // Add files
      for (const file of contentsResponse.files) {
        items.push(this._toFileModel(file, null));
      }

      // Add folders
      for (const subFolder of contentsResponse.folders) {
        items.push({
          name: subFolder.name,
          path: subFolder.path,
          type: 'directory',
          format: 'json',
          content: undefined, // Don't load nested content initially
          writable: true,
          created: subFolder.created_at,
          last_modified: subFolder.updated_at,
          mimetype: ''
        });
      }

      return items;
    } catch (error) {
      console.error(`Error getting contents of folder ${folder.path}:`, error);
      return []; // Return empty array if unable to fetch contents
    }
  }

  private async _getFileContent(downloadUrl: string): Promise<any> {
    // Try to get the token to include in the request
    const token = await this._getJwtToken();

    // Create headers with authorization if token exists
    const headers: Record<string, string> = { ...this._headers };
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }

    const res = await fetch(downloadUrl, {
      headers: headers
    });

    if (!res.ok) {
      throw new ServerConnection.ResponseError(res);
    }

    // Determine content type and parse accordingly
    const contentType = res.headers.get('content-type') || '';

    if (
      contentType.includes('application/json') ||
      contentType.includes('text/json')
    ) {
      return await res.json();
    } else if (contentType.includes('text/')) {
      return await res.text();
    } else {
      // For binary files, return as blob
      return await res.blob();
    }
  }

  private _toFileModel(entry: IFileEntry, content: any): Contents.IModel {
    const isNotebook =
      entry.mime_type === 'application/json' || entry.name.endsWith('.ipynb');
    const type: Contents.ContentType = isNotebook ? 'notebook' : 'file';
    const format: Contents.FileFormat = isNotebook ? 'json' : 'text';

    const model: Contents.IModel = {
      name: entry.name,
      path: entry.path,
      type,
      format,
      writable: true,
      created: entry.created_at,
      last_modified: entry.updated_at,
      mimetype:
        entry.mime_type || (isNotebook ? 'application/json' : 'text/plain'),
      content: content !== undefined ? content : null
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
    this._fileChanged.emit({
      type,
      oldValue,
      newValue: type === 'delete' ? null : { path }
    });
  }
}
