// api-service.ts
import { ServerConnection } from '@jupyterlab/services';
import {
  IFileEntry,
  IFolderEntry,
  IPathApiResponse,
  IPathGetResponse
} from './types';

export interface IApiServiceOptions {
  /**
   * Base URL of the Django backend (e.g., 'http://localhost:8000')
   */
  baseUrl: string;

  /**
   * Optional extra headers.
   */
  headers?: Record<string, string>;
}

export class APIService {
  private _baseUrl: string;
  private _headers: Record<string, string>;
  private _token: string | null = null;

  constructor(options: IApiServiceOptions) {
    this._baseUrl = options.baseUrl;
    this._headers = options.headers ?? {};
  }

  /**
   * Method for external application to set the authentication token
   */
  public setToken(token: string): void {
    this._token = token;
  }

  /**
   * Method for external application to update the base URL
   */
  public setBaseUrl(baseUrl: string): void {
    this._baseUrl = baseUrl;
  }

  /**
   * Get the effective base URL
   */
  public getBaseUrl(): string {
    return this._baseUrl;
  }

  /**
   * Get the current token
   */
  public getToken(): string | null {
    return this._token;
  }

  /**
   * Private method to get authorization headers
   */
  private _getAuthHeaders(): Record<string, string> {
    const headers: Record<string, string> = { ...this._headers };
    if (this._token) {
      headers.Authorization = `Bearer ${this._token}`;
    }
    return headers;
  }

  /**
   * Encode path to handle special characters properly
   */
  private _encodePath(path: string): string {
    // Remove leading slash if present for encoding
    const pathToEncode = path.startsWith('/') ? path.substring(1) : path;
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

  /**
   * Fetch file or folder by path using the new path-based API.
   */
  async fetchByPath(path: string): Promise<IPathGetResponse> {
    const authHeaders = this._getAuthHeaders();

    // Normalize the path to match the API expectation
    const normalizedPath = this._normalizePath(path);
    const encodedPath = this._encodePath(normalizedPath);
    // Construct the URL with the encoded path
    const apiUrl = `${this._baseUrl}/api/v1/path/${encodedPath}`;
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
  async listContentsAtPath(path: string): Promise<IPathApiResponse> {
    const authHeaders = this._getAuthHeaders();

    // Normalize the path for the query parameter
    const normalizedPath = this._normalizePath(path);
    const url = `${this._baseUrl}/api/v1/path/?path=${encodeURIComponent(normalizedPath)}`;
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
   * Upload file to the specified path
   */
  async uploadFile(
    path: string,
    fileBlob: Blob,
    fileName: string
  ): Promise<IFileEntry> {
    const authHeaders = { ...this._headers }; // Don't include auth header in multipart form data
    if (this._token) {
      authHeaders.Authorization = `Bearer ${this._token}`;
    }

    const formData = new FormData();
    formData.append('file', fileBlob, fileName);
    formData.append('name', fileName);
    const normalizePath = path;

    // Construct upload URL with path query parameter
    const uploadUrl = `${this._baseUrl}/api/v1/path/upload/?path=${encodeURIComponent(normalizePath)}`;

    const res = await fetch(uploadUrl, {
      method: 'POST',
      headers: authHeaders,
      body: formData
    });

    if (!res.ok) {
      const errorText = await res.text();
      throw new ServerConnection.ResponseError(res, errorText);
    }

    const entry: IFileEntry = await res.json();
    return entry;
  }

  /**
   * Delete a file or folder at the specified path
   */
  async deletePath(path: string): Promise<void> {
    const authHeaders = this._getAuthHeaders();

    // Use the proper DELETE endpoint with the delete=1 parameter
    const encodedPath = this._encodePath(this._normalizePath(path));
    const deleteUrl = `${this._baseUrl}/api/v1/path/${encodedPath}/`;

    const res = await fetch(deleteUrl, {
      method: 'DELETE',
      headers: authHeaders
    });

    if (!res.ok) {
      const errorText = await res.text();
      throw new ServerConnection.ResponseError(res, errorText);
    }
  }

  async moveOrCopyPath(
    sourcePath: string,
    destinationPath: string,
    operation: 'move' | 'copy'
  ): Promise<any> {
    const authHeaders = this._getAuthHeaders();
    // 注意：不要手动设置 Content-Type！
    // 浏览器会自动设置正确的 boundary
    delete authHeaders['Content-Type']; // 👈 移除这一行或不设置

    const formData = new FormData();
    formData.append('source_path', this._normalizePath(sourcePath));
    formData.append('destination_path', this._normalizePath(destinationPath));
    formData.append('operation', operation);

    const moveCopyUrl = `${this._baseUrl}/api/v1/path/move_copy/`;

    const res = await fetch(moveCopyUrl, {
      method: 'POST',
      headers: authHeaders, // 不包含 Content-Type
      body: formData // 直接传 FormData
    });

    if (!res.ok) {
      const errorText = await res.text();
      throw new ServerConnection.ResponseError(res, errorText);
    }
    const result = await res.json();
    return result;
  }

  /**
   * Create a new folder at the specified path
   */
  async createFolder(path: string): Promise<IFolderEntry> {
    const authHeaders = this._getAuthHeaders();

    const createFolderUrl = `${this._baseUrl}/api/v1/path/create-folder/`;
    const formData = new FormData();
    formData.append('path', this._normalizePath(path));

    const res = await fetch(createFolderUrl, {
      method: 'POST',
      headers: authHeaders,
      body: formData
    });

    if (!res.ok) {
      const errorText = await res.text();
      throw new ServerConnection.ResponseError(res, errorText);
    }

    const folderEntry: IFolderEntry = await res.json();
    return folderEntry;
  }

  /**
   * Get the download URL for a file
   */
  getDownloadUrl(path: string): string {
    const normalizedPath = this._normalizePath(path);

    // For files, construct the download URL using the path-based API
    const encodedPath = this._encodePath(normalizedPath);

    // Add authentication if available
    const params = new URLSearchParams({ download: '1' });
    if (this._token) {
      // For private files, include the token in the URL (though it's better to handle
      // authentication via headers in a real implementation)
      params.append('access_token', this._token);
      return `${this._baseUrl}/api/v1/path/${encodedPath}?${params.toString()}`;
    } else {
      // For public files, authentication is not required
      return `${this._baseUrl}/api/v1/path/${encodedPath}?${params.toString()}`;
    }
  }

  /**
   * Get file content from a download URL
   */
  async getFileContent(path: string): Promise<any> {
    // Create headers with authorization if token exists
    const headers: Record<string, string> = { ...this._headers };
    const normalizedPath = this._normalizePath(path);

    // For files, construct the download URL using the path-based API
    const encodedPath = this._encodePath(normalizedPath);
    if (this._token) {
      headers.Authorization = `Bearer ${this._token}`;
    }
    const params = new URLSearchParams({ download: '1' });
    const res = await fetch(
      `${this._baseUrl}/api/v1/path/${encodedPath}?${params.toString()}`,
      {
        headers: headers
      }
    );

    if (!res.ok) {
      throw new ServerConnection.ResponseError(res);
    }

    // Determine content type and parse accordingly
    const contentType = res.headers.get('content-type') || '';

    if (
      contentType.includes('application/json') ||
      contentType.includes('text/json') ||
      contentType.includes('application/x-ipynb+json')
    ) {
      return await res.json();
    } else if (contentType.includes('text/')) {
      return await res.text();
    } else {
      // For binary files, return as blob
      return await res.blob();
    }
  }
}
