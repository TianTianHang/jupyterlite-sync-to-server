// remote-file-drive.ts
import { Contents, ServerConnection } from '@jupyterlab/services';

import { ISignal, Signal } from '@lumino/signaling';

import { APIService } from './api-service';
import { IFileEntry, IFolderEntry } from './types';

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

/**
 * A JupyterLab IDrive implementation backed by a Django file management API.
 * Uses path-based operations instead of ID-based operations.
 */
export class RemoteFileDrive implements Contents.IDrive {
  readonly serverSettings: ServerConnection.ISettings;

  private _apiService: APIService;
  private _isDisposed = false;
  private _fileChanged = new Signal<this, Contents.IChangedArgs>(this);

  constructor(options: IRemoteFileDriveOptions) {
    this._apiService = new APIService(options);
    this.serverSettings = ServerConnection.makeSettings({
      baseUrl: options.baseUrl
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

  /**
   * Method for external application to set the authentication token
   */
  public setToken(token: string): void {
    this._apiService.setToken(token);
  }

  /**
   * Method for external application to set the base URL
   */
  public setBaseUrl(url: string): void {
    this._apiService.setBaseUrl(url);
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
    const normalizedPath = path.startsWith('/') ? path : `/${path}`;

    try {
      if (normalizedPath === '/') {
        let contents: Contents.IModel[] | undefined;
        if (options?.content) {
          // 定义根目录的元数据（可复用）
          const rootFolderMeta = {
            path: '/',
            id: '',
            name: '',
            owner: undefined,
            parent: null,
            is_public: false,
            created_at: '',
            updated_at: '',
            children_count: {
              files: 0,
              folders: 0,
              total: 0
            }
          };
          contents = await this._getFolderContents(rootFolderMeta);
        }
        return {
          name: 'root',
          path: '/',
          type: 'directory',
          format: 'json',
          content: contents,
          writable: true,
          created: '',
          last_modified: '',
          mimetype: ''
        };
      }
      const response = await this._apiService.fetchByPath(normalizedPath);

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
          content = await this._apiService.getFileContent(file.path);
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
          // const parentContents = await this._apiService.listContentsAtPath(parentPath);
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

    const parentPath = options.path
      ? options.path.startsWith('/')
        ? options.path
        : `/${options.path}`
      : '/';
    const type = options.type || 'file';
    console.log(options);
    let ext = options.ext || (type === 'notebook' ? '.ipynb' : '');
    if (ext === 'txt') {
      ext = '.txt';
    }
    let name = `untitled${ext}`;

    if (!name.endsWith(ext)) {
      name += ext;
    }

    let fullPath = parentPath === '/' ? `/${name}` : `${parentPath}/${name}`;

    // // Avoid name collision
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

    const normalizedPath = path.startsWith('/') ? path : `/${path}`;
    const oldValue = await this.get(path, { content: false }).catch(() => null);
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

    const fileName = path.split('/').pop() || 'file';
    const entry: IFileEntry = await this._apiService.uploadFile(
      normalizedPath,
      blob,
      fileName
    );
    const result = this._toFileModel(entry, model.content); // Pass content if we have it
    this._emitChange(path, oldValue ? 'save' : 'new', oldValue);
    return result;
  }

  async delete(path: string): Promise<void> {
    if (this.isDisposed) {
      throw new Error('Drive is disposed.');
    }

    const normalizedPath = path.startsWith('/') ? path : `/${path}`;

    // Get the current model to emit change event
    const oldValue = await this.get(path, { content: false }).catch(() => null);

    await this._apiService.deletePath(normalizedPath);
    this._emitChange(path, 'delete', oldValue);
  }

  async rename(oldPath: string, newPath: string): Promise<Contents.IModel> {
    if (this.isDisposed) {
      throw new Error('Drive is disposed.');
    }

    const normalizedOldPath = oldPath.startsWith('/') ? oldPath : `/${oldPath}`;
    const normalizedNewPath = newPath.startsWith('/') ? newPath : `/${newPath}`;

    const oldValue = await this.get(oldPath, { content: false }).catch(
      () => null
    );

    const result = await this._apiService.moveOrCopyPath(
      normalizedOldPath,
      normalizedNewPath,
      'move'
    );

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

    const normalizedFromPath = fromFile.startsWith('/')
      ? fromFile
      : `/${fromFile}`;
    const normalizedToDir = toDir.startsWith('/') ? toDir : `/${toDir}`;

    const result = await this._apiService.moveOrCopyPath(
      normalizedFromPath,
      normalizedToDir,
      'copy'
    );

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

    const normalizedPath = path.startsWith('/') ? path : `/${path}`;
    return this._apiService.getDownloadUrl(normalizedPath);
  }

  // --------------------------------------------------------------------------
  // Checkpoint methods (not supported)
  // --------------------------------------------------------------------------

  async createCheckpoint(path: string): Promise<Contents.ICheckpointModel> {
    // 返回一个虚拟的 checkpoint，假装创建成功
    let checkpointIdCounter = 1;
    return {
      id: `fake-checkpoint-${checkpointIdCounter++}`,

      last_modified: new Date().toISOString()
    };
  }

  async deleteCheckpoint(path: string, checkpointId: string): Promise<void> {
    // 静默成功，不抛错

    return;
  }

  async listCheckpoints(path: string): Promise<Contents.ICheckpointModel[]> {
    // 可以返回空，或返回最近的虚拟 checkpoint（可选）

    return []; // 或者返回 [上次 create 的 fake checkpoint]
  }

  async restoreCheckpoint(path: string, checkpointId: string): Promise<void> {
    // 静默成功（或提示不支持但不中断）
    console.warn(
      'Restore checkpoint is not actually supported:',
      path,
      checkpointId
    );
    return; // 不抛错！
  }

  // --------------------------------------------------------------------------
  // Private Helpers
  // --------------------------------------------------------------------------

  private async _itemExists(path: string): Promise<boolean> {
    try {
      await this._apiService.fetchByPath(path);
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
    const folderEntry: IFolderEntry = await this._apiService.createFolder(path);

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
      const contentsResponse = await this._apiService.listContentsAtPath(
        folder.path
      );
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
